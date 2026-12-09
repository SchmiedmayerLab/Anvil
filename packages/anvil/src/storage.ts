//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  describeShapeProblem,
  isObject,
  type EditorStore,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";

/** Restore the saved editor in its original mode. Legacy saves are raw Questionnaire JSON. */
export const readStoredEditor = (key: string): EditorStore | undefined => {
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return undefined;
    const saved: unknown = JSON.parse(text);
    if (!isObject(saved)) return undefined;
    if (saved.resourceType === "Questionnaire") return createEditorStore(text);
    if (saved.version !== 1) return undefined;
    const input = saved.input;
    if (typeof input === "string") return createEditorStore(input);
    if (describeShapeProblem(input)) return undefined;
    return createEditorStore(input as Questionnaire);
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
        const input =
          store.getState().sourceBacked ? store.text() : store.questionnaire();
        window.localStorage.setItem(key, JSON.stringify({ version: 1, input }));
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
