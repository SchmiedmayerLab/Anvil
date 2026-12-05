//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/** Editing commands shared by the outline, the inspector header and keyboard shortcuts. */
import { itemName } from "../document/diff";
import { type EditorItem, itemFromFhir } from "../document/model";
import {
  collectLinkIds,
  duplicateItem,
  findItem,
  indentItem,
  insertItem,
  outdentItem,
  removeItem,
  shiftItem,
  uniqueLinkId,
  walkItems,
} from "../document/tree";
import type { QuestionnaireItem, QuestionnaireItemType } from "../fhir/types";
import { FOCUS_TEXT_EVENT } from "../plugins/core/generalFields";
import type { ItemTemplate } from "../plugins/types";
import type { EditorStore } from "../store/store";

const PLACEHOLDER = "\u0000new";

const linkIdPrefix = (type: QuestionnaireItemType): string => {
  if (type === "group") return "group";
  if (type === "display") return "display";
  return "question";
};

/** Build an item from a template, giving it (and nested items) unique linkIds. */
export const instantiateTemplate = (
  template: ItemTemplate,
  taken: Set<string>,
): EditorItem => {
  const created: QuestionnaireItem = template.create({ linkId: PLACEHOLDER });
  const item = itemFromFhir(
    JSON.parse(JSON.stringify(created)) as QuestionnaireItem,
  );
  walkItems([item], (it) => {
    if (!it.data.linkId || it.data.linkId === PLACEHOLDER) {
      it.data.linkId = uniqueLinkId(taken, linkIdPrefix(it.data.type));
    }
    taken.add(it.data.linkId);
  });
  return item;
};

/**
 * Add an item from a template next to the selection: inside the selected
 * group (at the end), after any other selected item, or at the end of the
 * questionnaire when nothing is selected. Selects the new item.
 */
export const addItem = (
  store: EditorStore,
  template: ItemTemplate,
  where?: { parentUid: string | null; index?: number },
): string => {
  const { document, selection } = store.getState();
  const item = instantiateTemplate(template, collectLinkIds(document));
  store.update((doc) => {
    if (where) {
      const list =
        where.parentUid === null ?
          doc.items
        : findItem(doc, where.parentUid)?.item.children;
      insertItem(doc, item, {
        parentUid: where.parentUid,
        index: where.index ?? list?.length ?? 0,
      });
      return;
    }
    const loc = selection ? findItem(doc, selection) : undefined;
    if (!loc)
      insertItem(doc, item, { parentUid: null, index: doc.items.length });
    else if (loc.item.data.type === "group")
      insertItem(doc, item, {
        parentUid: loc.item.uid,
        index: loc.item.children.length,
      });
    else
      insertItem(doc, item, {
        parentUid: loc.parent?.uid ?? null,
        index: loc.index + 1,
      });
  });
  store.select(item.uid);
  // Let the inspector mount the new item's fields, then put the cursor in its text.
  requestAnimationFrame(() =>
    window.dispatchEvent(
      new CustomEvent(FOCUS_TEXT_EVENT, { detail: item.uid }),
    ),
  );
  return item.uid;
};

/** Delete an item and select its neighbour (or parent). */
export const deleteItem = (store: EditorStore, uid: string): void => {
  const loc = findItem(store.getState().document, uid);
  if (!loc) return;
  const next =
    loc.siblings[loc.index + 1] ?? loc.siblings[loc.index - 1] ?? loc.parent;
  store.update((doc) => {
    removeItem(doc, uid);
  });
  store.select(next?.uid ?? null);
};

/** The history label for an action on an item, e.g. "Moved “Weight” up". */
const labelFor = (
  store: EditorStore,
  uid: string,
  what: (name: string) => string,
) => what(itemName(findItem(store.getState().document, uid)?.item));

export const duplicate = (store: EditorStore, uid: string): void => {
  let copy: string | undefined;
  store.update(
    (doc) => {
      copy = duplicateItem(doc, uid);
    },
    { label: labelFor(store, uid, (n) => `Duplicated ${n}`) },
  );
  if (copy) store.select(copy);
};

export const moveUp = (store: EditorStore, uid: string) =>
  store.update(
    (doc) => {
      shiftItem(doc, uid, -1);
    },
    {
      label: labelFor(store, uid, (n) => `Moved ${n} up`),
    },
  );
export const moveDown = (store: EditorStore, uid: string) =>
  store.update(
    (doc) => {
      shiftItem(doc, uid, 1);
    },
    {
      label: labelFor(store, uid, (n) => `Moved ${n} down`),
    },
  );
export const indent = (store: EditorStore, uid: string) =>
  store.update(
    (doc) => {
      indentItem(doc, uid);
    },
    {
      label: labelFor(store, uid, (n) => `Nested ${n} in the item above`),
    },
  );
export const outdent = (store: EditorStore, uid: string) =>
  store.update(
    (doc) => {
      outdentItem(doc, uid);
    },
    {
      label: labelFor(store, uid, (n) => `Moved ${n} out of its parent item`),
    },
  );
