//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  allowedInitialTypes,
  answerUnitIndex,
  hasUnevaluatedExpression,
  hasUnits,
  type EditorDocument,
  newUid,
  previewOccurrences,
  previewResponseItems,
  sameLanguage,
  type PreviewOccurrence,
  initialAnswerEntries,
  documentLanguages,
  isObject,
  isValidPreviewIntegerValue,
  isValidPreviewTemporalValue,
  type Quantity,
  type ItemData,
  type PreviewAnswer,
  unitChoices,
  valuesEqual,
  walkItems,
} from "@schmiedmayerlab/anvil-core";
import { NativeSelect } from "@schmiedmayerlab/grove-design-system/components/NativeSelect";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { type PreviewResultRenderer } from "../host";
import {
  useDocument,
  useEditor,
  useEditorState,
  useSelection,
} from "../store/context";
import { Button, Checkbox } from "../ui/controls";
import { useUi } from "../ui/locale";
import {
  type AnswerWithOrigin,
  DefaultControl,
  fromOption,
  optionEntries,
  type OptionEntry,
  PreviewLabelContext,
  PreviewReaderContext,
  PreviewRequiredContext,
} from "./controls";
import { type DefaultAnswer, identifyDefaults } from "./defaults";
import {
  languageName,
  localeTag,
  previewDirection,
  previewLocale,
  sameTag,
  previewText,
} from "./language";

const matchesOption = (
  answer: PreviewAnswer,
  entries: readonly OptionEntry[],
): boolean =>
  entries.some(
    (entry) =>
      answer.type === entry.answer.type &&
      valuesEqual(answer.type, answer.value, entry.answer.value),
  );

const reconcileOverrides = (
  item: ItemData,
  document: EditorDocument,
  overrides: AnswerWithOrigin[],
): AnswerWithOrigin[] => {
  if (overrides.length === 0) return overrides;
  const types = allowedInitialTypes(item.type);
  const entries = optionEntries(item, document);
  const restrictToOptions =
    item.type === "choice" ||
    item.type === "open-choice" ||
    (item.answerOption?.length ?? 0) > 0;
  const valid = overrides.filter((answer) => {
    if (!types.some((type) => type === answer.type)) return false;
    if (answer[fromOption]) return matchesOption(answer, entries);
    if (item.type === "open-choice" && answer.type === "String") return true;
    return !restrictToOptions || matchesOption(answer, entries);
  });
  if (item.repeats !== true && valid.length > 1) return valid.slice(0, 1);
  return valid.length === overrides.length ? overrides : valid;
};

const identifyAnswers = (
  occurrence: PreviewOccurrence,
  doc: EditorDocument,
  next: AnswerWithOrigin[],
): AnswerWithOrigin[] => {
  const options = optionEntries(occurrence.item.data, doc);
  const previous: AnswerWithOrigin[] = [...occurrence.answers];
  // The one answer of a question keeps its key when it changes, and with it the answers beneath.
  const [only] =
    occurrence.item.data.repeats === true ? [] : occurrence.answers;
  return next.map((answer) => {
    const origin = answer[fromOption] ?? matchesOption(answer, options);
    const index = previous.findIndex((old) =>
      answer.key !== undefined ?
        old.key === answer.key
      : old.type === answer.type &&
        (old[fromOption] ?? matchesOption(old, options)) === origin &&
        valuesEqual(answer.type, old.value, answer.value),
    );
    const [old] = index < 0 ? [] : previous.splice(index, 1);
    const key = old?.key ?? only?.key ?? newUid();
    return { ...answer, [fromOption]: origin, key };
  });
};

interface ItemProps {
  occurrence: PreviewOccurrence;
  setAnswers: (
    occurrence: PreviewOccurrence,
    answers: AnswerWithOrigin[],
  ) => void;
  changeGroup: (
    group: NonNullable<PreviewOccurrence["group"]>,
    remove: boolean,
  ) => void;
  showDisabled: boolean;
  depth: number;
  locale?: Intl.Locale;
}

