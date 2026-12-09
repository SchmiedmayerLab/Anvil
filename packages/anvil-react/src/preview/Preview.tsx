//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  allowedInitialTypes,
  computeEnabled,
  type EditorDocument,
  type EditorItem,
  initialAnswers,
  type ItemData,
  type PreviewAnswer,
  resolveValueSet,
  valuesEqual,
  walkItems,
} from "@schmiedmayerlab/anvil-core";
import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useDocument, useEditor, useEditorState } from "../store/context";
import { Button, Checkbox, cx } from "../ui/controls";
import {
  type AnswerWithOrigin,
  DefaultControl,
  fromOption,
  optionEntries,
  type OptionEntry,
} from "./controls";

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
    (item.answerOption?.length ?? 0) > 0 ||
    resolveValueSet(document.root, item.answerValueSet) !== undefined;
  const valid = overrides.filter((answer) => {
    if (!types.some((type) => type === answer.type)) return false;
    if (answer[fromOption]) return matchesOption(answer, entries);
    if (item.type === "open-choice" && answer.type === "String") return true;
    return !restrictToOptions || matchesOption(answer, entries);
  });
  if (item.repeats !== true && valid.length > 1) return valid.slice(0, 1);
  return valid.length === overrides.length ? overrides : valid;
};

interface ItemProps {
  item: EditorItem;
  answers: ReadonlyMap<string, PreviewAnswer[]>;
  setAnswers: (item: EditorItem, answers: PreviewAnswer[]) => void;
  enabled: Set<string>;
  showDisabled: boolean;
  depth: number;
}

const PreviewItem = ({
  item,
  answers,
  setAnswers,
  enabled,
  showDisabled,
  depth,
}: ItemProps) => {
  const { registry, store } = useEditor();
  const document = useDocument();
  const isEnabled = enabled.has(item.uid);
  if (!isEnabled && !showDisabled) return null;

  const data = item.data;
  const inputId = `anvil-pv-${item.uid}`;
  const props = {
    item: data,
    answers: answers.get(item.uid) ?? [],
    setAnswers: (next: PreviewAnswer[]) => setAnswers(item, next),
    inputId,
    disabled: !isEnabled || data.readOnly === true,
    registry,
    document,
  };
  const renderer = registry.previewRendererFor(data);
  const select = () => store.select(item.uid);
  const children = item.children.map((child) => (
    <PreviewItem
      key={child.uid}
      item={child}
      answers={answers}
      setAnswers={setAnswers}
      enabled={enabled}
      showDisabled={showDisabled}
      depth={depth + 1}
    />
  ));

  const className = cx(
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

  const label = (
    <>
      {data.prefix && <span className="anvil-pv-prefix">{data.prefix} </span>}
      {data.text ?? <span className="anvil-muted">{data.linkId}</span>}
      {data.required && (
        <span className="anvil-pv-required" aria-label="required">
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
        </legend>
        {renderer && <Control {...props} />}
        {children}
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
      <label className="anvil-pv-label" htmlFor={inputId} onClick={select}>
        {label}
      </label>
      <Control {...props} />
      {children.length > 0 && (
        <div className="anvil-pv-children">{children}</div>
      )}
    </div>
  );
};

/** A live, fillable rendering of the questionnaire, with enableWhen logic applied. */
export const Preview = () => {
  const { store } = useEditor();
  const { document: doc, session } = useEditorState((state) => state);
  const [answerState, setAnswerState] = useState(() => ({
    owner: { store, session, generation: 0 },
    overrides: new Map<string, AnswerWithOrigin[]>(),
  }));
  const { owner, overrides } = answerState;
  const [showDisabled, setShowDisabled] = useState(false);

  const resetAnswers = () =>
    setAnswerState({
      owner: { store, session, generation: owner.generation + 1 },
      overrides: new Map(),
    });

  const { answersByUid, enabled, reconciled } = useMemo(() => {
    const answersByUid = new Map<string, PreviewAnswer[]>();
    const answersByLinkId = new Map<string, PreviewAnswer[]>();
    const nextOverrides = new Map<string, AnswerWithOrigin[]>();
    walkItems(doc.items, (item) => {
      const saved = overrides.get(item.uid);
      const current = saved && reconcileOverrides(item.data, doc, saved);
      if (current) nextOverrides.set(item.uid, current);
      // An empty override still suppresses the item's defaults.
      const answers = current ?? initialAnswers(item.data);
      if (answers.length === 0) return;
      answersByUid.set(item.uid, answers);
      if (item.data.linkId) answersByLinkId.set(item.data.linkId, answers);
    });
    const changed =
      nextOverrides.size !== overrides.size ||
      [...nextOverrides].some(
        ([uid, answers]) => overrides.get(uid) !== answers,
      );
    return {
      answersByUid,
      enabled: computeEnabled(doc.items, answersByLinkId),
      reconciled: changed ? nextOverrides : overrides,
    };
  }, [doc, overrides]);

  // Opening a document or switching stores starts with fresh answers.
  if (owner.store !== store || owner.session !== session) {
    resetAnswers();
  } else if (reconciled !== overrides) {
    setAnswerState({ owner, overrides: reconciled });
  }

  const setAnswers = (item: EditorItem, next: AnswerWithOrigin[]) => {
    // A load can happen before React has rendered the new session.
    if (store.getState().session !== session) return;
    setAnswerState((prev) => {
      if (prev.owner !== owner) return prev;
      const map = new Map(prev.overrides);
      const entries = optionEntries(item.data, doc);
      map.set(
        item.uid,
        next.map((answer) =>
          answer[fromOption] === undefined ?
            { ...answer, [fromOption]: matchesOption(answer, entries) }
          : answer,
        ),
      );
      return { owner, overrides: map };
    });
  };

  return (
    <div className="anvil-preview">
      <div className="anvil-panel-toolbar">
        <Checkbox
          label="Show hidden by conditions"
          checked={showDisabled}
          onChange={(v) => setShowDisabled(v === true)}
        />
        <Button size="sm" icon={RotateCcw} onClick={resetAnswers}>
          Reset answers
        </Button>
      </div>
      <form
        key={owner.generation}
        className="anvil-pv-form"
        onSubmit={(event) => event.preventDefault()}
      >
        {doc.root.title && <h2 className="anvil-pv-title">{doc.root.title}</h2>}
        {doc.items.length === 0 && (
          <p className="anvil-muted">Add items to see them here.</p>
        )}
        {doc.items.map((item) => (
          <PreviewItem
            key={item.uid}
            item={item}
            answers={answersByUid}
            setAnswers={setAnswers}
            enabled={enabled}
            showDisabled={showDisabled}
            depth={0}
          />
        ))}
      </form>
    </div>
  );
};
