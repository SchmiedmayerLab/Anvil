import { isRecord, ITEM_TYPES, type ItemPath } from './model';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path: string;
  itemPath?: ItemPath;
}

const statuses = ['draft', 'active', 'retired', 'unknown'];
const operators = ['exists', '=', '!=', '>', '<', '>=', '<='];
const simpleTypes = ['boolean', 'decimal', 'integer', 'string', 'text', 'url', 'open-choice'];
const optionTypes = [
  'choice',
  'open-choice',
  'decimal',
  'integer',
  'date',
  'dateTime',
  'time',
  'string',
  'quantity',
];
const optionValues = ['Integer', 'Date', 'Time', 'String', 'Coding', 'Reference'];
const initialValues = [
  'Boolean',
  'Decimal',
  'Integer',
  'Date',
  'DateTime',
  'Time',
  'String',
  'Uri',
  'Attachment',
  'Coding',
  'Quantity',
  'Reference',
];
const conditionValues = [
  'Boolean',
  'Decimal',
  'Integer',
  'Date',
  'DateTime',
  'Time',
  'String',
  'Coding',
  'Quantity',
  'Reference',
];
const answerTypes: Record<string, string[]> = Object.assign(Object.create(null), {
  boolean: ['Boolean'],
  decimal: ['Decimal', 'Integer'],
  integer: ['Integer'],
  date: ['Date'],
  dateTime: ['DateTime'],
  time: ['Time'],
  string: ['String'],
  text: ['String'],
  url: ['Uri'],
  choice: ['Coding', 'Integer', 'Date', 'Time', 'String', 'Reference'],
  'open-choice': ['Coding', 'Integer', 'Date', 'Time', 'String', 'Reference'],
  attachment: ['Attachment'],
  reference: ['Reference'],
  quantity: ['Quantity'],
});
const primitiveKinds = new Set([
  'Base64Binary',
  'Boolean',
  'Canonical',
  'Code',
  'Date',
  'DateTime',
  'Decimal',
  'Id',
  'Instant',
  'Integer',
  'Markdown',
  'Oid',
  'PositiveInt',
  'String',
  'Time',
  'UnsignedInt',
  'Uri',
  'Url',
  'Uuid',
]);
const hasElement = (node: Record<string, unknown>, key: string) => key in node || `_${key}` in node;

function isDate(value: string): boolean {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || year < 1) return false;
  if (month !== undefined && (month < 1 || month > 12)) return false;
  if (day !== undefined) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day < 1 || day > days[month! - 1]!) return false;
  }
  return true;
}

function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?$/.test(value);
}

