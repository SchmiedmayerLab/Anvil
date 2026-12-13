//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import type { EditorItem } from "../document/model";
import type { PreviewAnswer } from "../plugins/types";
import { useDocument, useEditor, useEditorState } from "../store/context";
import { Button, Checkbox, cx } from "../ui/controls";
import { DefaultControl } from "./controls";
import { computeEnabled, initialAnswerMap } from "./logic";

interface ItemProps {
  item: EditorItem;
  answers: ReadonlyMap<string, PreviewAnswer[]>;
  setAnswers: (linkId: string, answers: PreviewAnswer[]) => void;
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
    answers: answers.get(data.linkId) ?? [],
    setAnswers: (next: PreviewAnswer[]) => setAnswers(data.linkId, next),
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
  const doc = useDocument();
  const revision = useEditorState((s) => s.revision);
  const [answerMap, setAnswerMap] = useState(() => initialAnswerMap(doc.items));
  const [showDisabled, setShowDisabled] = useState(false);
  const [answersRevision, setAnswersRevision] = useState(revision);

  // A newly loaded document starts with fresh answers.
  if (revision !== answersRevision) {
    setAnswersRevision(revision);
    setAnswerMap(initialAnswerMap(doc.items));
  }

  const enabled = useMemo(
    () => computeEnabled(doc.items, answerMap),
    [doc.items, answerMap],
  );
  const setAnswers = (linkId: string, next: PreviewAnswer[]) =>
    setAnswerMap((prev) => {
      const map = new Map(prev);
      if (next.length > 0) map.set(linkId, next);
      else map.delete(linkId);
      return map;
    });

  return (
    <div className="anvil-preview">
      <div className="anvil-panel-toolbar">
        <Checkbox
          label="Show hidden by conditions"
          checked={showDisabled}
          onChange={(v) => setShowDisabled(v === true)}
        />
        <Button
          size="sm"
          icon={RotateCcw}
          onClick={() => setAnswerMap(initialAnswerMap(doc.items))}
        >
          Reset answers
        </Button>
      </div>
      <form
        className="anvil-pv-form"
        onSubmit={(event) => event.preventDefault()}
      >
        {doc.data.title && <h2 className="anvil-pv-title">{doc.data.title}</h2>}
        {doc.items.length === 0 && (
          <p className="anvil-muted">Add items to see them here.</p>
        )}
        {doc.items.map((item) => (
          <PreviewItem
            key={item.uid}
            item={item}
            answers={answerMap}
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
