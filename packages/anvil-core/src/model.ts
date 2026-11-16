import type { Questionnaire, QuestionnaireItem } from 'fhir/r4';

export type {
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireItemAnswerOption,
  QuestionnaireItemEnableWhen,
  QuestionnaireItemInitial,
  Extension,
  Coding,
  CodeableConcept,
} from 'fhir/r4';

export type ItemPath = number[];
export const ITEM_TYPES = [
  'group',
  'display',
  'boolean',
  'decimal',
  'integer',
  'date',
  'dateTime',
  'time',
  'string',
  'text',
  'url',
  'choice',
  'open-choice',
  'attachment',
  'reference',
  'quantity',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export function createQuestionnaire(): Questionnaire {
  return { resourceType: 'Questionnaire', status: 'draft', title: 'Untitled questionnaire' };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Import is lossless. Semantic errors remain editable; unsafe editor shapes are rejected. */
export function parseQuestionnaire(json: string): Questionnaire {
  if (json.length > 10 * 1024 * 1024)
    throw new Error('The questionnaire exceeds the 10 MB import limit.');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('Invalid JSON. Check commas, quotation marks, and brackets.');
  }
  if (!isRecord(value) || value.resourceType !== 'Questionnaire') {
    throw new Error('Expected a FHIR R4 resource with resourceType "Questionnaire".');
  }
  let nodes = 0;
  const inspect = (node: unknown, path: string, depth: number): void => {
    if (++nodes > 100_000 || depth > 100)
      throw new Error('This document is too large or deeply nested to edit safely.');
    if (Array.isArray(node)) {
      node.forEach((entry, i) => inspect(entry, `${path}[${i}]`, depth + 1));
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
        throw new Error(`Unsupported property at ${path}.${key}.`);
      }
      inspect(child, `${path}.${key}`, depth + 1);
    }
  };
  inspect(value, 'Questionnaire', 0);
  const strings = (node: Record<string, unknown>, keys: string[], path: string): void => {
    for (const key of keys) {
      if (key in node && typeof node[key] !== 'string')
        throw new Error(`${path}.${key} must be a string.`);
    }
  };
  const objects = (node: Record<string, unknown>, keys: string[], path: string): void => {
    for (const key of keys) {
      if (key in node && (!Array.isArray(node[key]) || !(node[key] as unknown[]).every(isRecord))) {
        throw new Error(`${path}.${key} must be an array of objects.`);
      }
    }
  };
  const typedValue = (value: unknown, kind: string, path: string): void => {
    if (
      [
        'String',
        'Uri',
        'Url',
        'Canonical',
        'Code',
        'Id',
        'Markdown',
        'Base64Binary',
        'Date',
        'DateTime',
        'Instant',
        'Time',
        'Oid',
        'Uuid',
      ].includes(kind)
    ) {
      if (typeof value !== 'string') throw new Error(`${path} must be a string.`);
    } else if (['Integer', 'Decimal', 'PositiveInt', 'UnsignedInt'].includes(kind)) {
      if (typeof value !== 'number') throw new Error(`${path} must be a number.`);
    } else if (kind === 'Boolean') {
      if (typeof value !== 'boolean') throw new Error(`${path} must be a boolean.`);
    } else if (
      ['Coding', 'CodeableConcept', 'Quantity', 'Reference', 'Attachment', 'Expression'].includes(
        kind,
      )
    ) {
      if (!isRecord(value)) throw new Error(`${path} must be an object.`);
      if (kind === 'Coding') strings(value, ['system', 'version', 'code', 'display'], path);
      if (kind === 'Quantity') {
        strings(value, ['unit', 'system', 'code', 'comparator'], path);
        if ('value' in value && typeof value.value !== 'number')
          throw new Error(`${path}.value must be a number.`);
      }
      if (kind === 'Reference') strings(value, ['reference', 'type', 'display'], path);
      if (kind === 'Attachment')
        strings(
          value,
          ['contentType', 'language', 'data', 'url', 'hash', 'title', 'creation'],
          path,
        );
      if (kind === 'Expression')
        strings(value, ['description', 'name', 'language', 'expression', 'reference'], path);
      if (kind === 'CodeableConcept') {
        strings(value, ['text'], path);
        objects(value, ['coding'], path);
        (value.coding as Record<string, unknown>[] | undefined)?.forEach((coding, i) =>
          typedValue(coding, 'Coding', `${path}.coding[${i}]`),
        );
      }
    }
  };
  const choices = (
    node: Record<string, unknown>,
    prefix: 'value' | 'answer',
    path: string,
  ): void => {
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith(prefix) && /^[A-Z]/.test(key.slice(prefix.length)))
        typedValue(value, key.slice(prefix.length), `${path}.${key}`);
    }
  };
  const extensions = (node: Record<string, unknown>, path: string): void => {
    objects(node, ['extension', 'modifierExtension'], path);
    for (const key of ['extension', 'modifierExtension']) {
      (node[key] as Record<string, unknown>[] | undefined)?.forEach((extension, i) => {
        strings(extension, ['url'], `${path}.${key}[${i}]`);
        choices(extension, 'value', `${path}.${key}[${i}]`);
        extensions(extension, `${path}.${key}[${i}]`);
      });
    }
  };
  strings(
    value,
    [
      'id',
      'url',
      'version',
      'name',
      'title',
      'status',
      'description',
      'publisher',
      'date',
      'language',
    ],
    'Questionnaire',
  );
  if ('experimental' in value && typeof value.experimental !== 'boolean')
    throw new Error('Questionnaire.experimental must be a boolean.');
  extensions(value, 'Questionnaire');
  const items = (node: Record<string, unknown>, path: string): void => {
    objects(node, ['item'], path);
    (node.item as Record<string, unknown>[] | undefined)?.forEach((item, i) => {
      const itemPath = `${path}.item[${i}]`;
      strings(
        item,
        ['linkId', 'type', 'text', 'prefix', 'definition', 'answerValueSet', 'enableBehavior'],
        itemPath,
      );
      objects(item, ['enableWhen', 'answerOption', 'initial', 'code'], itemPath);
      for (const key of ['required', 'repeats', 'readOnly']) {
        if (key in item && typeof item[key] !== 'boolean')
          throw new Error(`${itemPath}.${key} must be a boolean.`);
      }
      if ('maxLength' in item && typeof item.maxLength !== 'number')
        throw new Error(`${itemPath}.maxLength must be a number.`);
      for (const [index, condition] of (
        (item.enableWhen as Record<string, unknown>[] | undefined) ?? []
      ).entries()) {
        strings(condition, ['question', 'operator'], `${itemPath}.enableWhen[${index}]`);
        choices(condition, 'answer', `${itemPath}.enableWhen[${index}]`);
      }
      for (const key of ['answerOption', 'initial']) {
        for (const [index, answer] of (
          (item[key] as Record<string, unknown>[] | undefined) ?? []
        ).entries()) {
          choices(answer, 'value', `${itemPath}.${key}[${index}]`);
          if ('initialSelected' in answer && typeof answer.initialSelected !== 'boolean')
            throw new Error(`${itemPath}.${key}[${index}].initialSelected must be a boolean.`);
        }
      }
      extensions(item, itemPath);
      items(item, itemPath);
    });
  };
  items(value, 'Questionnaire');
  return value as unknown as Questionnaire;
}

