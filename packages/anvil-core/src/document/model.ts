//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type {
  Questionnaire,
  QuestionnaireFields,
  QuestionnaireItem,
  QuestionnaireItemFields,
} from "../fhir/types";

/** An item's own FHIR data, without its children. */
export type ItemData = QuestionnaireItemFields;

/** The questionnaire's own FHIR data, without its items. */
export type RootData = QuestionnaireFields;

/**
 * The editor's in-memory form of a Questionnaire item.
 *
 * `uid` is an editor-only identity that stays stable while the user edits
 * `linkId`, reorders items or has duplicate linkIds. It never reaches the
 * exported FHIR JSON.
 */
export interface EditorItem {
  uid: string;
  data: ItemData;
  children: EditorItem[];
}

export interface EditorDocument {
  root: RootData;
  items: EditorItem[];
}

let uidCounter = 0;
/** A fresh editor uid. Only needs to be unique within this page. */
export const newUid = (): string => {
  uidCounter += 1;
  const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
  const suffix = (random % 36 ** 4).toString(36).padStart(4, "0");
  return `i${uidCounter.toString(36)}${suffix}`;
};

/** Convert a FHIR item (and its nested items) into editor items with fresh uids. */
export const itemFromFhir = (item: QuestionnaireItem): EditorItem => {
  const { item: children, ...data } = item;
  return {
    uid: newUid(),
    data,
    children: Array.isArray(children) ? children.map(itemFromFhir) : [],
  };
};

/** Convert a FHIR Questionnaire into the editor's document form. */
export const fromQuestionnaire = (q: Questionnaire): EditorDocument => {
  const { item, ...data } = q;
  return {
    root: data,
    items: Array.isArray(item) ? item.map(itemFromFhir) : [],
  };
};

/** Convert an editor item (and its nested items) back to FHIR. */
export const itemToFhir = (item: EditorItem): QuestionnaireItem => {
  const out: QuestionnaireItem = { ...item.data };
  if (item.children.length > 0) out.item = item.children.map(itemToFhir);
  return out;
};

/**
 * Convert the editor document back into a plain FHIR Questionnaire.
 * The result is not canonicalized; use `serializeQuestionnaire` for export.
 */
export const toQuestionnaire = (doc: EditorDocument): Questionnaire => {
  const out: Questionnaire = { ...doc.root };
  if (doc.items.length > 0) out.item = doc.items.map(itemToFhir);
  return out;
};

/** A new, empty questionnaire. */
export const createEmptyQuestionnaire = (): Questionnaire => ({
  resourceType: "Questionnaire",
  status: "draft",
  title: "Untitled questionnaire",
});

export const createEmptyDocument = (): EditorDocument =>
  fromQuestionnaire(createEmptyQuestionnaire());
