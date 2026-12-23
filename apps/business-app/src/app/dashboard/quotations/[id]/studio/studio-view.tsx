import Link from 'next/link';
import { quotedStructuralFloors } from '@business-os/core/sft-quotation';
import { QuotationStudioEditor } from '../../studio-editor';
import { ConstructionSelector } from '../../construction-selector';
import { InteriorRoomBuilder } from '../../interior-room-builder';
import { PaymentScheduleEditor } from '../../payment-schedule-editor';
import { QuotationTermsEditor } from '../../quotation-terms-editor';
import { CreateRevisionControl } from '../../create-revision-control';
import { ContractHandoffView } from '../../../finance/contract-handoff-view';
import type { QuotationStudioData, QuotationStudioQuery } from './studio-types';

/** Shared saved-quotation UI. The server and native loader supply the same
 * authorized snapshot; all authoring controls keep their existing behavior. */
export function QuotationStudioView({
  data,
  query = {},
  localPreviewOnly = false,
}: {
  data: QuotationStudioData & { phoneRevisionState?: 'pending' | 'review' };
  query?: QuotationStudioQuery;
  localPreviewOnly?: boolean;
}) {
  if (!data.permissions.view)
    return <p role="status">Saved quotation access is unavailable.</p>;
  const mode =
    query.mode === 'custom' || query.mode === 'pdf'
      ? query.mode
      : data.industryKey === 'construction'
        ? 'sft'
        : 'custom';
  const step =
    query.step === 'files' || query.step === 'payments' ? query.step : 'quote';
  return (
    <>
      <QuotationStudioEditor
        revisionId={data.revisionId}
        quoteNumber={data.quoteNumber}
        revisionNumber={data.revisionNumber}
        revisionVersion={data.revisionVersion}
        currency={data.currency}
        industryKey={data.industryKey}
        industryName={data.industryName}
        header={data.header}
        previewHtml={data.previewHtml ?? undefined}
        localPreviewOnly={localPreviewOnly}
        lines={data.lines}
        total={data.total}
        initialStep={step}
        canEdit={data.permissions.edit}
        constructionEditor={
          data.permissions.price ? (
            <ConstructionSelector
              key={`${data.revisionId}:${data.revisionVersion}:${mode}`}
              recoverSavedDraft
              canSubmitCustom={data.quotationActions?.customBrand === true}
              rates={data.rates}
              packages={data.packages}
              revisionId={data.revisionId}
              version={data.revisionVersion}
              initialSchedule={data.existingSft}
              initialCustomQuote={data.existingCustomQuote}
              initialMode={mode === 'custom' ? 'custom' : 'sft'}
              initialPackageId={query.package ?? ''}
              initialFloorCount={
                query.floors && /^[1-8]$/.test(query.floors)
                  ? Number(query.floors)
                  : null
              }
              canSharePdf={data.permissions.share}
              quoteNumber={data.quoteNumber}
            />
          ) : (
            <div className="qs-note">
              You need quotation editing and company construction pricing
              permissions to change SFT or package rates.
              <Link
                className="ml-2 font-semibold underline"
                href="/dashboard/pricing/construction"
              >
                Company rates
              </Link>
            </div>
          )
        }
        interiorEditor={
          data.permissions.edit ? (
            <InteriorRoomBuilder
              key={`${data.revisionId}:${data.revisionVersion}`}
              revisionId={data.revisionId}
              version={data.revisionVersion}
              currency={data.currency}
              canSubmitLine={data.quotationActions?.interiorLine === true}
              canSubmitPackage={data.quotationActions?.interiorPackage === true}
              initialPackageId={query.package ?? ''}
              packages={data.industryPackages.filter(
                (pkg) =>
                  pkg.status === 'active' &&
                  pkg.industryKey === data.industryKey &&
                  pkg.currency === data.currency,
              )}
            />
          ) : (
            <p className="qs-note">This revision cannot be edited.</p>
          )
        }
        termsEditor={
          <QuotationTermsEditor
            key={`${data.revisionId}:${data.revisionVersion}`}
            initial={data.conditions}
            editable={data.permissions.edit}
            canDiscount={data.permissions.discount}
          />
        }
        paymentEditor={
          <PaymentScheduleEditor
            key={`${data.revisionId}:${data.revisionVersion}`}
            industry={data.industryKey}
            companyDefaults={data.companyPayments}
            floorNames={
              data.existingSft
                ? quotedStructuralFloors(data.existingSft.rows)
                : []
            }
            total={data.total}
            currency={data.currency}
            editable={data.permissions.edit}
            initial={data.conditions}
          />
        }
        reviseEditor={
          ['issued', 'superseded'].includes(data.revisionStatus) &&
          data.permissions.create ? (
            <CreateRevisionControl
              phoneQuotationId={localPreviewOnly ? data.quotationId : undefined}
              phoneState={
                localPreviewOnly ? data.phoneRevisionState : undefined
              }
              revisionId={data.revisionId}
              version={data.revisionVersion}
            />
          ) : null
        }
      />
      {data.revisionStatus === 'issued' && (
        <section className="qs-card" style={{ marginTop: 18 }}>
          <h2>Next: agreement and advance</h2>
          <ContractHandoffView data={data.contractHandoff} />
          {!data.isSalesProspect && (
            <Link
              href={`/dashboard/projects/${data.projectId}/site#agreement-readiness`}
              className="qs-btn"
            >
              Open agreement &amp; project stages →
            </Link>
          )}
        </section>
      )}
    </>
  );
}
