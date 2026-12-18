import 'server-only';
import type { createOwnerProvisioningDatabase } from '@business-os/database/server';

export const LEAD_BROCHURE_MAX_BYTES = 16 * 1024 * 1024;
const bucketName = 'business-os-private-lead-brochures';
export type LeadBrochureKind = 'construction' | 'interiors';

type Database = ReturnType<typeof createOwnerProvisioningDatabase>;

function brochureKey(organizationId: string, kind: LeadBrochureKind) {
  return `${organizationId}/${kind}.pdf`;
}

export async function saveLeadBrochure(
  database: Database,
  organizationId: string,
  kind: LeadBrochureKind,
  bytes: Buffer,
) {
  const bucket = await database.storage.getBucket(bucketName);
  if (bucket.data?.public) throw new Error('Brochure storage must be private');
  if (!bucket.data) {
    const created = await database.storage.createBucket(bucketName, {
      public: false,
      allowedMimeTypes: ['application/pdf'],
      fileSizeLimit: LEAD_BROCHURE_MAX_BYTES,
    });
    if (created.error) {
      const existing = await database.storage.getBucket(bucketName);
      if (!existing.data || existing.data.public) throw created.error;
    }
  }
  const { error } = await database.storage
    .from(bucketName)
    .upload(brochureKey(organizationId, kind), bytes, {
      contentType: 'application/pdf',
      upsert: true,
    });
  if (error) throw error;
}

export async function getLeadBrochure(
  database: Database,
  organizationId: string,
  kind: LeadBrochureKind,
) {
  const { data } = await database.storage
    .from(bucketName)
    .download(brochureKey(organizationId, kind));
  return data && data.size <= LEAD_BROCHURE_MAX_BYTES ? data : null;
}
