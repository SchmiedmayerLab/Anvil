//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type Draft, freeze, produce } from "immer";
import {
  describeShapeProblem,
  prepareForExport,
  serializeQuestionnaire,
} from "../document/io";
import {
  type EditorDocument,
  type ItemData,
  type RootData,
  fromQuestionnaire,
  itemToFhir,
  toQuestionnaire,
} from "../document/model";
import { removeTranslations, sameLanguage } from "../document/translations";
import { type ItemLocation, findItem, itemAtPath } from "../document/tree";
import { type Questionnaire } from "../fhir/types";
import {
  type Source,
  assertJsonTree,
  editSource,
  readSource,
  resetSourceBindings,
  sourceItemText,
} from "../json/source";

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

export interface TravelOptions {
  /** The history version the steps were shown for; see `EditorState.history`. */
  history?: number;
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
   * Increases with every change of the undo or redo history: each change,
   * undo, redo and load. Unlike `revision`, it never returns to an earlier
   * value, so a view of the history is current exactly while it matches.
   */
  history: number;
  /** The current revision was loaded from JSON text. */
  sourceBacked: boolean;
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

export type EditorInput = EditorDocument | Questionnaire | string;

export interface EditorStore {
  /** The frozen current snapshot. Its identity is stable until the store changes. */
  getState: () => EditorState;
  subscribe: (listener: () => void) => () => void;
  /**
   * Changes the document. The recipe mutates an immer draft and must insert
   * JSON data properties.
   */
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
  /**
   * Removes every translation into `language` as one undoable step, and the
   * language from the added ones. The edited language returns to the source.
   */
  removeLanguage: (language: string) => void;
  /** Replaces the document. JSON text also supplies the original source for text export. */
  load: (input: EditorInput, options?: LoadOptions) => void;
  /**
   * Undoes or redoes a number of steps. With `history`, only while the
   * history version still equals it, so a view applies exactly the steps it
   * showed or nothing.
   */
  undo: (steps?: number, options?: TravelOptions) => void;
  redo: (steps?: number, options?: TravelOptions) => void;
  /** Undoable steps (most recent first) and redoable steps (next first). */
  getHistory: () => { undo: HistoryStep[]; redo: HistoryStep[] };
  /** The current document as a FHIR Questionnaire. */
  questionnaire: () => Questionnaire;
  /** The current FHIR JSON, retaining unchanged text from the loaded source. */
  text: () => string;
  /** The current JSON for one item and its descendants. */
  itemText: (uid: string) => string | undefined;
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1000;

const isQuestionnaire = (
  input: EditorDocument | Questionnaire,
): input is Questionnaire => "resourceType" in input;

const toDocument = (input: EditorDocument | Questionnaire): EditorDocument => {
  const owned = structuredClone(input);
  return isQuestionnaire(owned) ? fromQuestionnaire(owned) : owned;
};

const decodeInput = (input: EditorInput) => {
  if (typeof input !== "string") return { document: toDocument(input) };
  const value: unknown = JSON.parse(input);
  const problem = describeShapeProblem(value);
  if (problem) throw new TypeError(problem);
  return {
    document: freeze(fromQuestionnaire(value as Questionnaire), true),
    source: readSource(input),
  };
};

/** A history entry: a document with the revision it had, and the label of the change that followed it. */
interface Entry {
  document: EditorDocument;
  source?: Source;
  revision: number;
  session: number;
  label?: string;
}

/**
 * Creates the store that holds one questionnaire while it is edited: the
 * document, the selection, the edited language and the undo history. The store
 * has no UI and no persistence; hosts subscribe to it and save where they want.
 */
export const createEditorStore = (initial: EditorInput): EditorStore => {
  const decoded = decodeInput(initial);
  let source = decoded.source;
  let past: Entry[] = [];
  let future: Entry[] = [];
  let lastCoalesce: { key: string; at: number } | undefined;
  let revisions = 0;
  let sessions = 0;
  let moves = 0;
  let histories = 0;
  // A frozen parent can still contain mutable recipe input. Skip only objects
  // whose children the store has already visited.
  const frozen = new WeakSet<object>();
  const freezeSnapshot = (value: object): void => {
    if (frozen.has(value)) return;
    const pending = new Set([value]);
    for (const object of pending) {
      for (const key of Reflect.ownKeys(object)) {
        const property = Object.getOwnPropertyDescriptor(object, key);
        if (!property) continue;
        if (!("value" in property)) {
          throw new TypeError("Questionnaire data cannot contain accessors.");
        }
        const child: unknown = property.value;
        if (child !== null && typeof child === "object" && !frozen.has(child)) {
          pending.add(child);
        }
      }
    }
    for (const object of pending) {
      Object.freeze(object);
      frozen.add(object);
    }
  };

  let state: EditorState = {
    document: decoded.document,
    revision: 0,
    history: 0,
    sourceBacked: source !== undefined,
    session: 0,
    selection: null,
    language: null,
    addedLanguages: [],
    canUndo: false,
    canRedo: false,
  };
  freezeSnapshot(state);
  const listeners = new Set<() => void>();
  const emit = () => {
    freezeSnapshot(state);
    for (const listener of listeners) listener();
  };

  const keepSelection = (document: EditorDocument) =>
    state.selection !== null && findItem(document, state.selection) ?
      state.selection
    : null;

  const current = (label: string | undefined): Entry => ({
    document: state.document,
    source,
    revision: state.revision,
    session: state.session,
    label,
  });

  /** Records a new document; returns false when nothing changed. */
  const record = (
    next: EditorDocument,
    nextSource: Source | undefined,
    options: UpdateOptions = {},
  ) => {
    if (next === state.document && nextSource === source) return false;
    freezeSnapshot(next);
    const now = Date.now();
    const coalesce =
      options.coalesce !== undefined &&
      lastCoalesce?.key === options.coalesce &&
      now - lastCoalesce.at < COALESCE_MS &&
      past.length > 0;
    if (!coalesce) {
      past = [...past, current(options.label)].slice(-HISTORY_LIMIT);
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
    source = nextSource;
    state = {
      ...state,
      document: next,
      revision: revisions,
      history: ++histories,
      sourceBacked: source !== undefined,
      selection: keepSelection(next),
      canUndo: true,
      canRedo: false,
      lastHistoryMove: undefined,
    };
    return true;
  };

  const restore = (entry: Entry) => {
    source = entry.source;
    if (source) resetSourceBindings(source);
    state = {
      ...state,
      document: entry.document,
      revision: entry.revision,
      sourceBacked: source !== undefined,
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

  const travel = (
    kind: "undo" | "redo",
    steps: number,
    options: TravelOptions | undefined,
  ) => {
    if (options?.history !== undefined && options.history !== state.history)
      return;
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
      history: ++histories,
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

  const updateDocument = (
    recipe: (draft: Draft<EditorDocument>) => void,
    options?: UpdateOptions,
    item?: ItemLocation,
  ) => {
    const edit = source && editSource(source, state.document, item);
    let nextSource = source;
    let changed: boolean;
    try {
      const next = produce(state.document, (draft) => {
        recipe(edit ? edit.wrap(draft) : draft);
        if (edit) nextSource = edit.write(draft);
      });
      if (edit?.needsTreeValidation() && next !== state.document)
        assertJsonTree(next);
      changed = record(next, nextSource, options);
    } catch (error) {
      if (source) resetSourceBindings(source);
      throw error;
    }
    if (changed) emit();
  };

  const store: EditorStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (recipe, options) => updateDocument(recipe, options),
    updateItem: (uid, recipe, options) => {
      const item = findItem(state.document, uid);
      if (!item) return;
      updateDocument(
        (document) => {
          const target = itemAtPath(document, item.path);
          if (target) recipe(target.data);
        },
        options,
        item,
      );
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
    removeLanguage: (language) => {
      store.update(
        (document) => {
          removeTranslations(document, language);
        },
        { label: `Removed the ${language} translation` },
      );
      // The language state changes only after the document did.
      state = {
        ...state,
        addedLanguages: state.addedLanguages.filter(
          (tag) => !sameLanguage(tag, language),
        ),
        language:
          state.language !== null && sameLanguage(state.language, language) ?
            null
          : state.language,
      };
      emit();
    },
    load: (input, options = {}) => {
      const decoded = decodeInput(input);
      const { document } = decoded;
      if (options.resetHistory) {
        past = [];
        future = [];
        lastCoalesce = undefined;
        revisions += 1;
        source = decoded.source;
        state = {
          ...state,
          document,
          revision: revisions,
          history: ++histories,
          sourceBacked: source !== undefined,
          canUndo: false,
          canRedo: false,
          lastHistoryMove: undefined,
        };
      } else {
        record(document, decoded.source, {
          label: options.label ?? "Opened a questionnaire",
        });
      }
      state = {
        ...state,
        session: ++sessions,
        selection: null,
        language: null,
        addedLanguages: [],
      };
      emit();
    },
    undo: (steps = 1, options) => {
      travel("undo", steps, options);
    },
    redo: (steps = 1, options) => {
      travel("redo", steps, options);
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
    questionnaire: () => structuredClone(toQuestionnaire(state.document)),
    text: () =>
      source?.text ?? serializeQuestionnaire(toQuestionnaire(state.document)),
    itemText: (uid) => {
      const location = findItem(state.document, uid);
      if (!location) return undefined;
      if (source) return sourceItemText(source, location.path);
      const prepared = prepareForExport({
        resourceType: "Questionnaire",
        status: "draft",
        item: [itemToFhir(location.item)],
      }).item?.[0];
      return prepared && `${JSON.stringify(prepared, null, 2)}\n`;
    },
  };
  return store;
};
