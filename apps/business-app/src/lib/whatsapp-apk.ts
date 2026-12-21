export const APK_CHUNK = 4 * 1024 * 1024;
export const APK_LIMIT = 100 * 1024 * 1024;
export const APK_TYPE = 'application/vnd.android.package-archive';

export function isAndroidPackage(file: File | null): boolean {
  return (
    !!file &&
    (/\.apk$/i.test(file.name.trim()) || file.type.toLowerCase() === APK_TYPE)
  );
}

export function apkName(name: string) {
  if (!/\.apk$/i.test(name.trim())) return '';
  const base = name
    .trim()
    .slice(0, -4)
    .replace(/[^a-zA-Z0-9 _().-]/g, '_')
    .replace(/^[. ]+/, '')
    .trim()
    .slice(0, 100)
    .trim();
  return base ? base + '.apk' : '';
}

export const APK_TOKEN = /^(\d{13})-[a-f0-9]{48}$/;
// A WhatsApp interactive body allows 1,024 characters including file details.
export const APK_CAPTION_LIMIT = 880;
export type ApkCard = {
  upload: string;
  name: string;
  size: number;
  caption: string;
};

export function apkSize(size: number) {
  return size < 1048576
    ? Math.max(1, Math.ceil(size / 1024)) + ' KB'
    : (size / 1048576).toFixed(1) + ' MB';
}
export function apkCardBody(card: ApkCard) {
  return '[[WA_JSON:apk]]\n' + JSON.stringify(card);
}
export function apkDownloadPath(upload: string) {
  return '/api/whatsapp/apk?download=' + encodeURIComponent(upload);
}
