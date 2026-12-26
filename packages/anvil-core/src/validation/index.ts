//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Questionnaire, QuestionnaireItem } from "../fhir/types";
import { isObject } from "../json";
import { CORE_RULES } from "./rules";
import { checkStructure } from "./structure";
import type {
  ItemVisit,
  Severity,
  ValidationContext,
  ValidationIssue,
  Validator,
} from "./types";

export * from "./types";
export { checkStructure } from "./structure";

/** Deeper JSON is no usable questionnaire and would exhaust the call stack of the validators. */
const MAXIMUM_NESTING = 500;

const isNestedTooDeeply = (input: object): boolean => {
  let level: object[] = [input];
  for (let depth = 0; depth < MAXIMUM_NESTING; depth += 1) {
    level = level.flatMap((value) =>
      Object.values(value).filter(
        (child): child is object => typeof child === "object" && child !== null,
      ),
    );
    if (level.length === 0) return false;
  }
  return true;
};

/** Build the context validators get: every item with its location, and a linkId index. */
export const buildValidationContext = (
  questionnaire: Questionnaire,
): ValidationContext => {
  const items: ItemVisit[] = [];
  const itemsByLinkId = new Map<string, ItemVisit[]>();
  const visit = (
    list: unknown,
    parent: QuestionnaireItem | undefined,
    basePath: number[],
    baseFhirPath: string,
  ) => {
    if (!Array.isArray(list)) return;
    list.forEach((element: unknown, i) => {
      if (!isObject(element)) return;
      // The structure check reports a type that is no string; the other checks can rely on one.
      const item =
        element.type === undefined || typeof element.type === "string" ?
          element
        : { ...element, type: "" };
      const entry: ItemVisit = {
        item: item as QuestionnaireItem,
        itemPath: [...basePath, i],
        path: `${baseFhirPath}.item[${i}]`,
        parent,
      };
      items.push(entry);
      if (typeof item.linkId === "string" && item.linkId) {
        const bucket = itemsByLinkId.get(item.linkId) ?? [];
        bucket.push(entry);
        itemsByLinkId.set(item.linkId, bucket);
      }
      visit(item.item, item as QuestionnaireItem, entry.itemPath, entry.path);
    });
  };
  visit(questionnaire.item, undefined, [], "Questionnaire");
  return { questionnaire, items, itemsByLinkId };
};

export interface ValidateOptions {
  /** Extra validators, typically contributed by plugins. */
  validators?: ReadonlyArray<{ source: string; validate: Validator }>;
}

/**
 * Validate a Questionnaire against FHIR R4: structure (element names,
 * cardinality, primitive formats), the Questionnaire invariants, and the
 * editor's own authoring checks, followed by any extra validators.
 *
 * Accepts arbitrary JSON so it can run on files before they are loaded.
 */
export const validateQuestionnaire = (
  input: unknown,
  options: ValidateOptions = {},
): ValidationIssue[] => {
  if (!isObject(input)) {
    return [
      {
        severity: "error",
        code: "anvil.not-a-resource",
        path: "Questionnaire",
        message: "Not a JSON object",
      },
    ];
  }
  if (isNestedTooDeeply(input)) {
    return [
      {
        severity: "error",
        code: "anvil.nesting",
        path: "Questionnaire",
        message: `The JSON nests more than ${MAXIMUM_NESTING} arrays and objects`,
      },
    ];
  }
  if (input.resourceType !== "Questionnaire") {
    return [
      {
        severity: "error",
        code: "anvil.resource-type",
        path: "resourceType",
        message: `resourceType is ${JSON.stringify(input.resourceType ?? null)}, expected "Questionnaire"`,
      },
    ];
  }
  const questionnaire = input as unknown as Questionnaire;
  const ctx = buildValidationContext(questionnaire);
  const issues: ValidationIssue[] = [];
  const run = (source: string, fn: () => ValidationIssue[]) => {
    try {
      issues.push(...fn());
    } catch (err) {
      issues.push({
        severity: "error",
        code: "anvil.validator-crashed",
        path: "Questionnaire",
        message: `Validator from "${source}" failed: ${err instanceof Error ? err.message : String(err)}`,
        source,
      });
    }
  };
  run("anvil.core", () => checkStructure(questionnaire));
  for (const rule of CORE_RULES) run("anvil.core", () => rule(ctx));
  for (const { source, validate } of options.validators ?? []) {
    run(source, () =>
      validate(ctx).map((issue) => ({
        ...issue,
        source: issue.source ?? source,
      })),
    );
  }
  return issues;
};

const SEVERITY_RANK: Record<Severity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

export const sortIssues = (
  issues: readonly ValidationIssue[],
): ValidationIssue[] =>
  [...issues].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  );

export const countIssues = (
  issues: readonly ValidationIssue[],
): Record<Severity, number> => {
  const out: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) out[i.severity] += 1;
  return out;
};

/** True when the issues contain no errors (warnings and info are fine). */
export const isValid = (issues: readonly ValidationIssue[]): boolean =>
  !issues.some((i) => i.severity === "error");
