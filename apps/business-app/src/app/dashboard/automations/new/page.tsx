import { automationServices } from '../service';
import { RuleBuilder } from '../builder';
import { PageHeader, PremiumPage } from '../../premium-page';
export default async function NewAutomationPage() {
  await automationServices('automation.manage', true);
  return (
    <PremiumPage narrow>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Automations', href: '/dashboard/automations' },
          { label: 'New rule' },
        ]}
        icon="zap"
        title="New automation"
        description="Choose the event that starts the rule, any conditions it must match, and the actions it runs."
      />
      <RuleBuilder />
    </PremiumPage>
  );
}
