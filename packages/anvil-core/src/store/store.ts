import { produce, type Draft } from 'immer';
import type { EditorDocument, ItemData, RootData } from '../document/model';
import { fromQuestionnaire } from '../document/model';
import { findItem } from '../document/tree';
import type { Questionnaire } from '../fhir/types';
import type { UpdateOptions } from '../plugins/types';

export interface EditorState {
  document: EditorDocument;
  /** uid of the selected item, or `null` when the questionnaire itself is selected. */
  selection: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumped by `load`, so views can reset local state (e.g. preview answers). */
  revision: number;
}

export interface EditorStore {
  getState(): EditorState;
  subscribe(listener: () => void): () => void;
  /** Change the document. The recipe mutates an immer draft. */
  update(recipe: (draft: Draft<EditorDocument>) => void, options?: UpdateOptions): void;
  updateItem(uid: string, recipe: (draft: Draft<ItemData>) => void, options?: UpdateOptions): void;
  updateRoot(recipe: (draft: Draft<RootData>) => void, options?: UpdateOptions): void;
  select(uid: string | null): void;
  /** Replace the whole document (undoable). */
  load(input: EditorDocument | Questionnaire): void;
  undo(): void;
  redo(): void;
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1000;

function isQuestionnaire(input: EditorDocument | Questionnaire): input is Questionnaire {
  return (input as Questionnaire).resourceType === 'Questionnaire';
}

export function createEditorStore(initial: EditorDocument | Questionnaire): EditorStore {
  const toDoc = (input: EditorDocument | Questionnaire) => (isQuestionnaire(input) ? fromQuestionnaire(input) : input);

  // History entries keep the revision so undoing an import also resets views keyed on it.
  type Entry = { document: EditorDocument; revision: number };
  let past: Entry[] = [];
  let future: Entry[] = [];
  let lastCoalesce: { key: string; at: number } | undefined;
  let state: EditorState = { document: toDoc(initial), selection: null, canUndo: false, canRedo: false, revision: 0 };
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const l of listeners) l();
  };

  const setDocument = (next: EditorDocument, options: UpdateOptions = {}, revision = state.revision) => {
    if (next === state.document && revision === state.revision) return;
    const now = Date.now();
    const coalesce =
      options.coalesce !== undefined &&
      lastCoalesce?.key === options.coalesce &&
      now - lastCoalesce.at < COALESCE_MS &&
      past.length > 0;
    if (!coalesce) {
      past = [...past, { document: state.document, revision: state.revision }].slice(-HISTORY_LIMIT);
    }
    lastCoalesce = options.coalesce !== undefined ? { key: options.coalesce, at: now } : undefined;
    future = [];
    const selection = state.selection && findItem(next, state.selection) ? state.selection : null;
    state = { document: next, selection, canUndo: true, canRedo: false, revision };
    emit();
  };

  const store: EditorStore = {
    getState: () => state,
    subscribe(listener) {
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
        const loc = findItem(doc as EditorDocument, uid);
        if (loc) recipe(loc.item.data as Draft<ItemData>);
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
    load(input) {
      state = { ...state, selection: null };
      setDocument(toDoc(input), {}, state.revision + 1);
    },
    undo() {
      const prev = past.at(-1);
      if (!prev) return;
      past = past.slice(0, -1);
      future = [{ document: state.document, revision: state.revision }, ...future];
      lastCoalesce = undefined;
      const selection = state.selection && findItem(prev.document, state.selection) ? state.selection : null;
      state = { ...state, ...prev, selection, canUndo: past.length > 0, canRedo: true };
      emit();
    },
    redo() {
      const next = future[0];
      if (!next) return;
      future = future.slice(1);
      past = [...past, { document: state.document, revision: state.revision }];
      lastCoalesce = undefined;
      const selection = state.selection && findItem(next.document, state.selection) ? state.selection : null;
      state = { ...state, ...next, selection, canUndo: true, canRedo: future.length > 0 };
      emit();
    },
  };
  return store;
}
