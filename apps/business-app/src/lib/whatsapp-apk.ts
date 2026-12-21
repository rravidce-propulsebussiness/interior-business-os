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
