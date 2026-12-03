import { automationServices } from '../../automations/service';
import { Preferences } from '../panels';
import { PageHeader, PremiumPage } from '../../premium-page';
export default async function PreferencesPage() {
  const s = await automationServices('notification.manage_preferences', true),
    value = await s.automation.preferences();
  return (
    <PremiumPage narrow>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Notifications', href: '/dashboard/notifications' },
          { label: 'Preferences' },
        ]}
        icon="settings"
        eyebrow="Notifications"
        title="Your preferences"
        description="These settings apply to your own account in this company workspace."
      />
      <Preferences initial={value.configuration} version={value.version} />
    </PremiumPage>
  );
}
