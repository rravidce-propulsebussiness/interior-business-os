import { Text, View } from 'react-native';
import {
  quickRequirementFields,
  type LeadIntakeRawCapture,
} from '@business-os/core/lead-intake';
import type { UniversalLeadCreateCatalog } from '@business-os/core/universal-lead-create';
import type { OperationField } from '@business-os/core/operations-command';
import type { WorkspaceData } from '../data/workspace-types';
import { Button, Card, ui } from './components';
import { NativeFields } from './NativeFields';

const contactFields: readonly OperationField[] = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'phone', label: 'Phone', type: 'text', required: true },
  { key: 'email', label: 'Email', type: 'text' },
  { key: 'location', label: 'Location', type: 'text' },
  { key: 'pincode', label: 'PIN code', type: 'text' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];
const constructionFields: readonly OperationField[] = [
  {
    key: 'projectType',
    label: 'Project type',
    type: 'text',
    required: true,
    options: ['residential', 'commercial', 'renovation', 'extension'],
  },
  {
    key: 'plotArea',
    label: 'Plot area (sq yards)',
    type: 'decimal',
    required: true,
  },
  {
    key: 'floors',
    label: 'Floors',
    type: 'text',
    required: true,
    options: ['ground', 'g1', 'g2', 'g3plus'],
  },
  { key: 'builtUpArea', label: 'Built-up area (sq ft)', type: 'decimal' },
  { key: 'budget', label: 'Construction budget', type: 'text' },
  { key: 'timeline', label: 'Construction timeline', type: 'text' },
];
const interiorFields: readonly OperationField[] = [
  {
    key: 'propertyType',
    label: 'Property type',
    type: 'text',
    required: true,
    options: [
      'apartment',
      'villa',
      'independent_house',
      'office',
      'commercial_space',
    ],
  },
  {
    key: 'bhk',
    label: 'BHK',
    type: 'text',
    options: ['1_bhk', '2_bhk', '3_bhk', '4_bhk', '5_plus_bhk'],
  },
  {
    key: 'scope',
    label: 'Interior scope',
    type: 'text',
    required: true,
    options: ['end_to_end', 'selected_work'],
  },
  { key: 'style', label: 'Design style', type: 'text' },
  { key: 'budget', label: 'Interior budget', type: 'text' },
  { key: 'timeline', label: 'Interior timeline', type: 'text' },
];
const work = [
  'modular_kitchen',
  'wardrobes',
  'tv_unit',
  'false_ceiling',
  'furniture',
  'lighting',
  'painting',
  'pooja_unit',
  'study_unit',
  'crockery_unit',
];