function isDateTime(value: string): boolean {
  if (!value.includes('T')) return isDate(value);
  const parts = /^(\d{4}-\d{2}-\d{2})T(.+?)(Z|[+-](0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.exec(value);
  return !!parts && isDate(parts[1]!) && isTime(parts[2]!);
}

/**
 * Local authoring validation for FHIR R4 (4.0.1): structural checks, primitives,
 * Questionnaire que-0..que-13, extension ext-1, and local enableWhen integrity.
 * Follows que-5's expanded type list and que-12's element description (two or
 * more conditions). No network, terminology expansion, profile
 * conformance, or arbitrary FHIRPath evaluation is performed.
 * Reference: https://hl7.org/fhir/R4/questionnaire-definitions.html
 */
export function validateQuestionnaire(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (
    code: string,
    message: string,
    path: string,
    itemPath?: ItemPath,
    severity: ValidationIssue['severity'] = 'error',
  ) => {
    issues.push({ severity, code, message, path, ...(itemPath ? { itemPath } : {}) });
  };
  if (!isRecord(value)) {
    add('structure', 'A Questionnaire must be a JSON object.', 'Questionnaire');
    return issues;
  }
  const primitive = (data: unknown, kind: string, path: string, itemPath?: ItemPath): void => {
    const integer = kind === 'Integer' || kind === 'PositiveInt' || kind === 'UnsignedInt';
    if (integer) {
      if (
        typeof data !== 'number' ||
        !Number.isInteger(data) ||
        data < -2147483648 ||
        data > 2147483647 ||
        (kind === 'PositiveInt' && data < 1) ||
        (kind === 'UnsignedInt' && data < 0)
      )
        add('primitive', `Expected a valid FHIR ${kind}.`, path, itemPath);
    } else if (kind === 'Decimal') {
      if (typeof data !== 'number' || !Number.isFinite(data))
        add('primitive', 'Expected a finite decimal number.', path, itemPath);
    } else if (kind === 'Boolean') {
      if (typeof data !== 'boolean') add('primitive', 'Expected a boolean.', path, itemPath);
    } else if (
      [
        'Coding',
        'Quantity',
        'Reference',
        'Attachment',
        'CodeableConcept',
        'Expression',
        'Range',
        'Ratio',
        'Period',
        'Identifier',
        'HumanName',
        'Address',
        'Timing',
        'ContactPoint',
        'Signature',
        'Money',
        'SampledData',
        'Annotation',
        'Meta',
        'Dosage',
        'ParameterDefinition',
        'DataRequirement',
        'RelatedArtifact',
        'TriggerDefinition',
        'UsageContext',
        'ContactDetail',
        'Contributor',
        'Count',
        'Distance',
        'Duration',
        'Age',
      ].includes(kind)
    ) {
      if (!isRecord(data)) {
        add('primitive', `Expected a ${kind} object.`, path, itemPath);
        return;
      }
      if (!Object.keys(data).length)
        add('ele-1', 'FHIR objects must have a value or child elements.', path, itemPath);
      if (kind === 'Coding') {
        for (const key of ['system', 'version', 'code', 'display'])
          if (key in data)
            primitive(
              data[key],
              key === 'system' ? 'Uri' : key === 'code' ? 'Code' : 'String',
              `${path}.${key}`,
              itemPath,
            );
        if ('userSelected' in data)
          primitive(data.userSelected, 'Boolean', `${path}.userSelected`, itemPath);
      }
      if (kind === 'Quantity') {
        if ('value' in data) primitive(data.value, 'Decimal', `${path}.value`, itemPath);
        for (const key of ['unit', 'system', 'code'])
          if (key in data)
            primitive(
              data[key],
              key === 'system' ? 'Uri' : key === 'code' ? 'Code' : 'String',
              `${path}.${key}`,
              itemPath,
            );
        if (
          'comparator' in data &&
          (typeof data.comparator !== 'string' || !['<', '<=', '>=', '>'].includes(data.comparator))
        )
          add('binding', 'Unknown quantity comparator.', `${path}.comparator`, itemPath);
      }
      if (kind === 'Reference')
        for (const key of ['reference', 'type', 'display'])
          if (key in data) primitive(data[key], 'String', `${path}.${key}`, itemPath);
      if (kind === 'CodeableConcept') {
        if ('text' in data) primitive(data.text, 'String', `${path}.text`, itemPath);
        if ('coding' in data) {
          if (!Array.isArray(data.coding))
            add('structure', 'coding must be an array.', `${path}.coding`, itemPath);
          else {
            if (!data.coding.length)
              add(
                'structure',
                'Omit coding instead of using an empty array.',
                `${path}.coding`,
                itemPath,
              );
            data.coding.forEach((coding, i) =>
              primitive(coding, 'Coding', `${path}.coding[${i}]`, itemPath),
            );
          }
        }
      }
    } else {
      if (typeof data !== 'string' || !data.trim()) {
        add('primitive', `Expected a nonempty ${kind} string.`, path, itemPath);
        return;
      }
      if (kind === 'Date' && !isDate(data))
        add('primitive', 'Invalid FHIR date; use YYYY, YYYY-MM, or YYYY-MM-DD.', path, itemPath);
      if (kind === 'DateTime' && !isDateTime(data))
        add(
          'primitive',
          'Invalid FHIR dateTime; a time requires seconds and a timezone.',
          path,
          itemPath,
        );
      if (kind === 'Time' && !isTime(data))
        add('primitive', 'Invalid FHIR time; use HH:mm:ss.', path, itemPath);
      if (kind === 'Code' && !/^\S+( \S+)*$/.test(data))
        add(
          'primitive',
          'Codes cannot contain leading, trailing, or repeated whitespace.',
          path,
          itemPath,
        );
      if (kind === 'Id' && !/^[A-Za-z0-9.-]{1,64}$/.test(data))
        add('primitive', 'FHIR ids use 1–64 letters, digits, hyphens, or periods.', path, itemPath);
      if (['Uri', 'Url', 'Canonical'].includes(kind) && /\s/.test(data))
        add('primitive', 'URIs cannot contain whitespace.', path, itemPath);
      if (['Uri', 'Url', 'Canonical'].includes(kind) && /^https?:/i.test(data)) {
        try {
          new URL(kind === 'Canonical' ? data.split('|')[0]! : data);
        } catch {
          add('primitive', 'Invalid HTTP or HTTPS URI.', path, itemPath);
        }
      }
    }
  };
  const array = (
    node: Record<string, unknown>,
    key: string,
    path: string,
    itemPath?: ItemPath,
  ): unknown[] => {
    if (!(key in node)) return [];
    if (!Array.isArray(node[key])) {
      add('structure', `${key} must be an array.`, `${path}.${key}`, itemPath);
      return [];
    }
    if (!node[key].length)
      add('structure', `Omit ${key} instead of using an empty array.`, `${path}.${key}`, itemPath);
    return node[key];
  };
  const metadata = (data: unknown, path: string, itemPath?: ItemPath): boolean => {
    if (!isRecord(data)) {
      add('primitive-metadata', 'Primitive metadata must be an object.', path, itemPath);
      return false;
    }
    if ('id' in data) primitive(data.id, 'String', `${path}.id`, itemPath);
    const populated =
      (typeof data.id === 'string' && !!data.id) ||
      (Array.isArray(data.extension) && data.extension.length > 0);
    if (!populated)
      add('primitive-metadata', 'Primitive metadata needs an id or an extension.', path, itemPath);
    return populated;
  };
  const fieldMetadata = (
    node: Record<string, unknown>,
    key: string,
    path: string,
    itemPath?: ItemPath,
  ): boolean => {
    return `_${key}` in node && metadata(node[`_${key}`], `${path}._${key}`, itemPath);
  };
  const missingValueWarning = (path: string, itemPath?: ItemPath) =>
    add(
      'primitive-value-unavailable',
      'This required element contains metadata but no value; local checks cannot evaluate its meaning.',
      path,
      itemPath,
      'warning',
    );
  const choice = (
    node: Record<string, unknown>,
    prefix: string,
    allowed: string[],
    path: string,
    itemPath?: ItemPath,
  ): string | undefined => {
    const keys = Object.keys(node).filter(
      (key) =>
        key.startsWith(prefix) &&
        /^[A-Z]/.test(key.slice(prefix.length)) &&
        node[key] !== undefined,
    );
    const primitiveKeys = Object.keys(node).filter(
      (key) => key.startsWith(`_${prefix}`) && /^[A-Z]/.test(key.slice(prefix.length + 1)),
    );
    const names = [...new Set([...keys, ...primitiveKeys.map((key) => key.slice(1))])];
    if (names.length !== 1)
      add('choice', `Exactly one ${prefix}[x] value is required.`, path, itemPath);
    for (const key of names) {
      const suffix = key.slice(prefix.length);
      if (!allowed.includes(suffix))
        add('choice', `${key} is not permitted here in FHIR R4.`, `${path}.${key}`, itemPath);
      else if (key in node) primitive(node[key], suffix, `${path}.${key}`, itemPath);
      if (`_${key}` in node) {
        if (!primitiveKinds.has(suffix))
          add(
            'primitive-metadata',
            'Only primitive values can have underscore metadata.',
            `${path}._${key}`,
            itemPath,
          );
        fieldMetadata(node, key, path, itemPath);
      }
    }
    return names.length === 1 ? names[0]!.slice(prefix.length) : undefined;
  };
  const visited = new WeakSet<object>();
  let inspected = 0;
  const inspectExtensions = (node: unknown, path: string, itemPath?: ItemPath, depth = 0): void => {
    if (!isRecord(node) && !Array.isArray(node)) return;
    if (++inspected > 100_000 || depth > 100) {
      add('complexity', 'Document exceeds validation complexity limits.', path, itemPath);
      return;
    }
    if (visited.has(node)) {
      add('structure', 'JSON must not contain circular object references.', path, itemPath);
      return;
    }
    visited.add(node);
    if (Array.isArray(node)) {
      node.forEach((child, i) => inspectExtensions(child, `${path}[${i}]`, itemPath, depth + 1));
      visited.delete(node);
      return;
    }
    for (const key of ['extension', 'modifierExtension']) {
      if (!(key in node)) continue;
      const values = array(node, key, path, itemPath);
      values.forEach((extension, i) => {
        const extensionPath = `${path}.${key}[${i}]`;
        if (!isRecord(extension)) {
          add('structure', 'An extension must be an object.', extensionPath, itemPath);
          return;
        }
        primitive(extension.url, 'Uri', `${extensionPath}.url`, itemPath);
        const valueKeys = Object.keys(extension).filter((name) => /^_?value[A-Z]/.test(name));
        const valueNames = new Set(valueKeys.map((name) => name.replace(/^_/, '')));
        const children = Array.isArray(extension.extension) && extension.extension.length > 0;
        if ((children && valueNames.size > 0) || (!children && valueNames.size !== 1))
          add(
            'ext-1',
            'An extension needs either nested extensions or exactly one value[x].',
            extensionPath,
            itemPath,
          );
        for (const valueKey of valueKeys.filter((name) => !name.startsWith('_')))
          primitive(
            extension[valueKey],
            valueKey.slice(5),
            `${extensionPath}.${valueKey}`,
            itemPath,
          );
        for (const valueKey of valueKeys.filter((name) => name.startsWith('_'))) {
          if (!primitiveKinds.has(valueKey.slice(6)))
            add(
              'primitive-metadata',
              'Only primitive values can have underscore metadata.',
              `${extensionPath}.${valueKey}`,
              itemPath,
            );
          metadata(extension[valueKey], `${extensionPath}.${valueKey}`, itemPath);
        }
      });
      if (key === 'modifierExtension' && values.length)
        add(
          'modifier-extension',
          'Modifier extensions are preserved; review their meaning before using this questionnaire.',
          `${path}.${key}`,
          itemPath,
          'warning',
        );
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'item' && Array.isArray(child))
        child.forEach((item, i) =>
          inspectExtensions(item, `${path}.item[${i}]`, [...(itemPath ?? []), i], depth + 1),
        );
      else inspectExtensions(child, `${path}.${key}`, itemPath, depth + 1);
    }
    visited.delete(node);
  };
  inspectExtensions(value, 'Questionnaire');
  if (
    issues.some(
      (issue) =>
        issue.code === 'complexity' ||
        (issue.code === 'structure' && issue.message.includes('circular')),
    )
  )
    return issues;
  if (value.resourceType !== 'Questionnaire')
    add('resource-type', 'resourceType must be Questionnaire.', 'Questionnaire.resourceType');
  const statusMetadata = fieldMetadata(value, 'status', 'Questionnaire');
  if (!('status' in value) && statusMetadata) missingValueWarning('Questionnaire.status');
  else if (typeof value.status !== 'string' || !statuses.includes(value.status))
    add('status', 'Choose a status: draft, active, retired, or unknown.', 'Questionnaire.status');
  for (const key of [
    'title',
    'name',
    'version',
    'description',
    'publisher',
    'purpose',
    'copyright',
    'language',
    'url',
    'id',
    'experimental',
    'date',
    'approvalDate',
    'lastReviewDate',
  ])
    fieldMetadata(value, key, 'Questionnaire');
  for (const key of [
    'title',
    'name',
    'version',
    'description',
    'publisher',
    'purpose',
    'copyright',
    'language',
  ])
    if (key in value) primitive(value[key], 'String', `Questionnaire.${key}`);
  if ('id' in value) primitive(value.id, 'Id', 'Questionnaire.id');
  if ('experimental' in value)
    primitive(value.experimental, 'Boolean', 'Questionnaire.experimental');
  if ('url' in value) {
    primitive(value.url, 'Uri', 'Questionnaire.url');
    if (typeof value.url === 'string' && !/^[a-z][a-z0-9+.-]*:/i.test(value.url))
      add('canonical', 'The canonical URL must be an absolute URI.', 'Questionnaire.url');
  }
  if ('date' in value) primitive(value.date, 'DateTime', 'Questionnaire.date');
  for (const key of ['approvalDate', 'lastReviewDate'])
    if (key in value) primitive(value[key], 'Date', `Questionnaire.${key}`);
  if (typeof value.name === 'string' && !/^[A-Z][A-Za-z0-9_]{0,254}$/.test(value.name))
    add(
      'que-0',
      'A machine-readable name should start with an uppercase letter and use letters, digits, or underscores.',
      'Questionnaire.name',
      undefined,
      'warning',
    );
  for (const key of ['derivedFrom', 'subjectType']) {
    const values = array(value, key, 'Questionnaire');
    const metaValues = array(value, `_${key}`, 'Questionnaire');
    for (let i = 0; i < Math.max(values.length, metaValues.length); i++) {
      const entry = values[i];
      const meta = metaValues[i];
      const validMetadata =
        meta !== undefined && meta !== null && metadata(meta, `Questionnaire._${key}[${i}]`);
      if (entry !== undefined && entry !== null)
        primitive(
          entry,
          key === 'derivedFrom' ? 'Canonical' : 'Code',
          `Questionnaire.${key}[${i}]`,
        );
      else if (!validMetadata)
        add(
          'primitive',
          'A null primitive array entry needs corresponding metadata.',
          `Questionnaire.${key}[${i}]`,
        );
    }
  }
  const entries: Array<{ item: Record<string, unknown>; path: string; itemPath: ItemPath }> = [];
  const ids = new Map<string, typeof entries>();
  const visit = (node: Record<string, unknown>, path: string, parent: ItemPath): void => {
    array(node, 'item', path, parent.length ? parent : undefined).forEach((candidate, index) => {
      const itemPath = [...parent, index];
      const currentPath = `${path}.item[${index}]`;
      if (!isRecord(candidate)) {
        add('structure', 'An item must be an object.', currentPath, itemPath);
        return;
      }
      const entry = { item: candidate, path: currentPath, itemPath };
      entries.push(entry);
      if (typeof candidate.linkId === 'string' && candidate.linkId.trim())
        ids.set(candidate.linkId, [...(ids.get(candidate.linkId) ?? []), entry]);
      visit(candidate, currentPath, itemPath);
    });
  };
  visit(value, 'Questionnaire', []);
  for (const duplicates of ids.values())
    if (duplicates.length > 1)
      for (const entry of duplicates)
        add(
          'que-2',
          `Duplicate linkId "${String(entry.item.linkId)}". Link IDs must be unique.`,
          `${entry.path}.linkId`,
          entry.itemPath,
        );
  const dependencies = new Map<string, string[]>();
  for (const { item, path, itemPath } of entries) {
    const linkIdMetadata = fieldMetadata(item, 'linkId', path, itemPath);
    const typeMetadata = fieldMetadata(item, 'type', path, itemPath);
    if (!('linkId' in item) && linkIdMetadata) missingValueWarning(`${path}.linkId`, itemPath);
    else primitive(item.linkId, 'String', `${path}.linkId`, itemPath);
    if (!('type' in item) && typeMetadata) missingValueWarning(`${path}.type`, itemPath);
    else if (
      typeof item.type !== 'string' ||
      !(ITEM_TYPES as readonly string[]).includes(item.type)
    )
      add('item-type', 'Choose a valid FHIR R4 item type.', `${path}.type`, itemPath);
    for (const key of [
      'text',
      'prefix',
      'definition',
      'required',
      'repeats',
      'readOnly',
      'enableBehavior',
      'maxLength',
      'answerValueSet',
    ])
      fieldMetadata(item, key, path, itemPath);
    const type = typeof item.type === 'string' ? item.type : '';
    for (const key of ['text', 'prefix'])
      if (key in item) primitive(item[key], 'String', `${path}.${key}`, itemPath);
    if ('definition' in item) primitive(item.definition, 'Uri', `${path}.definition`, itemPath);
    for (const key of ['required', 'repeats', 'readOnly'])
      if (key in item) primitive(item[key], 'Boolean', `${path}.${key}`, itemPath);
    if (
      'enableBehavior' in item &&
      (typeof item.enableBehavior !== 'string' || !['all', 'any'].includes(item.enableBehavior))
    )
      add('binding', 'enableBehavior must be all or any.', `${path}.enableBehavior`, itemPath);
    if (type === 'group' && (!Array.isArray(item.item) || !item.item.length))
      add('que-1', 'A group must contain at least one item.', `${path}.item`, itemPath);
    if (type === 'display') {
      if (Array.isArray(item.item) && item.item.length)
        add('que-1', 'Display items cannot contain child items.', `${path}.item`, itemPath);
      if (Array.isArray(item.code) && item.code.length)
        add('que-3', 'Display items cannot have codes.', `${path}.code`, itemPath);
      if (hasElement(item, 'required') || hasElement(item, 'repeats'))
        add(
          'que-6',
          'Display items cannot specify required or repeats, even when false.',
          path,
          itemPath,
        );
      if (hasElement(item, 'readOnly'))
        add('que-9', 'Display items cannot specify readOnly.', `${path}.readOnly`, itemPath);
    }
    array(item, 'code', path, itemPath).forEach((coding, i) =>
      primitive(coding, 'Coding', `${path}.code[${i}]`, itemPath),
    );
    const options = array(item, 'answerOption', path, itemPath);
    const initials = array(item, 'initial', path, itemPath);
    const conditions = array(item, 'enableWhen', path, itemPath);
    if ('answerValueSet' in item)
      primitive(item.answerValueSet, 'Canonical', `${path}.answerValueSet`, itemPath);
    if (options.length && hasElement(item, 'answerValueSet'))
      add(
        'que-4',
        'Use either answer options or an answer value set.',
        `${path}.answerOption`,
        itemPath,
      );
    if (
      type &&
      !optionTypes.includes(type) &&
      (options.length || hasElement(item, 'answerValueSet'))
    )
      add(
        'que-5',
        'Answer options and value sets are not permitted for this item type.',
        path,
        itemPath,
      );
    if (['group', 'display'].includes(type) && initials.length)
      add(
        'que-8',
        'Groups and display items cannot have initial values.',
        `${path}.initial`,
        itemPath,
      );
    if ('maxLength' in item) {
      primitive(item.maxLength, 'UnsignedInt', `${path}.maxLength`, itemPath);
    }
    if (type && hasElement(item, 'maxLength') && !simpleTypes.includes(type))
      add(
        'que-10',
        'maxLength is not permitted for this item type.',
        `${path}.maxLength`,
        itemPath,
      );
    if (options.length && initials.length)
      add(
        'que-11',
        'Use initialSelected on answer options instead of initial values.',
        `${path}.initial`,
        itemPath,
      );
    if (conditions.length > 1 && !hasElement(item, 'enableBehavior'))
      add(
        'que-12',
        'Choose all or any when more than one enable condition is present.',
        `${path}.enableBehavior`,
        itemPath,
      );
    if (conditions.length > 1 && !('enableBehavior' in item) && isRecord(item._enableBehavior))
      missingValueWarning(`${path}.enableBehavior`, itemPath);
    if (initials.length > 1 && item.repeats !== true)
      add(
        'que-13',
        'Only repeating items can have multiple initial values.',
        `${path}.initial`,
        itemPath,
      );
    for (const [field, answers, allowed] of [
      ['answerOption', options, optionValues],
      ['initial', initials, initialValues],
    ] as const) {
      answers.forEach((answer, index) => {
        const answerPath = `${path}.${field}[${index}]`;
        if (!isRecord(answer)) {
          add('structure', 'An answer must be an object.', answerPath, itemPath);
          return;
        }
        const answerType = choice(answer, 'value', allowed, answerPath, itemPath);
        if (answerType && answerTypes[type] && !answerTypes[type]!.includes(answerType))
          add(
            'answer-type',
            `This ${type} item cannot use a ${answerType} answer.`,
            answerPath,
            itemPath,
          );
        if (field === 'answerOption' && 'initialSelected' in answer)
          primitive(answer.initialSelected, 'Boolean', `${answerPath}.initialSelected`, itemPath);
      });
    }
    if (
      item.repeats !== true &&
      options.filter((option) => isRecord(option) && option.initialSelected === true).length > 1
    )
      add(
        'initial-selection',
        'Only repeating items can have multiple initially selected options.',
        `${path}.answerOption`,
        itemPath,
      );
    conditions.forEach((condition, index) => {
      const conditionPath = `${path}.enableWhen[${index}]`;
      if (!isRecord(condition)) {
        add('structure', 'An enable condition must be an object.', conditionPath, itemPath);
        return;
      }
      const questionMetadata = fieldMetadata(condition, 'question', conditionPath, itemPath);
      const operatorMetadata = fieldMetadata(condition, 'operator', conditionPath, itemPath);
      if (!('question' in condition) && questionMetadata)
        missingValueWarning(`${conditionPath}.question`, itemPath);
      else primitive(condition.question, 'String', `${conditionPath}.question`, itemPath);
      if (!('operator' in condition) && operatorMetadata)
        missingValueWarning(`${conditionPath}.operator`, itemPath);
      else if (typeof condition.operator !== 'string' || !operators.includes(condition.operator))
        add(
          'operator',
          'Choose a valid enableWhen operator.',
          `${conditionPath}.operator`,
          itemPath,
        );
      const answerType = choice(condition, 'answer', conditionValues, conditionPath, itemPath);
      if (condition.operator === 'exists' && answerType !== 'Boolean')
        add('que-7', 'The exists operator requires answerBoolean.', conditionPath, itemPath);
      if (typeof condition.question !== 'string') return;
      const targets = ids.get(condition.question);
      if (!targets)
        add(
          'enable-reference',
          `No item has linkId "${condition.question}".`,
          `${conditionPath}.question`,
          itemPath,
        );
      else if (targets.length === 1) {
        const targetType = typeof targets[0]!.item.type === 'string' ? targets[0]!.item.type : '';
        if (['group', 'display'].includes(targetType))
          add(
            'enable-reference',
            'An enable condition must refer to a question that accepts an answer.',
            `${conditionPath}.question`,
            itemPath,
          );
        if (
          condition.operator !== 'exists' &&
          answerType &&
          answerTypes[targetType] &&
          !answerTypes[targetType]!.includes(answerType)
        )
          add(
            'enable-answer-type',
            `The condition answer must match the referenced ${targetType} question.`,
            conditionPath,
            itemPath,
          );
      }
      if (typeof item.linkId === 'string')
        dependencies.set(item.linkId, [
          ...(dependencies.get(item.linkId) ?? []),
          condition.question,
        ]);
    });
  }
  const completed = new Set<string>();
  const active = new Set<string>();
  // An imported flat questionnaire may have a long dependency chain; do not use
  // the JavaScript call stack to traverse it.
  for (const id of dependencies.keys()) {
    if (completed.has(id)) continue;
    const stack = [{ id, next: 0 }];
    active.add(id);
    while (stack.length) {
      const current = stack[stack.length - 1]!;
      const targets = dependencies.get(current.id) ?? [];
      if (current.next >= targets.length) {
        completed.add(current.id);
        active.delete(current.id);
        stack.pop();
        continue;
      }
      const target = targets[current.next++]!;
      if (active.has(target)) {
        const entry = ids.get(target)?.[0];
        if (entry)
          add(
            'enable-cycle',
            'Enable conditions form a circular dependency.',
            `${entry.path}.enableWhen`,
            entry.itemPath,
          );
      } else if (!completed.has(target)) {
        active.add(target);
        stack.push({ id: target, next: 0 });
      }
    }
  }
  return issues;
}
