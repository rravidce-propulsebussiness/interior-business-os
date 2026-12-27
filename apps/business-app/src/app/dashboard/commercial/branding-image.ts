export async function photoDataUrl(file: File, limit: number): Promise<string> {
  if (
    !['image/png', 'image/jpeg'].includes(file.type) ||
    file.size > 12_000_000
  )
    throw new Error('Choose a PNG or JPEG image under 12 MB.');
  const toData = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Image could not be read.'));
      reader.onerror = () => reject(new Error('Image could not be read.'));
      reader.readAsDataURL(blob);
    });
  if (file.size <= limit) return toData(file);
  // Keep PDF snapshots small, but let owners select normal phone photos.
  const bitmap = await createImageBitmap(file);
  try {
    const largest = Math.max(bitmap.width, bitmap.height);
    for (const maxEdge of [1400, 1100, 900, 720, 560, 440]) {
      const ratio = Math.min(1, maxEdge / largest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image compression is unavailable.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.78, 0.65, 0.5, 0.36]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', quality),
        );
        if (blob && blob.size <= limit) return toData(blob);
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error('Unable to compress the image. Choose a smaller photograph.');
}
