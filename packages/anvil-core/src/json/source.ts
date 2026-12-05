//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { isDraft, original } from "immer";
import { type EditorDocument, type EditorItem } from "../document/model";
import { isObject } from "../json";
import { type Layout, detectLayout, indentation } from "./layout";
import {
  type ArrayNode,
  type ObjectNode,
  type SourceNode,
  readDocument,
} from "./reader";

export interface Source {
  readonly text: string;
  readonly root: ObjectNode;
  readonly originalText: string;
  readonly layout: Layout;
  readonly leading: string;
  readonly trailing: string;
  readonly ownership: Ownership;
  readonly detachedItems: ReadonlyMap<string, DetachedItem>;
}

type RecordValue = Record<string, unknown>;

const sourceCopies = new WeakMap<object, () => object>();

/** Deep copy JSON data, carrying its exact tokens when copied from a text-backed store draft. */
export const copyJsonValue = <T extends object>(data: T): T => {
  const copy = sourceCopies.get(data);
  return copy ? (copy() as T) : (JSON.parse(JSON.stringify(data)) as T);
};

export const assertJsonTree = (root: object): void => {
  const seen = new WeakSet<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    if (seen.has(value))
      throw new TypeError(
        "Source-backed JSON must be a tree of distinct containers",
      );
    seen.add(value);
    const prototype: unknown = Object.getPrototypeOf(value);
    if (
      !Array.isArray(value) &&
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      throw new TypeError("Source-backed data must use plain JSON objects");
    }
    for (const entry of Object.values(value)) visit(entry);
  };
  visit(root);
};

interface DetachedItem {
  readonly identity: WeakRef<EditorItem>;
  readonly node: ObjectNode;
}

interface Ownership {
  objects: WeakMap<object, ObjectNode | ArrayNode>;
}

export const resetSourceBindings = (source: Source): void => {
  source.ownership.objects = new WeakMap();
};

export const readSource = (text: string): Source => {
  const root = readDocument(text);
  if (root.kind !== "object") throw new TypeError("Expected a JSON object");
  return {
    text,
    root,
    originalText: text,
    layout: detectLayout(text, root, "  "),
    leading: text.slice(0, root.start),
    trailing: text.slice(root.end),
    ownership: { objects: new WeakMap() },
    detachedItems: new Map(),
  };
};

const formatContainer = (
  layout: Layout,
  open: string,
  close: string,
  entries: readonly string[],
  depth: number,
): string => {
  if (entries.length === 0 || !layout.newline) {
    return open + entries.join(layout.comma) + close;
  }
  const inner = layout.newline + indentation(layout, depth + 1);
  const outer = layout.newline + indentation(layout, depth);
  return open + inner + entries.join(layout.comma + inner) + outer + close;
};

const memberName = (
  text: string,
  key: string,
  start: number,
  end: number,
): string => (start < 0 ? JSON.stringify(key) : text.slice(start, end));

const renderNode = (
  source: Source,
  node: SourceNode,
  depth: number,
): string => {
  if (node.start >= 0) return source.originalText.slice(node.start, node.end);
  const { layout } = source;
  if (node.kind === "primitive") return jsonPrimitive(node.value);
  if (node.kind === "array") {
    return formatContainer(
      layout,
      "[",
      "]",
      node.elements.map((entry) => renderNode(source, entry, depth + 1)),
      depth,
    );
  }
  return formatContainer(
    layout,
    "{",
    "}",
    Array.from(
      node.members,
      ([key, member]) =>
        memberName(source.originalText, key, member.keyStart, member.keyEnd) +
        layout.separator +
        renderNode(source, member.node, depth + 1),
    ),
    depth,
  );
};

class EditedSource implements Source {
  readonly originalText: string;
  readonly leading: string;
  readonly trailing: string;
  readonly layout: Layout;
  readonly ownership: Ownership;
  readonly detachedItems: ReadonlyMap<string, DetachedItem>;
  readonly root: ObjectNode;

  constructor(
    source: Source,
    root: ObjectNode,
    detachedItems: ReadonlyMap<string, DetachedItem>,
  ) {
    this.originalText = source.originalText;
    this.leading = source.leading;
    this.trailing = source.trailing;
    this.layout = source.layout;
    this.ownership = source.ownership;
    this.root = root;
    this.detachedItems = detachedItems;
  }

  get text(): string {
    return this.leading + renderNode(this, this.root, 0) + this.trailing;
  }
}

const objectNode = (node?: SourceNode): ObjectNode | undefined =>
  node?.kind === "object" ? node : undefined;

const arrayMember = (
  node: ObjectNode | undefined,
  key: string,
): ArrayNode | undefined => {
  const member = node?.members.get(key)?.node;
  return member?.kind === "array" ? member : undefined;
};

