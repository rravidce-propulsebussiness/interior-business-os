import { universalProjectSiteReportV2 } from '../../../../../../lib/universal-project-site-report-v2';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  return universalProjectSiteReportV2(request, 'receipt');
}
