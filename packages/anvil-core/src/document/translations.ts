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
import { itemAtPath, walkItems } from "./tree";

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

/**
 * Whether a string's JSON element can hold translations as readers find them: it is absent, or an
 * object whose extension list and the parts of its translations are editable lists.
 */
const takesTranslations = (element: unknown): boolean =>
  element === undefined ||
  (isObject(element) &&
    editableList(element.extension) &&
    extensionsOf(element).every(
      (extension) =>
        !isObject(extension) ||
        extension.url !== translationExtensionUrl ||
        editableList(extension.extension),
    ));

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
    case "include":
      return text(entry.system);
    case "concept":
      return text(entry.code);
    case "contains":
      return codeName(entry);
    default:
      return undefined;
  }
};

/**
 * How an entry of a list is named in a key: an answer option by its system
 * and code or its string value, an extension by its URL and occurrence, a
 * contained resource by its id, a value set include by its system, a concept by
 * its code and an expansion entry by its system and code, and anything else, or
 * a name that repeats in the list, by position.
 */
const entryName = (list: unknown, name: string, index: number): string => {
  const entries: unknown[] = Array.isArray(list) ? list : [];
  const nameOf = (entry: unknown, at: number): string => {
    if (!isObject(entry)) return String(at);
    if (name === "extension" && typeof entry.url === "string") {
      const { url } = entry;
      // A coded extension, such as a unit option, is named by its code.
      const coded = codeName(entry.valueCoding);
      if (coded !== undefined) return `${url}#${coded}`;
      const occurrence = entries
        .slice(0, at)
        .filter((other) => isObject(other) && other.url === url).length;
      return `${url}#${occurrence}`;
    }
    return identity(name, entry) ?? String(at);
  };
  const own = nameOf(entries[index], index);
  const repeats =
    entries.filter((entry, at) => nameOf(entry, at) === own).length > 1;
  return repeats ? String(index) : own;
};

/**
 * The path from the text's own item, named by linkId, with answer options and
 * extensions named by what they are: a text keeps its key when its item moves
 * or another entry is inserted before it.
 */
const keyOf = (path: string, document: EditorDocument): string => {
  const steps = path.split(".").slice(1);
  let node: unknown = document.root;
  let items = document.items;
  let key = "Questionnaire";
  for (const step of steps) {
    const match = /^([A-Za-z]\w*)(?:\[(\d+)\])?$/.exec(step);
    const [, name = step, index] = match ?? [];
    if (name === "item" && index !== undefined) {
      const item = items[Number(index)];
      node = item?.data;
      items = item?.children ?? [];
      // A text's own item names it, so ancestors are not part of the key.
      key =
        item?.data.linkId ?
          `Questionnaire.item[${item.data.linkId}]`
        : `${key}.${step}`;
      continue;
    }
    const container = isObject(node) ? node : {};
    const value =
      typeof container[name] === "object" && container[name] !== null ?
        container[name]
      : container[`_${name}`];
    if (index === undefined) {
      key += `.${name}`;
      node = value;
    } else {
      key += `.${name}[${entryName(value, name, Number(index))}]`;
      node =
        Array.isArray(value) ? (value as unknown[])[Number(index)] : undefined;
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
        key: keyOf(text.path, document),
        source: text.source,
        ...(typeof text.holder.code === "string" ?
          { code: text.holder.code }
        : {}),
        ...(item ? { itemUid: item.uid, linkId: item.data.linkId } : {}),
        translations,
        editable: holdsTranslations(text.holder, text.member),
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
    // A step into a primitive, or into one that is absent, goes into its JSON element `_name`.
    const value =
      typeof node[name] === "object" && node[name] !== null ?
        node[name]
      : node[`_${name}`];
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
  // Readers take a `valueString` that is present first, so only a part without one keeps Markdown.
  if (
    typeof part?.valueMarkdown === "string" &&
    (part.valueString === undefined || part.valueString === null)
  )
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
const dropTranslations = (element: JsonObject, language: string): boolean => {
  const kept = extensionsOf(element).filter(
    (extension) => !isTranslationInto(extension, language),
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
  if (content === "") {
    const current = holder[elementKey];
    if (
      hasTranslationInto(current, language) &&
      dropTranslations(current, language)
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
  // The first translation into the language takes the content, and the others go.
  for (let at = extensions.length - 1; at > index; at--)
    if (isTranslationInto(extensions[at], language)) extensions.splice(at, 1);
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
const findTranslations = (
  document: EditorDocument,
  language: string,
  remove: boolean,
): boolean => {
  let found = false;
  const removable = (element: unknown): element is JsonObject =>
    hasTranslationInto(element, language) && takesTranslations(element);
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
      } else if (
        key.startsWith("_") &&
        Array.isArray(element) &&
        element.some(removable)
      ) {
        found = true;
        if (remove) {
          // The elements of a list of primitives keep their positions; an empty one is null.
          const entries = element.map((entry: unknown) =>
            removable(entry) && dropTranslations(entry, language) ?
              null
            : entry,
          );
          if (entries.every((entry) => entry === null))
            Reflect.deleteProperty(value, key);
          else value[key] = entries;
        }
      }
      // Translatable strings can sit inside a string's extensions, such as a Markdown text.
      visit(value[key]);
    }
  };
  visit(document.root);
  walkItems(document.items, (item) => {
    visit(item.data);
    return undefined;
  });
  return found;
};

/** Removes every translation into `language` from a document draft, so the language leaves the questionnaire. */
export const removeTranslations = (
  document: EditorDocument,
  language: string,
): void => {
  findTranslations(document, language, true);
};

/** Whether the document holds a translation into `language` that `removeTranslations` removes. */
export const hasTranslations = (
  document: EditorDocument,
  language: string,
): boolean => findTranslations(document, language, false);

/** Texts whose JSON element has a type that cannot hold translations. */
export const checkTranslations = (ctx: ValidationContext): ValidationIssue[] =>
  translatableTexts(ctx.questionnaire).flatMap(({ path, holder, member }) => {
    if (holdsTranslations(holder, member)) return [];
    const message = `${path} cannot take translations until its JSON element _${member} holds its extensions, and the parts of its translations, as lists of objects`;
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
