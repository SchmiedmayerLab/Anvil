//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * What changed between two versions of a questionnaire that were loaded
 * separately, such as a saved version and the edited one. Items match by
 * linkId and texts by their key, so the versions need no shared editor state.
 */
import {
  questionnaireTranslatableTexts,
  translatableTexts,
  translationExtensionUrl,
} from "@schmiedmayerlab/grove-fhir/questionnaire-translation";
import { decimalValueText, isObject } from "../json";
import { readDocument, type SourceNode } from "../json/reader";
import { UNIT_VALUE_SET_URL } from "../standard/units";
import {
  type EditorDocument,
  type EditorItem,
  fromQuestionnaire,
  toQuestionnaire,
} from "./model";
import { identityName, positionName } from "./names";
import {
  type DocumentText,
  documentTexts,
  sameLanguage,
  translationOf,
} from "./translations";
import { uniqueLinkIds, walkItems } from "./tree";

/** A text named for a change list: its key, the item's linkId and the kind of text. */
interface ChangedText {
  key: string;
  linkId?: string;
  text: string;
  /** The code of the coding or concept that holds the text, such as a value set concept's code. */
  code?: string;
}

export type QuestionnaireChange =
  /** A text was added, removed, or its base text changed. */
  | ({ kind: "source"; change: "added" | "removed" | "changed" } & ChangedText)
  /** The translation of a text into `language` changed. */
  | ({ kind: "translation"; language: string } & ChangedText)
  | { kind: "added" | "removed" | "reordered"; item: string }
  /** The item moved to another parent; `parent` is its linkId, or absent for the top level. */
  | { kind: "moved"; item: string; parent?: string }
  /** Elements of the item other than its texts changed, such as `type` or `enableWhen`. */
  | { kind: "changed"; item: string; elements: string[] }
  /** Elements of the questionnaire other than its texts and items changed. */
  | { kind: "details"; elements: string[] };

/** A JSON value with the members of each object in one order; lists keep theirs. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted((left, right) => left.localeCompare(right))
      .map((key) => [key, ordered(value[key])]),
  );
};

const same = (left: unknown, right: unknown) =>
  JSON.stringify(ordered(left ?? null)) ===
  JSON.stringify(ordered(right ?? null));

/** Stands in front of a blank string, so that the catalog walk finds blank texts too. */
const blank = "\u0000";

const markBlankStrings = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(markBlankStrings);
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        markBlankStrings(entry),
      ]),
    );
  return typeof value === "string" && value.trim() === "" ?
      blank + value
    : value;
};

/** Names the decimal value of a number; an object, so the catalog walk never takes it for a text. */
const number = "\u0001";

/**
 * Each number as its decimal value, read from its spelling in the JSON text
 * where the text has the same number, such as `80.00000000000000001`.
 */
const decimalValues = (
  value: unknown,
  node: SourceNode | undefined,
  text: string,
): unknown => {
  if (Array.isArray(value))
    return value.map((entry, index) =>
      decimalValues(
        entry,
        node?.kind === "array" ? node.elements[index] : undefined,
        text,
      ),
    );
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        decimalValues(
          entry,
          node?.kind === "object" ? node.members.get(key)?.node : undefined,
          text,
        ),
      ]),
    );
  if (typeof value !== "number") return value;
  const spelling =
    node?.kind === "primitive" && node.value === value ?
      text.slice(node.start, node.end)
    : String(value);
  return { [number]: decimalValueText(spelling) ?? spelling };
};

/** The member a reader takes from a `content` part: its `valueString` before its `valueMarkdown`. */
const contentMember = (part: Record<string, unknown>) =>
  part.valueString === undefined || part.valueString === null ?
    "valueMarkdown"
  : "valueString";

/**
 * What a translation holds besides the language and content that the wording compares: readers
 * take the language from the first `lang` part and the content from the first `content` part.
 */
