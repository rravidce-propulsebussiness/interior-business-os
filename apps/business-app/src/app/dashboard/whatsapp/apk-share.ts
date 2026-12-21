import { APK_CHUNK, APK_LIMIT, apkName } from '@/lib/whatsapp-apk';
import { readApiResponse } from '@/lib/whatsapp-response';

export async function prepareApkLink(
  file: File,
  connectionId: string,
  to: string,
  caption: string,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  const name = apkName(file.name);
  if (!name || !file.size) throw new Error('Choose a non-empty .apk file.');
  if (file.size > APK_LIMIT)
    throw new Error('Android apps can be up to 100 MB.');
  if (caption.length > 3000)
    throw new Error(
      'Shorten the message to 3,000 characters to leave room for the link.',
    );
  let upload = '';
  for (let offset = 0; offset < file.size; offset += APK_CHUNK) {
    const part = file.slice(offset, offset + APK_CHUNK);
    const form = new FormData();
    form.set('connectionId', connectionId);
    form.set('to', to);
    form.set('name', name);
    form.set('size', String(file.size));
    form.set('index', String(offset / APK_CHUNK));
    form.set('upload', upload);
    form.set('part', part, 'part.bin');
    const response = await fetch('/api/whatsapp/apk', {
      method: 'POST',
      body: form,
      signal,
    });
    const result = (await readApiResponse(response)) as {
      upload?: string;
      ready?: boolean;
      message?: string;
    };
    if (!response.ok)
      throw new Error(
        result.message ?? 'Could not prepare the APK link. Try again.',
      );
    if (
      !result.upload ||
      !/^\d{13}-[a-f0-9]{48}$/.test(result.upload) ||
      (upload && upload !== result.upload)
    )
      throw new Error('The upload was interrupted. Select the APK again.');
    upload = result.upload;
    progress(Math.floor(((offset + part.size) * 100) / file.size));
    if (offset + part.size === file.size && result.ready === true) {
      const download = new URL('/api/whatsapp/apk', window.location.origin);
      download.searchParams.set('download', upload);
      return [
        caption,
        'Android app (APK) · ' + name,
        'Download within 24 hours',
        download.href,
      ]
        .filter(Boolean)
        .join('\n');
    }
  }
  throw new Error('The upload did not finish. Try again.');
}
