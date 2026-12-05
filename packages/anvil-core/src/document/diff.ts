//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * What changed between two versions of a document, and a short description of
 * it ("Changed text of “How did you sleep?”"). Used for the undo / redo history
 * and to point at the value an undo or redo changed.
 */
import { defined } from "../assert";
import { findLocalReferences } from "../fhir/valueSets";
import { isObject } from "../json";
import type { EditorDocument, EditorItem } from "./model";

export interface ItemChange {
  uid: string;
  /** The item's own elements that differ, e.g. `['text', 'extension']`. */
  elements: string[];
  /** URLs of the extensions that differ, when `extension` changed. */
  extensionUrls: string[];
  /**
   * The most specific places that differ, e.g. `answerOption[2]` for an option
   * that came back, or `answerOption` when one went away.
   */
  paths: string[];
}

export interface DocumentChange {
  /** Questionnaire-level elements that differ (items aside). */
  root: { elements: string[]; extensionUrls: string[]; paths: string[] };
  /** Items only in the later version (not counting items nested in other added items). */
  added: string[];
  /** Items only in the earlier version (not counting items nested in other removed items). */
  removed: string[];
  /** Items that changed parent or position among their siblings. */
  moved: string[];
  /** Items in both versions whose own data differs. */
  changed: ItemChange[];
}

interface Placed {
  item: EditorItem;
  parent: string | null;
}

const placeAll = (doc: EditorDocument): Map<string, Placed> => {
  const out = new Map<string, Placed>();
  const visit = (items: EditorItem[], parent: string | null) => {
    for (const item of items) {
      out.set(item.uid, { item, parent });
      visit(item.children, item.uid);
    }
  };
  visit(doc.items, null);
  return out;
};

const same = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** URLs whose extensions differ between two extension lists. */
const changedExtensionUrls = (a: unknown, b: unknown): string[] => {
  const group = (list: unknown) => {
    const map = new Map<string, unknown[]>();
    for (const ext of Array.isArray(list) ? list : []) {
      const url = isObject(ext) && typeof ext.url === "string" ? ext.url : "";
      map.set(url, [...(map.get(url) ?? []), ext]);
    }
    return map;
  };
  const ga = group(a);
  const gb = group(b);
  return [...new Set([...ga.keys(), ...gb.keys()])].filter(
    (url) => !same(ga.get(url) ?? [], gb.get(url) ?? []),
  );
};

/** Indices of `b` that are not part of a longest common subsequence with `a`. */
const unmatchedIndices = (
  a: readonly string[],
  b: readonly string[],
): number[] => {
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  const at = (i: number, j: number): number => table[i]?.[j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    const row = defined(table[i], "a row of the subsequence table");
    for (let j = m - 1; j >= 0; j--) {
      row[j] =
        a[i] === b[j] ?
          at(i + 1, j + 1) + 1
        : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const kept = new Set<number>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) {
      kept.add(j);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return b.map((_, j) => j).filter((j) => !kept.has(j));
};

/**
 * The most specific paths where `a` and `b` differ. In a list that grew,
 * the new entries; in a list that only shrank, the list itself.
 */
const changedPaths = (
  a: unknown,
  b: unknown,
  path: string,
  out: string[],
): void => {
  if (same(a, b)) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === b.length) {
      a.forEach((x, i) => changedPaths(x, b[i], `${path}[${i}]`, out));
      return;
    }
    const added = unmatchedIndices(
      a.map((x) => JSON.stringify(x)),
      b.map((x) => JSON.stringify(x)),
    );
    if (added.length > 0) for (const i of added) out.push(`${path}[${i}]`);
    else out.push(path);
    return;
  }
  if (isObject(a) && isObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      changedPaths(a[k], b[k], path ? `${path}.${k}` : k, out);
    return;
  }
  out.push(path);
};

const diffElements = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): { elements: string[]; extensionUrls: string[]; paths: string[] } => {
  if (a === b) return { elements: [], extensionUrls: [], paths: [] };
  const elements = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (k) => !same(a[k], b[k]),
  );
  const extensionUrls =
    elements.includes("extension") ?
      changedExtensionUrls(a.extension, b.extension)
    : [];
  const paths: string[] = [];
  for (const element of elements)
    changedPaths(a[element], b[element], element, paths);
  return { elements, extensionUrls, paths };
};

/** Positions in `a` that are not part of a longest common subsequence with `b`. */
const outOfOrder = (a: string[], b: string[]): string[] => {
  const unmatched = new Set(unmatchedIndices(a, b));
  return b.filter((_, j) => unmatched.has(j));
};