const itemSource = (
  root: ObjectNode,
  path: readonly number[],
): ObjectNode | undefined => {
  let node: ObjectNode | undefined = root;
  for (const index of path)
    node = objectNode(arrayMember(node, "item")?.elements[index]);
  return node;
};

export const sourceItemText = (
  source: Source,
  path: readonly number[],
): string | undefined => {
  const item = itemSource(source.root, path);
  return item && renderNode(source, item, 0);
};

const replaceItemSource = (
  parent: ObjectNode,
  path: readonly number[],
  replacement: ObjectNode,
  depth = 0,
): ObjectNode => {
  const index = path[depth];
  if (index === undefined) return replacement;
  const member = parent.members.get("item");
  const list = arrayMember(parent, "item");
  const previous = objectNode(list?.elements[index]);
  if (!member || !list || !previous)
    throw new TypeError("The item source no longer exists");
  const item = replaceItemSource(previous, path, replacement, depth + 1);
  if (item === previous) return parent;
  const elements = [...list.elements];
  elements[index] = item;
  const members = new Map(parent.members);
  members.set("item", {
    ...member,
    node: { kind: "array", start: -1, end: -1, elements },
  });
  return { kind: "object", start: -1, end: -1, members };
};

const jsonPrimitive = (value: unknown): string => {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new TypeError("An authored JSON number must be finite");
  }
  if (value === undefined) return "null";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return JSON.stringify(value);
  }
  throw new TypeError(`Cannot write a ${typeof value} as JSON`);
};

