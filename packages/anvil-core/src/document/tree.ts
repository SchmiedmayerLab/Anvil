//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defined } from "../assert";
import { type QuestionnaireEnableWhen } from "../fhir/types";
import { objectsOf } from "../json";
import { copyJsonValue } from "../json/source";
import { type EditorDocument, type EditorItem, newUid } from "./model";

export interface ItemLocation {
  item: EditorItem;
  /** The parent item, or `null` when the item sits at the questionnaire's top level. */
  parent: EditorItem | null;
  /** The sibling list that contains the item. */
  siblings: EditorItem[];
  index: number;
  /** Index path from the root, e.g. `[0, 2]` is `Questionnaire.item[0].item[2]`. */
  path: number[];
  depth: number;
}

/** Where to put an item: inside `parentUid` (or the top level when `null`) at `index`. */
export interface InsertTarget {
  parentUid: string | null;
  index: number;
}

/** Depth-first walk over every item. Return `false` from `visit` to skip an item's children. */
export const walkItems = (
  items: readonly EditorItem[],
  visit: (
    item: EditorItem,
    parent: EditorItem | null,
    path: number[],
  ) => boolean | undefined,
  parent: EditorItem | null = null,
  basePath: number[] = [],
): void => {
  items.forEach((item, i) => {
    const path = [...basePath, i];
    if (visit(item, parent, path) !== false)
      walkItems(item.children, visit, item, path);
  });
};

/** Every item in document order. */
export const flattenItems = (items: readonly EditorItem[]): EditorItem[] => {
  const out: EditorItem[] = [];
  walkItems(items, (item) => {
    out.push(item);
  });
  return out;
};

export const findItem = (
  doc: EditorDocument,
  uid: string,
): ItemLocation | undefined => {
  let found: ItemLocation | undefined;
  const search = (
    items: EditorItem[],
    parent: EditorItem | null,
    base: number[],
  ): boolean => {
    for (const [i, item] of items.entries()) {
      const path = [...base, i];
      if (item.uid === uid) {
        found = {
          item,
          parent,
          siblings: items,
          index: i,
          path,
          depth: base.length,
        };
        return true;
      }
      if (search(item.children, item, path)) return true;
    }
    return false;
  };
  search(doc.items, null, []);
  return found;
};

/** The item at an index path (as reported by validation issues). */
export const itemAtPath = (
  doc: EditorDocument,
  path: readonly number[],
): EditorItem | undefined => {
  let list = doc.items;
  let item: EditorItem | undefined;
  for (const i of path) {
    item = list[i];
    if (!item) return undefined;
    list = item.children;
  }
  return item;
};

export const isDescendant = (ancestor: EditorItem, uid: string): boolean =>
  ancestor.children.some((c) => c.uid === uid || isDescendant(c, uid));

const childList = (
  doc: EditorDocument,
  parentUid: string | null,
): EditorItem[] | undefined => {
  if (parentUid === null) return doc.items;
  return findItem(doc, parentUid)?.item.children;
};

// The functions below mutate the document in place. The store runs them on
// an immer draft, so callers get immutable updates for free.

export const insertItem = (
  doc: EditorDocument,
  item: EditorItem,
  target: InsertTarget,
): void => {
  const list = childList(doc, target.parentUid);
  if (!list) throw new Error(`No item with uid ${target.parentUid}`);
  const index = Math.max(0, Math.min(target.index, list.length));
  list.splice(index, 0, item);
};

export const removeItem = (
  doc: EditorDocument,
  uid: string,
): EditorItem | undefined => {
  const loc = findItem(doc, uid);
  if (!loc) return undefined;
  loc.siblings.splice(loc.index, 1);
  return loc.item;
};

/**
 * Move an item. `target.index` is interpreted against the destination list
 * *before* the item is removed, which is what drag-and-drop hit-testing gives.
 * Moving an item into itself or a descendant is a no-op.
 */
export const moveItem = (
  doc: EditorDocument,
  uid: string,
  target: InsertTarget,
): boolean => {
  const loc = findItem(doc, uid);
  if (!loc) return false;
  if (target.parentUid === uid) return false;
  if (target.parentUid !== null && isDescendant(loc.item, target.parentUid))
    return false;
  const sameList = (loc.parent?.uid ?? null) === target.parentUid;
  let index = target.index;
  if (sameList && index > loc.index) index -= 1;
  if (sameList && index === loc.index) return false;
  loc.siblings.splice(loc.index, 1);
  insertItem(doc, loc.item, { parentUid: target.parentUid, index });
  return true;
};

/** Move an item one position up or down among its siblings. */
export const shiftItem = (
  doc: EditorDocument,
  uid: string,
  delta: -1 | 1,
): boolean => {
  const loc = findItem(doc, uid);
  if (!loc) return false;
  const next = loc.index + delta;
  if (next < 0 || next >= loc.siblings.length) return false;
  const [item] = loc.siblings.splice(loc.index, 1);
  if (!item) return false;
  loc.siblings.splice(next, 0, item);
  return true;
};