export const diffDocuments = (
  before: EditorDocument,
  after: EditorDocument,
): DocumentChange => {
  const a = placeAll(before);
  const b = placeAll(after);
  // Items only in `places`, not counting those nested in other items only in `places`.
  const onlyIn = (
    places: Map<string, Placed>,
    other: Map<string, Placed>,
  ): string[] =>
    [...places]
      .filter(
        ([uid, { parent }]) =>
          !other.has(uid) && (parent === null || other.has(parent)),
      )
      .map(([uid]) => uid);
  const added = onlyIn(b, a);
  const removed = onlyIn(a, b);

  const moved = new Set<string>();
  for (const [uid, placed] of b) {
    const old = a.get(uid);
    if (old && old.parent !== placed.parent) moved.add(uid);
  }
  // Within each parent, items whose order among the items in both versions changed.
  const childrenOf = (
    doc: EditorDocument,
    places: Map<string, Placed>,
    parent: string | null,
  ) =>
    parent === null ? doc.items : (places.get(parent)?.item.children ?? []);
  for (const parent of [null, ...b.keys()]) {
    if (parent !== null && !a.has(parent)) continue;
    const common = (list: EditorItem[], other: Map<string, Placed>) =>
      list
        .map((i) => i.uid)
        .filter((uid) => other.get(uid)?.parent === parent && !moved.has(uid));
    const before_ = common(childrenOf(before, a, parent), b);
    const after_ = common(childrenOf(after, b, parent), a);
    if (before_.join() !== after_.join())
      for (const uid of outOfOrder(before_, after_)) moved.add(uid);
  }

  const changed: ItemChange[] = [];
  for (const [uid, placed] of b) {
    const old = a.get(uid);
    if (!old || old.item.data === placed.item.data) continue;
    const diff = diffElements(old.item.data, placed.item.data);
    if (diff.elements.length > 0) changed.push({ uid, ...diff });
  }

  return {
    root: diffElements(before.root, after.root),
    added,
    removed,
    moved: [...moved],
    changed,
  };
};

const ITEM_ELEMENT_LABELS: Record<string, string> = {
  linkId: "link ID",
  text: "text",
  prefix: "prefix",
  type: "type",
  required: "required flag",
  repeats: "repeats flag",
  readOnly: "read-only flag",
  maxLength: "maximum length",
  code: "codes",
  definition: "definition",
  answerOption: "answer options",
  answerValueSet: "answer value set",
  initial: "initial value",
  enableWhen: "conditions",
  enableBehavior: "condition logic",
  extension: "extensions",
  modifierExtension: "modifier extensions",
};

const ROOT_ELEMENT_LABELS: Record<string, string> = {
  id: "id",
  url: "URL",
  version: "version",
  name: "name",
  title: "title",
  status: "status",
  experimental: "experimental flag",
  subjectType: "subject type",
  date: "date",
  publisher: "publisher",
  description: "description",
  purpose: "purpose",
  copyright: "copyright",
  approvalDate: "approval date",
  lastReviewDate: "last review date",
  language: "language",
  code: "codes",
  contained: "value sets",
  extension: "extensions",
  modifierExtension: "modifier extensions",
};

const lowerFirst = (s: string) =>
  /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How an item is named in descriptions: its text in quotes, else its linkId. */
export const itemName = (item: EditorItem | undefined): string => {
  if (!item) return "an item";
  const text =
    typeof item.data.text === "string" ?
      item.data.text.trim().replace(/\s+/g, " ")
    : "";
  const name = text || item.data.linkId;
  if (!name) return "an item";
  const short = name.length > 32 ? name.slice(0, 31).trimEnd() + "…" : name;
  return `“${short}”`;
};

export interface DescribeOptions {
  /** A readable name for an extension URL, e.g. from the plugin registry. */
  extensionLabel?: (url: string) => string | undefined;
}

const fieldList = (
  elements: string[],
  urls: string[],
  labels: Record<string, string>,
  options: DescribeOptions,
): string => {
  const names = [
    ...new Set(
      elements.flatMap((element) =>
        element === "extension" && urls.length > 0 ?
          urls.map((u) =>
            lowerFirst(options.extensionLabel?.(u) ?? "an extension"),
          )
        : [labels[element] ?? element],
      ),
    ),
  ];
  // "text" or "text and prefix"
  if (names.length === 1 || names.length === 2) return names.join(" and ");
  return `${names.length} fields`;
};

