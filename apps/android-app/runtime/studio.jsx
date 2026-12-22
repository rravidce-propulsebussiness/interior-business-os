import { createRoot } from 'react-dom/client';
import { QuotationStudioStart } from '../../business-app/src/app/dashboard/quotations/studio-start';
import { QuotationLanding } from '../../business-app/src/app/dashboard/quotations/new/landing';
import '../../business-app/src/app/dashboard/quotations/studio.css';
import '../../business-app/src/app/dashboard/quotations/clean-create.css';
import './base.css';
const root = document.getElementById('studio');
const options = JSON.parse(document.getElementById('options').textContent);
// Both network states save through the versioned native outbox.
window.businessPhoneOffline = () => true;
createRoot(root).render(
  <div className="qs-layout qs-unified-workspace">
    <main className="qs-main" id="main-content" tabIndex={-1}>
      <div className="qs-clean-create">
        <QuotationLanding />
        <QuotationStudioStart {...options} />
      </div>
    </main>
  </div>,
);