/** Why an item cannot be nested in the item above it, or undefined when it can. */
export const whyCannotIndent = (
  doc: EditorDocument,
  uid: string,
): string | undefined => {
  const loc = findItem(doc, uid);
  if (!loc) return "The item no longer exists";
  if (loc.index === 0) return "There is no item above it at this level";
  if (loc.siblings[loc.index - 1]?.data.type === "display")
    return "The item above is a display item, and display items cannot contain other items";
  return undefined;
};

/** Why an item cannot move out of its parent, or undefined when it can. */
export const whyCannotOutdent = (
  doc: EditorDocument,
  uid: string,
): string | undefined => {
  const loc = findItem(doc, uid);
  if (!loc) return "The item no longer exists";
  if (!loc.parent) return "It is already at the top level";
  return undefined;
};

/** Make an item the last child of its previous sibling (see `whyCannotIndent`). */
export const indentItem = (doc: EditorDocument, uid: string): boolean => {
  if (whyCannotIndent(doc, uid)) return false;
  const loc = findItem(doc, uid);
  const newParent = loc?.siblings[loc.index - 1];
  if (!loc || !newParent) return false;
  loc.siblings.splice(loc.index, 1);
  newParent.children.push(loc.item);
  return true;
};

/** Move an item out of its parent, placing it right after the parent. */
export const outdentItem = (doc: EditorDocument, uid: string): boolean => {
  const loc = findItem(doc, uid);
  if (!loc?.parent) return false; // see whyCannotOutdent
  const parentLoc = defined(
    findItem(doc, loc.parent.uid),
    "the location of an item's parent",
  );
  loc.siblings.splice(loc.index, 1);
  parentLoc.siblings.splice(parentLoc.index + 1, 0, loc.item);
  return true;
};

/** Every linkId used in the document. */
export const collectLinkIds = (doc: EditorDocument): Set<string> => {
  const ids = new Set<string>();
  walkItems(doc.items, (item) => {
    if (item.data.linkId) ids.add(item.data.linkId);
  });
  return ids;
};

/** The linkIds that name exactly one item of the document. */
export const uniqueLinkIds = (document: EditorDocument): Set<string> => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  walkItems(document.items, (item) => {
    const { linkId } = item.data;
    // Imported JSON can hold another type, which names no item.
    if (typeof linkId === "string" && linkId)
      (seen.has(linkId) ? repeated : seen).add(linkId);
  });
  return new Set([...seen].filter((linkId) => !repeated.has(linkId)));
};

/** A linkId not yet used in the document: `prefix-1`, `prefix-2`, … */
export const uniqueLinkId = (taken: Set<string>, prefix = "item"): string => {
  let n = 1;
  while (taken.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
};

/** A unique copy name for a duplicated linkId: `foo-copy`, `foo-copy-2`, … */
const copyLinkId = (taken: Set<string>, linkId: string): string => {
  const base = `${linkId}-copy`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
};

/**
 * Deep-copy an item with fresh uids and fresh linkIds. enableWhen conditions
 * inside the copy that pointed at items within the copied subtree are
 * rewired to the copies.
 */
export const cloneItem = (item: EditorItem, taken: Set<string>): EditorItem => {
  const renamed = new Map<string, string>();
  const copy = (src: EditorItem): EditorItem => {
    const data = copyJsonValue(src.data);
    if (data.linkId) {
      const next = copyLinkId(taken, data.linkId);
      taken.add(next);
      renamed.set(data.linkId, next);
      data.linkId = next;
    }
    return { uid: newUid(), data, children: src.children.map(copy) };
  };
  const result = copy(item);
  walkItems([result], (it) => {
    for (const ew of objectsOf<QuestionnaireEnableWhen>(it.data.enableWhen)) {
      const target = renamed.get(ew.question);
      if (target) ew.question = target;
    }
  });
  return result;
};

/** Insert a copy of an item right after it. Returns the copy's uid. */
export const duplicateItem = (
  doc: EditorDocument,
  uid: string,
): string | undefined => {
  const loc = findItem(doc, uid);
  if (!loc) return undefined;
  const copy = cloneItem(loc.item, collectLinkIds(doc));
  loc.siblings.splice(loc.index + 1, 0, copy);
  return copy.uid;
};

/** Point every enableWhen that referenced `from` at `to`. Returns how many changed. */
export const renameLinkIdReferences = (
  doc: EditorDocument,
  from: string,
  to: string,
): number => {
  if (!from || from === to) return 0;
  let count = 0;
  walkItems(doc.items, (item) => {
    for (const ew of objectsOf<QuestionnaireEnableWhen>(item.data.enableWhen)) {
      if (ew.question === from) {
        ew.question = to;
        count += 1;
      }
    }
  });
  return count;
};

/** Items that have an enableWhen pointing at `linkId`. */
export const findDependents = (
  doc: EditorDocument,
  linkId: string,
): EditorItem[] => {
  const out: EditorItem[] = [];
  walkItems(doc.items, (item) => {
    if (
      objectsOf<QuestionnaireEnableWhen>(item.data.enableWhen).some(
        (ew) => ew.question === linkId,
      )
    )
      out.push(item);
  });
  return out;
};