export function serializeQuestionnaire(questionnaire: Questionnaire): string {
  return JSON.stringify(questionnaire, null, 2) + '\n';
}

export function getItem(
  questionnaire: Questionnaire,
  path: ItemPath,
): QuestionnaireItem | undefined {
  let items = questionnaire.item;
  let item: QuestionnaireItem | undefined;
  for (const index of path) {
    if (!Number.isInteger(index) || index < 0) return undefined;
    item = items?.[index];
    if (!item) return undefined;
    items = item.item;
  }
  return item;
}

export function flattenItems(
  questionnaire: Questionnaire,
): Array<{ item: QuestionnaireItem; path: ItemPath; depth: number }> {
  const result: Array<{ item: QuestionnaireItem; path: ItemPath; depth: number }> = [];
  const visit = (items: QuestionnaireItem[], parent: ItemPath) => {
    items.forEach((item, index) => {
      const path = [...parent, index];
      result.push({ item, path, depth: parent.length });
      if (item.item) visit(item.item, path);
    });
  };
  visit(questionnaire.item ?? [], []);
  return result;
}

function editSiblings(
  questionnaire: Questionnaire,
  parent: ItemPath,
  edit: (items: QuestionnaireItem[]) => QuestionnaireItem[],
): Questionnaire {
  const descend = (
    node: Questionnaire | QuestionnaireItem,
    depth: number,
  ): Questionnaire | QuestionnaireItem => {
    if (depth === parent.length) {
      const item = edit(node.item ?? []);
      const result: Questionnaire | QuestionnaireItem = { ...node, item };
      if (!item.length) delete result.item;
      return result;
    }
    const index = parent[depth];
    if (index === undefined || !node.item?.[index]) return node;
    return {
      ...node,
      item: node.item.map((child, i) =>
        i === index ? (descend(child, depth + 1) as QuestionnaireItem) : child,
      ),
    };
  };
  return descend(questionnaire, 0) as Questionnaire;
}

