import { Text } from 'react-native';
import {
  paymentPlanInputs,
  reviewPaymentShares,
} from '../data/draft-payment-plan';
import {
  paymentTemplateId,
  paymentTemplateModule,
} from '../data/payment-template';
import { useDraft } from '../data/use-draft';
import { Button, Card, Notice, ui } from './components';
import { DraftRecovery } from './DraftRecovery';
import { PaymentStageRows } from './PaymentStageRows';

const defaults = { working: [], saved: [] };

export function PaymentTemplateSettings() {
  const draft = useDraft(paymentTemplateModule, paymentTemplateId, defaults);
  const { data, status, update } = draft;
  const inputs = paymentPlanInputs(data.working);
  const { stages, issue } = reviewPaymentShares(data.working);
  const saved = reviewPaymentShares(data.saved).stages;
  const changes =
    saved.length !== stages.length ||
    stages.some(
      ({ name, share }, index) =>
        name !== saved[index]?.name || share !== saved[index]?.share,
    );
  return (
    <Card title="Construction payment template">
      <DraftRecovery draft={draft} />
      {draft.ready && (
        <>
          <Text style={ui.muted}>
            Set the stage names and shares to reuse on construction quotations.
          </Text>
          <PaymentStageRows
            inputs={inputs}
            change={(working) => update({ working })}
            issue={issue}
          />
          <Button
            title="Save payment template"
            disabled={status !== 'saved' || !!issue || !changes}
            onPress={() =>
              update({
                saved: stages.map(({ name, percent }) => ({ name, percent })),
              })
            }
          />
          {status === 'saving' && <Notice>Saving payment stages…</Notice>}
          {status === 'saved' && (
            <Text style={ui.body}>
              {saved.length
                ? `Saved payment template · ${saved.length} stages`
                : 'No saved payment template'}
            </Text>
          )}
        </>
      )}
    </Card>
  );
}
