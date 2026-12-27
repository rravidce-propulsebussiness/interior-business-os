import Link from 'next/link';
import { studioSelection } from './quotation-start.mjs';
import { showLock, watchAccess } from './lease.mjs';
import { createContactSession } from '../../business-app/src/app/dashboard/phone-editor';
import { PhoneSync } from '../../business-app/src/app/dashboard/phone-sync';
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { QuotationStudioStart } from '../../business-app/src/app/dashboard/quotations/studio-start';
import { QuotationLanding } from '../../business-app/src/app/dashboard/quotations/new/landing';
import '../../business-app/src/app/dashboard/quotations/studio.css';
import '../../business-app/src/app/dashboard/quotations/clean-create.css';
import './base.css';
const root = document.getElementById('studio');
const options = JSON.parse(document.getElementById('options').textContent);
const contact = createContactSession(options.contactToken ?? '');
// Both network states save through the versioned native outbox.
window.businessPhoneOffline = () => true;
function listen(change) {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
}
function Studio() {
  const draft = useSyncExternalStore(listen, () => location.hash);
  const url = new URL(location.href);
  const selection = studioSelection(url, options);
  if (!selection && url.searchParams.has('lead'))
    return (
      <main role="alert">
        {options.contactDraft ? (
          <>
            Finish the saved quotation contact before starting another enquiry.{' '}
            <Link href="/dashboard/device-quotation">Resume saved contact</Link>
          </>
        ) : (
          <>This lead is unavailable in saved quotation choices. </>
        )}
        <Link href="/dashboard/crm/leads">Return to leads</Link>
      </main>
    );
  if (!selection)
    return (
      <main role="alert">
        This construction package is unavailable in saved pricing. Refresh
        access and pricing before using this package.{' '}
        <Link href="/dashboard/quotations/packages">Return to packages</Link>
      </main>
    );
  return (
    <div className="qs-layout qs-unified-workspace">
      <main className="qs-main" id="main-content" tabIndex={-1}>
        <div className="qs-clean-create">
          <QuotationLanding />
          <PhoneSync quotationPath={location.pathname} />
          <QuotationStudioStart
            key={draft}
            {...options}
            {...selection}
            contactDraft={draft ? undefined : options.contactDraft}
            onContactEdit={contact.save}
            onContactSubmit={contact.submit}
          />
        </div>
      </main>
    </div>
  );
}
const app = createRoot(root);
const checkAccess = watchAccess(
  () => options,
  () => {
    app.unmount();
    showLock(root);
  },
);
if (checkAccess()) app.render(<Studio />);
