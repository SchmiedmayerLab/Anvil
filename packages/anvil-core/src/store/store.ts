//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce, type Draft } from "immer";
import { defined } from "../assert";
import {
  type EditorDocument,
  type ItemData,
  type RootData,
  fromQuestionnaire,
} from "../document/model";
import { findItem } from "../document/tree";
import type { Questionnaire } from "../fhir/types";
import type { UpdateOptions } from "../plugins/types";

/** One change in the undo / redo history. */
export interface HistoryStep {
  /** The document before the change. */
  before: EditorDocument;
  /** The document after the change. */
  after: EditorDocument;
  /** The label the change was made with, if any (see `UpdateOptions.label`). */
  label?: string;
}

/** The most recent undo or redo, so views can show what it changed. */
export interface HistoryMove {
  /** Increases with every undo or redo. */
  id: number;
  kind: "undo" | "redo";
  /** The steps undone or redone, in the order they were applied. */
  steps: HistoryStep[];
  /** The document before and after the undo or redo. */
  from: EditorDocument;
  to: EditorDocument;
}

export interface EditorState {
  document: EditorDocument;
  /** uid of the selected item, or `null` when the questionnaire itself is selected. */
  selection: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumped by `load`, so views can reset local state (e.g. preview answers). */
  revision: number;
  /** The last undo or redo; cleared by the next change. */
  lastHistoryMove?: HistoryMove;
}

export interface EditorStore {
  getState(): EditorState;
  subscribe: (listener: () => void) => () => void;
  /** Change the document. The recipe mutates an immer draft. */
  update(
    recipe: (draft: Draft<EditorDocument>) => void,
    options?: UpdateOptions,
  ): void;
  updateItem(
    uid: string,
    recipe: (draft: Draft<ItemData>) => void,
    options?: UpdateOptions,
  ): void;
  updateRoot(
    recipe: (draft: Draft<RootData>) => void,
    options?: UpdateOptions,
  ): void;
  select(uid: string | null): void;
  /** Replace the whole document (undoable). `label` names the step in the history. */
  load(input: EditorDocument | Questionnaire, label?: string): void;
  /** Undo the last `steps` changes (default 1). */
  undo(steps?: number): void;
  /** Redo the next `steps` undone changes (default 1). */
  redo(steps?: number): void;
  /** Undoable steps (most recent first) and redoable steps (next first). */
  getHistory(): { undo: HistoryStep[]; redo: HistoryStep[] };
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1000;

const isQuestionnaire = (
  input: EditorDocument | Questionnaire,
): input is Questionnaire => {
  const resourceType: unknown =
    "resourceType" in input ? input.resourceType : undefined;
  return resourceType === "Questionnaire";
};

export const createEditorStore = (
  initial: EditorDocument | Questionnaire,
): EditorStore => {
  const toDoc = (input: EditorDocument | Questionnaire) =>
    isQuestionnaire(input) ? fromQuestionnaire(input) : input;

  // History entries keep the revision so undoing an import also resets views keyed on it.
  // `label` names the change between this entry and the next state.
  interface Entry {
    document: EditorDocument;
    revision: number;
    label?: string;
  }
  let past: Entry[] = [];
  let future: Entry[] = [];
  let lastCoalesce: { key: string; at: number } | undefined;
  let state: EditorState = {
    document: toDoc(initial),
    selection: null,
    canUndo: false,
    canRedo: false,
    revision: 0,
  };
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const l of listeners) l();
  };

  const setDocument = (
    next: EditorDocument,
    options: UpdateOptions = {},
    revision = state.revision,
  ) => {
    if (next === state.document && revision === state.revision) return;
    const now = Date.now();
    const coalesce =
      options.coalesce !== undefined &&
      lastCoalesce?.key === options.coalesce &&
      now - lastCoalesce.at < COALESCE_MS &&
      past.length > 0;
    if (!coalesce) {
      past = [
        ...past,
        {
          document: state.document,
          revision: state.revision,
          label: options.label,
        },
      ].slice(-HISTORY_LIMIT);
    } else if (options.label !== undefined) {
      const last = defined(past.at(-1), "the history entry to coalesce into");
      past = [...past.slice(0, -1), { ...last, label: options.label }];
    }
    lastCoalesce =
      options.coalesce !== undefined ?
        { key: options.coalesce, at: now }
      : undefined;
    future = [];
    const selection =
      state.selection && findItem(next, state.selection) ?
        state.selection
      : null;
    state = {
      document: next,
      selection,
      canUndo: true,
      canRedo: false,
      revision,
    };
    emit();
  };

  let moves = 0;
  /** Move `steps` entries from one stack to the other; returns the steps passed, oldest change first. */
  const travel = (kind: "undo" | "redo", steps: number) => {
    const from = state.document;
    const passed: HistoryStep[] = [];
    for (let i = 0; i < steps; i++) {
      if (kind === "undo") {
        const prev = past.at(-1);
        if (!prev) break;
        past = past.slice(0, -1);
        future = [
          {
            document: state.document,
            revision: state.revision,
            label: prev.label,
          },
          ...future,
        ];
        passed.unshift({
          before: prev.document,
          after: state.document,
          label: prev.label,
        });
        state = { ...state, document: prev.document, revision: prev.revision };
      } else {
        const next = future[0];
        if (!next) break;
        future = future.slice(1);
        past = [
          ...past,
          {
            document: state.document,
            revision: state.revision,
            label: next.label,
          },
        ];
        passed.push({
          before: state.document,
          after: next.document,
          label: next.label,
        });
        state = { ...state, document: next.document, revision: next.revision };
      }
    }
    if (passed.length === 0) return;
    lastCoalesce = undefined;
    const selection =
      state.selection && findItem(state.document, state.selection) ?
        state.selection
      : null;
    moves += 1;
    state = {
      ...state,
      selection,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      lastHistoryMove: {
        id: moves,
        kind,
        steps: passed,
        from,
        to: state.document,
      },
    };
    emit();
  };

  const store: EditorStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(recipe, options) {
      // Braces discard the recipe's return value: immer would read a returned
      // value as a replacement document (and throw, since the draft changed too).
      setDocument(
        produce(state.document, (draft) => {
          recipe(draft);
        }),
        options,
      );
    },
    updateItem(uid, recipe, options) {
      store.update((doc) => {
        const loc = findItem(doc, uid);
        if (loc) recipe(loc.item.data);
      }, options);
    },
    updateRoot(recipe, options) {
      store.update((doc) => {
        recipe(doc.data);
      }, options);
    },
    select(uid) {
      if (uid === state.selection) return;
      state = { ...state, selection: uid };
      lastCoalesce = undefined;
      emit();
    },
    load(input, label = "Opened a questionnaire") {
      state = { ...state, selection: null };
      setDocument(toDoc(input), { label }, state.revision + 1);
    },
    undo(steps = 1) {
      travel("undo", steps);
    },
    redo(steps = 1) {
      travel("redo", steps);
    },
    getHistory() {
      const undo: HistoryStep[] = [];
      let after = state.document;
      for (const entry of [...past].reverse()) {
        undo.push({ before: entry.document, after, label: entry.label });
        after = entry.document;
      }
      const redo: HistoryStep[] = [];
      let before = state.document;
      for (const entry of future) {
        redo.push({ before, after: entry.document, label: entry.label });
        before = entry.document;
      }
      return { undo, redo };
    },
  };
  return store;
};
