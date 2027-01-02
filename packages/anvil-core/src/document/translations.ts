//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * The texts of a questionnaire that a participant sees, their translations, and
 * edits of them. Which texts count comes from the Grove FHIR guide through
 * `@schmiedmayerlab/grove-fhir`; this module holds no list of its own.
 */
import {
  questionnaireLanguages,
  sameLanguage,
  textTranslations,
  translatableTexts,
  translationExtensionUrl,
} from "@schmiedmayerlab/grove-fhir/questionnaire-translation";
import { editableExtensions } from "../fhir/extensions";
import { isObject } from "../json";
import {
  itemIssue,
  itemPathOf,
  type ValidationContext,
  type ValidationIssue,
} from "../validation/types";
import { type EditorDocument, toQuestionnaire } from "./model";
import { identityName, positionName } from "./names";
import { itemAtPath, uniqueLinkIds, walkItems } from "./tree";

export { sameLanguage, textTranslations, translationExtensionUrl };

/** One text a participant sees, with its translations. */
export interface DocumentText {
  /** The kind of text, as the Grove FHIR catalog names it, such as `text` or `optionDisplay`. */
  kind: string;
  /** The FHIRPath of the string in the current document, such as `Questionnaire.item[0].text`. */
  path: string;
  /**
   * The path from the text's own item, named by linkId, such as
   * `Questionnaire.item[mood].text`, so the same text can be found in another
   * version, also after a move.
   */
  key: string;
  source: string;
  /** The uid of the item the text belongs to; absent for texts of the questionnaire itself. */
  itemUid?: string;
  linkId?: string;
  /** The code of the coding or concept that holds the text, such as an answer option's code. */
  code?: string;
  /** Translation content by language tag, as written. */
  translations: ReadonlyMap<string, string | undefined>;
  /**
   * Whether the string's JSON element, such as `_text`, can hold translations. One of a wrong
   * type, such as a list, stays as it is and takes no translation until it is repaired.
   */
  editable: boolean;
}

type JsonObject = Record<string, unknown>;

/** A list the editor can change in place of the source text: absent, or objects, where null marks an absent entry. */
const editableList = (list: unknown): boolean =>
  list === undefined ||
  (Array.isArray(list) &&
    list.every((entry) => entry === null || isObject(entry)));

/** The extension list of a JSON element; readers take no other form. */
const extensionsOf = (element: JsonObject): unknown[] =>
  Array.isArray(element.extension) ? element.extension : [];

/** The values a translation's part may hold: a language code, and a content text. */
const partValues: Readonly<Record<string, readonly string[]>> = {
  lang: ["valueCode"],
  content: ["valueString", "valueMarkdown"],
};

/** Whether a language or content part holds its value only as a string of its value types. */
const stringValues = (part: JsonObject): boolean => {
  const allowed =
    typeof part.url === "string" && Object.hasOwn(partValues, part.url) ?
      partValues[part.url]
    : undefined;
  return (
    allowed === undefined ||
    Object.keys(part).every(
      (key) =>
        !key.startsWith("value") ||
        (allowed.includes(key) && typeof part[key] === "string"),
    )
  );
};

/** Whether the editor can change a translation in place: its parts are objects with string values. */
const editableTranslation = (extension: unknown): boolean =>
  !isObject(extension) ||
  extension.url !== translationExtensionUrl ||
  (editableList(extension.extension) &&
    extensionsOf(extension).every(
      (part) => !isObject(part) || stringValues(part),
    ));

/**
 * Whether a string's JSON element can hold translations as readers find them: it is absent, or an
 * object whose extension list is an editable list of editable translations and other extensions.
 */
const takesTranslations = (element: unknown): boolean =>
  element === undefined ||
  (isObject(element) &&
    editableList(element.extension) &&
    extensionsOf(element).every(editableTranslation));

const holdsTranslations = (holder: JsonObject, member: string): boolean =>
  takesTranslations(holder[`_${member}`]);

const text = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/** A coding named by its system and code, or undefined without a code. */
const codeName = (coding: unknown): string | undefined => {
  if (!isObject(coding) || typeof coding.code !== "string") return undefined;
  return `${text(coding.system) ?? ""}|${coding.code}`;
};