const translationRest = (
  translation: Record<string, unknown>,
  read: string[],
): unknown[] => {
  const parts: unknown[] =
    Array.isArray(translation.extension) ? translation.extension : [];
  const objects = parts.filter((part) => isObject(part));
  const lang = objects.find((part) => part.url === "lang");
  const language = lang?.valueCode;
  // Readers skip a translation without a language, and one after the first into its language,
  // so all of it is structure.
  if (
    typeof language !== "string" ||
    read.some((other) => sameLanguage(other, language))
  )
    return [translation];
  read.push(language);
  const content = objects.find((part) => part.url === "content");
  const members = new Map<unknown, string>([[lang, "valueCode"]]);
  if (content && typeof content[contentMember(content)] === "string")
    members.set(content, contentMember(content));
  const rest = Object.fromEntries(
    Object.entries(translation).filter(
      ([key]) => key !== "url" && key !== "extension",
    ),
  );
  const others = parts.flatMap((part) => {
    const member = members.get(part);
    if (!isObject(part) || member === undefined) return [part];
    const kept = Object.entries(part).filter(
      ([key]) => key !== "url" && key !== member,
    );
    return kept.length > 0 ?
        [{ url: part.url, ...Object.fromEntries(kept) }]
      : [];
  });
  if (others.length === 0 && Object.keys(rest).length === 0) return [];
  // The language stays with what remains, so data that moves to another language is a change.
  return [
    {
      ...rest,
      language: language.toLowerCase(),
      ...(others.length > 0 && { extension: others }),
    },
  ];
};

const readJson = (text: string | undefined): SourceNode | undefined => {
  if (text === undefined) return undefined;
  try {
    return readDocument(text);
  } catch {
    return undefined;
  }
};

/**
 * The document as plain JSON without its texts and their translations. Other
 * extensions on a text stay, so adding one is a change of structure. A string
 * answer option is also the answer's value, so it stays as well. With the
 * document's JSON text, numbers compare by the decimal value they are written with.
 */
const withoutTexts = (
  document: EditorDocument,
  references: readonly object[],
  text?: string,
) => {
  // Numbers take their spelling while the positions still match the JSON text.
  const copy = decimalValues(
    markBlankStrings(toQuestionnaire(document)),
    readJson(text),
    text ?? "",
  ) as Record<string, unknown>;
  const restore = showSkippedItems(copy);
  const items = copy.item;
  copy.item = [
    ...(Array.isArray(items) ? (items as unknown[]) : []),
    ...references,
  ];
  const listed = translatableTexts(copy);
  if (items === undefined) Reflect.deleteProperty(copy, "item");
  else copy.item = items;
  restore();
  for (const { id, holder, member } of listed) {
    const object = holder as Record<string, unknown>;
    const value = object[member];
    if (id !== "optionString") Reflect.deleteProperty(object, member);
    // A blank text is not listed as wording, so its translations stay part of the structure.
    if (typeof value === "string" && value.startsWith(blank)) continue;
    const element = object[`_${member}`];
    if (!isObject(element) || !Array.isArray(element.extension)) continue;
    const read: string[] = [];
    const others = element.extension.flatMap((extension: unknown) =>
      isObject(extension) && extension.url === translationExtensionUrl ?
        translationRest(extension, read)
      : [extension],
    );
    if (others.length > 0) element.extension = others;
    else Reflect.deleteProperty(element, "extension");
    if (Object.keys(element).length === 0)
      Reflect.deleteProperty(object, `_${member}`);
  }
  // Language tags compare without regard to case.
  if (typeof copy.language === "string")
    copy.language = copy.language.toLowerCase();
  return copy;
};

/**
 * Lets the catalog list the texts of items it skips, such as hidden ones, until the returned
 * function restores them: hiding an item changes no wording, only the item.
 */
const showSkippedItems = (questionnaire: unknown): (() => void) => {
  const marked: Array<{ extension: Record<string, unknown>; url: unknown }> =
    [];
  const visit = (item: unknown) => {
    if (!isObject(item)) return;
    for (const extension of Array.isArray(item.extension) ? item.extension : [])
      if (
        isObject(extension) &&
        questionnaireTranslatableTexts.skippedItems.some(
          (skipped) => extension.url === skipped.extension,
        )
      ) {
        marked.push({ extension, url: extension.url });
        extension.url = `${String(extension.url)}#shown`;
      }
    if (Array.isArray(item.item)) item.item.forEach(visit);
  };
  visit(questionnaire);
  return () => {
    for (const { extension, url } of marked) extension.url = url;
  };
};

/**
 * Items without texts or a linkId that reference each value set an item of either version
 * references, as its answers or its units. With them, both versions list the texts of the same
 * contained value sets, so that a value set one version no longer references is not changed.
 */
