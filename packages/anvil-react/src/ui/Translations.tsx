//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  compareDocuments,
  type DocumentText,
  documentLanguages,
  documentTexts,
  type EditorDocument,
  hasTranslations,
  keepsTranslations,
  isTranslated,
  type QuestionnaireChange,
  sameLanguage,
  setTranslation,
  sourceLanguage,
  translationOf,
  translationProgress,
} from "@schmiedmayerlab/anvil-core";
import { Button as GroveButton } from "@schmiedmayerlab/grove-design-system/components/Button";
import { Trash2 } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  languageName,
  previewDirection,
  previewLocale,
} from "../preview/language";
import { useEditor, useEditorState } from "../store/context";
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Select,
  TextInput,
} from "./controls";
import { type UiKey, type UiText, uiMessages, useUi } from "./locale";

/** What the host adds to the translation view. */
export interface TranslationOptions {
  /** The saved version; rows whose wording differs from it are marked. */
  baseline?: EditorDocument;
  /** Host content next to a language, such as its approval. */
  renderLanguageStatus?: (language: string) => ReactNode;
  /** Why the host does not accept a language tag, or `undefined` when it does. */
  validateLanguage?: (tag: string) => string | undefined;
}

/** A label for a kind of text from the Grove FHIR catalog; a new kind shows its id. */
const textKindLabel = (t: UiText, kind: string): string => {
  const key = `kind_${kind}`;
  return key in uiMessages.en ? t(key as UiKey) : kind;
};

const direction = (tag: string) => {
  const locale = previewLocale(tag);
  return locale ? previewDirection(locale) : "ltr";
};

/** Checks a new language tag; returns the reason it cannot be added. */
const languageProblem = (
  tag: string,
  known: readonly string[],
  t: UiText,
  validate?: (tag: string) => string | undefined,
): string | undefined => {
  let canonical: string | undefined;
  try {
    canonical = Intl.getCanonicalLocales(tag)[0];
  } catch {
    return t("languageInvalid");
  }
  if (canonical !== tag)
    return t("languageCanonical", { tag: canonical ?? "" });
  if (known.some((other) => sameLanguage(other, tag)))
    return t("languageKnown");
  return validate?.(tag);
};

const LanguageInput = ({
  id,
  label,
  action,
  known,
  validate,
  onAdd,
}: {
  id: string;
  label: string;
  action: string;
  known: readonly string[];
  validate?: (tag: string) => string | undefined;
  onAdd: (tag: string) => void;
}) => {
  const { t } = useUi();
  const problemId = useId();
  const [tag, setTag] = useState("");
  const problem =
    tag === "" ? undefined : languageProblem(tag, known, t, validate);
  return (
    <form
      className="anvil-field anvil-tr-add"
      onSubmit={(event) => {
        event.preventDefault();
        if (tag === "" || problem) return;
        onAdd(tag);
        setTag("");
      }}
    >
      <label className="anvil-field-label" htmlFor={id}>
        {label}
      </label>
      <div className="anvil-tr-inline">
        <TextInput
          id={id}
          value={tag}
          placeholder={t("languagePlaceholder")}
          invalid={problem !== undefined}
          aria-describedby={problem ? problemId : undefined}
          onChange={(value) => setTag(value?.trim() ?? "")}
        />
        <Button type="submit" disabled={tag === "" || problem !== undefined}>
          {action}
        </Button>
      </div>
      {/* A status region announces a message only when it is already mounted. */}
      <p
        id={problemId}
        role="status"
        className={problem ? "anvil-field-hint anvil-sev-error" : "sr-only"}
      >
        {problem}
      </p>
    </form>
  );
};

/** The name of a text in labels: its item's linkId, its kind, and the position of an answer option. */
const textName = (
  t: UiText,
  text: { linkId?: string; kind: string; key: string; code?: string },
): string => {
  const kind = textKindLabel(t, text.kind);
  // An answer option, a unit or a value set concept is named by its code, as in the outline.
  const code =
    text.code ?? /\.answerOption\[(?:[^|\]]*\|)?([^\]]+)\]/.exec(text.key)?.[1];
  const named = code === undefined ? kind : `${kind} ${code}`;
  if (text.linkId) return `${text.linkId} ${named}`;
  // A text of a contained value set is named by the value set's id.
  const set = /^Questionnaire\.contained\[([^\]]+)\]/.exec(text.key)?.[1];
  return set === undefined ? named : `${set} ${named}`;
};