/** What names an entry of the list `name` in a key, or undefined to name it by position. */
const identity = (name: string, entry: JsonObject): string | undefined => {
  switch (name) {
    case "answerOption":
      return codeName(entry.valueCoding) ?? text(entry.valueString);
    case "contained":
      return text(entry.id);
    case "concept":
      return text(entry.code);
    case "contains":
      return codeName(entry);
    default:
      return undefined;
  }
};

/** The names as they are, and a name that repeats in the list as its position. */
const uniqueNames = (names: string[]): string[] => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return names.map((name, at) =>
    (counts.get(name) ?? 0) > 1 ? positionName(at) : name,
  );
};

/**
 * How the entries of a list are named in a key: an answer option by its system
 * and code or its string value, an extension by its code or by its URL and
 * occurrence, a contained resource by its id, a value set include by its system,
 * and anything else, or a name that repeats in the list, by position.
 */
const entryNames = (entries: unknown[], name: string): string[] => {
  if (name === "include")
    return entries.map((entry, at) => {
      const system = isObject(entry) ? text(entry.system) : undefined;
      return system === undefined ? positionName(at) : identityName(system);
    });
  const occurrences = new Map<string, number>();
  return uniqueNames(
    entries.map((entry, at) => {
      if (!isObject(entry)) return positionName(at);
      if (name === "extension" && typeof entry.url === "string") {
        const { url } = entry;
        // A coded extension, such as a unit option, is named by its code.
        const coded = codeName(entry.valueCoding);
        if (coded !== undefined) return identityName(`${url}#${coded}`);
        const occurrence = occurrences.get(url) ?? 0;
        occurrences.set(url, occurrence + 1);
        return identityName(`${url}#${occurrence}`);
      }
      const own = identity(name, entry);
      return own === undefined ? positionName(at) : identityName(own);
    }),
  );
};

const conceptsOf = (include: unknown): unknown[] =>
  isObject(include) && Array.isArray(include.concept) ? include.concept : [];

/**
 * The names of the concepts of each include: a concept by its code, unique among the concepts
 * of the includes with its system, so a concept keeps its name when includes are reordered;
 * otherwise by its positions.
 */