const referencingItems = (...documents: EditorDocument[]): object[] => {
  const answers = new Set<string>();
  const units = new Set<string>();
  for (const document of documents)
    walkItems(document.items, (item) => {
      const { answerValueSet, extension }: Record<string, unknown> = item.data;
      if (typeof answerValueSet === "string") answers.add(answerValueSet);
      for (const entry of Array.isArray(extension) ? extension : [])
        if (
          isObject(entry) &&
          entry.url === UNIT_VALUE_SET_URL &&
          typeof entry.valueCanonical === "string"
        )
          units.add(entry.valueCanonical);
      return undefined;
    });
  return [
    ...[...answers].map((answerValueSet) => ({ answerValueSet })),
    ...[...units].map((valueCanonical) => ({
      extension: [{ url: UNIT_VALUE_SET_URL, valueCanonical }],
    })),
  ];
};

/**
 * The document with the texts of skipped items listed, and with `references` added as the last
 * items, for comparing wording.
 */
const shownDocument = (
  document: EditorDocument,
  references: readonly object[],
): EditorDocument => {
  const copy = structuredClone(toQuestionnaire(document));
  showSkippedItems(copy);
  copy.item = [
    ...(copy.item ?? []),
    ...structuredClone(references),
  ] as typeof copy.item;
  return fromQuestionnaire(copy);
};

/** The members of an object other than its nested items. */
const withoutItems = (object: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(object).filter(([key]) => key !== "item"));

interface Placed {
  data: Record<string, unknown>;
  parent?: string;
}

/** Each item by linkId, or by position when it has none, with its parent and its own data. */
const placed = (document: EditorDocument, plain: Record<string, unknown>) => {
  const items = new Map<string, Placed>();
  /** The item names of each parent in order; the top level is "". */
  const children = new Map<string, string[]>();
  const unique = uniqueLinkIds(document);
  // Imported items can lack a linkId or repeat one; they match by position.
  const nameOf = (item: EditorItem, path: readonly number[]) =>
    unique.has(item.data.linkId) ?
      identityName(item.data.linkId)
    : positionName(path.join("."));
  walkItems(document.items, (item, parent, path) => {
    // The plain copy has the same item positions as the document.
    let node: unknown = plain;
    for (const index of path)
      node =
        isObject(node) && Array.isArray(node.item) ?
          node.item[index]
        : undefined;
    const name = nameOf(item, path);
    const parentName = parent ? nameOf(parent, path.slice(0, -1)) : undefined;
    items.set(name, {
      data: isObject(node) ? withoutItems(node) : {},
      ...(parentName === undefined ? {} : { parent: parentName }),
    });
    const siblings = children.get(parentName ?? "") ?? [];
    siblings.push(name);
    children.set(parentName ?? "", siblings);
    return undefined;
  });
  return { items, children };
};

const changedElements = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !same(before[key], after[key]),
  );

/** The entries of `after` outside a longest common subsequence with `before`. */
const outOfOrder = (before: string[], after: string[]): Set<string> => {
  // Most edits keep the order, which needs no table.
  if (
    before.length === after.length &&
    before.every((name, at) => name === after[at])
  )
    return new Set();
  const table = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  const cell = (i: number, j: number) => table[i]?.[j] ?? 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const row = table[i] ?? [];
    for (let j = after.length - 1; j >= 0; j--)
      row[j] =
        before[i] === after[j] ?
          cell(i + 1, j + 1) + 1
        : Math.max(cell(i + 1, j), cell(i, j + 1));
  }
  const kept = new Set<string>();
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    const name = after[j];
    if (name !== undefined && before[i] === name) {
      kept.add(name);
      i++;
      j++;
    } else if (cell(i + 1, j) >= cell(i, j + 1)) i++;
    else j++;
  }
  return new Set(after.filter((name) => !kept.has(name)));
};

const named = (text: DocumentText): ChangedText => ({
  key: text.key,
  ...(text.linkId === undefined ? {} : { linkId: text.linkId }),
  ...(text.code === undefined ? {} : { code: text.code }),
  text: text.kind,
});

/**
 * The texts of the document with the texts of skipped items, also those of the value sets that
 * only `references` reach. A text keeps the kind that the document's own references give it, such
 * as an answer display of a value set that the other version also names for units.
 */
const comparedTexts = (
  document: EditorDocument,
  references: readonly object[],
): DocumentText[] => {
  const kinds = new Map(
    documentTexts(shownDocument(document, [])).map((text) => [
      text.path,
      text.kind,
    ]),
  );
  // By path, which the added references leave as it is; two texts can share a key.
  return documentTexts(shownDocument(document, references)).map((text) => {
    const kind = kinds.get(text.path) ?? text.kind;
    return kind === text.kind ? text : { ...text, kind };
  });
};

