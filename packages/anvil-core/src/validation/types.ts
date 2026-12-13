//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Questionnaire, QuestionnaireItem } from "../fhir/types";

export type Severity = "error" | "warning" | "info";

export interface ValidationIssue {
  severity: Severity;
  /** Stable identifier of the rule, e.g. `que-1` or `anvil.enableWhen.unknown-question`. */
  code: string;
  message: string;
  /** FHIRPath-style location, e.g. `Questionnaire.item[0].enableWhen[1].question`. */
  path: string;
  /** Index path of the item the issue belongs to (absent for questionnaire-level issues). */
  itemPath?: number[];
  /** linkId of that item, when it has one. */
  linkId?: string;
  /** Id of the plugin whose validator raised the issue. */
  source?: string;
}

export interface ItemVisit {
  item: QuestionnaireItem;
  /** Index path, e.g. `[0, 2]`. */
  itemPath: number[];
  /** FHIRPath-style location, e.g. `Questionnaire.item[0].item[2]`. */
  path: string;
  parent: QuestionnaireItem | undefined;
}

export interface ValidationContext {
  questionnaire: Questionnaire;
  /** Every item, depth-first, with its location. */
  items: ItemVisit[];
  /** linkId → items with that linkId (more than one means a duplicate). */
  itemsByLinkId: Map<string, ItemVisit[]>;
}

/** A validation rule. Plugins contribute these. */
export type Validator = (ctx: ValidationContext) => ValidationIssue[];

/** The FHIRPath-style location of an item, e.g. `[0, 2]` → `Questionnaire.item[0].item[2]`. */
export const itemFhirPath = (
  itemPath: readonly number[] | undefined,
): string => {
  const steps = (itemPath ?? []).map((i) => `.item[${i}]`).join("");
  return `Questionnaire${steps}`;
};

/**
 * The index path of the item a FHIRPath-style location points into, such as
 * `[0, 2]` for `Questionnaire.item[0].item[2].text`, or undefined when the
 * location is not inside an item.
 */
export const itemPathOf = (path: string): number[] | undefined => {
  const match = /^Questionnaire((?:\.item\[\d+\])+)/.exec(path);
  if (!match?.[1]) return undefined;
  return [...match[1].matchAll(/\[(\d+)\]/g)].map((entry) => Number(entry[1]));
};

/**
 * True when an issue is about `element` of its own item (or of the questionnaire
 * root), e.g. `issueIsAt(issue, 'extension[2]')`. Issues on nested elements with
 * the same name (an answer option's extension, say) do not count.
 */
export const issueIsAt = (issue: ValidationIssue, element: string): boolean => {
  const base = `${itemFhirPath(issue.itemPath)}.${element}`;
  return (
    issue.path === base ||
    issue.path.startsWith(`${base}.`) ||
    issue.path.startsWith(`${base}[`)
  );
};

/** Shorthand for building an issue that belongs to an item. */
export const itemIssue = (
  visit: ItemVisit,
  severity: Severity,
  code: string,
  message: string,
  subPath = "",
): ValidationIssue => ({
  severity,
  code,
  message,
  path: subPath ? `${visit.path}.${subPath}` : visit.path,
  itemPath: visit.itemPath,
  ...(typeof visit.item.linkId === "string" && visit.item.linkId ?
    { linkId: visit.item.linkId }
  : {}),
});