export function updateItem(
  questionnaire: Questionnaire,
  path: ItemPath,
  update: Partial<QuestionnaireItem>,
): Questionnaire {
  if (!getItem(questionnaire, path)) return questionnaire;
  return editSiblings(questionnaire, path.slice(0, -1), (items) =>
    items.map((item, index) => {
      if (index !== path.at(-1)) return item;
      const next = { ...item, ...update };
      for (const key of Object.keys(update) as Array<keyof QuestionnaireItem>) {
        if (update[key] === undefined) delete next[key];
      }
      return next;
    }),
  );
}

export function insertItem(
  questionnaire: Questionnaire,
  item: QuestionnaireItem,
  parentPath: ItemPath = [],
  index?: number,
): Questionnaire {
  if (parentPath.length && !getItem(questionnaire, parentPath)) return questionnaire;
  return editSiblings(questionnaire, parentPath, (items) => {
    const next = [...items];
    next.splice(
      index === undefined ? next.length : Math.max(0, Math.min(index, next.length)),
      0,
      item,
    );
    return next;
  });
}

export function removeItem(questionnaire: Questionnaire, path: ItemPath): Questionnaire {
  if (!getItem(questionnaire, path)) return questionnaire;
  return editSiblings(questionnaire, path.slice(0, -1), (items) =>
    items.filter((_, i) => i !== path.at(-1)),
  );
}

export function moveItem(
  questionnaire: Questionnaire,
  path: ItemPath,
  direction: -1 | 1,
): Questionnaire {
  const index = path.at(-1);
  if (index === undefined || !getItem(questionnaire, path)) return questionnaire;
  return editSiblings(questionnaire, path.slice(0, -1), (items) => {
    const target = index + direction;
    if (target < 0 || target >= items.length) return items;
    const next = [...items];
    [next[index], next[target]] = [next[target]!, next[index]!];
    return next;
  });
}

/**
 * Move an existing subtree without changing its IDs, metadata, or references.
 * Destination coordinates describe the document before removal: index 0 inserts
 * before the first child, the child count inserts after the last, and an omitted
 * index appends. Invalid destinations and moves that leave the order unchanged
 * return undefined. The returned path identifies the moved item in the result.
 */