const PreviewItemView = ({
  occurrence,
  setAnswers,
  changeGroup,
  showDisabled,
  depth,
  locale,
}: ItemProps) => {
  const { locale: uiLocale, t } = useUi();
  const { registry, store } = useEditor();
  const document = useDocument();
  const { item, group } = occurrence;
  const inputId = useId();
  const labelId = `${inputId}-label`;
  const isEnabled = occurrence.state === "enabled";
  if (!isEnabled && !showDisabled) return null;

  const data = item.data;
  const props = {
    item: data,
    answers: occurrence.answers,
    setAnswers: (next: PreviewAnswer[]) => setAnswers(occurrence, next),
    inputId,
    disabled: !isEnabled || data.readOnly === true,
    registry,
    document,
    locale,
  };
  const renderer = registry.previewRendererFor(data);
  const select = () => store.select(item.uid);
  const renderChildren = (entries: readonly PreviewOccurrence[]) =>
    entries.map((child) => (
      <PreviewItem
        key={child.key}
        occurrence={child}
        setAnswers={setAnswers}
        changeGroup={changeGroup}
        showDisabled={showDisabled}
        depth={depth + 1}
        locale={locale}
      />
    ));
  const children =
    occurrence.answers.length > 1 && occurrence.children.length > 0 ?
      occurrence.answers.map((answer, index) => (
        <fieldset key={answer.key} className="anvil-pv-answer-children">
          <legend lang={uiLocale}>
            {t("answerInstance", { number: index + 1 })}
          </legend>
          {renderChildren(
            occurrence.children.filter((child) => child.answerIndex === index),
          )}
        </fieldset>
      ))
    : renderChildren(occurrence.children);

  const className = cn(
    "anvil-pv-item",
    `anvil-pv-${data.type}`,
    !isEnabled && "anvil-pv-disabled",
  );
  if (renderer?.replacesItem) {
    const Component = renderer.component;
    return (
      <div className={className} data-uid={item.uid}>
        <Component {...props} />
      </div>
    );
  }

  const prefix = previewText(data.prefix, data._prefix, locale);
  const text = previewText(data.text, data._text, locale);
  const label = (
    <>
      {prefix && <span className="anvil-pv-prefix">{prefix} </span>}
      {text ?? <span className="anvil-muted">{data.linkId}</span>}
      {data.required && (
        <span
          className="anvil-pv-required"
          aria-label={t("required")}
          lang={uiLocale}
        >
          {" "}
          *
        </span>
      )}
    </>
  );
  const Control = renderer?.component ?? DefaultControl;

  if (data.type === "group") {
    return (
      <fieldset className={className} data-uid={item.uid}>
        <legend
          className={depth === 0 ? "anvil-pv-heading" : "anvil-pv-subheading"}
          onClick={select}
        >
          {label}
          {group && group.count > 1 && (
            <span lang={uiLocale}>
              {" "}
              {t("groupInstance", { number: group.index + 1 })}
            </span>
          )}
        </legend>
        {renderer && <Control {...props} />}
        {children}
        {group && isEnabled && data.readOnly !== true && (
          <div className="anvil-pv-instance-actions" lang={uiLocale}>
            {group.index === 0 && (
              <Button
                icon={Plus}
                size="sm"
                onClick={() => changeGroup(group, false)}
              >
                {t("addGroup")}
              </Button>
            )}
            {group.count > 1 && (
              <Button
                icon={Trash2}
                size="sm"
                onClick={() => changeGroup(group, true)}
              >
                {t("removeGroup", { number: group.index + 1 })}
              </Button>
            )}
          </div>
        )}
      </fieldset>
    );
  }
  if (data.type === "display") {
    return (
      <div className={className} data-uid={item.uid}>
        <p className="anvil-pv-display" onClick={select}>
          {label}
        </p>
        {renderer && <Control {...props} />}
        {children}
      </div>
    );
  }
  return (
    <div className={className} data-uid={item.uid}>
      <label
        className="anvil-pv-label"
        id={labelId}
        htmlFor={inputId}
        onClick={(event) => {
          select();
          // A label only focuses form elements; a radio group or a slider takes the focus on its tab
          // stop, and a group of checkboxes on its first checkbox.
          const control =
            event.currentTarget.ownerDocument.getElementById(inputId);
          if (control && !("labels" in control))
            (control.matches('[tabindex="0"]') ? control : (
              (control.querySelector<HTMLElement>('[tabindex="0"]') ??
              control.querySelector<HTMLElement>('[role="checkbox"]:enabled'))
            )
            )?.focus();
        }}
      >
        {label}
      </label>
      <PreviewLabelContext value={labelId}>
        <PreviewRequiredContext value={data.required === true}>
          <Control {...props} />
        </PreviewRequiredContext>
      </PreviewLabelContext>
      {children.length > 0 && (
        <div className="anvil-pv-children">{children}</div>
      )}
    </div>
  );
};

