import { readFile } from 'node:fs/promises';
import path from 'node:path';
export const runtime = 'nodejs';
export async function GET() {
  const file = await readFile(
    path.join(process.cwd(), 'public/call-audio/quality-v1.txt'),
    'utf8',
  );
  const samples = Buffer.from(file, 'base64');
  if (samples.length !== 28400) return new Response(null, { status: 503 });
  const wave = Buffer.alloc(44 + samples.length * 2);
  wave.write('RIFF', 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(wave.length - 44, 40);
  for (let i = 0; i < samples.length; i++)
    wave.writeInt16LE(samples.readInt8(i) * 256, 44 + 2 * i);
  return new Response(new Uint8Array(wave), {
    headers: {
      'Content-Type': 'audio/wav',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