const conceptNames = (includes: unknown[]): string[][] => {
  const systemOf = (include: unknown) =>
    isObject(include) ? text(include.system) : undefined;
  const codeOf = (concept: unknown) =>
    isObject(concept) ? text(concept.code) : undefined;
  const counts = new Map<string, number>();
  for (const include of includes)
    for (const concept of conceptsOf(include)) {
      const system = systemOf(include);
      const code = codeOf(concept);
      if (system === undefined || code === undefined) continue;
      const name = `${system}|${code}`;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  return includes.map((include, includeIndex) => {
    const concepts = conceptsOf(include);
    const system = systemOf(include);
    if (system === undefined) return entryNames(concepts, "concept");
    return concepts.map((concept, index) => {
      const code = codeOf(concept);
      if (code !== undefined && counts.get(`${system}|${code}`) === 1)
        return identityName(code);
      return positionName(`${includeIndex}.${index}`);
    });
  });
};

/** The names of the lists of one document, each computed once. */
interface KeyNames {
  unique: ReadonlySet<string>;
  lists: Map<unknown[], string[]>;
  concepts: Map<unknown[], string[][]>;
}

/**
 * The member `name` of a node, or the JSON element `_name` of a primitive or absent one, as the
 * catalog names both `name`. A node with an object `name` next to `_name` is ambiguous and gives
 * nothing, so no text is written into the wrong one.
 */
const memberValue = (node: unknown, name: string): unknown => {
  const container = isObject(node) ? node : {};
  const value = container[name];
  const element = container[`_${name}`];
  if (typeof value !== "object" || value === null) return element;
  return element === undefined ? value : undefined;
};

/** How the entry at `at` of the list `name` is named in a key; a concept by its include. */
const listEntryName = (
  names: KeyNames,
  name: string,
  list: unknown[],
  at: number,
  include: { list: unknown[]; index: number } | undefined,
): string => {
  if (name === "concept" && include) {
    let all = names.concepts.get(include.list);
    if (!all) {
      all = conceptNames(include.list);
      names.concepts.set(include.list, all);
    }
    return all[include.index]?.[at] ?? positionName(at);
  }
  let own = names.lists.get(list);
  if (!own) {
    own = entryNames(list, name);
    names.lists.set(list, own);
  }
  return own[at] ?? positionName(at);
};

/**
 * The path from the text's own item, named by linkId, with answer options and
 * extensions named by what they are: a text keeps its key when its item moves
 * or another entry is inserted before it.
 */
const keyOf = (
  path: string,
  document: EditorDocument,
  names: KeyNames,
): string => {
  const steps = path.split(".").slice(1);
  let node: unknown = document.root;
  let items = document.items;
  let key = "Questionnaire";
  // The include list and position of a value set include, which names its concepts.
  let include: { list: unknown[]; index: number } | undefined;
  for (const step of steps) {
    const match = /^([A-Za-z]\w*)(?:\[(\d+)\])?$/.exec(step);
    const [, name = step, index] = match ?? [];
    if (name === "item" && index !== undefined) {
      const item = items[Number(index)];
      node = item?.data;
      items = item?.children ?? [];
      // A text's own item names it, so ancestors are not part of the key; a linkId that
      // repeats names no item, which then goes by position.
      key =
        item && names.unique.has(item.data.linkId) ?
          `Questionnaire.item[${identityName(item.data.linkId)}]`
        : `${key}.item[${positionName(index)}]`;
      continue;
    }
    const value = memberValue(node, name);
    if (index === undefined) {
      key += `.${name}`;
      node = value;
    } else {
      const at = Number(index);
      const list: unknown[] = Array.isArray(value) ? value : [];
      key += `.${name}[${listEntryName(names, name, list, at, include)}]`;
      include = name === "include" ? { list, index: at } : undefined;
      node = list[at];
    }
  }
  return key;
};

/** Orders by item position, with the texts of the questionnaire itself first. */
const byItem = (left: readonly number[], right: readonly number[]) => {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
};

const textCache = new WeakMap<EditorDocument, readonly DocumentText[]>();

/**
 * Every text of the document that a participant sees: the questionnaire's
 * own texts first, then each item's texts in document order.
 */
export const documentTexts = (
  document: EditorDocument,
): readonly DocumentText[] => {
  const cached = textCache.get(document);
  if (cached) return cached;
  const names: KeyNames = {
    unique: uniqueLinkIds(document),
    lists: new Map(),
    concepts: new Map(),
  };
  const found = translatableTexts(toQuestionnaire(document)).map((text) => {
    const itemPath = itemPathOf(text.path) ?? [];
    const item =
      itemPath.length > 0 ? itemAtPath(document, itemPath) : undefined;
    const translations = new Map<string, string | undefined>();
    for (const { language, content } of textTranslations(
      text.holder,
      text.member,
    ))
      if (!translations.has(language)) translations.set(language, content);
    return {
      itemPath,
      text: {
        kind: text.id,
        path: text.path,
        key: keyOf(text.path, document, names),
        source: text.source,
        ...(typeof text.holder.code === "string" ?
          { code: text.holder.code }
        : {}),
        ...(item ? { itemUid: item.uid, linkId: item.data.linkId } : {}),
        translations,
        // The catalog reads a copy, so the element must also be found where edits write.
        editable:
          holdsTranslations(text.holder, text.member) &&
          holderAt(document, text.path) !== undefined,
      },
    };
  });
  const texts = Object.freeze(
    found
      .toSorted((left, right) => byItem(left.itemPath, right.itemPath))
      .map(({ text }) => Object.freeze(text)),
  );
  // Only a frozen document, such as a store's, keeps its texts; a mutable one can change.
  if (Object.isFrozen(document)) textCache.set(document, texts);
  return texts;
};

/** The language of the source texts, when the questionnaire states one as a string. */
export const sourceLanguage = (
  document: EditorDocument,
): string | undefined => {
  const { language }: { language?: unknown } = document.root;
  return typeof language === "string" ? language : undefined;
};

/** The translation of a text into `language`, compared without regard to case. */
export const translationOf = (
  text: DocumentText,
  language: string,
): string | undefined => {
  for (const [tag, content] of text.translations)
    if (sameLanguage(tag, language)) return content;
  return undefined;
};

/** Whether a text has a translation with content into `language`. */
export const isTranslated = (text: DocumentText, language: string): boolean =>
  (translationOf(text, language)?.trim() ?? "") !== "";

/**
 * The base language first, then the languages the texts translate into and
 * `added`, each once regardless of case.
 */
export const documentLanguages = (
  document: EditorDocument,
  added: readonly string[] = [],
): string[] => {
  const languages = questionnaireLanguages(toQuestionnaire(document));
  for (const tag of added)
    if (!languages.some((known) => sameLanguage(known, tag)))
      languages.push(tag);
  return languages;
};

/** Translated and total texts for one language. */
export const translationProgress = (
  document: EditorDocument,
  language: string,
): { translated: number; total: number } => {
  const texts = documentTexts(document);
  return {
    translated: texts.filter((text) => isTranslated(text, language)).length,
    total: texts.length,
  };
};

/** The object that holds the string at `path` in `document` and the string's member name. */
const holderAt = (
  document: EditorDocument,
  path: string,
): { holder: JsonObject; member: string } | undefined => {
  const steps = path.split(".").slice(1);
  const member = steps.pop();
  let node: unknown = document.root;
  let items = document.items;
  for (const step of steps) {
    const match = /^([A-Za-z]\w*)(?:\[(\d+)\])?$/.exec(step);
    if (!match || !isObject(node) || member === undefined) return undefined;
    const [, name = "", index] = match;
    if (name === "item" && index !== undefined) {
      const item = items[Number(index)];
      if (!item) return undefined;
      node = item.data;
      items = item.children;
      continue;
    }
    const value = memberValue(node, name);
    node =
      index === undefined ? value : (
        (value as unknown[] | undefined)?.[Number(index)]
      );
  }
  return isObject(node) && member !== undefined ?
      { holder: node, member }
    : undefined;
};

const parts = (translation: JsonObject): JsonObject[] =>
  Array.isArray(translation.extension) ?
    translation.extension.filter((part): part is JsonObject => isObject(part))
  : [];

const isTranslationInto = (extension: unknown, language: string) => {
  if (!isObject(extension) || extension.url !== translationExtensionUrl)
    return false;
  const lang = parts(extension).find((part) => part.url === "lang")?.valueCode;
  return typeof lang === "string" && sameLanguage(lang, language);
};

/**
 * Sets the translation of the text at `path` into `language` in a document
 * draft; an empty `content` removes it. Other extensions of the string and
 * other members of the translation stay as they are.
 */
export const setTranslation = (
  document: EditorDocument,
  path: string,
  language: string,
  content: string,
): void => {
  const found = holderAt(document, path);
  if (!found) throw new RangeError(`No text at ${path}`);
  if (!holdsTranslations(found.holder, found.member))
    throw new RangeError(
      `The JSON element of ${path} cannot hold translations`,
    );
  writeTranslation(found.holder, found.member, language, content);
};

/** Sets the content of a translation extension, keeping a Markdown content Markdown. */
const setContent = (
  translation: JsonObject,
  valueKey: string,
  content: string,
): void => {
  const part = parts(translation).find((entry) => entry.url === "content");
  // Readers take `valueString` first, so only a part without one keeps Markdown.
  if (typeof part?.valueMarkdown === "string" && part.valueString === undefined)
    part.valueMarkdown = content;
  else if (part) part.valueString = content;
  else if (Array.isArray(translation.extension))
    translation.extension.push({ url: "content", [valueKey]: content });
  else translation.extension = [{ url: "content", [valueKey]: content }];
};

const hasTranslationInto = (
  element: unknown,
  language: string,
): element is JsonObject =>
  isObject(element) &&
  extensionsOf(element).some((extension) =>
    isTranslationInto(extension, language),
  );

/**
 * Removes every translation into `language` from a JSON element, also one written in another
 * case. Returns whether the element is empty then.
 */
const dropTranslations = (
  element: JsonObject,
  language: string,
  onlyFirst = false,
): boolean => {
  const extensions = extensionsOf(element);
  const first = extensions.findIndex((extension) =>
    isTranslationInto(extension, language),
  );
  const kept = extensions.filter((extension, at) =>
    onlyFirst ? at !== first : !isTranslationInto(extension, language),
  );
  if (kept.length > 0) element.extension = kept;
  else Reflect.deleteProperty(element, "extension");
  return Object.keys(element).length === 0;
};

const writeTranslation = (
  holder: JsonObject,
  member: string,
  language: string,
  content: string,
): void => {
  const elementKey = `_${member}`;
  // Clearing removes the translation that readers take, as an edit changes only that one.
  if (content === "") {
    const current = holder[elementKey];
    if (
      hasTranslationInto(current, language) &&
      dropTranslations(current, language, true)
    )
      Reflect.deleteProperty(holder, elementKey);
    return;
  }
  // A translation of Markdown is Markdown.
  const valueKey = member === "valueMarkdown" ? "valueMarkdown" : "valueString";
  const element: JsonObject =
    isObject(holder[elementKey]) ? holder[elementKey] : {};
  const extensions: unknown[] = editableExtensions(element);
  const index = extensions.findIndex((extension) =>
    isTranslationInto(extension, language),
  );
  // The first translation into the language takes the content; readers skip the others.
  if (index < 0)
    extensions.push({
      url: translationExtensionUrl,
      extension: [
        { url: "lang", valueCode: language },
        { url: "content", [valueKey]: content },
      ],
    });
  else setContent(extensions[index] as JsonObject, valueKey, content);
  holder[elementKey] = element;
};

/**
 * Finds the translations into `language` in the document, also on strings a participant does not
 * see, such as codes and hidden items, and removes them with `remove`. Elements the editor cannot
 * change stay as they are. Returns whether there is one.
 */
/**
 * Finds the translations into `language`, and removes them with `remove`: `found` tells whether
 * there are some to remove, and `kept` whether some sit in JSON elements that removal leaves as
 * they are, because they hold their extensions or translation parts in another form.
 */
const findTranslations = (
  document: EditorDocument,
  language: string,
  remove: boolean,
): { found: boolean; kept: boolean } => {
  let found = false;
  let kept = false;
  const removable = (element: unknown): element is JsonObject => {
    if (!hasTranslationInto(element, language)) return false;
    if (takesTranslations(element)) return true;
    kept = true;
    return false;
  };
  /** The JSON elements of a list of primitives, which keep their positions; an empty one is null. */
  const visitList = (holder: JsonObject, key: string, list: unknown[]) => {
    if (list.filter(removable).length === 0) return;
    // A list with entries other than objects and null is left as it is.
    if (!editableList(list)) {
      kept = true;
      return;
    }
    found = true;
    if (!remove) return;
    const entries = list.map((entry) =>
      removable(entry) && dropTranslations(entry, language) ? null : entry,
    );
    if (entries.every((entry) => entry === null))
      Reflect.deleteProperty(holder, key);
    else holder[key] = entries;
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObject(value)) return;
    for (const key of Object.keys(value)) {
      const element = value[key];
      if (key.startsWith("_") && removable(element)) {
        found = true;
        if (remove && dropTranslations(element, language))
          Reflect.deleteProperty(value, key);
      } else if (key.startsWith("_") && Array.isArray(element))
        visitList(value, key, element);
      // Translatable strings can sit inside a string's extensions, such as a Markdown text.
      visit(value[key]);
    }
  };
  visit(document.root);
  walkItems(document.items, (item) => {
    visit(item.data);
    return undefined;
  });
  return { found, kept };
};

