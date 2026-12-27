import * as Crypto from 'expo-crypto';
import { Text, View } from 'react-native';
import {
  maxPaymentStages,
  type paymentPlanInputs,
} from '../data/draft-payment-plan';
import { inr } from '../domain/calculators';
import { Button, Field, Notice, ui } from './components';

type Inputs = ReturnType<typeof paymentPlanInputs>;

export function PaymentStageRows({
  inputs,
  change,
  issue,
  amounts,
  disabled,
}: {
  inputs: Inputs;
  change(rows: Inputs): void;
  issue: string;
  amounts?: readonly { name: string; amount: string }[];
  disabled?: boolean;
}) {
  function edit(index: number, patch: Partial<Inputs[number]>) {
    if (disabled) return;
    const next = inputs.map((row, i) =>
      i === index ? { ...row, ...patch } : row,
    );
    change(next);
  }
  return (
    <>
      {inputs.map((row, index) => (
        <View key={row.id || index} style={{ gap: 12 }}>
          <View style={ui.row}>
            <Field
              label={`Payment stage ${index + 1} name`}
              value={row.name}
              onChange={(name) => edit(index, { name })}
            />
            <Field
              label={`Payment stage ${index + 1} share (%)`}
              numeric
              value={row.percent}
              onChange={(percent) => edit(index, { percent })}
            />
          </View>
          {amounts?.[index] && (
            <Text style={ui.body}>
              {amounts[index].name} · {inr(amounts[index].amount)}
            </Text>
          )}
          <Button
            title={`Remove payment stage ${index + 1}`}
            secondary
            disabled={disabled}
            onPress={() => change(inputs.filter((_, i) => i !== index))}
          />
          <View style={ui.divider} />
        </View>
      ))}
      {issue && <Notice error>{issue}</Notice>}
      <Button
        title="Add payment stage"
        secondary
        disabled={disabled || inputs.length >= maxPaymentStages}
        onPress={() =>
          change([
            ...inputs,
            { id: Crypto.randomUUID(), name: '', percent: '' },
          ])
        }
      />
    </>
  );
}
