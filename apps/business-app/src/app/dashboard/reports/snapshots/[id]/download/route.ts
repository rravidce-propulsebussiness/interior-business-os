import { PdfServiceError } from '@business-os/shared/pdf';
import { snapshotCsv } from '../../../snapshot-csv';
import { reportHtml } from '@business-os/core/report-document';
import { renderPdf } from '@business-os/shared/pdf';
import { safeFailure } from '@business-os/shared';
import { reportingServices } from '../../../service';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  try {
    const format = new URL(request.url).searchParams.get('format');
    if (format !== 'csv' && format !== 'pdf')
      return new Response('Choose CSV or PDF.', { status: 400, headers });
    const { id } = await params,
      s = await reportingServices('snapshot'),
      snapshot = await s.reports.snapshot(id);
    const body =
      format === 'csv'
        ? snapshotCsv(snapshot.data.rows)
        : new Uint8Array(
            await renderPdf(reportHtml(snapshot.data, snapshot.id)),
          );
    return new Response(body, {
      headers: {
        ...headers,
        'Content-Type':
          format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
        'Content-Disposition': `attachment; filename="${snapshot.kind}-${snapshot.id}.${format}"`,
      },
    });
  } catch (error) {
    if (error instanceof PdfServiceError)
      return new Response('PDF rendering service is unavailable', {
        status: error.status,
        headers,
      });
    return new Response(safeFailure(error).message, { status: 403, headers });
  }
}