/** Source ownership for one edit. Paths bind bytes only to the revision that produced them. */
export const editSource = (
  source: Source,
  before: EditorDocument,
  itemEdit?: { path: readonly number[]; item: EditorItem },
) => {
  const itemNode = itemEdit && itemSource(source.root, itemEdit.path);
  if (itemEdit && !itemNode)
    throw new TypeError("The item source no longer exists");
  const { objects } = source.ownership;
  const items = new Map<string, ObjectNode>();
  const identities = new Map<string, EditorItem>();
  const writes = new WeakMap<object, Set<PropertyKey>>();
  const proxies = new WeakMap<object, object>();
  const targets = new WeakMap<object, object>();
  const copies = new WeakSet<object>();
  let itemsTouched = false;
  let rejected = false;
  let needsTreeValidation = false;

  const bind = (value: unknown, node?: SourceNode): void => {
    if (
      typeof value !== "object" ||
      value === null ||
      objects.get(value) === node
    )
      return;
    if (Array.isArray(value) && node?.kind === "array") {
      objects.set(value, node);
      value.forEach((entry: unknown, index) =>
        bind(entry, node.elements[index]),
      );
    } else if (isObject(value) && node?.kind === "object") {
      objects.set(value, node);
      for (const key of Object.keys(value))
        bind(value[key], node.members.get(key)?.node);
    }
  };

  const bindItems = (
    list: readonly EditorItem[],
    node?: ArrayNode,
    remember = true,
  ): void => {
    if (!node) return;
    list.forEach((item, index) => {
      const entry = objectNode(node.elements[index]);
      if (!entry) return;
      items.set(item.uid, entry);
      if (remember) identities.set(item.uid, item);
      bind(item.data, entry);
      bindItems(item.children, arrayMember(entry, "item"), remember);
    });
  };
  if (itemEdit) bind(itemEdit.item.data, itemNode);
  else bind(before.root, source.root);

  const owner = (value: object): ObjectNode | ArrayNode | undefined =>
    objects.get(isDraft(value) ? original(value) : value);

  // A newly assembled container may hold draft entries (for example after filter or slice).
  // Immer must see its own proxies when finalizing the update.
  const unwrap = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    const target = targets.get(value);
    if (target) return target;
    if (isDraft(value) || objects.has(value)) return value;
    if (Array.isArray(value)) {
      const entries = value.map(unwrap);
      return entries.some((entry, index) => !Object.is(entry, value[index])) ?
          entries
        : value;
    }
    if (!isObject(value)) return value;
    const entries = Object.entries(value);
    const unwrapped = entries.map(([key, entry]) => ({
      key,
      entry,
      next: unwrap(entry),
    }));
    return unwrapped.some(({ entry, next }) => !Object.is(entry, next)) ?
        Object.fromEntries(unwrapped.map(({ key, next }) => [key, next]))
      : value;
  };

  const exactPrefix = new WeakMap<ArrayNode, number>();
  const protectedPrefix = (node?: SourceNode): number => {
    if (node?.kind !== "array") return 0;
    const known = exactPrefix.get(node);
    if (known !== undefined) return known;
    const index = node.elements.findLastIndex(
      (entry) =>
        entry.kind === "primitive" &&
        entry.start >= 0 &&
        ((typeof entry.value === "number" && !Number.isFinite(entry.value)) ||
          source.originalText.slice(entry.start, entry.end) !==
            jsonPrimitive(entry.value)),
    );
    exactPrefix.set(node, index + 1);
    return index + 1;
  };

  const rejectPrimitiveArrayEdit = (): never => {
    rejected = true;
    throw new TypeError(
      "This array has exact primitive tokens. Load edited JSON text to change its entries.",
    );
  };

  const mark = (target: object, key: PropertyKey, next?: unknown): void => {
    const node = owner(target);
    if (!node) return;
    const previous = writes.get(target);
    const prefix = protectedPrefix(node);
    if (prefix > 0) {
      const editsSuffix =
        key === "length" ?
          typeof next === "number" && next >= prefix
        : typeof key === "string" &&
          /^(0|[1-9]\d*)$/.test(key) &&
          Number(key) >= prefix;
      if (!editsSuffix) rejectPrimitiveArrayEdit();
    }
    const keys = previous ?? new Set<PropertyKey>();
    keys.add(key);
    writes.set(target, keys);
  };

  const copyOwned = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    const target = targets.get(value) ?? value;
    const copy: object =
      Array.isArray(target) ?
        target.map(copyOwned)
      : Object.fromEntries(
          Object.entries(target).map(([key, entry]) => [key, copyOwned(entry)]),
        );
    copies.add(copy);
    const node = owner(target);
    if (node) objects.set(copy, node);
    const changed = writes.get(target);
    if (changed) writes.set(copy, new Set(changed));
    return copy;
  };

  const wrap = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    const target = value;
    if (Object.isFrozen(target) && !copies.has(target)) return value;
    const existing = proxies.get(target);
    if (existing) return existing;
    const touchItems = (key: PropertyKey) => {
      if (
        !itemEdit &&
        !itemsTouched &&
        key === "items" &&
        isDraft(target) &&
        original(target) === before
      ) {
        itemsTouched = true;
        bindItems(before.items, arrayMember(source.root, "item"));
      }
    };
    const proxy = new Proxy(target, {
      get: (target, key, receiver): unknown => {
        touchItems(key);
        return wrap(Reflect.get(target, key, receiver));
      },
      getOwnPropertyDescriptor: (target, key) => {
        touchItems(key);
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (descriptor?.configurable && Object.hasOwn(descriptor, "value")) {
          descriptor.value = wrap(Reflect.get(target, key));
        }
        return descriptor;
      },
      set: (target, key, next) => {
        touchItems(key);
        if (
          !(
            isDraft(target) &&
            original(target) === (itemEdit?.item.data ?? before.root)
          ) ||
          (typeof next === "object" && next !== null)
        )
          needsTreeValidation = true;
        mark(target, key, next);
        return Reflect.set(target, key, unwrap(next));
      },
      defineProperty: () => {
        throw new TypeError("Use assignments to edit JSON members");
      },
      deleteProperty: (target, key) => {
        touchItems(key);
        if (!(
          isDraft(target) &&
          original(target) === (itemEdit?.item.data ?? before.root)
        ))
          needsTreeValidation = true;
        mark(target, key);
        return Reflect.deleteProperty(target, key);
      },
    });
    sourceCopies.set(proxy, () => wrap(copyOwned(target)) as object);
    targets.set(proxy, target);
    proxies.set(target, proxy);
    return proxy;
  };

  const writeArray = (
    elements: readonly SourceNode[],
    node?: ArrayNode,
  ): ArrayNode =>
    (
      elements.length === node?.elements.length &&
      elements.every((entry, index) => entry === node.elements[index])
    ) ?
      node
    : { kind: "array", start: -1, end: -1, elements };

  const emitted = new WeakSet<object>();
  const recordContainer = (value: object): void => {
    if (emitted.has(value))
      throw new TypeError(
        "Source-backed JSON must be a tree of distinct containers",
      );
    emitted.add(value);
  };

  const writeObject = (
    data: RecordValue,
    node: ObjectNode | undefined,
    children?: ArrayNode | null,
  ): ObjectNode => {
    recordContainer(data);
    if (children !== undefined && Object.hasOwn(data, "item")) {
      throw new TypeError(
        "Edit nested questionnaire items through the editor item tree",
      );
    }
    const entries = new Map<string, SourceNode>();
    const changed = writes.get(data);
    for (const key of Object.keys(data)) {
      const value = data[key];
      if (value === undefined) continue;
      const previous = node?.members.get(key)?.node;
      entries.set(key, writeValue(value, previous, changed?.has(key)));
    }
    if (children) entries.set("item", children);
    if (
      entries.size === node?.members.size &&
      [...entries].every(([key, part]) => part === node.members.get(key)?.node)
    ) {
      return node;
    }
    const members = new Map<
      string,
      { keyStart: number; keyEnd: number; node: SourceNode }
    >();
    for (const [key, prior] of node?.members ?? []) {
      const part = entries.get(key);
      if (part) members.set(key, { ...prior, node: part });
    }
    for (const [key, part] of entries) {
      if (!members.has(key))
        members.set(key, { keyStart: -1, keyEnd: -1, node: part });
    }
    return { kind: "object", start: -1, end: -1, members };
  };

  const writeValue = (
    value: unknown,
    slot?: SourceNode,
    authored = false,
  ): SourceNode => {
    if (Array.isArray(value)) {
      recordContainer(value);
      const node = owner(value);
      if (!node && protectedPrefix(slot) > 0) rejectPrimitiveArrayEdit();
      const list = node?.kind === "array" ? node : undefined;
      const changed = writes.get(value);
      return writeArray(
        Array.from(value, (entry: unknown, index) =>
          writeValue(entry, list?.elements[index], changed?.has(String(index))),
        ),
        list,
      );
    }
    if (isObject(value)) return writeObject(value, objectNode(owner(value)));
    if (
      slot?.kind === "primitive" &&
      Object.is(value, slot.value) &&
      (!authored ||
        slot.start < 0 ||
        (!(typeof value === "number" && !Number.isFinite(value)) &&
          source.originalText.slice(slot.start, slot.end) ===
            jsonPrimitive(value)))
    )
      return slot;
    jsonPrimitive(value); // Reject values that cannot be encoded before recording the revision.
    return {
      kind: "primitive",
      start: -1,
      end: -1,
      value: (value ?? null) as string | number | boolean | null,
    };
  };

  const writeItems = (
    list: readonly EditorItem[],
    node: ArrayNode | undefined,
    seen: Set<string>,
  ): ArrayNode | undefined => {
    if (list.length === 0)
      return node?.elements.length === 0 ? node : undefined;
    const entries = list.map((item) => {
      if (seen.has(item.uid))
        throw new TypeError(`Repeated editor item UID "${item.uid}"`);
      seen.add(item.uid);
      const identity = isDraft(item) ? original(item) : item;
      const detached = source.detachedItems.get(item.uid);
      const saved =
        detached?.identity.deref() === identity ? detached.node : undefined;
      if (saved && !items.has(item.uid)) {
        bind(identity.data, saved);
        bindItems(identity.children, arrayMember(saved, "item"), false);
      }
      const dataNode = objectNode(owner(item.data));
      const entry = items.get(item.uid) ?? saved ?? dataNode;
      const children = writeItems(
        item.children,
        arrayMember(entry, "item"),
        seen,
      );
      return writeObject(item.data, dataNode, children ?? null);
    });
    return writeArray(entries, node);
  };

  const writeFocusedItem = (
    document: EditorDocument,
    path: readonly number[],
    node: ObjectNode,
  ): ObjectNode => {
    let siblings = document.items;
    let item: EditorItem | undefined;
    for (const index of path) {
      item = siblings[index];
      if (!item) throw new TypeError("The edited item no longer exists");
      siblings = item.children;
    }
    if (!item) return source.root;
    const edited = writeObject(
      item.data,
      node,
      arrayMember(node, "item") ?? null,
    );
    return replaceItemSource(source.root, path, edited);
  };

  const detachedAfter = (
    seen: ReadonlySet<string>,
  ): ReadonlyMap<string, DetachedItem> => {
    const previous = source.detachedItems;
    let next: Map<string, DetachedItem> | undefined;
    for (const [uid, entry] of previous) {
      if (seen.has(uid) || !entry.identity.deref()) {
        next ??= new Map(previous);
        next.delete(uid);
      }
    }
    for (const [uid, identity] of identities) {
      const node = items.get(uid);
      if (node && !seen.has(uid)) {
        next ??= new Map(previous);
        next.set(uid, { identity: new WeakRef(identity), node });
      }
    }
    return next ?? previous;
  };

  const withRoot = (
    root: ObjectNode,
    detached = source.detachedItems,
  ): Source =>
    root === source.root && detached === source.detachedItems ?
      source
    : new EditedSource(source, root, detached);

  return {
    wrap: (document: EditorDocument) => wrap(document) as EditorDocument,
    needsTreeValidation: () => needsTreeValidation,
    write: (document: EditorDocument): Source => {
      if (rejected) rejectPrimitiveArrayEdit();
      if (itemEdit && itemNode)
        return withRoot(writeFocusedItem(document, itemEdit.path, itemNode));
      const node = objectNode(owner(document.root));
      const priorItems = arrayMember(source.root, "item");
      const seen = new Set<string>();
      const children =
        itemsTouched ?
          writeItems(document.items, priorItems, seen)
        : priorItems;
      const detached =
        itemsTouched ? detachedAfter(seen) : source.detachedItems;
      return withRoot(
        writeObject(document.root, node, children ?? null),
        detached,
      );
    },
  };
};