/** A short, past-tense description of the change from `before` to `after`. */
export const describeChange = (
  before: EditorDocument,
  after: EditorDocument,
  options: DescribeOptions = {},
): string => {
  const change = diffDocuments(before, after);
  const a = placeAll(before);
  const b = placeAll(after);
  const parts: string[] = [];
  const count = (n: number, one: string) => (n === 1 ? one : `${n} items`);

  const items = (
    verb: string,
    uids: string[],
    places: Map<string, Placed>,
  ): void => {
    const [first] = uids;
    if (first === undefined) return;
    parts.push(
      `${verb} ${count(uids.length, itemName(places.get(first)?.item))}`,
    );
  };

  items("added", change.added, b);
  items("deleted", change.removed, a);
  items("moved", change.moved, b);
  if (change.changed.length > 0) {
    // A rename also updates the conditions that refer to the item; those are not the point.
    const main = change.changed.filter((c) =>
      c.elements.some((element) => element !== "enableWhen"),
    );
    const list = main.length > 0 ? main : change.changed;
    const [c] = list;
    if (list.length === 1 && c) {
      parts.push(
        `changed ${fieldList(c.elements, c.extensionUrls, ITEM_ELEMENT_LABELS, options)} of ${itemName(b.get(c.uid)?.item)}`,
      );
    } else parts.push(`changed ${list.length} items`);
  }
  if (change.root.elements.length > 0) {
    // Edits inside one value set name it: "changed value set #frequency".
    const indices = new Set(
      change.root.paths.map((p) => /^contained\[(\d+)\]/.exec(p)?.[1]),
    );
    const index = indices.size === 1 ? [...indices][0] : undefined;
    const resource =
      index === undefined ? undefined : (
        (after.root.contained?.[Number(index)] ??
        before.root.contained?.[Number(index)])
      );
    if (
      change.root.elements.length === 1 &&
      resource?.resourceType === "ValueSet" &&
      typeof resource.id === "string"
    ) {
      parts.push(`changed value set #${resource.id}`);
    } else {
      parts.push(
        `changed ${fieldList(change.root.elements, change.root.extensionUrls, ROOT_ELEMENT_LABELS, options)} of the questionnaire`,
      );
    }
  }
  return parts.length > 0 ? upperFirst(parts.join(", ")) : "No visible change";
};

/** Where to point after a change: the item to select, its changed elements, and outline rows to highlight. */
export interface ChangeFocus {
  /** Item to select (`null`: the questionnaire itself); undefined keeps the selection. */
  select?: string | null;
  elements: string[];
  extensionUrls: string[];
  /**
   * The most specific changed places, scoped: `<uid>/answerOption[2]` for an
   * item's data, `root/contained[0].compose.include[0].concept[1]` for the
   * questionnaire's. Views mark matching elements with `data-flash-path`.
   */
  paths: string[];
  /** Outline rows that changed. */
  rows: string[];
}

/**
 * What to show the user after the document went from `from` to `to` (e.g. by an
 * undo). `selected` is the current selection: it stays when it is one of the
 * changed items (when two neighbours swap, either one could be "the moved one").
 */
export const focusOfChange = (
  from: EditorDocument,
  to: EditorDocument,
  selected?: string | null,
): ChangeFocus => {
  const change = diffDocuments(from, to);
  const placedTo = placeAll(to);
  const placedFrom = placeAll(from);
  const main = change.changed.filter((c) =>
    c.elements.some((element) => element !== "enableWhen"),
  );
  const rows = [
    ...new Set([
      ...change.changed.map((c) => c.uid),
      ...change.added,
      ...change.moved,
    ]),
  ].filter((uid) => placedTo.has(uid));
  const rootPaths = change.root.paths.map((p) => `root/${p}`);
  const forItem = (c: ItemChange): ChangeFocus => ({
    select: c.uid,
    elements: c.elements,
    extensionUrls: c.extensionUrls,
    paths: [...c.paths.map((p) => `${c.uid}/${p}`), ...rootPaths],
    rows,
  });
  const none = { elements: [], extensionUrls: [], paths: rootPaths, rows };

  // Stay on the selected item when it changed, unless its only change was a follow-up
  // (conditions renamed along with another item's linkId) and the real change is elsewhere.
  const ownChange = (): ItemChange | undefined => {
    if (!selected) return undefined;
    const mainChange = main.find((c) => c.uid === selected);
    if (mainChange || main.length > 0) return mainChange;
    return change.changed.find((c) => c.uid === selected);
  };
  const own = ownChange();
  if (own) return forItem(own);
  if (selected && main.length === 0 && rows.includes(selected))
    return { ...none, select: selected };
  const first = main[0] ?? change.changed[0];
  if (first) return forItem(first);
  const shown = change.added[0] ?? change.moved[0];
  if (shown) return { ...none, select: shown };
  if (change.root.elements.length > 0) {
    // A value set edited from a question's own inspector: stay on that question.
    if (
      selected &&
      showsChangedContained(change.root.paths, placedTo.get(selected)?.item, to)
    )
      return { ...none, select: selected };
    return {
      ...none,
      select: null,
      elements: change.root.elements,
      extensionUrls: change.root.extensionUrls,
    };
  }
  // Only removals: point at what contained the removed item.
  const parent = change.removed
    .map((uid) => placedFrom.get(uid)?.parent)
    .find((p) => p !== undefined);
  if (parent && placedTo.has(parent))
    return { ...none, select: parent, rows: [parent] };
  return none;
};

/** Whether every root change is inside contained resources that `item` refers to (`#id`). */
const showsChangedContained = (
  paths: string[],
  item: EditorItem | undefined,
  doc: EditorDocument,
): boolean => {
  if (!item || paths.length === 0) return false;
  const contained = Array.isArray(doc.root.contained) ? doc.root.contained : [];
  const referenced = new Set(
    findLocalReferences(item.data, "")
      .map((r) =>
        contained.findIndex((c) => isObject(c) && `#${String(c.id)}` === r.ref),
      )
      .filter((i) => i >= 0),
  );
  return paths.every((p) => {
    const m = /^contained\[(\d+)\]/.exec(p);
    return m !== null && referenced.has(Number(m[1]));
  });
};