function InputGroup({
  fields,
  values,
  readOnly,
  onChange,
}: {
  fields: readonly OperationField[];
  values: WorkspaceData;
  readOnly: boolean;
  onChange(patch: WorkspaceData): void;
}) {
  return readOnly ? (
    <View style={{ gap: 8 }}>
      {fields.map((field) => (
        <Text key={field.key} style={ui.body}>
          {field.label}: {String(values[field.key] ?? '')}
        </Text>
      ))}
    </View>
  ) : (
    <NativeFields fields={fields} values={values} onChange={onChange} />
  );
}
function CatalogChoice({
  title,
  choices,
  value,
  readOnly,
  disabled,
  onChange,
}: {
  title: string;
  choices: readonly { id: string; name: string }[];
  value: string;
  readOnly: boolean;
  disabled: boolean;
  onChange(value: string): void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.body}>{title}</Text>
      {readOnly ? (
        <Text style={ui.muted}>
          {choices.find((choice) => choice.id === value)?.name ??
            'Saved selection'}
        </Text>
      ) : (
        <View style={ui.row}>
          {choices.map((choice) => (
            <Button
              key={choice.id}
              title={choice.name}
              secondary={value !== choice.id}
              disabled={disabled}
              onPress={() => onChange(choice.id)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/** Native controls retain raw strings, both service sections and all configured
 * questions. Only explicit enqueue invokes the shared canonical intake mapper. */
export function LeadIntakeFields({
  raw,
  catalog,
  readOnly,
  disabled,
  onChange,
}: {
  raw: LeadIntakeRawCapture;
  catalog: UniversalLeadCreateCatalog;
  readOnly: boolean;
  disabled: boolean;
  onChange(patch: WorkspaceData): void;
}) {
  const change = (patch: WorkspaceData) => {
    if (!disabled && !readOnly) onChange(patch);
  };
  const questions = raw.service
    ? quickRequirementFields(catalog.requirementFields, raw.service)
    : [];
  const customFields: OperationField[] = questions.map((question) => ({
    key: question.key,
    label: question.name,
    required: question.required,
    type: question.fieldType === 'number' ? 'decimal' : 'text',
    ...(question.fieldType === 'select'
      ? { options: question.options }
      : question.fieldType === 'boolean'
        ? { options: ['yes', 'no'] }
        : {}),
  }));
  return (
    <View style={{ gap: 18 }}>
      <InputGroup
        fields={contactFields}
        values={raw}
        readOnly={readOnly || disabled}
        onChange={change}
      />
      <CatalogChoice
        title="Service"
        choices={catalog.services.map((service) => ({
          id: service.service,
          name: service.name,
        }))}
        value={raw.service}
        readOnly={readOnly || disabled}
        disabled={disabled}
        onChange={(service) => change({ service })}
      />
      <CatalogChoice
        title="Source"
        choices={catalog.sources}
        value={raw.sourceId}
        readOnly={readOnly || disabled}
        disabled={disabled}
        onChange={(sourceId) => change({ sourceId })}
      />
      <CatalogChoice
        title="Stage"
        choices={catalog.stages}
        value={raw.stageId}
        readOnly={readOnly || disabled}
        disabled={disabled}
        onChange={(stageId) => change({ stageId })}
      />
      {raw.service === 'construction' && (
        <Card title="Construction requirements">
          <InputGroup
            fields={constructionFields}
            values={raw.construction}
            readOnly={readOnly || disabled}
            onChange={(patch) =>
              change({ construction: { ...raw.construction, ...patch } })
            }
          />
        </Card>
      )}
      {raw.service === 'interior' && (
        <Card title="Interior requirements">
          <InputGroup
            fields={interiorFields}
            values={raw.interior}
            readOnly={readOnly || disabled}
            onChange={(patch) =>
              change({ interior: { ...raw.interior, ...patch } })
            }
          />
          {raw.interior.scope === 'selected_work' && (
            <View style={{ gap: 8 }}>
              <Text style={ui.body}>Selected work</Text>
              {readOnly ? (
                <Text style={ui.muted}>
                  {raw.interior.selectedWork
                    .map((item) => item.replaceAll('_', ' '))
                    .join(', ')}
                </Text>
              ) : (
                <View style={ui.row}>
                  {work.map((item) => (
                    <Button
                      key={item}
                      title={item.replaceAll('_', ' ')}
                      secondary={!raw.interior.selectedWork.includes(item)}
                      disabled={disabled}
                      onPress={() =>
                        change({
                          interior: {
                            ...raw.interior,
                            selectedWork: raw.interior.selectedWork.includes(
                              item,
                            )
                              ? raw.interior.selectedWork.filter(
                                  (value) => value !== item,
                                )
                              : [...raw.interior.selectedWork, item],
                          },
                        })
                      }
                    />
                  ))}
                </View>
              )}
            </View>
          )}
        </Card>
      )}
      {!!customFields.length && (
        <Card title="Additional requirements">
          <InputGroup
            fields={customFields}
            values={raw.customAnswers}
            readOnly={readOnly || disabled}
            onChange={(patch) =>
              change({ customAnswers: { ...raw.customAnswers, ...patch } })
            }
          />
        </Card>
      )}
    </View>
  );
}
