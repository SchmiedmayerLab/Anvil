//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type EditorStore,
  parseQuestionnaireJson,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";

/** The questionnaire saved under `key`, or undefined when there is none or it cannot be read. */
export const readStoredQuestionnaire = (
  key: string,
): Questionnaire | undefined => {
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return undefined;
    const result = parseQuestionnaireJson(text);
    return result.ok ? result.questionnaires[0] : undefined;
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
  let last = store.getState().document;
  const unsubscribe = store.subscribe(() => {
    const { document } = store.getState();
    if (document === last) return;
    last = document;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        window.localStorage.setItem(key, JSON.stringify(store.questionnaire()));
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
