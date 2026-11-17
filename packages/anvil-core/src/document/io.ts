import { ELEMENT_ORDER } from '../fhir/constants';
import type { Questionnaire } from '../fhir/types';

export type ImportResult =
  | { ok: true; questionnaires: Questionnaire[]; source: 'Questionnaire' | 'Bundle' }
  | { ok: false; error: string };

/** Line and column (1-based) of a character offset in a string. */
function lineCol(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const lines = before.split('\n');
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

/** Turn a `JSON.parse` error into a message with a line and column, where the engine gives one. */
function describeJsonError(text: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const pos = /position (\d+)/.exec(message);
  if (pos) {
    const { line, column } = lineCol(text, Number(pos[1]));
    return `Invalid JSON at line ${line}, column ${column}: ${message}`;
  }
  return `Invalid JSON: ${message}`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The editor needs `item` to be an array of objects at every level. Anything
 * else cannot be represented without losing data, so it is rejected at import.
 */
function checkItemShape(items: unknown, path: string): string | undefined {
  if (items === undefined) return undefined;
  if (!Array.isArray(items)) return `${path} must be an array`;
  for (let i = 0; i < items.length; i++) {
    const item: unknown = items[i];
    if (!isObject(item)) return `${path}[${i}] must be an object`;
    const nested = checkItemShape(item.item, `${path}[${i}].item`);
    if (nested) return nested;
  }
  return undefined;
}

function checkQuestionnaire(value: unknown, where: string): string | undefined {
  if (!isObject(value)) return `${where} is not a JSON object`;
  if (value.resourceType !== 'Questionnaire') {
    return `${where} has resourceType "${String(value.resourceType)}", expected "Questionnaire"`;
  }
  return checkItemShape(value.item, `${where}.item`);
}

/**
 * Parse JSON text into one or more Questionnaires. Accepts a Questionnaire
 * resource or a Bundle that contains Questionnaire entries. The result is
 * not validated beyond what the editor needs to load it; run
 * `validateQuestionnaire` for that.
 */
export function parseQuestionnaireJson(text: string): ImportResult {
  if (!text.trim()) return { ok: false, error: 'The input is empty.' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: describeJsonError(text, err) };
  }
  if (!isObject(json)) return { ok: false, error: 'Expected a JSON object (a FHIR resource).' };

  if (json.resourceType === 'Bundle') {
    const entries = Array.isArray(json.entry) ? json.entry : [];
    const questionnaires: Questionnaire[] = [];
    for (let i = 0; i < entries.length; i++) {
      const resource: unknown = isObject(entries[i]) ? (entries[i] as Record<string, unknown>).resource : undefined;
      if (isObject(resource) && resource.resourceType === 'Questionnaire') {
        const problem = checkQuestionnaire(resource, `Bundle.entry[${i}].resource`);
        if (problem) return { ok: false, error: problem };
        questionnaires.push(resource as unknown as Questionnaire);
      }
    }
    if (questionnaires.length === 0) {
      return { ok: false, error: 'The Bundle does not contain any Questionnaire resources.' };
    }
    return { ok: true, questionnaires, source: 'Bundle' };
  }

  const problem = checkQuestionnaire(json, 'Questionnaire');
  if (problem) return { ok: false, error: problem };
  return { ok: true, questionnaires: [json as unknown as Questionnaire], source: 'Questionnaire' };
}

type OrderKey = keyof typeof ELEMENT_ORDER;

/** Sort an object's keys by a FHIR element order; `[x]` prefixes match `valueFoo` etc. Unknown keys keep their order at the end. */
function orderKeys(obj: Record<string, unknown>, order: readonly string[]): Record<string, unknown> {
  const rank = (key: string): number => {
    const base = key.startsWith('_') ? key.slice(1) : key;
    let i = order.indexOf(base);
    if (i < 0) {
      i = order.findIndex(
        (o) => (o === 'value' || o === 'answer') && base.startsWith(o) && /[A-Z]/.test(base[o.length] ?? ''),
      );
    }
    // `_foo` (primitive extensions) sorts right after `foo`.
    return i < 0 ? Number.MAX_SAFE_INTEGER : i * 2 + (key.startsWith('_') ? 1 : 0);
  };
  const keys = Object.keys(obj);
  const sorted = keys
    .map((key, position) => ({ key, position, rank: rank(key) }))
    .sort((a, b) => a.rank - b.rank || a.position - b.position);
  const out: Record<string, unknown> = {};
  for (const { key } of sorted) out[key] = obj[key];
  return out;
}

/**
 * Remove properties FHIR JSON does not allow to be empty: `undefined`, `null`,
 * `""`, `[]` and `{}`. Array elements are never removed (that would misalign
 * `_primitive` extension arrays); objects inside arrays are pruned recursively.
 */
export function pruneEmpty<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => pruneEmpty(v)) as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const pruned = pruneEmpty(v);
    if (pruned === undefined || pruned === null || pruned === '') continue;
    if (Array.isArray(pruned) && pruned.length === 0) continue;
    if (isObject(pruned) && Object.keys(pruned).length === 0) continue;
    out[k] = pruned;
  }
  return out as T;
}

