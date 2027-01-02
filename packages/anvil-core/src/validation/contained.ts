//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Contained resources (value sets defined inside the questionnaire) and the
 * `#id` references that point at them.
 */
import { FHIR_PATTERNS } from "../fhir/values";
import {
  canonicalValueSets,
  findLocalReferences,
  VALUE_SET_STATUSES,
  composeCodings,
  valueSetCodings,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from "../fhir/valueSets";
import { indexedObjectsOf, isObject, objectsOf } from "../json";
import { withArticle } from "../text";
import {
  itemIssue,
  type ItemVisit,
  type ValidationContext,
  type ValidationIssue,
} from "./types";

const nonEmptyString = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0;

/** A JSON value as message text. FHIR requires a string resourceType, but imported JSON may hold anything. */
const valueText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === undefined ||
    value === null
  )
    return String(value);
  return JSON.stringify(value);
};

/** Adds an issue at a path inside one contained resource. */
type Report = (
  severity: ValidationIssue["severity"],
  code: string,
  message: string,
  sub?: string,
) => void;

/** How messages name a contained resource: `Value set "id"`, `Contained Library #2`. */
const containedName = (
  resource: Record<string, unknown>,
  id: string | undefined,
  index: number,
): string => {
  const label = id ? `"${id}"` : `#${index + 1}`;
  if (resource.resourceType === "ValueSet") return `Value set ${label}`;
  return `Contained ${valueText(resource.resourceType ?? "resource")} ${label}`;
};

/** Checks of a contained resource's id: format, uniqueness, and that something refers to it. */
const checkContainedId = (
  id: string,
  name: string,
  isReferenced: boolean,
  idCount: number,
  root: Report,
): void => {
  if (!FHIR_PATTERNS.id.test(id))
    root(
      "error",
      "anvil.contained.id-format",
      `"${id}" is not a valid id: use up to 64 letters, digits, "-" and "."`,
      "id",
    );
  if (idCount > 1)
    root(
      "error",
      "anvil.contained.duplicate-id",
      `Id "${id}" is used by more than one contained resource`,
      "id",
    );
  if (!isReferenced) {
    root(
      "error",
      "dom-3",
      `${name} has no reference by its id: FHIR requires one, such as "#${id}", to every contained resource`,
    );
  }
};

/**
 * Checks of one compose.include of a contained value set. Returns whether it references
 * value sets or filters: codes the editor cannot list.
 */
const checkInclude = (
  include: ValueSetInclude,
  at: string,
  name: string,
  root: Report,
): boolean => {
  const hasValueSets =
    Array.isArray(include.valueSet) && include.valueSet.length > 0;
  if (!nonEmptyString(include.system) && !hasValueSets)
    root(
      "error",
      "vsd-1",
      `Codes in ${name.toLowerCase()} need a system`,
      `${at}.system`,
    );
  const seen = new Set<string>();
  for (const [k, concept] of indexedObjectsOf<ValueSetConcept>(
    include.concept,
  )) {
    if (!nonEmptyString(concept.code)) {
      root(
        "error",
        "anvil.valueSet.code",
        `Code ${k + 1} in ${name.toLowerCase()} has no code`,
        `${at}.concept[${k}].code`,
      );
    } else if (seen.has(concept.code)) {
      root(
        "warning",
        "anvil.valueSet.duplicate",
        `Code "${concept.code}" is listed twice in ${name.toLowerCase()}`,
        `${at}.concept[${k}]`,
      );
    } else seen.add(concept.code);
  }
  return (
    hasValueSets || (Array.isArray(include.filter) && include.filter.length > 0)
  );
};

/** Checks that only apply to a contained ValueSet. */
const checkContainedValueSet = (
  resource: Record<string, unknown>,
  name: string,
  root: Report,
): void => {
  if (!nonEmptyString(resource.status))
    root("error", "anvil.valueSet.status", `${name} needs a status`, "status");
  else if (
    !(VALUE_SET_STATUSES as readonly string[]).includes(resource.status)
  ) {
    root(
      "error",
      "anvil.valueSet.status",
      `"${resource.status}" is not a value set status (${VALUE_SET_STATUSES.join(", ")})`,
      "status",
    );
  }
  const compose = isObject(resource.compose) ? resource.compose : undefined;
  const includes = indexedObjectsOf<ValueSetInclude>(compose?.include);
  if (compose && includes.length === 0)
    root(
      "error",
      "anvil.valueSet.include",
      `${name} needs at least one code list in compose.include`,
      "compose",
    );
  let other = false; // includes that reference value sets or filters: codes the editor cannot list
  for (const [j, include] of includes) {
    if (checkInclude(include, `compose.include[${j}]`, name, root))
      other = true;
  }
  const valueSet = resource as unknown as ValueSet;
  const codes = valueSetCodings(valueSet);
  // Units come from `compose`, also when the options come from an expansion.
  if (!other && codes.length === 0 && composeCodings(valueSet).length === 0)
    root("warning", "anvil.valueSet.empty", `${name} has no codes yet`);
  const { expansion } = resource;
  // The Grove FHIR guide lists the displays of compose only for a value set whose expansion is
  // absent or empty, and the editor offers them unless the expansion lists codes.
  const emptyJson =
    expansion === undefined ||
    expansion === null ||
    expansion === "" ||
    (Array.isArray(expansion) && expansion.length === 0) ||
    (isObject(expansion) && Object.keys(expansion).length === 0);
  if (
    !emptyJson &&
    !(isObject(expansion) && objectsOf(expansion.contains).length > 0) &&
    codes.length > 0
  )
    root(
      "warning",
      "anvil.valueSet.expansion",
      `${name} has an expansion that lists no codes, so it offers its compose.include concepts, and the translation view does not list their displays`,
      "expansion",
    );
};

