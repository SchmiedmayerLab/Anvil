import { useId } from 'react';
import type {
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireItemAnswerOption,
  QuestionnaireItemEnableWhen,
} from 'fhir/r4';
import { ITEM_TYPES, flattenItems, type ItemPath } from './model';
import {
  createExtensionRegistry,
  getItemControl,
  setItemControl,
  type EditorPlugin,
} from './extensions';

export interface ItemPropertiesProps {
  questionnaire: Questionnaire;
  item: QuestionnaireItem;
  path: ItemPath;
  onChange: (patch: Partial<QuestionnaireItem>) => void;
  onRenameLinkId: (value: string) => void;
  plugins?: readonly EditorPlugin[];
}

const typeLabels: Record<string, string> = {
  group: 'Group',
  display: 'Display text',
  boolean: 'Yes / no',
  decimal: 'Decimal',
  integer: 'Integer',
  date: 'Date',
  dateTime: 'Date and time',
  time: 'Time',
  string: 'Short text',
  text: 'Long text',
  url: 'URL',
  choice: 'Choice',
  'open-choice': 'Open choice',
  attachment: 'Attachment',
  reference: 'Reference',
  quantity: 'Quantity',
};
const optionTypes = ['String', 'Coding', 'Integer', 'Date', 'Time', 'Reference'];
const conditionTypes = [
  'Boolean',
  'String',
  'Integer',
  'Decimal',
  'Date',
  'DateTime',
  'Time',
  'Coding',
  'Quantity',
  'Reference',
];
const textValue = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const optionalText = (value: string) => value || undefined;
const objectValue = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};

/** Replace a FHIR choice value deliberately, keeping unrelated extension metadata intact. */
function replaceChoice<T extends object>(
  object: T,
  prefix: 'value' | 'answer',
  key: string,
  value: unknown,
): T {
  const next = { ...object } as Record<string, unknown>;
  for (const property of Object.keys(next)) {
    if (
      property.startsWith(prefix) &&
      property.length > prefix.length &&
      /[A-Z]/.test(property[prefix.length]!)
    )
      delete next[property];
    if (property.startsWith(`_${prefix}`)) delete next[property];
  }
  if (value !== undefined) next[key] = value;
  return next as T;
}

function choiceType(object: object, prefix: 'value' | 'answer', fallback: string): string {
  const key = Object.keys(object).find(
    (property) => property.startsWith(prefix) && /[A-Z]/.test(property[prefix.length] ?? ''),
  );
  return key?.slice(prefix.length) ?? fallback;
}

function defaultValue(type: string): unknown {
  if (type === 'Boolean') return false;
  if (type === 'Integer' || type === 'Decimal') return 0;
  if (type === 'Coding' || type === 'Quantity' || type === 'Reference') return {};
  return '';
}

interface ChoiceValueInputProps {
  type: string;
  value: unknown;
  label: string;
  onChange: (value: unknown) => void;
}

function ChoiceValueInput({ type, value, label, onChange }: ChoiceValueInputProps) {
  const object = objectValue(value);
  const changeObject = (key: string, nextValue: unknown) => {
    const next = { ...object, [key]: nextValue };
    if (nextValue === undefined) delete next[key];
    onChange(next);
  };
  if (type === 'Boolean')
    return (
      <label className="field">
        {label}
        <select
          value={value === true ? 'true' : 'false'}
          onChange={(event) => onChange(event.target.value === 'true')}
        >
          <option value="true">True</option>
          <option value="false">False</option>
        </select>
      </label>
    );
  if (type === 'Coding')
    return (
      <div className="field-grid">
        <label className="field">
          {label} code
          <input
            value={textValue(object.code)}
            onChange={(event) => changeObject('code', optionalText(event.target.value))}
          />
        </label>
        <label className="field">
          {label} display
          <input
            value={textValue(object.display)}
            onChange={(event) => changeObject('display', optionalText(event.target.value))}
          />
        </label>
        <label className="field field-wide">
          {label} system
          <input
            className="code-input"
            placeholder="https://example.org/codes"
            value={textValue(object.system)}
            onChange={(event) => changeObject('system', optionalText(event.target.value))}
          />
        </label>
      </div>
    );
  if (type === 'Reference')
    return (
      <div className="field-grid">
        <label className="field">
          {label} reference
          <input
            value={textValue(object.reference)}
            onChange={(event) => changeObject('reference', optionalText(event.target.value))}
          />
        </label>
        <label className="field">
          {label} display
          <input
            value={textValue(object.display)}
            onChange={(event) => changeObject('display', optionalText(event.target.value))}
          />
        </label>
      </div>
    );
  if (type === 'Quantity')
    return (
      <div className="field-grid">
        <label className="field">
          {label} value
          <input
            type="number"
            step="any"
            value={textValue(object.value)}
            onChange={(event) =>
              changeObject(
                'value',
                event.target.value === '' ? undefined : Number(event.target.value),
              )
            }
          />
        </label>
        <label className="field">
          {label} unit
          <input
            value={textValue(object.unit)}
            onChange={(event) => changeObject('unit', optionalText(event.target.value))}
          />
        </label>
        <label className="field">
          {label} system
          <input
            value={textValue(object.system)}
            onChange={(event) => changeObject('system', optionalText(event.target.value))}
          />
        </label>
        <label className="field">
          {label} code
          <input
            value={textValue(object.code)}
            onChange={(event) => changeObject('code', optionalText(event.target.value))}
          />
        </label>
      </div>
    );
  const numeric = type === 'Integer' || type === 'Decimal';
  return (
    <label className="field">
      {label}
      <input
        type={numeric ? 'number' : 'text'}
        step={type === 'Integer' ? '1' : numeric ? 'any' : undefined}
        placeholder={
          type === 'Date'
            ? 'YYYY-MM-DD'
            : type === 'DateTime'
              ? '2026-01-01T12:00:00Z'
              : type === 'Time'
                ? 'HH:MM:SS'
                : undefined
        }
        value={textValue(value)}
        onChange={(event) =>
          onChange(
            event.target.value === ''
              ? undefined
              : numeric
                ? Number(event.target.value)
                : event.target.value,
          )
        }
      />
    </label>
  );
}

