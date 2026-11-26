//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type Draft, produce } from "immer";
import {
  type EditorDocument,
  type ItemData,
  type RootData,
  fromQuestionnaire,
  toQuestionnaire,
} from "../document/model";
import { findItem, itemAtPath } from "../document/tree";
import { type Questionnaire } from "../fhir/types";

/** Options for a document update. */
export interface UpdateOptions {
  /**
   * Updates that share a coalesce key and arrive within a second of each other
   * become one undo step. Text inputs pass a key so typing a word is one step.
   */
  coalesce?: string;
  /** How the change reads in the undo history, for example "Moved “Weight” up". */
  label?: string;
}

/** One change in the undo and redo history. */
export interface HistoryStep {
  before: EditorDocument;
  after: EditorDocument;
  /** The label the change was made with, if any. */
  label?: string;
}

/** The most recent undo or redo, so views can show what it changed. */
export interface HistoryMove {
  /** Increases with every undo or redo. */
  id: number;
  kind: "undo" | "redo";
  /** The steps undone or redone, in the order they were applied. */
  steps: HistoryStep[];
  from: EditorDocument;
  to: EditorDocument;
}

export interface EditorState {
  document: EditorDocument;
  /**
   * Identifies the document's content. Every change gets a new revision; an
   * undo or redo returns to the revision the document had then, so findings
   * computed for a revision stay valid exactly while it is current.
   */
  revision: number;
  /**
   * Increases with every `load`, so views can reset their own state, such as
   * preview answers. Undoing a load returns to the earlier session.
   */
  session: number;
  /** uid of the selected item, or `null` when the questionnaire itself is selected. */
  selection: string | null;
  /** The language being edited, or `null` for the source language. */
  language: string | null;
  /** Languages added for editing that have no translation yet. */
  addedLanguages: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
  /** The last undo or redo; cleared by the next change. */
  lastHistoryMove?: HistoryMove;
}

export interface LoadOptions {
  /** Names the step in the undo history. */
  label?: string;
  /** Start a new history instead of making the load undoable. */
  resetHistory?: boolean;
}

export interface EditorStore {
  getState: () => EditorState;
  subscribe: (listener: () => void) => () => void;
  /** Changes the document. The recipe mutates an immer draft. */
  update: (
    recipe: (draft: Draft<EditorDocument>) => void,
    options?: UpdateOptions,
  ) => void;
  updateItem: (
    uid: string,
    recipe: (draft: Draft<ItemData>) => void,
    options?: UpdateOptions,
  ) => void;
  updateRoot: (
    recipe: (draft: Draft<RootData>) => void,
    options?: UpdateOptions,
  ) => void;
  select: (uid: string | null) => void;
  /** Selects the item at an index path, such as `[0, 2]`; returns whether it exists. */
  selectPath: (itemPath: readonly number[]) => boolean;
  setLanguage: (language: string | null) => void;
  addLanguage: (language: string) => void;
  /** Replaces the whole document. */
  load: (input: EditorDocument | Questionnaire, options?: LoadOptions) => void;
  undo: (steps?: number) => void;
  redo: (steps?: number) => void;
  /** Undoable steps (most recent first) and redoable steps (next first). */
  getHistory: () => { undo: HistoryStep[]; redo: HistoryStep[] };
  /** The current document as a FHIR Questionnaire. */
  questionnaire: () => Questionnaire;
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1000;

const isQuestionnaire = (
  input: EditorDocument | Questionnaire,
): input is Questionnaire => "resourceType" in input;

const toDocument = (input: EditorDocument | Questionnaire): EditorDocument =>
  isQuestionnaire(input) ? fromQuestionnaire(input) : input;

/** A history entry: a document with the revision it had, and the label of the change that followed it. */
interface Entry {
  document: EditorDocument;
  revision: number;
  session: number;
  label?: string;
}

const sameLanguage = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

/**
 * Creates the store that holds one questionnaire while it is edited: the
 * document, the selection, the edited language and the undo history. The store
 * has no UI and no persistence; hosts subscribe to it and save where they want.
 */
export const createEditorStore = (
  initial: EditorDocument | Questionnaire,
): EditorStore => {
  let past: Entry[] = [];
  let future: Entry[] = [];
  let lastCoalesce: { key: string; at: number } | undefined;
  let revisions = 0;
  let moves = 0;
  let state: EditorState = {
    document: toDocument(initial),
    revision: 0,
    session: 0,
    selection: null,
    language: null,
    addedLanguages: [],
    canUndo: false,
    canRedo: false,
  };
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };

  const keepSelection = (document: EditorDocument) =>
    state.selection !== null && findItem(document, state.selection) ?
      state.selection
    : null;

  /** Records a new document; returns false when nothing changed. */
  const record = (next: EditorDocument, options: UpdateOptions = {}) => {
    if (next === state.document) return false;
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
          session: state.session,
          label: options.label,
        },
      ].slice(-HISTORY_LIMIT);
    } else if (options.label !== undefined) {
      past = past.map((entry, index) =>
        index === past.length - 1 ? { ...entry, label: options.label } : entry,
      );
    }
    lastCoalesce =
      options.coalesce === undefined ?
        undefined
      : { key: options.coalesce, at: now };
    future = [];
    revisions += 1;
    state = {
      ...state,
      document: next,
      revision: revisions,
      selection: keepSelection(next),
      canUndo: true,
      canRedo: false,
      lastHistoryMove: undefined,
    };
    return true;
  };

  const commit = (next: EditorDocument, options?: UpdateOptions) => {
    if (record(next, options)) emit();
  };

  const current = (label: string | undefined): Entry => ({
    document: state.document,
    revision: state.revision,
    session: state.session,
    label,
  });

  const restore = (entry: Entry) => {
    state = {
      ...state,
      document: entry.document,
      revision: entry.revision,
      session: entry.session,
    };
  };

  const stepBack = (passed: HistoryStep[]) => {
    const previous = past.at(-1);
    if (!previous) return false;
    past = past.slice(0, -1);
    future = [current(previous.label), ...future];
    passed.unshift({
      before: previous.document,
      after: state.document,
      label: previous.label,
    });
    restore(previous);
    return true;
  };

  const stepForward = (passed: HistoryStep[]) => {
    const next = future[0];
    if (!next) return false;
    future = future.slice(1);
    past = [...past, current(next.label)];
    passed.push({
      before: state.document,
      after: next.document,
      label: next.label,
    });
    restore(next);
    return true;
  };

  const travel = (kind: "undo" | "redo", steps: number) => {
    const from = state.document;
    const passed: HistoryStep[] = [];
    const step = kind === "undo" ? stepBack : stepForward;
    for (let count = 0; count < steps && step(passed); count++) {
      // Each step moves one entry between the stacks.
    }
    if (passed.length === 0) return;
    lastCoalesce = undefined;
    moves += 1;
    state = {
      ...state,
      selection: keepSelection(state.document),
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
      return () => {
        listeners.delete(listener);
      };
    },
    update: (recipe, options) => {
      commit(
        produce(state.document, (draft) => {
          recipe(draft);
        }),
        options,
      );
    },
    updateItem: (uid, recipe, options) => {
      store.update((document) => {
        const location = findItem(document, uid);
        if (location) recipe(location.item.data);
      }, options);
    },
    updateRoot: (recipe, options) => {
      store.update((document) => {
        recipe(document.root);
      }, options);
    },
    select: (uid) => {
      if (uid === state.selection) return;
      lastCoalesce = undefined;
      state = { ...state, selection: uid };
      emit();
    },
    selectPath: (itemPath) => {
      const item = itemAtPath(state.document, itemPath);
      if (!item) return false;
      store.select(item.uid);
      return true;
    },
    setLanguage: (language) => {
      if (language === state.language) return;
      lastCoalesce = undefined;
      state = { ...state, language };
      emit();
    },
    addLanguage: (language) => {
      if (state.addedLanguages.some((tag) => sameLanguage(tag, language)))
        return;
      state = { ...state, addedLanguages: [...state.addedLanguages, language] };
      emit();
    },
    load: (input, options = {}) => {
      const document = toDocument(input);
      if (options.resetHistory) {
        past = [];
        future = [];
        lastCoalesce = undefined;
        revisions += 1;
        state = {
          ...state,
          document,
          revision: revisions,
          canUndo: false,
          canRedo: false,
          lastHistoryMove: undefined,
        };
      } else {
        record(document, { label: options.label ?? "Opened a questionnaire" });
      }
      state = {
        ...state,
        session: state.session + 1,
        selection: null,
        language: null,
        addedLanguages: [],
      };
      emit();
    },
    undo: (steps = 1) => {
      travel("undo", steps);
    },
    redo: (steps = 1) => {
      travel("redo", steps);
    },
    getHistory: () => {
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
    questionnaire: () => toQuestionnaire(state.document),
  };
  return store;
};