/** Checks of one contained resource (an object) at index `i`. */
const checkResource = (
  resource: Record<string, unknown>,
  i: number,
  isReferenced: (id: string) => boolean,
  idCounts: ReadonlyMap<string, number>,
  issues: ValidationIssue[],
): void => {
  const path = `Questionnaire.contained[${i}]`;
  const root: Report = (severity, code, message, sub = "") =>
    issues.push({
      severity,
      code,
      message,
      path: sub ? `${path}.${sub}` : path,
    });
  const id = nonEmptyString(resource.id) ? resource.id : undefined;
  const name = containedName(resource, id, i);

  if (!nonEmptyString(resource.resourceType))
    root(
      "error",
      "anvil.contained.resourceType",
      "A contained resource needs a resourceType",
      "resourceType",
    );
  if (!id) {
    root(
      "error",
      "anvil.contained.id",
      `${name} needs an id, so questions can refer to it`,
      "id",
    );
  } else {
    checkContainedId(id, name, isReferenced(id), idCounts.get(id) ?? 0, root);
  }
  for (const name of ["url", "version"])
    if (resource[name] !== undefined && typeof resource[name] !== "string")
      root(
        "error",
        "anvil.contained.canonical",
        `The ${name} of a contained resource must be a string`,
        name,
      );
  if (resource.contained !== undefined)
    root(
      "error",
      "dom-2",
      `${name} cannot contain resources itself`,
      "contained",
    );
  if (
    isObject(resource.meta) &&
    (resource.meta.versionId !== undefined ||
      resource.meta.lastUpdated !== undefined)
  ) {
    root(
      "error",
      "dom-4",
      `${name} cannot have meta.versionId or meta.lastUpdated`,
      "meta",
    );
  }
  if (resource.resourceType === "ValueSet")
    checkContainedValueSet(resource, name, root);
};

/** Why a `#id` reference does not resolve to what it should, if it does not. */
const referenceProblem = (
  r: { ref: string; path: string },
  contained: readonly unknown[],
): { code: string; message: string } | undefined => {
  const id = r.ref.slice(1);
  const target = contained.find((x) => isObject(x) && x.id === id);
  const isAnswerValueSet = r.path.endsWith(".answerValueSet");
  let problem: { code: string; message: string } | undefined;
  if (!target) {
    problem =
      isAnswerValueSet ?
        {
          code: "anvil.answerValueSet.unresolved",
          message: `There is no value set "${id}" in this questionnaire`,
        }
      : {
          code: "anvil.reference.unresolved",
          message: `"${r.ref}" does not match any contained resource`,
        };
  } else if (
    isAnswerValueSet &&
    isObject(target) &&
    target.resourceType !== "ValueSet"
  ) {
    const type = target.resourceType;
    problem = {
      code: "anvil.answerValueSet.not-a-value-set",
      message:
        typeof type === "string" && type !== "" ?
          `"${id}" is ${withArticle(type)}, not a value set`
        : `"${id}" is not a value set`,
    };
  }
  return problem;
};

export const checkContained = (ctx: ValidationContext): ValidationIssue[] => {
  const q = ctx.questionnaire;
  const issues: ValidationIssue[] = [];
  // Imported JSON: the entries are not guaranteed to be resources.
  const contained: unknown[] = Array.isArray(q.contained) ? q.contained : [];

  // References from the questionnaire's own elements, its items and other contained resources
  // (a value set can include another one). `from` is the index of the resource making it.
  const refs: Array<{
    ref: string;
    path: string;
    visit?: ItemVisit;
    from?: number;
  }> = [
    ...findLocalReferences(q, "Questionnaire", ["item", "contained"]),
    ...ctx.items.flatMap((visit) =>
      findLocalReferences(visit.item, visit.path, ["item"]).map((r) => ({
        ...r,
        visit,
      })),
    ),
    ...contained.flatMap((resource, i) =>
      findLocalReferences(resource, `Questionnaire.contained[${i}]`).map(
        (r) => ({ ...r, from: i }),
      ),
    ),
  ];

  const idCounts = new Map<string, number>();
  for (const r of contained)
    if (isObject(r) && nonEmptyString(r.id))
      idCounts.set(r.id, (idCounts.get(r.id) ?? 0) + 1);

  for (const [i, resource] of contained.entries()) {
    if (!isObject(resource)) continue; // the structure check reports it
    // A reference from the resource itself does not count.
    const isReferenced = (id: string) =>
      refs.some((r) => r.ref === `#${id}` && r.from !== i);
    checkResource(resource, i, isReferenced, idCounts, issues);
  }

  for (const r of refs) {
    const problem = referenceProblem(r, contained);
    if (!problem) continue;
    if (r.visit)
      issues.push(
        itemIssue(
          r.visit,
          "error",
          problem.code,
          problem.message,
          r.path.slice(r.visit.path.length + 1),
        ),
      );
    else
      issues.push({
        severity: "error",
        code: problem.code,
        message: problem.message,
        path: r.path,
      });
  }
  // A canonical that fits several contained value sets names the first of them.
  for (const visit of ctx.items) {
    const reference: unknown = visit.item.answerValueSet;
    const named = canonicalValueSets(q, reference);
    if (named.length > 1)
      issues.push(
        itemIssue(
          visit,
          "warning",
          "anvil.valueSet.ambiguous",
          `${named.length} contained value sets fit ${String(reference)}, so name one by "|" and a version that only it has`,
          "answerValueSet",
        ),
      );
  }
  return issues;
};