function AnswerOptions({ item, onChange }: Pick<ItemPropertiesProps, 'item' | 'onChange'>) {
  const options = item.answerOption ?? [];
  const update = (index: number, option: QuestionnaireItemAnswerOption) =>
    onChange({
      answerOption: options.map((current, currentIndex) =>
        currentIndex === index ? option : current,
      ),
    });
  const remove = (index: number) => {
    const next = options.filter((_, currentIndex) => currentIndex !== index);
    onChange({ answerOption: next.length ? next : undefined });
  };
  return (
    <section className="inspector-section" aria-label="Answer options">
      <h3 className="section-heading">Answers</h3>
      <label className="field">
        Answer value set
        <input
          className="code-input"
          placeholder="Canonical ValueSet URL"
          value={item.answerValueSet ?? ''}
          onChange={(event) => onChange({ answerValueSet: optionalText(event.target.value) })}
        />
      </label>
      <p className="muted">
        Use a value set or define answer options. Value sets are referenced without fetching them.
      </p>
      {options.map((option, index) => {
        const type = choiceType(option, 'value', 'String');
        const key = `value${type}`;
        return (
          <div className="option-row" key={index}>
            <div className="field-row">
              <strong>Option {index + 1}</strong>
              <button
                type="button"
                className="icon-button danger"
                aria-label={`Remove answer option ${index + 1}`}
                onClick={() => remove(index)}
              >
                ×
              </button>
            </div>
            <label className="field">
              Option {index + 1} type
              <select
                value={type}
                onChange={(event) =>
                  update(
                    index,
                    replaceChoice(
                      option,
                      'value',
                      `value${event.target.value}`,
                      defaultValue(event.target.value),
                    ),
                  )
                }
              >
                {!optionTypes.includes(type) && <option value={type}>{type} (imported)</option>}
                {optionTypes.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <ChoiceValueInput
              type={type}
              value={(option as unknown as Record<string, unknown>)[key]}
              label={`Option ${index + 1}`}
              onChange={(value) => update(index, { ...option, [key]: value })}
            />
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={option.initialSelected === true}
                onChange={(event) =>
                  update(index, { ...option, initialSelected: event.target.checked || undefined })
                }
              />
              Initially selected
            </label>
          </div>
        );
      })}
      <button
        type="button"
        className="small-button"
        onClick={() =>
          onChange({ answerOption: [...options, { valueString: `Option ${options.length + 1}` }] })
        }
      >
        + Add answer option
      </button>
    </section>
  );
}

function Conditions({
  questionnaire,
  item,
  onChange,
}: Pick<ItemPropertiesProps, 'questionnaire' | 'item' | 'onChange'>) {
  const conditions = item.enableWhen ?? [];
  const questions = flattenItems(questionnaire)
    .map(({ item: candidate }) => candidate)
    .filter(
      (candidate) =>
        candidate !== item &&
        candidate.linkId &&
        candidate.type !== 'group' &&
        candidate.type !== 'display',
    );
  const update = (index: number, condition: QuestionnaireItemEnableWhen) =>
    onChange({
      enableWhen: conditions.map((current, currentIndex) =>
        index === currentIndex ? condition : current,
      ),
    });
  return (
    <section className="inspector-section" aria-label="Conditional visibility">
      <h3 className="section-heading">Conditional visibility</h3>
      <p className="muted">Show this item when answers meet these conditions.</p>
      {conditions.map((condition, index) => {
        const type = choiceType(condition, 'answer', 'Boolean');
        const key = `answer${type}`;
        return (
          <div className="option-row" key={index}>
            <div className="field-row">
              <strong>Condition {index + 1}</strong>
              <button
                type="button"
                className="icon-button danger"
                aria-label={`Remove condition ${index + 1}`}
                onClick={() => {
                  const next = conditions.filter((_, currentIndex) => index !== currentIndex);
                  onChange({
                    enableWhen: next.length ? next : undefined,
                    ...(next.length === 0 ? { enableBehavior: undefined } : {}),
                  });
                }}
              >
                ×
              </button>
            </div>
            <label className="field">
              Condition {index + 1} question
              <select
                value={condition.question ?? ''}
                onChange={(event) => update(index, { ...condition, question: event.target.value })}
              >
                <option value="">Select a question</option>
                {condition.question &&
                  !questions.some((candidate) => candidate.linkId === condition.question) && (
                    <option value={condition.question}>{condition.question} (unresolved)</option>
                  )}
                {questions.map((candidate, questionIndex) => (
                  <option key={`${candidate.linkId}-${questionIndex}`} value={candidate.linkId}>
                    {candidate.text || candidate.linkId} · {candidate.linkId}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Condition {index + 1} operator
              <select
                value={condition.operator ?? '='}
                onChange={(event) => {
                  const next = {
                    ...condition,
                    operator: event.target.value as QuestionnaireItemEnableWhen['operator'],
                  };
                  update(
                    index,
                    next.operator === 'exists'
                      ? replaceChoice(next, 'answer', 'answerBoolean', true)
                      : next,
                  );
                }}
              >
                <option value="exists">Has an answer</option>
                <option value="=">Equals</option>
                <option value="!=">Does not equal</option>
                <option value=">">Greater than</option>
                <option value="<">Less than</option>
                <option value=">=">Greater than or equal</option>
                <option value="<=">Less than or equal</option>
              </select>
            </label>
            <label className="field">
              Condition {index + 1} answer type
              <select
                value={type}
                disabled={condition.operator === 'exists'}
                onChange={(event) =>
                  update(
                    index,
                    replaceChoice(
                      condition,
                      'answer',
                      `answer${event.target.value}`,
                      defaultValue(event.target.value),
                    ),
                  )
                }
              >
                {!conditionTypes.includes(type) && <option value={type}>{type} (imported)</option>}
                {conditionTypes.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <ChoiceValueInput
              type={type}
              value={(condition as unknown as Record<string, unknown>)[key]}
              label={`Condition ${index + 1} answer`}
              onChange={(value) => update(index, { ...condition, [key]: value })}
            />
          </div>
        );
      })}
      {(conditions.length > 1 || item.enableBehavior) && (
        <label className="field">
          Combine conditions
          <select
            value={item.enableBehavior ?? ''}
            onChange={(event) =>
              onChange({
                enableBehavior: (event.target.value ||
                  undefined) as QuestionnaireItem['enableBehavior'],
              })
            }
          >
            <option value="">Choose behavior</option>
            <option value="all">All conditions must match</option>
            <option value="any">Any condition can match</option>
          </select>
        </label>
      )}
      <button
        type="button"
        className="small-button"
        onClick={() =>
          onChange({
            enableWhen: [
              ...conditions,
              { question: questions[0]?.linkId ?? '', operator: 'exists', answerBoolean: true },
            ],
            ...(conditions.length >= 1 && !item.enableBehavior
              ? { enableBehavior: 'all' as const }
              : {}),
          })
        }
      >
        + Add condition
      </button>
    </section>
  );
}

export function ItemProperties({
  questionnaire,
  item,
  path,
  onChange,
  onRenameLinkId,
  plugins = [],
}: ItemPropertiesProps) {
  const id = useId();
  const registry = createExtensionRegistry(plugins);
  const applicableControls = registry.itemControls.filter(
    (control) => !control.itemTypes || control.itemTypes.includes(item.type),
  );
  const selectedControl = getItemControl(item);
  const controlKey = selectedControl
    ? JSON.stringify([selectedControl.system ?? '', selectedControl.code ?? ''])
    : '';
  const knownControl = applicableControls.some(
    (control) => JSON.stringify([control.system, control.code]) === controlKey,
  );
  return (
    <div className="item-properties">
      <section className="inspector-section" aria-label="Item details">
        <h3 className="section-heading">Item details</h3>
        <label className="field" htmlFor={`${id}-text`}>
          Question text
          <textarea
            id={`${id}-text`}
            rows={3}
            value={item.text ?? ''}
            onChange={(event) => onChange({ text: optionalText(event.target.value) })}
            placeholder="What would you like to ask?"
          />
        </label>
        <div className="field-grid">
          <label className="field" htmlFor={`${id}-type`}>
            Item type
            <select
              id={`${id}-type`}
              value={item.type ?? ''}
              onChange={(event) =>
                onChange({ type: event.target.value as QuestionnaireItem['type'] })
              }
            >
              {!ITEM_TYPES.some((type) => type === item.type) && (
                <option value={item.type ?? ''}>{item.type || 'Select a type'}</option>
              )}
              {ITEM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {typeLabels[type] ?? type}
                </option>
              ))}
            </select>
          </label>
          <label className="field" htmlFor={`${id}-linkId`}>
            Link ID
            <input
              id={`${id}-linkId`}
              className="code-input"
              value={item.linkId ?? ''}
              onChange={(event) => onRenameLinkId(event.target.value)}
            />
          </label>
        </div>
        <label className="field" htmlFor={`${id}-prefix`}>
          Prefix
          <input
            id={`${id}-prefix`}
            placeholder="e.g. 1.1"
            value={item.prefix ?? ''}
            onChange={(event) => onChange({ prefix: optionalText(event.target.value) })}
          />
        </label>
        <label className="field" htmlFor={`${id}-definition`}>
          Definition URI
          <input
            id={`${id}-definition`}
            className="code-input"
            placeholder="Optional element definition"
            value={item.definition ?? ''}
            onChange={(event) => onChange({ definition: optionalText(event.target.value) })}
          />
        </label>
      </section>
      <section className="inspector-section" aria-label="Item behavior">
        <h3 className="section-heading">Behavior</h3>
        <div className="checkbox-fields">
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={item.required === true}
              onChange={(event) => onChange({ required: event.target.checked || undefined })}
            />
            Required
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={item.repeats === true}
              onChange={(event) => onChange({ repeats: event.target.checked || undefined })}
            />
            Allow repeating
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={item.readOnly === true}
              onChange={(event) => onChange({ readOnly: event.target.checked || undefined })}
            />
            Read only
          </label>
        </div>
        {(['string', 'text', 'url'].includes(item.type) || item.maxLength !== undefined) && (
          <label className="field">
            Maximum length
            <input
              type="number"
              min="1"
              step="1"
              value={item.maxLength ?? ''}
              placeholder="No limit"
              onChange={(event) =>
                onChange({
                  maxLength: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
          </label>
        )}
        <label className="field">
          Item control
          <select
            value={controlKey}
            onChange={(event) => {
              const control = applicableControls.find(
                (candidate) =>
                  JSON.stringify([candidate.system, candidate.code]) === event.target.value,
              );
              onChange(
                setItemControl(
                  item,
                  control
                    ? { system: control.system, code: control.code, display: control.label }
                    : undefined,
                ),
              );
            }}
          >
            <option value="">Default for item type</option>
            {selectedControl && !knownControl && (
              <option value={controlKey}>
                {selectedControl.display || selectedControl.code || 'Unknown control'} (imported)
              </option>
            )}
            {applicableControls.map((control) => (
              <option
                key={JSON.stringify([control.system, control.code])}
                value={JSON.stringify([control.system, control.code])}
              >
                {control.label}
              </option>
            ))}
          </select>
        </label>
      </section>
      {(['choice', 'open-choice', 'integer', 'date', 'time', 'string', 'reference'].includes(
        item.type,
      ) ||
        item.answerOption ||
        item.answerValueSet) && <AnswerOptions item={item} onChange={onChange} />}
      <Conditions questionnaire={questionnaire} item={item} onChange={onChange} />
      {registry.itemPanels
        .filter((panel) => !panel.supports || panel.supports(item))
        .map((panel) => (
          <section className="inspector-section" key={panel.id} aria-label={panel.title}>
            <h3 className="section-heading">{panel.title}</h3>
            <panel.component
              questionnaire={questionnaire}
              item={item}
              path={path}
              onChange={onChange}
            />
          </section>
        ))}
    </div>
  );
}
