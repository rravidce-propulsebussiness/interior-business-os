import { ProjectLink } from './ProjectLink';
import * as Crypto from 'expo-crypto';
import { linkedBoqPath } from '../data/estimate-drafts';
import {
  maxPaymentStages,
  paymentPlanInputs,
  reviewPaymentPlan,
} from '../data/draft-payment-plan';
import {
  constructionSummary,
  interiorSummary,
} from '../data/quotation-summary';
import { appendFloor, maxFloors, removeFloor } from '../data/floor-rows';
import { CustomerPicker } from './CustomerPicker';
import { DraftRecovery } from '../ui/DraftRecovery';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useDraft } from '../data/use-draft';
import type { WorkspaceData } from '../data/workspace-types';
import { DocumentActions } from '../ui/DocumentActions';
import {
  calculationError,
  constructionQuote,
  interiorQuote,
  inr,
} from '../domain/calculators';
import {
  Badge,
  Button,
  Card,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';

const template: WorkspaceData = {
  title: 'Local quotation',
  customer: '',
  mode: 'construction',
  discount: '0',
  rows: [{ ...appendFloor([])[0], name: 'Ground floor' }],
  lines: [
    { name: 'Interior work', quantity: '10', unit: 'sqft', rate: '1250' },
  ],
  notes: '',
};
export function QuotationEditor({ id }: { id: string }) {
  const draft = useDraft('quotations', id, template);
  const { data, update, ready, status } = draft;
  const [picking, setPicking] = useState(false);
  const construction = data.mode !== 'interior';
  const key = construction ? 'rows' : 'lines';
  const rows = (Array.isArray(data[key]) ? data[key] : []) as WorkspaceData[];
  const result = useMemo(() => {
    try {
      const summary = construction
        ? constructionSummary(constructionQuote(data), inr)
        : interiorSummary(interiorQuote(data), String(data.discount), inr);
      return { ...summary, error: '' };
    } catch (error) {
      return {
        value: '',
        details: [],
        totals: [],
        error: calculationError(error),
      };
    }
  }, [data, construction]);
  const paymentInputs = paymentPlanInputs(data.paymentPlan);
  const paymentPlan = reviewPaymentPlan(
    construction ? data.paymentPlan : undefined,
    result.value,
  );
  const editPaymentStage = (
    index: number,
    patch: { name: string } | { percent: string },
  ) =>
    update({
      paymentPlan: paymentInputs.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  const editRow = (index: number, patch: WorkspaceData) =>
    update({
      [key]: rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  const addRow = () =>
    update({
      [key]: construction
        ? appendFloor(rows)
        : [
            ...rows,
            { name: 'New work item', quantity: '1', unit: 'sqft', rate: '0' },
          ],
    });
  return (
    <Screen
      title="Prepare quotation"
      headingTestID="workspace-heading:/quotations"
      subtitle="Use the existing quotation engine locally. Your draft is saved as you work."
      actions={
        <View style={ui.row}>
          <Button
            title="Saved quotations"
            secondary
            onPress={() => router.push('/modules/quotations' as Href)}
          />
          <Button
            title="New quotation"
            disabled={!ready || status !== 'saved'}
            onPress={() =>
              router.push(
                `/modules/quotations/estimate-${Crypto.randomUUID()}` as Href,
              )
            }
          />
        </View>
      }
    >
      <View style={ui.row}>
        <Button
          title="Construction"
          secondary={!construction}
          onPress={() => update({ mode: 'construction' })}
          disabled={!ready}
        />
        <Button
          title="Interior"
          secondary={construction}
          onPress={() => update({ mode: 'interior' })}
          disabled={!ready}
        />
        <Button
          title={construction ? 'Add floor' : 'Add item'}
          testID="quotation-add-row"
          secondary
          disabled={!ready || rows.length >= (construction ? maxFloors : 200)}
          onPress={addRow}
        />
        <Badge tone={status === 'error' ? 'danger' : 'warning'}>
          {status === 'saved' ? 'Draft saved on this device' : status}
        </Badge>
        <DraftRecovery draft={draft} />
      </View>
      {ready && (
        <>
          <Card title="Quotation details">
            <View style={ui.row}>
              <Field
                label="Quotation title"
                value={String(data.title)}
                onChange={(title) => update({ title })}
              />
              <Field
                label="Customer / prospect"
                value={String(data.customer)}
                onChange={(customer) =>
                  update({
                    customer,
                    customerId: null,
                    customerRevision: null,
                    customerSource: null,
                  })
                }
              />
            </View>
            <Button
              title={picking ? 'Close customer search' : 'Link customer'}
              secondary
              onPress={() => setPicking(!picking)}
            />
            {picking && (
              <CustomerPicker
                select={(link) => {
                  update(link);
                  setPicking(false);
                }}
              />
            )}
          </Card>
          <Card
            title={
              construction ? 'Floors and dimensions' : 'Interior work items'
            }
          >
            {construction && (
              <Field
                label="Slab thickness (in)"
                numeric
                value={String(data.slabThicknessIn ?? '5')}
                onChange={(slabThicknessIn) => update({ slabThicknessIn })}
              />
            )}
            {rows.map((row, index) => (
              <View key={index} style={{ gap: 12 }}>
                <View style={ui.row}>
                  <Field
                    label={`${construction ? 'Floor' : 'Item'} ${index + 1} name`}
                    value={String(row.name)}
                    onChange={(name) => editRow(index, { name })}
                  />
                  {construction ? (
                    <>
                      <Field
                        label={`Floor ${index + 1} length (ft)`}
                        numeric
                        value={String(row.lengthFeet)}
                        onChange={(lengthFeet) =>
                          editRow(index, { lengthFeet })
                        }
                      />
                      <Field
                        label={`Floor ${index + 1} width (ft)`}
                        numeric
                        value={String(row.widthFeet)}
                        onChange={(widthFeet) => editRow(index, { widthFeet })}
                      />
                      <Field
                        label={`Floor ${index + 1} height (ft)`}
                        numeric
                        value={String(row.heightFeet ?? '10')}
                        onChange={(heightFeet) =>
                          editRow(index, { heightFeet })
                        }
                      />
                      <Field
                        label={`Floor ${index + 1} rate / sqft`}
                        numeric
                        value={String(row.ratePerSqft)}
                        onChange={(ratePerSqft) =>
                          editRow(index, { ratePerSqft })
                        }
                      />
                    </>
                  ) : (
                    <>
                      <Field
                        label={`Item ${index + 1} quantity`}
                        numeric
                        value={String(row.quantity)}
                        onChange={(quantity) => editRow(index, { quantity })}
                      />
                      <Field
                        label={`Item ${index + 1} unit`}
                        value={String(row.unit)}
                        onChange={(unit) => editRow(index, { unit })}
                      />
                      <Field
                        label={`Item ${index + 1} rate`}
                        numeric
                        value={String(row.rate)}
                        onChange={(rate) => editRow(index, { rate })}
                      />
                    </>
                  )}
                </View>
                {construction && (
                  <Button
                    title={`Copy floor ${index + 1}`}
                    secondary
                    disabled={!ready || rows.length >= maxFloors}
                    onPress={() => update({ rows: appendFloor(rows, index) })}
                  />
                )}
                {rows.length > 1 && (
                  <Button
                    title={`Remove ${construction ? 'floor' : 'item'} ${index + 1}`}
                    secondary
                    onPress={() =>
                      update({
                        [key]: construction
                          ? removeFloor(rows, index)
                          : rows.filter((_, i) => i !== index),
                      })
                    }
                  />
                )}
                <View style={ui.divider} />
              </View>
            ))}
          </Card>
          {!construction && (
            <Card>
              <Field
                label="Quotation discount (%)"
                numeric
                value={String(data.discount)}
                onChange={(discount) => update({ discount })}
              />
            </Card>
          )}
          {construction && (
            <Card title="Draft payment schedule">
              <Text style={ui.muted}>
                Split the estimate before tax into planned payments.
              </Text>
              {paymentInputs.map((row, index) => (
                <View key={row.id || index} style={{ gap: 12 }}>
                  <View style={ui.row}>
                    <Field
                      label={`Payment stage ${index + 1} name`}
                      value={row.name}
                      onChange={(name) => editPaymentStage(index, { name })}
                    />
                    <Field
                      label={`Payment stage ${index + 1} share (%)`}
                      numeric
                      value={row.percent}
                      onChange={(percent) =>
                        editPaymentStage(index, { percent })
                      }
                    />
                  </View>
                  {paymentPlan.stages[index] && (
                    <Text style={ui.body}>
                      {paymentPlan.stages[index].name} ·{' '}
                      {inr(paymentPlan.stages[index].amount)}
                    </Text>
                  )}
                  <Button
                    title={`Remove payment stage ${index + 1}`}
                    secondary
                    onPress={() =>
                      update({
                        paymentPlan: paymentInputs.filter(
                          (_, i) => i !== index,
                        ),
                      })
                    }
                  />
                  <View style={ui.divider} />
                </View>
              ))}
              {paymentPlan.issue && <Notice error>{paymentPlan.issue}</Notice>}
              <Button
                title="Add payment stage"
                secondary
                disabled={paymentInputs.length >= maxPaymentStages}
                onPress={() =>
                  update({
                    paymentPlan: [
                      ...paymentInputs,
                      { id: Crypto.randomUUID(), name: '', percent: '' },
                    ],
                  })
                }
              />
            </Card>
          )}
          <Card title="Calculated estimate">
            {result.details.map((line, index) => (
              <Text key={index} style={ui.body}>
                {line.join(' · ')}
              </Text>
            ))}
            {result.totals.map((line) => (
              <Text key={line[0]} style={ui.body}>
                {line.join(' · ')}
              </Text>
            ))}
            {!construction && !result.error && (
              <Text style={ui.muted}>
                The total uses unrounded amounts. Displayed amounts are rounded
                to the nearest paisa.
              </Text>
            )}
            <Text style={ui.muted}>Total before tax</Text>
            <Text
              testID="quotation-total"
              style={{ ...ui.section, fontSize: 30 }}
            >
              {result.value ? inr(result.value) : 'Check your inputs'}
            </Text>
            <Text style={ui.muted}>
              Before applicable tax and contractual adjustments. This is a local
              estimate; no quotation has been issued.
            </Text>
            {result.error && <Notice error>{result.error}</Notice>}
            {construction && (
              <Button
                title="Open linked BOQ"
                secondary
                disabled={!!result.error || !ready || status !== 'saved'}
                onPress={() => router.push(linkedBoqPath(id) as Href)}
              />
            )}
            {data.customerId ? (
              <ProjectLink
                quoteId={id}
                data={data}
                disabled={!!result.error || !ready || status !== 'saved'}
              />
            ) : (
              <Notice>Link a customer to prepare a project draft.</Notice>
            )}
            <DocumentActions
              disabled={
                !!result.error ||
                !!paymentPlan.issue ||
                !ready ||
                status !== 'saved'
              }
              document={{
                title: String(data.title || 'Quotation draft'),
                subtitle: `DRAFT · ${String(data.customer || 'Customer not selected')} · ${construction ? 'Construction' : 'Interior'}`,
                sections: [
                  {
                    heading: 'Estimate inputs',
                    columns: construction
                      ? ['Floor', 'Length (ft)', 'Width (ft)', 'Rate / sqft']
                      : ['Item', 'Quantity', 'Unit', 'Rate'],
                    rows: rows.map((row) =>
                      construction
                        ? [
                            String(row.name),
                            String(row.lengthFeet),
                            String(row.widthFeet),
                            String(row.ratePerSqft),
                          ]
                        : [
                            String(row.name),
                            String(row.quantity),
                            String(row.unit),
                            String(row.rate),
                          ],
                    ),
                  },
                  {
                    heading: 'Calculated amounts',
                    columns: ['Description', 'Measurement', 'Amount'],
                    rows: result.details,
                  },
                  {
                    heading: 'Estimate',
                    columns: ['Description', 'Value'],
                    rows: [
                      ...result.totals,
                      ...(construction
                        ? [
                            [
                              'Slab thickness',
                              String(data.slabThicknessIn ?? '5') + ' in',
                            ],
                          ]
                        : []),
                      ['Total before tax', inr(result.value || 0)],
                    ],
                  },
                  ...(paymentPlan.stages.length
                    ? [
                        {
                          heading: 'Draft payment schedule before tax',
                          columns: ['Stage', 'Share', 'Planned amount'],
                          rows: paymentPlan.stages.map((stage) => [
                            stage.name,
                            stage.percent + '%',
                            inr(stage.amount),
                          ]),
                        },
                      ]
                    : []),
                ],
                footer: `Local draft — not an issued quotation. ${String(data.notes || '')}`,
              }}
            />
          </Card>
          <Card>
            <Field
              label="Customer notes"
              multiline
              value={String(data.notes)}
              onChange={(notes) => update({ notes })}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}