const TextRow = ({
  text,
  language,
  source,
  changed,
  onShowItem,
  onChange,
}: {
  text: DocumentText;
  language: string;
  source: string;
  changed: boolean;
  onShowItem?: (uid: string) => void;
  onChange: (content: string) => void;
}) => {
  const { t } = useUi();
  const hintId = useId();
  const sourceId = useId();
  const kind = textKindLabel(t, text.kind);
  const label = textName(t, text);
  const translated = isTranslated(text, language);
  const { itemUid, editable } = text;
  // An emptied field removes its translation only when the author leaves it, so retyping keeps
  // the translation's other data, such as its id.
  const [emptied, setEmptied] = useState(false);
  const hints = [
    !editable && t("translationBlocked"),
    !translated && t("noTranslation", { language }),
    changed && t("changedSince"),
  ].filter(Boolean);
  return (
    <li className="anvil-tr-row">
      <span className="anvil-tr-element">
        {text.linkId &&
          (onShowItem && itemUid ?
            <GroveButton
              variant="link"
              size="xs"
              className="h-auto self-start p-0"
              aria-label={t("showItem", { item: text.linkId })}
              onClick={() => onShowItem(itemUid)}
            >
              <code>{text.linkId}</code>
            </GroveButton>
          : <code>{text.linkId}</code>)}
        <span className="anvil-muted">
          {label.slice(text.linkId ? text.linkId.length + 1 : 0) || kind}
        </span>
      </span>
      <span className="anvil-tr-source">
        <span className="anvil-tr-caption">
          {t("sourceColumn", { language: source })}{" "}
        </span>
        <span id={sourceId} lang={source} dir={direction(source)}>
          {text.source}
        </span>
      </span>
      <span className="anvil-tr-target">
        <TextInput
          multiline
          rows={1}
          aria-label={t("inLanguage", { label, language })}
          value={emptied ? "" : translationOf(text, language)}
          lang={language}
          dir={direction(language)}
          disabled={!editable}
          aria-describedby={
            hints.length === 0 ? sourceId : `${sourceId} ${hintId}`
          }
          onChange={(value) => {
            setEmptied(!value);
            if (value) onChange(value);
          }}
          onBlur={() => {
            if (!emptied) return;
            setEmptied(false);
            onChange("");
          }}
        />
        {hints.length > 0 && (
          <span id={hintId} className="anvil-field-hint">
            {hints.join(". ")}
          </span>
        )}
      </span>
    </li>
  );
};