function canonicalizeExtensions(list: unknown): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((ext) => {
    if (!isObject(ext)) return ext;
    const ordered = orderKeys(ext, ELEMENT_ORDER.Extension);
    if (ordered.extension) ordered.extension = canonicalizeExtensions(ordered.extension);
    return ordered;
  });
}

function canonicalizeElement(obj: Record<string, unknown>, kind: OrderKey): Record<string, unknown> {
  const out = orderKeys(obj, ELEMENT_ORDER[kind]);
  if (out.extension) out.extension = canonicalizeExtensions(out.extension);
  if (out.modifierExtension) out.modifierExtension = canonicalizeExtensions(out.modifierExtension);
  return out;
}

function canonicalizeItem(item: Record<string, unknown>): Record<string, unknown> {
  const out = canonicalizeElement(item, 'item');
  const mapList = (key: string, kind: OrderKey) => {
    const list = out[key];
    if (Array.isArray(list)) out[key] = list.map((x) => (isObject(x) ? canonicalizeElement(x, kind) : x));
  };
  mapList('enableWhen', 'enableWhen');
  mapList('answerOption', 'answerOption');
  mapList('initial', 'initial');
  if (Array.isArray(out.item)) out.item = out.item.map((x) => (isObject(x) ? canonicalizeItem(x) : x));
  return out;
}

/** Reorder keys into FHIR element order throughout a Questionnaire. Values are untouched. */
export function canonicalizeQuestionnaire(q: Questionnaire): Questionnaire {
  const out = canonicalizeElement(q as unknown as Record<string, unknown>, 'Questionnaire');
  if (Array.isArray(out.item)) out.item = out.item.map((x) => (isObject(x) ? canonicalizeItem(x) : x));
  return out as unknown as Questionnaire;
}

export interface SerializeOptions {
  /** Indentation; `0` gives compact output. Default 2. */
  indent?: number;
  /** Drop empty strings, arrays and objects. Default true. */
  prune?: boolean;
  /** Reorder keys into FHIR element order. Default true. */
  canonicalize?: boolean;
}

/** Prepare a Questionnaire for export: prune empties, order keys. */
export function prepareForExport(q: Questionnaire, options: SerializeOptions = {}): Questionnaire {
  let out = q;
  if (options.prune ?? true) out = pruneEmpty(out);
  if (options.canonicalize ?? true) out = canonicalizeQuestionnaire(out);
  return out;
}

export function serializeQuestionnaire(q: Questionnaire, options: SerializeOptions = {}): string {
  const indent = options.indent ?? 2;
  return `${JSON.stringify(prepareForExport(q, options), null, indent || undefined)}\n`;
}

/** A filesystem-friendly file name for a questionnaire, e.g. `patient-intake.json`. */
export function suggestFileName(q: Questionnaire): string {
  const base = q.name || q.id || q.title || 'questionnaire';
  const slug = base
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'questionnaire'}.json`;
}
