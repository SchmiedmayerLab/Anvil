/**
 * ValueSets contained in a Questionnaire: answer lists defined once inside the
 * questionnaire and referenced from items as `#id` (answerValueSet, or
 * extensions such as questionnaire-unitValueSet).
 */
import type { Coding } from './types';

export interface ValueSetConcept {
  code?: string;
  display?: string;
  [key: string]: unknown;
}

export interface ValueSetInclude {
  system?: string;
  version?: string;
  concept?: ValueSetConcept[];
  filter?: unknown[];
  valueSet?: string[];
  [key: string]: unknown;
}

export interface ValueSetExpansionEntry {
  system?: string;
  code?: string;
  display?: string;
  contains?: ValueSetExpansionEntry[];
  [key: string]: unknown;
}

export interface ValueSet {
  resourceType: 'ValueSet';
  id?: string;
  url?: string;
  name?: string;
  title?: string;
  status?: string;
  description?: string;
  compose?: { include?: ValueSetInclude[]; exclude?: ValueSetInclude[]; [key: string]: unknown };
  expansion?: { contains?: ValueSetExpansionEntry[]; [key: string]: unknown };
  [key: string]: unknown;
}

export const VALUE_SET_STATUSES = ['draft', 'active', 'retired', 'unknown'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object entries of a list that may hold anything. */
export function objectsOf<T>(list: unknown): T[] {
  return Array.isArray(list) ? list.filter((x): x is T => isObject(x)) : [];
}

export function isValueSet(resource: unknown): resource is ValueSet {
  return isObject(resource) && resource.resourceType === 'ValueSet';
}

/** `#id`: a reference to a resource contained in the same questionnaire. */
export function isLocalReference(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length > 1 && ref.startsWith('#');
}

export function localReference(id: string): string {
  return `#${id}`;
}

/** The contained ValueSets, with their index in `contained`. */
export function containedValueSets(root: { contained?: unknown }): Array<{ index: number; valueSet: ValueSet }> {
  const list = Array.isArray(root.contained) ? root.contained : [];
  return list.flatMap((r, index) => (isValueSet(r) ? [{ index, valueSet: r }] : []));
}

/** The contained resource a `#id` reference points at. */
export function resolveContained(root: { contained?: unknown }, ref: unknown): { index: number; resource: Record<string, unknown> } | undefined {
  if (!isLocalReference(ref) || !Array.isArray(root.contained)) return undefined;
  const id = ref.slice(1);
  const index = root.contained.findIndex((r) => isObject(r) && r.id === id);
  return index < 0 ? undefined : { index, resource: root.contained[index] as Record<string, unknown> };
}

/** The contained ValueSet a `#id` reference points at, if it is one. */
export function resolveValueSet(root: { contained?: unknown }, ref: unknown): ValueSet | undefined {
  const found = resolveContained(root, ref);
  return found && isValueSet(found.resource) ? found.resource : undefined;
}

/**
 * The codes a value set offers: its `compose.include` concepts (each with its
 * include's system), or, when it lists none, its `expansion`.
 */
export function valueSetCodings(vs: ValueSet): Coding[] {
  const out: Coding[] = [];
  for (const include of objectsOf<ValueSetInclude>(vs.compose?.include)) {
    for (const concept of objectsOf<ValueSetConcept>(include.concept)) {
      if (typeof concept.code !== 'string' || !concept.code) continue;
      out.push({
        ...(typeof include.system === 'string' && include.system ? { system: include.system } : {}),
        code: concept.code,
        ...(typeof concept.display === 'string' && concept.display ? { display: concept.display } : {}),
      });
    }
  }
  if (out.length > 0) return out;
  const visit = (entries: unknown) => {
    for (const e of objectsOf<ValueSetExpansionEntry>(entries)) {
      if (typeof e.code === 'string' && e.code) {
        out.push({
          ...(typeof e.system === 'string' && e.system ? { system: e.system } : {}),
          code: e.code,
          ...(typeof e.display === 'string' && e.display ? { display: e.display } : {}),
        });
      }
      visit(e.contains);
    }
  };
  visit(isObject(vs.expansion) ? vs.expansion.contains : undefined);
  return out;
}

/** A name for a value set in pickers: its title, else its id. */
export function valueSetLabel(vs: ValueSet): string {
  return (typeof vs.title === 'string' && vs.title) || (typeof vs.name === 'string' && vs.name) || vs.id || 'Untitled value set';
}

/**
 * Keys whose string values can be a reference to a contained resource: an item's
 * answerValueSet, canonical extension values (e.g. questionnaire-unitValueSet) and
 * `Reference.reference`. Free text such as a prefix "#1" is never a reference.
 */
export const LOCAL_REFERENCE_KEYS: ReadonlySet<string> = new Set(['answerValueSet', 'valueCanonical', 'reference']);

/** Every `#id` reference in `value` (see LOCAL_REFERENCE_KEYS), skipping the given top-level keys. */
export function findLocalReferences(value: unknown, path: string, skip: readonly string[] = []): Array<{ ref: string; path: string }> {
  const out: Array<{ ref: string; path: string }> = [];
  const visit = (v: unknown, p: string, top: boolean) => {
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, `${p}[${i}]`, false));
    else if (isObject(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (top && skip.includes(k)) continue;
        if (LOCAL_REFERENCE_KEYS.has(k) && isLocalReference(x)) out.push({ ref: x, path: `${p}.${k}` });
        else visit(x, `${p}.${k}`, false);
      }
    }
  };
  visit(value, path, true);
  return out;
}

/** Replace every `from` reference (see LOCAL_REFERENCE_KEYS) in `value` with `to`, in place. Returns how many changed. */
export function replaceLocalReferences(value: unknown, from: string, to: string, skip: readonly string[] = []): number {
  let count = 0;
  const visit = (v: unknown, top: boolean) => {
    if (Array.isArray(v)) v.forEach((x) => visit(x, false));
    else if (isObject(v)) {
      for (const k of Object.keys(v)) {
        if (top && skip.includes(k)) continue;
        if (LOCAL_REFERENCE_KEYS.has(k) && v[k] === from) {
          v[k] = to;
          count += 1;
        } else visit(v[k], false);
      }
    }
  };
  visit(value, true);
  return count;
}