/** Every text a participant sees next to its translation into the edited language. */
export const Translations = ({
  baseline,
  renderLanguageStatus,
  validateLanguage,
  onShowItem,
}: TranslationOptions & {
  /** Shows the item with this uid in the items view. */
  onShowItem?: (uid: string) => void;
}) => {
  const { store, confirm } = useEditor();
  const { t, locale: uiLocale } = useUi();
  const {
    document,
    language: chosen,
    addedLanguages,
    session,
  } = useEditorState((state) => state);
  const filterId = useId();
  // The texts that lacked a translation when the filter was turned on stay listed while they are filled in.
  const [missingFilter, setMissingFilter] = useState<{
    store: typeof store;
    session: number;
    language: string;
    paths: ReadonlySet<string>;
  }>();
  const addId = `${filterId}-add`;
  const focusAdd = () =>
    requestAnimationFrame(() =>
      globalThis.document.getElementById(addId)?.focus(),
    );
  const source = sourceLanguage(document);
  const texts = documentTexts(document);
  // The edited language stays listed while its last translation is cleared.
  const languages = useMemo(
    () =>
      documentLanguages(document, [
        ...addedLanguages,
        ...(chosen === null ? [] : [chosen]),
      ]),
    [document, addedLanguages, chosen],
  );
  const translations = source === undefined ? languages : languages.slice(1);
  const language =
    chosen === null ? undefined : (
      translations.find((tag) => sameLanguage(tag, chosen))
    );
  const before = useMemo(
    () =>
      baseline &&
      new Map(documentTexts(baseline).map((text) => [text.key, text])),
    [baseline],
  );

  if (source === undefined) {
    return (
      <div className="anvil-translations">
        <p>
          {document.root.language === undefined ?
            t("noSourceLanguage")
          : t("invalidSourceLanguage")}
        </p>
        <LanguageInput
          id={addId}
          label={t("sourceLanguage")}
          action={t("setSourceLanguage")}
          known={languages}
          validate={validateLanguage}
          onAdd={(tag) => {
            store.updateRoot(
              (root) => {
                root.language = tag;
              },
              { label: `Set the source language to ${tag}` },
            );
            focusAdd();
          }}
        />
      </div>
    );
  }

  const filter =
    (
      missingFilter?.store === store &&
      missingFilter.session === session &&
      language &&
      sameLanguage(missingFilter.language, language)
    ) ?
      missingFilter.paths
    : undefined;
  // A key names a text across versions; a repeated linkId can make it repeat, and then the path tells rows apart.
  const keyCounts = new Map<string, number>();
  for (const text of texts)
    keyCounts.set(text.key, (keyCounts.get(text.key) ?? 0) + 1);
  const rowKey = (text: DocumentText) =>
    (keyCounts.get(text.key) ?? 0) > 1 ? text.path : text.key;
  const shown =
    filter && language ?
      texts.filter(
        (text) => filter.has(rowKey(text)) || !isTranslated(text, language),
      )
    : texts;
  const remove = async (tag: string) => {
    // A language without translations is only an added one, and its removal changes nothing.
    if (hasTranslations(document, tag)) {
      const ok = await confirm({
        title: t("removeLanguageTitle", { language: tag }),
        message: t("removeLanguageMessage", { language: tag }),
        confirmLabel: t("removeLanguageConfirm"),
        danger: true,
      });
      // A questionnaire loaded meanwhile keeps its translations.
      if (!ok || store.getState().session !== session) return;
    }
    store.removeLanguage(tag);
    focusAdd();
  };

  return (
    <div className="anvil-translations">
      <div className="anvil-tr-bar">
        {translations.length > 0 && (
          <Field label={t("editedLanguage")} htmlFor={`${filterId}-language`}>
            <Select
              id={`${filterId}-language`}
              value={language}
              emptyLabel={languageName(source, uiLocale)}
              options={translations.map((tag) => ({
                value: tag,
                label: languageName(tag, uiLocale),
              }))}
              onChange={(tag) => store.setLanguage(tag ?? null)}
            />
          </Field>
        )}
        <LanguageInput
          id={addId}
          label={t("addLanguage")}
          action={t("addLanguageAction")}
          known={languages}
          validate={validateLanguage}
          onAdd={(tag) => {
            store.addLanguage(tag);
            store.setLanguage(tag);
          }}
        />
      </div>
      {translations.length === 0 ?
        <p className="anvil-muted">{t("noTranslations")}</p>
      : <ul className="anvil-tr-languages">
          {translations.map((tag) => {
            const { translated, total } = translationProgress(document, tag);
            // A translation in an element the editor cannot change would stay after the removal.
            const kept = keepsTranslations(document, tag);
            return (
              <li key={tag}>
                <span className="anvil-tr-language">
                  {languageName(tag, uiLocale)}
                </span>
                <span>
                  {t("progress", { translated, total })}
                  {translated === total ? `, ${t("complete")}` : ""}
                </span>
                {renderLanguageStatus?.(tag)}
                <IconButton
                  icon={Trash2}
                  variant="danger"
                  label={t("removeLanguage", { language: tag })}
                  {...(kept ?
                    { disabled: true, tooltip: t("removeLanguageBlocked") }
                  : {})}
                  onClick={() => void remove(tag)}
                />
              </li>
            );
          })}
        </ul>
      }
      {language === undefined ?
        translations.length > 0 && (
          <p className="anvil-muted">{t("chooseLanguage", { source })}</p>
        )
      : <>
          <Checkbox
            label={t("onlyMissing", { language })}
            checked={filter !== undefined}
            onChange={(on) =>
              setMissingFilter(
                on ?
                  {
                    store,
                    session,
                    language,
                    paths: new Set(
                      texts
                        .filter((text) => !isTranslated(text, language))
                        .map(rowKey),
                    ),
                  }
                : undefined,
              )
            }
          />
          {shown.length === 0 ?
            <p className="anvil-muted">
              {filter ? t("allTranslated", { language }) : t("noTexts")}
            </p>
          : <>
              <div aria-hidden className="anvil-tr-head">
                <span>{t("element")}</span>
                <span>{t("sourceColumn", { language: source })}</span>
                <span>{languageName(language, uiLocale)}</span>
              </div>
              <ul
                className="anvil-tr-rows"
                aria-label={t("textsIn", { source, language })}
              >
                {shown.map((text) => {
                  const previous = before?.get(text.key);
                  const changed =
                    before !== undefined &&
                    (previous?.source !== text.source ||
                      (translationOf(previous, language) ?? "") !==
                        (translationOf(text, language) ?? ""));
                  return (
                    <TextRow
                      key={`${language}:${rowKey(text)}`}
                      text={text}
                      language={language}
                      source={source}
                      changed={changed}
                      onShowItem={onShowItem}
                      onChange={(content) => {
                        // A row that is edited stays listed under the filter.
                        if (filter && !filter.has(rowKey(text)))
                          setMissingFilter(
                            (current) =>
                              current && {
                                ...current,
                                paths: new Set([
                                  ...current.paths,
                                  rowKey(text),
                                ]),
                              },
                          );
                        store.update(
                          (draft) => {
                            setTranslation(draft, text.path, language, content);
                          },
                          {
                            coalesce: `translation:${text.path}:${language}`,
                            label: `Changed the ${language} text of ${text.linkId ?? text.kind}`,
                          },
                        );
                      }}
                    />
                  );
                })}
              </ul>
            </>
          }
        </>
      }
    </div>
  );
};

