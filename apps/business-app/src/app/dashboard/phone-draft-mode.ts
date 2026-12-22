import { hasPhone, phoneOffline } from './phone-editor';

// Connectivity controls the transport. A bundled form must retain its
// original editor, even while the phone briefly reconnects to push changes.
// Native session, module and target checks still apply on every operation.
export function usesPhoneDraft() {
  return (
    hasPhone() &&
    ((window as Window & { businessBundledWorkspace?: boolean })
      .businessBundledWorkspace === true ||
      phoneOffline())
  );
}