export function relocateItem(
  questionnaire: Questionnaire,
  sourcePath: ItemPath,
  destinationParent: ItemPath = [],
  destinationIndex?: number,
): { questionnaire: Questionnaire; path: ItemPath } | undefined {
  const validPath = (path: ItemPath) =>
    path.every((index) => Number.isInteger(index) && index >= 0);
  if (!sourcePath.length || !validPath(sourcePath) || !validPath(destinationParent))
    return undefined;
  const source = getItem(questionnaire, sourcePath);
  if (!source) return undefined;
  // A subtree cannot become a child of itself or any of its descendants.
  if (sourcePath.every((index, depth) => destinationParent[depth] === index)) return undefined;

  const parent = destinationParent.length
    ? getItem(questionnaire, destinationParent)
    : questionnaire;
  if (!parent || ('type' in parent && parent.type === 'display')) return undefined;
  const childCount = parent.item?.length ?? 0;
  let index = destinationIndex ?? childCount;
  if (!Number.isInteger(index) || index < 0 || index > childCount) return undefined;

  const sourceParent = sourcePath.slice(0, -1);
  const sourceIndex = sourcePath[sourcePath.length - 1]!;
  const sameParent =
    sourceParent.length === destinationParent.length &&
    sourceParent.every((part, depth) => destinationParent[depth] === part);
  if (sameParent) {
    if (index > sourceIndex) index--;
    if (index === sourceIndex) return undefined;
  }

  const parentAfterRemoval = [...destinationParent];
  // Removing a preceding sibling shifts the path to the destination's branch.
  // An ancestor destination is unaffected because its own position is unchanged.
  if (
    destinationParent.length > sourceParent.length &&
    sourceParent.every((part, depth) => destinationParent[depth] === part) &&
    destinationParent[sourceParent.length]! > sourceIndex
  ) {
    parentAfterRemoval[sourceParent.length]!--;
  }
  const removed = removeItem(questionnaire, sourcePath);
  return {
    questionnaire: insertItem(removed, source, parentAfterRemoval, index),
    path: [...parentAfterRemoval, index],
  };
}

function uniqueLinkId(ids: Set<string>, prefix = 'question'): string {
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index++;
  const linkId = `${prefix}-${index}`;
  ids.add(linkId);
  return linkId;
}

export function createItem(questionnaire: Questionnaire, type: ItemType): QuestionnaireItem {
  const ids = new Set(flattenItems(questionnaire).map(({ item }) => item.linkId));
  return {
    linkId: uniqueLinkId(ids, type === 'group' ? 'section' : 'question'),
    type,
    text: type === 'group' ? 'New section' : type === 'display' ? 'Instructions' : 'New question',
  };
}

export function duplicateItem(questionnaire: Questionnaire, path: ItemPath): Questionnaire {
  const source = getItem(questionnaire, path);
  if (!source) return questionnaire;
  const copy: QuestionnaireItem = structuredClone(source);
  const ids = new Set(flattenItems(questionnaire).map(({ item }) => item.linkId));
  const copiedItems = flattenItems({ ...createQuestionnaire(), item: [copy] }).map(
    ({ item }) => item,
  );
  const counts = new Map<string, number>();
  copiedItems.forEach((item) => counts.set(item.linkId, (counts.get(item.linkId) ?? 0) + 1));
  const remap = new Map<string, string>();
  copiedItems.forEach((item) => {
    const previous = item.linkId;
    item.linkId = uniqueLinkId(ids, `${previous || 'question'}-copy`);
    if (counts.get(previous) === 1) remap.set(previous, item.linkId);
  });
  copiedItems.forEach((item) =>
    item.enableWhen?.forEach((condition) => {
      condition.question = remap.get(condition.question) ?? condition.question;
    }),
  );
  return insertItem(questionnaire, copy, path.slice(0, -1), path.at(-1)! + 1);
}

export function renameLinkId(
  questionnaire: Questionnaire,
  path: ItemPath,
  newId: string,
): Questionnaire {
  const source = getItem(questionnaire, path);
  if (!source || source.linkId === newId) return questionnaire;
  const oldId = source.linkId;
  const entries = flattenItems(questionnaire);
  let result = updateItem(questionnaire, path, { linkId: newId });
  if (!oldId || entries.filter(({ item }) => item.linkId === oldId).length !== 1) return result;
  for (const entry of entries) {
    if (entry.item.enableWhen?.some((condition) => condition.question === oldId)) {
      result = updateItem(result, entry.path, {
        enableWhen: entry.item.enableWhen.map((condition) =>
          condition.question === oldId ? { ...condition, question: newId } : condition,
        ),
      });
    }
  }
  return result;
}
