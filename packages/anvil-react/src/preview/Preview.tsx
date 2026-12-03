//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  computeEnabled,
  type EditorItem,
  initialAnswers,
  type PreviewAnswer,
  walkItems,
} from "@schmiedmayerlab/anvil-core";
import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useDocument, useEditor, useEditorState } from "../store/context";
import { Button, Checkbox, cx } from "../ui/controls";
import { DefaultControl } from "./controls";

interface ItemProps {
  item: EditorItem;
  answers: ReadonlyMap<string, PreviewAnswer[]>;
  setAnswers: (uid: string, answers: PreviewAnswer[]) => void;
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
    setAnswers: (next: PreviewAnswer[]) => setAnswers(item.uid, next),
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
    overrides: new Map<string, PreviewAnswer[]>(),
  }));
  const { owner, overrides } = answerState;
  const [showDisabled, setShowDisabled] = useState(false);

  const resetAnswers = () =>
    setAnswerState({
      owner: { store, session, generation: owner.generation + 1 },
      overrides: new Map(),
    });

  // Opening a document or switching stores starts with fresh answers.
  if (owner.store !== store || owner.session !== session) {
    resetAnswers();
  }

  const { answersByUid, enabled } = useMemo(() => {
    const answersByUid = new Map<string, PreviewAnswer[]>();
    const answersByLinkId = new Map<string, PreviewAnswer[]>();
    walkItems(doc.items, (item) => {
      // An empty override records an intentional clear.
      const answers = overrides.get(item.uid) ?? initialAnswers(item.data);
      if (answers.length === 0) return;
      answersByUid.set(item.uid, answers);
      if (item.data.linkId) answersByLinkId.set(item.data.linkId, answers);
    });
    return {
      answersByUid,
      enabled: computeEnabled(doc.items, answersByLinkId),
    };
  }, [doc.items, overrides]);

  const setAnswers = (uid: string, next: PreviewAnswer[]) => {
    // A load can happen before React has rendered the new session.
    if (store.getState().session !== session) return;
    setAnswerState((prev) => {
      if (prev.owner !== owner) return prev;
      const map = new Map(prev.overrides);
      map.set(uid, next);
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