const wordingChanges = (
  baseline: EditorDocument,
  edited: EditorDocument,
  references: readonly object[],
): QuestionnaireChange[] => {
  const changes: QuestionnaireChange[] = [];
  const baselineTexts = comparedTexts(baseline, references);
  const editedTexts = comparedTexts(edited, references);
  // Every language a text translates into, also the source language, each once.
  const languages = [...baselineTexts, ...editedTexts]
    .flatMap((text) => [...text.translations.keys()])
    .filter(
      (tag, index, all) =>
        all.findIndex((other) => sameLanguage(other, tag)) === index,
    );
  // Texts of an added or removed item are part of that structure change.
  const linkIds = (document: EditorDocument) => {
    const ids = new Set<string>();
    walkItems(document.items, (item) => {
      ids.add(item.data.linkId);
      return undefined;
    });
    return ids;
  };
  const inBoth = (text: DocumentText, other: Set<string>) =>
    text.linkId === undefined || other.has(text.linkId);
  const baselineItems = linkIds(baseline);
  const editedItems = linkIds(edited);
  const before = new Map(
    baselineTexts
      .filter((text) => inBoth(text, editedItems))
      .map((text) => [text.key, text]),
  );
  const after = new Set<string>();
  for (const text of editedTexts) {
    if (!inBoth(text, baselineItems)) continue;
    after.add(text.key);
    const previous = before.get(text.key);
    if (previous?.source !== text.source)
      changes.push({
        kind: "source",
        change: previous ? "changed" : "added",
        ...named(text),
      });
    for (const language of languages)
      if (
        (previous && translationOf(previous, language)) !==
        translationOf(text, language)
      )
        changes.push({ kind: "translation", language, ...named(text) });
  }
  for (const text of before.values())
    if (!after.has(text.key))
      changes.push({ kind: "source", change: "removed", ...named(text) });
  return changes;
};

const structureChanges = (
  baseline: EditorDocument,
  edited: EditorDocument,
  references: readonly object[],
  texts: DocumentJson,
): QuestionnaireChange[] => {
  const changes: QuestionnaireChange[] = [];
  const plainBefore = withoutTexts(baseline, references, texts.baseline);
  const plainAfter = withoutTexts(edited, references, texts.edited);
  const details = changedElements(
    withoutItems(plainBefore),
    withoutItems(plainAfter),
  );
  if (details.length > 0) changes.push({ kind: "details", elements: details });
  const before = placed(baseline, plainBefore);
  const after = placed(edited, plainAfter);
  // Within each parent, only the items whose order among the common items changed.
  const reordered = new Set<string>();
  for (const [parent, names] of after.children) {
    const common = (list: readonly string[], other: Map<string, Placed>) =>
      list.filter(
        (name) => other.has(name) && (other.get(name)?.parent ?? "") === parent,
      );
    for (const name of outOfOrder(
      common(before.children.get(parent) ?? [], after.items),
      common(names, before.items),
    ))
      reordered.add(name);
  }
  for (const [item, entry] of after.items) {
    const previous = before.items.get(item);
    if (!previous) {
      changes.push({ kind: "added", item });
      continue;
    }
    if (previous.parent !== entry.parent)
      changes.push({
        kind: "moved",
        item,
        ...(entry.parent === undefined ? {} : { parent: entry.parent }),
      });
    else if (reordered.has(item)) changes.push({ kind: "reordered", item });
    const elements = changedElements(previous.data, entry.data);
    if (elements.length > 0) changes.push({ kind: "changed", item, elements });
  }
  for (const item of before.items.keys())
    if (!after.items.has(item)) changes.push({ kind: "removed", item });
  return changes;
};

/** The JSON texts of the compared documents, which keep the spelling of their numbers. */
interface DocumentJson {
  baseline?: string;
  edited?: string;
}

/**
 * The changes from `baseline` to `edited`: wording first, then structure. With
 * their JSON texts, numbers compare by the decimal value they are written with.
 */
export const compareDocuments = (
  baseline: EditorDocument,
  edited: EditorDocument,
  texts: DocumentJson = {},
): QuestionnaireChange[] => {
  const references = referencingItems(baseline, edited);
  return [
    ...wordingChanges(baseline, edited, references),
    ...structureChanges(baseline, edited, references, texts),
  ];
};