const sourceChange = {
  added: "changeTextAdded",
  removed: "changeTextRemoved",
  changed: "changeSource",
} as const;

/** The changes since the saved version, wording first. */
export const Changes = ({
  baseline,
  baselineText,
}: {
  baseline: EditorDocument;
  /** The saved version's JSON, which keeps the spelling of its numbers. */
  baselineText: string;
}) => {
  const { t } = useUi();
  const headingId = useId();
  const { store } = useEditor();
  const { document, revision } = useEditorState((state) => state);
  // An edit of a number's digits alone changes the revision but not the document.
  const edited = useMemo(
    () => ({ document, text: store.text(), revision }),
    [store, document, revision],
  );
  const changes = useMemo(
    () =>
      compareDocuments(baseline, edited.document, {
        baseline: baselineText,
        edited: edited.text,
      }),
    [baseline, baselineText, edited],
  );
  if (changes.length === 0)
    return <p className="anvil-empty">{t("noChanges")}</p>;
  const name = (change: {
    linkId?: string;
    text: string;
    key: string;
    code?: string;
  }) => textName(t, { ...change, kind: change.text });
  const line = (change: QuestionnaireChange): string => {
    switch (change.kind) {
      case "source":
        return t(sourceChange[change.change], { text: name(change) });
      case "translation":
        return t("changeTranslation", {
          text: name(change),
          language: change.language,
        });
      case "added":
        return t("changeAdded", { item: change.item });
      case "removed":
        return t("changeRemoved", { item: change.item });
      case "reordered":
        return t("changeReordered", { item: change.item });
      case "moved":
        return change.parent === undefined ?
            t("changeMovedTop", { item: change.item })
          : t("changeMovedInto", { item: change.item, parent: change.parent });
      case "changed":
        return t("changeElements", {
          item: change.item,
          elements: change.elements.join(", "),
        });
      case "details":
        return t("changeDetails", { elements: change.elements.join(", ") });
    }
  };
  const wording = changes.filter(
    (change) => change.kind === "source" || change.kind === "translation",
  );
  const structure = changes.filter(
    (change) => change.kind !== "source" && change.kind !== "translation",
  );
  return (
    <div className="anvil-changes">
      {[
        { title: t("wordingChanges"), list: wording },
        { title: t("structureChanges"), list: structure },
      ].map(
        ({ title, list }, index) =>
          list.length > 0 && (
            <section key={title} aria-labelledby={`${headingId}-${index}`}>
              <h3 id={`${headingId}-${index}`}>{title}</h3>
              <ul>
                {list.map((change) => (
                  <li key={JSON.stringify(change)}>{line(change)}</li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
};
