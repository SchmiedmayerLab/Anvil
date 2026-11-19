import { findLocalReferences, localReference, replaceLocalReferences, type ValueSet } from '../fhir/valueSets';
import type { EditorDocument, EditorItem, RootData } from './model';
import { walkItems } from './tree';

/** Items whose own data refers to the contained resource `id` (answerValueSet, unitValueSet, …). */
export function itemsReferencing(doc: EditorDocument, id: string): EditorItem[] {
  const ref = localReference(id);
  const out: EditorItem[] = [];
  walkItems(doc.items, (item) => {
    if (findLocalReferences(item.data, '').some((r) => r.ref === ref)) out.push(item);
  });
  return out;
}

/** Point every reference to the contained resource `from` at `to`. Returns how many changed. */
export function renameContainedReferences(doc: EditorDocument, from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const a = localReference(from);
  const b = localReference(to);
  let count = replaceLocalReferences(doc.data, a, b, ['contained']);
  walkItems(doc.items, (item) => void (count += replaceLocalReferences(item.data, a, b)));
  return count;
}

/** `base` made into a valid FHIR id. */
function toFhirId(base: string): string {
  const id = base.replace(/[^A-Za-z0-9\-.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return id || 'value-set';
}

/** An id no contained resource uses yet: `base`, `base-2`, … */
export function uniqueContainedId(root: RootData, base: string): string {
  const taken = new Set((Array.isArray(root.contained) ? root.contained : []).map((r) => (r && typeof r === 'object' ? r.id : undefined)));
  const start = toFhirId(base);
  let id = start;
  for (let n = 2; taken.has(id); n += 1) id = `${start}-${n}`;
  return id;
}

/** Add an empty contained ValueSet and return its id. Mutates `doc`, so call it inside `store.update`. */
export function addValueSet(doc: EditorDocument, base = 'value-set'): string {
  const id = uniqueContainedId(doc.data, base);
  const valueSet: ValueSet = { resourceType: 'ValueSet', id, status: 'active', compose: { include: [{ system: '', concept: [] }] } };
  (doc.data.contained ??= []).push(valueSet);
  return id;
}

/** Remove a contained resource. References to it stay, so validation points them out. */
export function removeContained(doc: EditorDocument, index: number): void {
  if (!Array.isArray(doc.data.contained)) return;
  doc.data.contained.splice(index, 1);
  if (doc.data.contained.length === 0) delete doc.data.contained;
}