/** Answers are rebuilt for every occurrence; their key, type, value and origin say whether one changed. */
const sameAnswer = (a: AnswerWithOrigin, b: AnswerWithOrigin): boolean =>
  a.key === b.key &&
  a.type === b.type &&
  a.value === b.value &&
  a[fromOption] === b[fromOption];

const sameAnswers = (
  a: readonly AnswerWithOrigin[],
  b: readonly AnswerWithOrigin[],
): boolean =>
  a.length === b.length &&
  a.every((answer, i) => {
    const other = b[i];
    return other !== undefined && sameAnswer(answer, other);
  });

/**
 * Whether an occurrence and its subtree show the same as before. The occurrences and their
 * answers are rebuilt on every answer; items keep their identity, and answer values keep theirs
 * unless the answer changed.
 */
const sameOccurrence = (a: PreviewOccurrence, b: PreviewOccurrence): boolean =>
  a === b ||
  (a.key === b.key &&
    a.item === b.item &&
    a.state === b.state &&
    a.answerIndex === b.answerIndex &&
    a.group?.key === b.group?.key &&
    a.group?.id === b.group?.id &&
    a.group?.index === b.group?.index &&
    a.group?.count === b.group?.count &&
    sameAnswers(a.answers, b.answers) &&
    a.children.length === b.children.length &&
    a.children.every((child, i) => {
      const other = b.children[i];
      return other !== undefined && sameOccurrence(child, other);
    }));

/** An item renders again only when its own occurrence, or one below it, changed. */
const PreviewItem = memo(
  PreviewItemView,
  (previous, next) =>
    previous.setAnswers === next.setAnswers &&
    previous.changeGroup === next.changeGroup &&
    previous.showDisabled === next.showDisabled &&
    previous.depth === next.depth &&
    (previous.locale && localeTag(previous.locale)) ===
      (next.locale && localeTag(next.locale)) &&
    sameOccurrence(previous.occurrence, next.occurrence),
);

