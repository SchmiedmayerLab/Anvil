//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type EditorStore,
} from "@schmiedmayerlab/anvil-core";

/** The questionnaire saved under `key`, or undefined when there is none or it cannot be read. */
export const readStoredQuestionnaire = (key: string): string | undefined => {
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return undefined;
    createEditorStore(text);
    return text;
  } catch {
    return undefined;
  }
};

/**
 * Saves the store's questionnaire under `key` shortly after each change and
 * returns a function that stops saving. Blocked or full storage is ignored:
 * the editor works without it.
 */
export const persistStore = (
  store: EditorStore,
  key: string,
  delay = 400,
): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = store.getState().revision;
  const unsubscribe = store.subscribe(() => {
    const { revision } = store.getState();
    if (revision === last) return;
    last = revision;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const text =
          store.getState().sourceBacked ?
            store.text()
          : JSON.stringify(store.questionnaire(), null, 2);
        window.localStorage.setItem(key, text);
      } catch {
        // Storage full or blocked.
      }
    }, delay);
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
};
