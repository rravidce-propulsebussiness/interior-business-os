import {
  APK_CAPTION_LIMIT,
  APK_CHUNK,
  APK_LIMIT,
  APK_TOKEN,
  apkName,
} from '@/lib/whatsapp-apk';
import { readApiResponse } from '@/lib/whatsapp-response';

export async function prepareApkCard(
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
  if (caption.length > APK_CAPTION_LIMIT)
    throw new Error(
      'Shorten the caption to ' +
        APK_CAPTION_LIMIT +
        ' characters for the Download APK button.',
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
        result.message ?? 'Could not prepare the APK button. Try again.',
      );
    if (
      !result.upload ||
      !APK_TOKEN.test(result.upload) ||
      (upload && upload !== result.upload)
    )
      throw new Error('The upload was interrupted. Select the APK again.');
    upload = result.upload;
    progress(Math.floor(((offset + part.size) * 100) / file.size));
    if (offset + part.size === file.size && result.ready === true) {
      return { upload, name, size: file.size, caption };
    }
  }
  throw new Error('The upload did not finish. Try again.');
}