/** A live, fillable rendering of the questionnaire, with enableWhen logic applied. */
export const Preview = ({
  renderResult,
}: {
  renderResult?: PreviewResultRenderer;
}) => {
  const { locale: uiLocale, t } = useUi();
  const { store } = useEditor();
  const {
    document: doc,
    session,
    revision,
    language,
    addedLanguages,
  } = useEditorState((state) => state);
  const [answerState, setAnswerState] = useState(() => ({
    owner: { store, session, generation: 0 },
    overrides: new Map<string, AnswerWithOrigin[]>(),
    groups: new Map<string, string[]>(),
    defaults: new Map<string, readonly DefaultAnswer[]>(),
  }));
  // The source is shown as written, also when a translation into its language exists, and a
  // language that is the questionnaire's own in canonical form reads the source too.
  const chosen = useMemo(() => previewLocale(language), [language]);
  const written = previewLocale(doc.root.language);
  const translation =
    chosen && !(written && sameTag(chosen, written)) ? chosen : undefined;
  const locale = translation ?? written;
  // The host learns the language the reader chose, as written, also where the source serves it.
  const reported = chosen ?? written;
  const title = previewText(doc.root.title, doc.root._title, translation);
  // The languages the texts translate into, as the translation view lists them.
  const languages = useMemo(
    () =>
      documentLanguages(doc, addedLanguages).filter(
        (tag) =>
          previewLocale(tag) !== undefined &&
          !(
            typeof doc.root.language === "string" &&
            sameLanguage(tag, doc.root.language)
          ),
      ),
    [doc, addedLanguages],
  );
  // Tags keep the way they are written, so `tl` and `fil` stay two languages.
  const selected =
    language === null || chosen === undefined ?
      ""
    : (languages.find((tag) => sameLanguage(tag, language)) ?? language);
  const { owner, overrides, groups, defaults } = answerState;
  const ownsAnswers = owner.store === store && owner.session === session;
  const [showDisabled, setShowDisabled] = useState(false);

  const resetAnswers = () =>
    setAnswerState({
      owner: { store, session, generation: owner.generation + 1 },
      overrides: new Map(),
      groups: new Map(),
      defaults: new Map(),
    });

  // The text holds the exact digits of the decimals that conditions compare with. An edit of
  // their spelling alone changes the revision but not the document.
  const draft = useMemo(
    () => ({ questionnaire: store.text(), revision }),
    [store, revision],
  );
  const source = draft.questionnaire;
  const { roots, nextOverrides, nextGroups, nextDefaults, hasExpressions } =
    useMemo(() => {
      const nextDefaults = new Map<string, readonly DefaultAnswer[]>();
      const declaredUnits = new Map<string, ReturnType<typeof unitChoices>>();
      let hasExpressions = false;
      walkItems(doc.items, ({ uid, data }) => {
        if (data.type === "quantity" && hasUnits(data))
          declaredUnits.set(uid, unitChoices(data, doc));
        if (hasUnevaluatedExpression(data)) hasExpressions = true;
        const entries = identifyDefaults(
          initialAnswerEntries(data, doc.root),
          defaults.get(uid),
        );
        if (entries.length) nextDefaults.set(uid, entries);
      });
      const nextOverrides = new Map<string, AnswerWithOrigin[]>();
      const nextGroups = new Map<string, string[]>();
      const roots = previewOccurrences(doc.items, {
        root: doc.root,
        source,
        groupInstances: ({ key }) => {
          const saved = groups.get(key);
          if (saved) nextGroups.set(key, saved);
          return saved;
        },
        isAnswerActive: ({ item, key }, answer) => {
          // Keep the draft visible in its input without applying it to branches. A starting
          // answer counts as Grove counts it, also with a day its month does not have.
          if (
            answer.type === "Date" ||
            answer.type === "DateTime" ||
            answer.type === "Time"
          )
            return (
              !nextOverrides.has(key) ||
              item.data.type === "choice" ||
              item.data.type === "open-choice" ||
              isValidPreviewTemporalValue(answer.type, answer.value)
            );
          // An entered number that is no integer stays a draft as well; a selected option is no entry.
          if (
            answer.type === "Integer" &&
            nextOverrides.has(key) &&
            !(answer as AnswerWithOrigin)[fromOption]
          )
            return isValidPreviewIntegerValue(answer.value);
          const units = declaredUnits.get(item.uid);
          const { value } = answer;
          if (answer.type !== "Quantity" || !isObject<Quantity>(value))
            return !units;
          // A unit without a number, such as the default unit of the question, is no answer.
          return (
            Number.isFinite(value.value) &&
            // A starting answer counts whatever units the control offers.
            (!units ||
              !nextOverrides.has(key) ||
              answerUnitIndex(units, item.data, value, doc.root) >= 0)
          );
        },
        answers: ({ item, key }) => {
          const saved = overrides.get(key);
          const current = saved && reconcileOverrides(item.data, doc, saved);
          if (current) {
            nextOverrides.set(key, current);
            return current;
          }
          return nextDefaults.get(item.uid)?.map(({ answer }) => answer);
        },
      });
      return { roots, nextOverrides, nextGroups, nextDefaults, hasExpressions };
    }, [doc, overrides, groups, defaults, source]);

  const hasResult = renderResult !== undefined;
  const responseItems = useMemo(
    () => (hasResult ? previewResponseItems(roots) : []),
    [hasResult, roots],
  );

  // Closing a response container removes its answers. Reopening the same choice starts fresh.
  const overridesChanged =
    nextOverrides.size !== overrides.size ||
    [...nextOverrides].some(([key, value]) => overrides.get(key) !== value);
  const defaultsChanged =
    nextDefaults.size !== defaults.size ||
    [...nextDefaults].some(([uid, entries]) => defaults.get(uid) !== entries);
  if (!ownsAnswers) {
    resetAnswers();
  } else if (
    overridesChanged ||
    defaultsChanged ||
    nextGroups.size !== groups.size
  ) {
    setAnswerState({
      owner,
      overrides: nextOverrides,
      groups: nextGroups,
      defaults: nextDefaults,
    });
  }

  // Stable between answers, so items that an answer does not affect skip rendering.
  const setAnswers = useCallback(
    (occurrence: PreviewOccurrence, next: AnswerWithOrigin[]) => {
      if (store.getState().session !== session) return;
      setAnswerState((prev) => {
        if (prev.owner !== owner) return prev;
        const nextOverrides = new Map(prev.overrides);
        nextOverrides.set(
          occurrence.key,
          identifyAnswers(occurrence, doc, next),
        );
        return { ...prev, overrides: nextOverrides };
      });
    },
    [store, session, owner, doc],
  );

  const changeGroup = useCallback(
    (group: NonNullable<PreviewOccurrence["group"]>, remove: boolean) => {
      if (store.getState().session !== session) return;
      setAnswerState((prev) => {
        if (prev.owner !== owner) return prev;
        const updated = new Map(prev.groups);
        const current = updated.get(group.key) ?? [group.id];
        if (remove && current.length < 2) return prev;
        updated.set(
          group.key,
          remove ?
            current.filter((id) => id !== group.id)
          : [...current, newUid()],
        );
        return { ...prev, groups: updated };
      });
    },
    [store, session, owner],
  );

  // Show the item selected elsewhere, also when Preview opens after the selection.
  const selection = useSelection();
  const formRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const clickedRef = useRef<string>(undefined);
  // The selection last brought into view; one that Preview hides waits until it is shown.
  const shownRef = useRef<string>(undefined);
  useEffect(() => {
    const clicked = clickedRef.current;
    clickedRef.current = undefined;
    // An item clicked here is in view already, perhaps as a later instance of a group.
    if (!selection || selection === clicked) {
      shownRef.current = selection ?? undefined;
      return;
    }
    if (selection === shownRef.current) return;
    // A selection that Preview does not show yet is remembered by being none.
    shownRef.current = undefined;
    const item = `[data-uid=${JSON.stringify(selection)}]`;
    // The toolbar stays above the items while they scroll and covers what lies beneath it.
    const covered = toolbarRef.current?.offsetHeight ?? 0;
    // The whole item, then its heading, which matters for a group taller than the panel.
    for (const selector of [item, `${item} > :first-child`]) {
      const target = formRef.current?.querySelector<HTMLElement>(selector);
      // Some environments, such as jsdom, do not implement scrollIntoView.
      if (!target || !("scrollIntoView" in target)) continue;
      target.style.scrollMarginTop = `${covered}px`;
      target.scrollIntoView({ block: "nearest" });
      shownRef.current = selection;
    }
    // Showing hidden items or an answer that enables an item can show the selection.
  }, [selection, showDisabled, roots]);

  return (
    <div className="anvil-preview" lang={uiLocale}>
      <div ref={toolbarRef} className="anvil-panel-toolbar">
        {(languages.length > 0 || selected) && (
          <label className="anvil-pv-language">
            {t("language")}
            <NativeSelect
              className="h-8 w-auto max-w-full px-2 py-0"
              value={selected}
              onChange={(event) =>
                store.setLanguage(event.target.value || null)
              }
            >
              <option value="">
                {t("source")}
                {doc.root.language ?
                  `: ${languageName(doc.root.language, uiLocale)}`
                : ""}
              </option>
              {selected && !languages.includes(selected) && (
                <option value={selected}>
                  {languageName(selected, uiLocale)}
                </option>
              )}
              {languages.map((tag) => (
                <option key={tag} value={tag}>
                  {languageName(tag, uiLocale)}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        <Checkbox
          label={t("hidden")}
          checked={showDisabled}
          onChange={(v) => setShowDisabled(v === true)}
        />
        <Button size="sm" icon={RotateCcw} onClick={resetAnswers}>
          {t("reset")}
        </Button>
      </div>
      {hasExpressions && (
        <p className="anvil-pv-expression-note">{t("expressionWarning")}</p>
      )}
      <div
        key={owner.generation}
        ref={formRef}
        onClick={(event) => {
          const uid =
            event.target instanceof Element ?
              event.target.closest<HTMLElement>("[data-uid]")?.dataset.uid
            : undefined;
          // The item's own handler has selected it by now, if it does so at all.
          clickedRef.current =
            uid && uid === (store.getState().selection ?? "") ? uid : undefined;
        }}
        className="anvil-pv-form"
        lang={locale?.toString()}
        dir={locale && previewDirection(locale)}
      >
        {title && <h2 className="anvil-pv-title">{title}</h2>}
        {doc.items.length === 0 && (
          <p className="anvil-muted" lang={uiLocale}>
            {t("addItems")}
          </p>
        )}
        <PreviewReaderContext value={chosen}>
          {roots.map((occurrence) => (
            <PreviewItem
              key={occurrence.key}
              occurrence={occurrence}
              setAnswers={setAnswers}
              changeGroup={changeGroup}
              showDisabled={showDisabled}
              depth={0}
              locale={translation}
            />
          ))}
        </PreviewReaderContext>
      </div>
      {ownsAnswers &&
        renderResult?.({
          ...draft,
          items: responseItems,
          language: reported && localeTag(reported),
        })}
    </div>
  );
};
