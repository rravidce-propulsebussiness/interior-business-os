import { BillingDocumentView } from '../document-view';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createGstRepository } from '@business-os/database/gst';
import { createGstTemplatesRepository } from '@business-os/database/gst-templates';
import { idSchema } from '@business-os/shared';
import { ActionForm } from '@business-os/ui/action-form';
import { finalizeGstDocument } from '../actions';
import { PrintDocumentButton } from './print-button';
import { ShareInvoicePdf } from './share-invoice-pdf';
import { readSupplierBillAttachment } from '../supplier-bill-storage';

export const dynamic = 'force-dynamic';
export default async function GstDocumentDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const { authorization, client } = await pageServices();
  const context = await activeOrganization();
  if (!context) notFound();
  await authorization.requirePermission(context.organizationId, 'invoice.view');
  const gst = createGstRepository(client);
  const doc = await gst.document(context.organizationId, id);
  const profile = await gst.profile(context.organizationId);
  const appearance = await createGstTemplatesRepository(client).documentLayout(
    context.organizationId,
    id,
  );
  const layout = appearance?.config;

  const canIssue =
    doc.isOwner &&
    context.grants.some(
      (g) =>
        g.permission === 'invoice.issue' && g.scope.kind === 'organization',
    );
  const canEdit =
    doc.isOwner &&
    context.grants.some(
      (g) =>
        g.permission === 'invoice.manage' && g.scope.kind === 'organization',
    );
  const billAttachment =
    doc.kind === 'purchase_bill' && doc.isOwner
      ? await readSupplierBillAttachment(context.organizationId, id).catch(
          () => null,
        )
      : null;
  return (
    <BillingDocumentView
      doc={doc}
      profile={profile}
      layout={layout}
      actions={
        <>
          {doc.kind === 'purchase_bill' && billAttachment && (
            <a
              href={'/dashboard/billing/' + id + '/attachment'}
              className="rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm font-semibold text-orange-700"
            >
              Download supplier bill
            </a>
          )}
          {doc.status !== 'draft' && <PrintDocumentButton />}
          {doc.status === 'issued' && doc.kind === 'sales_invoice' && (
            <>
              <a
                href={'/dashboard/billing/' + id + '/pdf'}
                className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold"
                download
              >
                Download PDF
              </a>
              <ShareInvoicePdf
                url={'/dashboard/billing/' + id + '/pdf'}
                number={doc.number ?? 'invoice'}
              />
            </>
          )}
          {doc.status === 'draft' && canEdit && (
            <Link
              href={'/dashboard/billing/new?edit=' + id}
              className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold"
            >
              Edit draft
            </Link>
          )}
        </>
      }
      review={
        <>
          {' '}
          {doc.status === 'draft' && canIssue && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 print:hidden">
              <h2 className="font-semibold">Review before finalizing</h2>
              <p className="mt-2 text-sm leading-6">
                Confirm your business GSTIN, state and party details, tax rates,
                HSN/SAC and reverse-charge treatment. Finalizing locks the
                document and assigns its invoice number for outgoing sales.
              </p>
              <ActionForm
                action={finalizeGstDocument}
                label={
                  doc.kind === 'sales_invoice'
                    ? 'Issue sales invoice'
                    : 'Record received bill'
                }
              >
                <input type="hidden" name="id" value={doc.id} />
                <input type="hidden" name="version" value={doc.version} />
              </ActionForm>
            </section>
          )}
        </>
      }
    />
  );
}