/** Removes every translation into `language` from a document draft, so the language leaves the questionnaire. */
export const removeTranslations = (
  document: EditorDocument,
  language: string,
): void => {
  findTranslations(document, language, true);
};

/**
 * Whether `removeTranslations` would leave translations into `language` behind, because their
 * JSON elements hold extensions or translation parts in a form the editor does not change.
 */
export const keepsTranslations = (
  document: EditorDocument,
  language: string,
): boolean => findTranslations(document, language, false).kept;

/** Whether the document holds a translation into `language` that `removeTranslations` removes. */
export const hasTranslations = (
  document: EditorDocument,
  language: string,
): boolean => findTranslations(document, language, false).found;

/** Texts whose JSON element has a type that cannot hold translations. */
export const checkTranslations = (ctx: ValidationContext): ValidationIssue[] =>
  translatableTexts(ctx.questionnaire).flatMap(({ path, holder, member }) => {
    if (holdsTranslations(holder, member)) return [];
    const message = `${path} cannot take translations until its JSON element _${member} holds its extensions, and the parts of its translations, as lists of objects, with each language and content as a string`;
    const visit = ctx.items.find(
      (candidate) =>
        candidate.itemPath.join() === (itemPathOf(path) ?? []).join(),
    );
    return [
      visit ?
        itemIssue(
          visit,
          "error",
          "anvil.translation.element",
          message,
          path.slice(visit.path.length + 1),
        )
      : { severity: "error", code: "anvil.translation.element", message, path },
    ];
  });
