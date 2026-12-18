import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { validateQuotationAnnexure } from '@business-os/shared/pdf';
import {
  LEAD_BROCHURE_MAX_BYTES,
  saveLeadBrochure,
} from '@/lib/meta-lead-brochure-storage';
import {
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';

export const runtime = 'nodejs';

const reply = (message: string, status: number) =>
  Response.json({ message }, { status, headers: privateHeaders });

export async function POST(request: Request) {
  if (!validSameOrigin(request)) return reply('Upload unavailable.', 403);
  const kind = new URL(request.url).searchParams.get('kind');
  if (
    (kind !== 'construction' && kind !== 'interiors') ||
    request.headers.get('content-type') !== 'application/pdf'
  )
    return reply('Choose a construction or interiors PDF.', 415);

  if (Number(request.headers.get('content-length')) > LEAD_BROCHURE_MAX_BYTES)
    return reply('The brochure PDF must be 16 MB or smaller.', 413);
  const context = await whatsappContext('automation.manage').catch(() => null);
  if (!context)
    return reply('You do not have access to upload brochures.', 403);

  const reader = request.body?.getReader();
  if (!reader) return reply('Choose a PDF to upload.', 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > LEAD_BROCHURE_MAX_BYTES) {
      await reader.cancel();
      return reply('The brochure PDF must be 16 MB or smaller.', 413);
    }
    chunks.push(chunk.value);
  }
  const bytes = Buffer.concat(chunks);
  try {
    await validateQuotationAnnexure(bytes);
  } catch {
    return reply('Choose an unencrypted PDF of 60 pages or fewer.', 415);
  }
  try {
    await saveLeadBrochure(
      createOwnerProvisioningDatabase(),
      context.organizationId,
      kind,
      bytes,
    );
    return reply('Company brochure PDF saved.', 200);
  } catch {
    return reply('The brochure could not be saved. Try again.', 503);
  }
}
