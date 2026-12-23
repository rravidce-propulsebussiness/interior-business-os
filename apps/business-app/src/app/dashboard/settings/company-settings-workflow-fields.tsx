'use client';
import type {
  CompanySettingsWorkflowForm,
  CompanySettingsWorkflowRow,
} from './company-settings-types';
const kinds = ['work', 'design', 'material', 'check', 'test', 'qc', 'payment'];
function move<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const value = next.splice(from, 1)[0];
  if (value !== undefined) next.splice(to, 0, value);
  return next;
}
export function CompanySettingsWorkflowFields({
  values,
  fresh,
  disabled = false,
  readOnly = false,
  change,
}: {
  values: CompanySettingsWorkflowForm;
  fresh: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  change?: ((values: CompanySettingsWorkflowForm) => void) | undefined;
}) {
  const update = (rows: CompanySettingsWorkflowRow[]) =>
    change?.({ ...values, rows });
  const stage = (index: number, patch: Partial<CompanySettingsWorkflowRow>) =>
    update(
      values.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  return (
    <fieldset disabled={disabled || readOnly} className="pv2-form-fields">
      <legend>Industry stages and ordered work</legend>
      <label>
        Industry key
        <input
          value={values.industryKey}
          maxLength={128}
          readOnly={!fresh}
          onChange={(event) =>
            change?.({ ...values, industryKey: event.target.value })
          }
        />
      </label>
      {fresh && (
        <p>
          Choose a new lowercase key using letters, numbers and hyphens.
          Existing industry workflows have their own saved source.
        </p>
      )}
      <p>
        Stage payments come from the quotation. Keep each quality review after
        its field check or test.
      </p>
      {values.rows.map((row, index) => (
        <section key={row.id + ':' + index} className="us-card">
          <h4>
            Stage {index + 1}: {row.name || 'Untitled stage'}
          </h4>
          <label>
            Stage name
            <input
              value={row.name}
              maxLength={16000}
              onChange={(event) => stage(index, { name: event.target.value })}
            />
          </label>
          <label>
            Stage description
            <textarea
              value={row.description}
              maxLength={16000}
              onChange={(event) =>
                stage(index, { description: event.target.value })
              }
            />
          </label>
          <label>
            Stage days
            <input
              inputMode="numeric"
              value={row.days}
              maxLength={128}
              onChange={(event) => stage(index, { days: event.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={row.repeatsPerFloor}
              onChange={(event) =>
                stage(index, { repeatsPerFloor: event.target.checked })
              }
            />
            Repeat for each floor
          </label>
          {row.percent !== null && (
            <label>
              Legacy stage percentage
              <input
                value={row.percent}
                inputMode="decimal"
                maxLength={128}
                onChange={(event) =>
                  stage(index, { percent: event.target.value })
                }
              />
            </label>
          )}
          {!readOnly && (
            <div className="pv2-actions">
              <button
                type="button"
                disabled={index === 0}
                onClick={() => update(move(values.rows, index, index - 1))}
              >
                Move stage up
              </button>
              <button
                type="button"
                disabled={index === values.rows.length - 1}
                onClick={() => update(move(values.rows, index, index + 1))}
              >
                Move stage down
              </button>
              <button
                type="button"
                onClick={() =>
                  update(values.rows.filter((_, i) => i !== index))
                }
              >
                Remove stage
              </button>
            </div>
          )}
          {row.items.map((item, itemIndex) => {
            const itemChange = (patch: Partial<typeof item>) =>
              stage(index, {
                items: row.items.map((value, i) =>
                  i === itemIndex ? { ...value, ...patch } : value,
                ),
              });
            return (
              <fieldset key={item.id + ':' + itemIndex}>
                <legend>Sequence item {itemIndex + 1}</legend>
                <label>
                  Item title
                  <input
                    value={item.title}
                    maxLength={16000}
                    onChange={(event) =>
                      itemChange({ title: event.target.value })
                    }
                  />
                </label>
                <label>
                  Item type
                  <select
                    value={item.kind}
                    onChange={(event) =>
                      itemChange({
                        kind: event.target.value,
                        ...(event.target.value === 'payment'
                          ? { days: '0' }
                          : {}),
                      })
                    }
                  >
                    {!kinds.includes(item.kind) && (
                      <option value={item.kind}>
                        {item.kind || 'Choose a type'}
                      </option>
                    )}
                    {kinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind === 'qc'
                          ? 'QC review'
                          : kind === 'check'
                            ? 'Field check'
                            : kind}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Item days
                  <input
                    inputMode="numeric"
                    value={item.days}
                    maxLength={128}
                    onChange={(event) =>
                      itemChange({ days: event.target.value })
                    }
                  />
                </label>
                <label>
                  Field guide
                  <textarea
                    value={item.guideText}
                    maxLength={16000}
                    onChange={(event) =>
                      itemChange({ guideText: event.target.value })
                    }
                  />
                </label>
                <label>
                  Guide video URL
                  <input
                    type="text"
                    value={item.guideVideoUrl}
                    maxLength={16000}
                    onChange={(event) =>
                      itemChange({ guideVideoUrl: event.target.value })
                    }
                  />
                </label>
                {!readOnly && (
                  <div className="pv2-actions">
                    <button
                      type="button"
                      disabled={itemIndex === 0}
                      onClick={() =>
                        stage(index, {
                          items: move(row.items, itemIndex, itemIndex - 1),
                        })
                      }
                    >
                      Move item up
                    </button>
                    <button
                      type="button"
                      disabled={itemIndex === row.items.length - 1}
                      onClick={() =>
                        stage(index, {
                          items: move(row.items, itemIndex, itemIndex + 1),
                        })
                      }
                    >
                      Move item down
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        stage(index, {
                          items: row.items.filter((_, i) => i !== itemIndex),
                        })
                      }
                    >
                      Remove item
                    </button>
                  </div>
                )}
              </fieldset>
            );
          })}
          {!readOnly && (
            <button
              type="button"
              disabled={
                row.items.length >= 100 ||
                values.rows.reduce((sum, r) => sum + r.items.length, 0) >= 400
              }
              onClick={() =>
                stage(index, {
                  items: [
                    ...row.items,
                    {
                      id: crypto.randomUUID(),
                      kind: 'work',
                      title: '',
                      days: '1',
                      guideText: '',
                      guideVideoUrl: '',
                    },
                  ],
                })
              }
            >
              Add sequence item
            </button>
          )}
        </section>
      ))}
      {!readOnly && (
        <button
          type="button"
          disabled={values.rows.length >= 30}
          onClick={() =>
            update([
              ...values.rows,
              {
                id: 'stage-' + crypto.randomUUID(),
                name: '',
                description: '',
                percent: null,
                repeatsPerFloor: false,
                days: '1',
                items: [],
              },
            ])
          }
        >
          Add stage
        </button>
      )}
    </fieldset>
  );
}
