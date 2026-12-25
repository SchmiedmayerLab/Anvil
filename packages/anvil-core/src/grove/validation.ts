//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EnableWhenOperator } from "../fhir/types";
import { isObject } from "../json";
import { answerOutcome } from "../preview/comparison";
import {
  UCUM_SYSTEM,
  UNIT_OPTION_URL,
  UNIT_URL,
  UNIT_VALUE_SET_URL,
} from "../standard/units";
import {
  itemPathOf,
  type ValidationContext,
  type ValidationIssue,
  type Validator,
} from "../validation/types";

/**
 * The static rules of the Grove Questionnaire profile, with the keys of its invariants
 * (`qg-*`), as the guide's reference validator `Scripts/validate-questionnaire.py` checks them.
 * Item linkIds and enableWhen questions are left to the core rules, which check them for every
 * Questionnaire. Numbers are read from JSON numbers only; a numeric string is not valid FHIR, and
 * the core structure rules report it.
 */

const SD = "http://hl7.org/fhir/StructureDefinition";
const SDC = "http://hl7.org/fhir/uv/sdc/StructureDefinition";
const URLS = {
  versionAlgorithm: `${SD}/artifact-versionAlgorithm`,
  variable: `${SD}/variable`,
  targetConstraint: `${SD}/targetConstraint`,
  enableExpression: `${SDC}/sdc-questionnaire-enableWhenExpression`,
  initialExpression: `${SDC}/sdc-questionnaire-initialExpression`,
  calculatedExpression: `${SDC}/sdc-questionnaire-calculatedExpression`,
  minLength: `${SD}/minLength`,
  minValue: `${SD}/minValue`,
  maxValue: `${SD}/maxValue`,
  minQuantity: `${SDC}/sdc-questionnaire-minQuantity`,
  maxQuantity: `${SDC}/sdc-questionnaire-maxQuantity`,
  maxDecimalPlaces: `${SD}/maxDecimalPlaces`,
  unit: UNIT_URL,
  unitOption: UNIT_OPTION_URL,
  unitValueSet: UNIT_VALUE_SET_URL,
  minOccurs: `${SD}/questionnaire-minOccurs`,
  maxOccurs: `${SD}/questionnaire-maxOccurs`,
  mimeType: `${SD}/mimeType`,
  maxSize: `${SD}/maxSize`,
  styleSensitive: `${SD}/rendering-styleSensitive`,
  regex: `${SD}/regex`,
  itemWeight: `${SD}/itemWeight`,
  sliderStep: `${SD}/questionnaire-sliderStepValue`,
  choiceOrientation: `${SD}/questionnaire-choiceOrientation`,
  hidden: `${SD}/questionnaire-hidden`,
  usageMode: `${SD}/questionnaire-usageMode`,
  openLabel: `${SDC}/sdc-questionnaire-openLabel`,
  translation: `${SD}/translation`,
};
const UCUM = UCUM_SYSTEM;
const EXPRESSION_URLS = new Set([
  URLS.variable,
  URLS.enableExpression,
  URLS.initialExpression,
  URLS.calculatedExpression,
]);
const RESERVED_VARIABLES = new Set([
  "context",
  "definition",
  "loinc",
  "qitem",
  "questionnaire",
  "resource",
  "rootResource",
  "sct",
  "target",
  "ucum",
]);
const NUMBER = /^(?:0|[1-9]\d*)$/;
const IDENTIFIER = /^[\dA-Za-z-]+$/;

/** Whether a version is a Semantic Versioning 2.0.0 version. */
const isSemanticVersion = (version: string): boolean => {
  const [release = "", build, ...rest] = version.split("+");
  const dash = release.indexOf("-");
  const core = (dash < 0 ? release : release.slice(0, dash)).split(".");
  const prerelease = dash < 0 ? [] : release.slice(dash + 1).split(".");
  return (
    rest.length === 0 &&
    core.length === 3 &&
    core.every((part) => NUMBER.test(part)) &&
    prerelease.every(
      (part) =>
        IDENTIFIER.test(part) && (!/^\d+$/.test(part) || NUMBER.test(part)),
    ) &&
    (build === undefined ||
      build.split(".").every((part) => IDENTIFIER.test(part)))
  );
};

/**
 * Whether a character is whitespace as Python reads it, as the guide's validator does: JavaScript's
 * `\s` without U+FEFF, and with U+001C to U+001F and U+0085.
 */
const isPythonSpace = (character: string): boolean => {
  const code = character.charCodeAt(0);
  if (code === 0xfeff) return false;
  return (
    /\s/.test(character) || (code >= 0x1c && code <= 0x1f) || code === 0x85
  );
};

/** One absolute HTTP(S) URL with an authority and without a version separator or fragment. */
const isCanonical = (url: string): boolean => {
  const scheme = /^https?:\/\//.exec(url)?.[0];
  if (!scheme) return false;
  const rest = url.slice(scheme.length);
  return (
    /^[^/?]/.test(rest) &&
    !Array.from({ length: rest.length }, (_, index) => rest.charAt(index)).some(
      (character) =>
        character === "#" || character === "|" || isPythonSpace(character),
    )
  );
};

const BOUND_TYPES: Record<string, string> = {
  integer: "Integer",
  decimal: "Decimal",
  date: "Date",
  dateTime: "DateTime",
  time: "Time",
};

type Element = Record<string, unknown>;

const extensionsOf = (element: Element, url: string): Element[] =>
  (Array.isArray(element.extension) ? element.extension : []).filter(
    (extension): extension is Element =>
      isObject(extension) && extension.url === url,
  );

/** The one `value[x]` of an extension, as its type suffix and value. */
const valueOf = (
  extension: Element | undefined,
): [type: string, value: unknown] | undefined => {
  if (!extension) return undefined;
  const values = Object.entries(extension).filter(
    ([key]) => key.startsWith("value") && key !== "valueSet",
  );
  const [entry] = values;
  return values.length === 1 && entry ?
      [entry[0].slice("value".length), entry[1]]
    : undefined;
};

const firstValue = (element: Element, url: string) =>
  valueOf(extensionsOf(element, url)[0]);

const nonBlank = (value: unknown): value is string =>
  typeof value === "string" &&
  Array.from({ length: value.length }, (_, index) => value.charAt(index)).some(
    (character) => !isPythonSpace(character),
  );

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

const isFHIRPath = (value: unknown, requireName = false): boolean =>
  isObject(value) &&
  value.language === "text/fhirpath" &&
  nonBlank(value.expression) &&
  (!requireName || nonBlank(value.name));

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

/** A Quantity with a finite value and a non-empty system and code. */
const codedQuantity = (value: unknown) =>
  (
    isObject(value) &&
    typeof value.value === "number" &&
    Number.isFinite(value.value) &&
    nonEmpty(value.system) &&
    nonEmpty(value.code)
  ) ?
    { value: value.value, system: value.system, code: value.code }
  : undefined;

/** Whether `minimum` is at most `maximum` as the guide compares values of type `type`. */
const ordered = (type: string, minimum: unknown, maximum: unknown): boolean => {
  if (type === "Date" || type === "DateTime" || type === "Time") {
    const operator: EnableWhenOperator = "<=";
    return (
      answerOutcome(operator, { type, value: maximum }, [
        { type, value: minimum },
      ]) === true
    );
  }
  if (
    typeof minimum === "number" &&
    typeof maximum === "number" &&
    Number.isFinite(minimum) &&
    Number.isFinite(maximum)
  )
    return minimum <= maximum;
  const low = codedQuantity(minimum);
  const high = codedQuantity(maximum);
  return (
    !!low &&
    !!high &&
    (type !== "Quantity" || low.system === UCUM) &&
    low.system === high.system &&
    low.code === high.code &&
    low.value <= high.value
  );
};

/** The path of every UCUM coding, expansion entry or include concept whose display is not its code. */
const ucumDisplays = (node: unknown, path: string, member = ""): string[] => {
  if (Array.isArray(node))
    return node.flatMap((child, index) =>
      ucumDisplays(child, `${path}[${String(index)}]`, member),
    );
  if (!isObject(node)) return [];
  const coded: Array<[entry: unknown, path: string]> = [];
  if (node.system === UCUM) {
    coded.push([node, path]);
    if (member === "include" && Array.isArray(node.concept))
      node.concept.forEach((concept: unknown, index) =>
        coded.push([concept, `${path}.concept[${String(index)}]`]),
      );
  }
  return [
    ...coded.flatMap(([entry, at]) =>
      (
        isObject(entry) &&
        nonEmpty(entry.display) &&
        nonEmpty(entry.code) &&
        entry.display !== entry.code
      ) ?
        [at]
      : [],
    ),
    ...Object.entries(node).flatMap(([key, child]) =>
      ucumDisplays(child, `${path}.${key}`, key),
    ),
  ];
};

/** Every element of a resource that carries a translation, depth first. */
const translatedElements = (
  node: unknown,
  path: string,
): Array<[element: Element, path: string]> => {
  if (Array.isArray(node))
    return node.flatMap((child, index) =>
      translatedElements(child, `${path}[${String(index)}]`),
    );
  if (!isObject(node)) return [];
  return [
    ...(extensionsOf(node, URLS.translation).length > 0 ?
      [[node, path] as [Element, string]]
    : []),
    ...Object.entries(node).flatMap(([key, child]) =>
      translatedElements(child, `${path}.${key}`),
    ),
  ];
};

const translationLanguages = (element: Element): string[] =>
  extensionsOf(element, URLS.translation).flatMap((translation) =>
    (Array.isArray(translation.extension) ? translation.extension : [])
      .filter((part): part is Element => isObject(part) && part.url === "lang")
      .flatMap((part) =>
        typeof part.valueCode === "string" ? [part.valueCode] : [],
      ),
  );

/** Records an issue with `code` at `path`, or at the element being checked. */
type Report = (code: string, message: string, path?: string) => void;

const checkRoot = (root: Element, report: Report) => {
  if (typeof root.url !== "string" || !isCanonical(root.url))
    report(
      "qg-canonical-1",
      "Use one absolute HTTP(S) canonical URL without a version separator or fragment.",
      "Questionnaire.url",
    );
  if (typeof root.version !== "string" || !isSemanticVersion(root.version))
    report(
      "qg-version-1",
      "The version must be a Semantic Versioning 2.0.0 version.",
      "Questionnaire.version",
    );
  const language = root.language;
  if (!nonEmpty(language))
    report(
      "qg-language-required",
      "The questionnaire must state the base language of its texts.",
      "Questionnaire.language",
    );
  for (const [element, path] of translatedElements(root, "Questionnaire")) {
    const languages = translationLanguages(element).map((tag) =>
      tag.toLowerCase(),
    );
    if (
      new Set(languages).size !== languages.length ||
      (typeof language === "string" &&
        languages.includes(language.toLowerCase()))
    )
      report(
        "qg-translation-1",
        "A translation repeats the base language or another translation of the same text.",
        path,
      );
  }
  if (
    !Array.isArray(root.subjectType) ||
    root.subjectType.length !== 1 ||
    root.subjectType[0] !== "Patient"
  )
    report(
      "qg-subject-type",
      "The subject type must be exactly Patient.",
      "Questionnaire.subjectType",
    );
  const algorithms = extensionsOf(root, URLS.versionAlgorithm);
  const [type, coding] =
    (algorithms.length === 1 ? valueOf(algorithms[0]) : undefined) ?? [];
  if (
    type !== "Coding" ||
    !isObject(coding) ||
    coding.system !== "http://hl7.org/fhir/version-algorithm" ||
    coding.code !== "semver"
  )
    report(
      "qg-version-algorithm-1",
      "Declare Semantic Versioning as the one version algorithm.",
      "Questionnaire.extension",
    );
  if (extensionsOf(root, URLS.styleSensitive).length > 0)
    report(
      "qg-style-sensitive-1",
      "Grove does not accept presentation-sensitive questionnaires.",
      "Questionnaire.extension",
    );
};

const checkVariable = (
  value: unknown,
  at: string,
  names: Set<string>,
  report: Report,
) => {
  if (!isObject(value) || !nonEmpty(value.name)) return;
  const name = value.name;
  if (!/^[A-Za-z]\w*$/.test(name) || RESERVED_VARIABLES.has(name))
    report(
      "qg-variable-name-reserved",
      `The variable name ${name} is invalid or reserved.`,
      `${at}.valueExpression.name`,
    );
  if (names.has(name))
    report(
      "qg-variable-name-duplicate",
      `The variable name ${name} is used twice in this scope.`,
      `${at}.valueExpression.name`,
    );
  names.add(name);
};

const checkTargetConstraint = (
  extension: Element,
  at: string,
  keys: Set<string>,
  report: Report,
) => {
  const parts = new Map(
    (Array.isArray(extension.extension) ? extension.extension : [])
      .filter(
        (part): part is Element =>
          isObject(part) && typeof part.url === "string",
      )
      .map((part) => [part.url, part]),
  );
  const shape = (message: string) =>
    report("qg-target-constraint-shape", message, at);
  const key = parts.get("key")?.valueId;
  if (!nonEmpty(key)) shape("A target constraint needs a key.");
  else if (keys.has(key))
    report(
      "qg-target-constraint-key",
      `The target constraint key ${key} is used twice.`,
      at,
    );
  else keys.add(key);
  const severity = parts.get("severity")?.valueCode;
  if (severity !== "error" && severity !== "warning")
    shape("A target constraint's severity must be error or warning.");
  if (!nonBlank(parts.get("human")?.valueString))
    shape("A target constraint needs guidance for people.");
  if (!isFHIRPath(parts.get("expression")?.valueExpression))
    report(
      "qg-expression-1",
      "A target constraint needs a non-empty FHIRPath expression.",
      at,
    );
};

/** The expressions of one scope: the questionnaire or an item. Constraint keys are unique across scopes. */
const checkExpressions = (
  element: Element,
  path: string,
  keys: Set<string>,
  report: Report,
) => {
  const names = new Set<string>();
  (Array.isArray(element.extension) ? element.extension : []).forEach(
    (extension: unknown, index) => {
      if (!isObject(extension) || typeof extension.url !== "string") return;
      const at = `${path}.extension[${String(index)}]`;
      if (extension.url === URLS.targetConstraint)
        checkTargetConstraint(extension, at, keys, report);
      if (!EXPRESSION_URLS.has(extension.url)) return;
      const value = valueOf(extension)?.[1];
      const variable = extension.url === URLS.variable;
      if (!isFHIRPath(value, variable))
        report(
          variable && isObject(value) && !value.name ?
            "qg-variable-name-1"
          : "qg-expression-1",
          "An expression needs a FHIRPath language and a non-empty expression.",
          at,
        );
      if (variable) checkVariable(value, at, names, report);
    },
  );
};

const has = (item: Element, url: string) => extensionsOf(item, url).length > 0;

const checkForms = (item: Element, path: string, report: Report) => {
  if (item.type !== "group" && !nonBlank(item.text))
    report(
      "qg-item-text-1",
      "Questions and display items need text.",
      `${path}.text`,
    );
  const options = Array.isArray(item.answerOption) ? item.answerOption : [];
  if (
    item.type === "reference" ||
    options.some((option) => isObject(option) && "valueReference" in option)
  )
    report(
      "qg-reference-1",
      "Grove does not accept Reference questions or answer options.",
    );
  const present = (value: unknown) => Array.isArray(value) && value.length > 0;
  if (present(item.enableWhen) && has(item, URLS.enableExpression))
    report(
      "qg-enable-1",
      "Use either enableWhen or an enableWhenExpression, not both.",
    );
  if (present(item.initial) && has(item, URLS.initialExpression))
    report(
      "qg-initial-1",
      "Use either an initial value or an initialExpression, not both.",
    );
  if (has(item, URLS.styleSensitive))
    report(
      "qg-style-sensitive-1",
      "Grove does not accept presentation-sensitive items.",
      `${path}.extension`,
    );
};

const checkText = (item: Element, report: Report) => {
  if (
    (item.maxLength !== undefined || has(item, URLS.minLength)) &&
    !["string", "text", "url", "open-choice"].includes(String(item.type))
  )
    report(
      "qg-length-1",
      "Length limits apply only to string, text, url and open-choice items.",
    );
  const minLength = firstValue(item, URLS.minLength)?.[1];
  if (
    minLength !== undefined &&
    (!isInteger(minLength) ||
      minLength < 0 ||
      (isInteger(item.maxLength) && minLength > item.maxLength))
  )
    report(
      "qg-min-max-1",
      "The minimum length must not be negative or exceed the maximum length.",
    );
  const decimalPlaces = firstValue(item, URLS.maxDecimalPlaces)?.[1];
  if (decimalPlaces === undefined) return;
  if (item.type !== "decimal")
    report("qg-decimal-1", "maxDecimalPlaces applies only to decimal items.");
  if (!isInteger(decimalPlaces) || decimalPlaces < 0)
    report("qg-decimal-precision", "maxDecimalPlaces must not be negative.");
};

const checkValueBounds = (item: Element, report: Report) => {
  const lower = firstValue(item, URLS.minValue);
  const upper = firstValue(item, URLS.maxValue);
  const boundType = BOUND_TYPES[String(item.type)];
  if ((lower || upper) && !boundType)
    report(
      "qg-value-bounds-1",
      "minValue and maxValue apply only to integer, decimal, date, dateTime and time items.",
    );
  if (
    boundType &&
    [lower, upper].some((bound) => bound && bound[0] !== boundType)
  )
    report(
      "qg-value-bound-type",
      "minValue and maxValue must have the item's own type.",
    );
  else if (
    lower &&
    upper &&
    (lower[0] !== upper[0] || !ordered(lower[0], lower[1], upper[1]))
  )
    report(
      "qg-value-bounds-order",
      "The minimum must be comparable with the maximum and must not exceed it.",
    );
};

const checkQuantityBounds = (item: Element, report: Report) => {
  const bounds = [
    ...extensionsOf(item, URLS.minQuantity),
    ...extensionsOf(item, URLS.maxQuantity),
  ];
  if (bounds.length === 0) return;
  if (item.type !== "quantity")
    report(
      "qg-quantity-1",
      "minQuantity and maxQuantity apply only to quantity items.",
    );
  const comparator = bounds.some((bound) => {
    const value = valueOf(bound)?.[1];
    return isObject(value) && "comparator" in value;
  });
  if (comparator)
    report(
      "qg-quantity-comparator-1",
      "Quantity bounds state a value without a comparator.",
    );
  const ucum = bounds.every((bound) => {
    const value = valueOf(bound);
    return (
      value?.[0] === "Quantity" && codedQuantity(value[1])?.system === UCUM
    );
  });
  const low = firstValue(item, URLS.minQuantity);
  const high = firstValue(item, URLS.maxQuantity);
  if (!ucum)
    report(
      "qg-quantity-bound-unit",
      "Quantity bounds need a finite value and a UCUM system and code.",
    );
  else if (!comparator && low && high && !ordered("Quantity", low[1], high[1]))
    report(
      "qg-quantity-bounds-order",
      "The minimum quantity must use the maximum's unit and must not exceed it.",
    );
};

const checkUnits = (item: Element, report: Report) => {
  const unitOptions = has(item, URLS.unitOption);
  const unitValueSets = has(item, URLS.unitValueSet);
  if (
    has(item, URLS.unit) &&
    item.type !== "integer" &&
    item.type !== "decimal"
  )
    report(
      "qg-unit-1",
      "A fixed unit applies only to integer and decimal items.",
    );
  if ((unitOptions || unitValueSets) && item.type !== "quantity")
    report("qg-unit-1", "Selectable units apply only to quantity items.");
  if (unitOptions && unitValueSets)
    report(
      "qg-unit-1",
      "Offer units through unitOption or one unitValueSet, not both.",
    );
};

const checkAttachment = (item: Element, report: Report) => {
  if (
    (has(item, URLS.mimeType) || has(item, URLS.maxSize)) &&
    item.type !== "attachment"
  )
    report(
      "qg-attachment-1",
      "MIME types and maxSize apply only to attachment items.",
    );
  const maxSize = firstValue(item, URLS.maxSize)?.[1];
  if (
    maxSize !== undefined &&
    !(typeof maxSize === "number" && Number.isFinite(maxSize) && maxSize > 0)
  )
    report("qg-attachment-size", "maxSize must be positive.");
};

const checkPresentation = (item: Element, report: Report) => {
  const type = String(item.type);
  if (
    has(item, URLS.regex) &&
    !["string", "text", "url", "open-choice"].includes(type)
  )
    report(
      "qg-regex-1",
      "A regex pattern applies only to string, text, url and open-choice items.",
    );
  if (has(item, URLS.sliderStep) && type !== "integer")
    report("qg-presentation-1", "A slider step applies only to integer items.");
  if (
    has(item, URLS.choiceOrientation) &&
    !["boolean", "choice", "open-choice"].includes(type)
  )
    report(
      "qg-presentation-1",
      "A choice orientation applies only to boolean, choice and open-choice items.",
    );
  if (has(item, URLS.openLabel) && type !== "open-choice")
    report(
      "qg-presentation-1",
      "An open label applies only to open-choice items.",
    );
};

/** Whether an item is kept out of capture, by `questionnaire-hidden` or a display-only `usageMode`. */
const isHidden = (item: Element): boolean =>
  extensionsOf(item, URLS.hidden).some(
    ({ valueBoolean }) => valueBoolean === true,
  ) ||
  extensionsOf(item, URLS.usageMode).some(
    ({ valueCode }) =>
      valueCode === "display" || valueCode === "display-non-empty",
  );

/** Nobody can answer a hidden question, so only a value the questionnaire supplies completes it. */
const checkHiddenRequired = (item: Element, report: Report) => {
  if (
    item.required === true &&
    item.type !== "group" &&
    !(Array.isArray(item.initial) && item.initial.length > 0) &&
    !has(item, URLS.initialExpression) &&
    !has(item, URLS.calculatedExpression)
  )
    report(
      "qg-hidden-required-1",
      "A hidden required question needs an initial value, an initial expression or a calculated expression.",
    );
};

/** A canonical must name one contained ValueSet. */
const checkContainedValueSets = (
  contained: readonly unknown[],
  report: Report,
) => {
  const versions = new Map<string, unknown[]>();
  for (const resource of contained)
    if (
      isObject(resource) &&
      resource.resourceType === "ValueSet" &&
      nonEmpty(resource.url)
    )
      versions.set(resource.url, [
        ...(versions.get(resource.url) ?? []),
        resource.version,
      ]);
  for (const [url, stated] of versions)
    if (
      new Set(stated).size !== stated.length ||
      (stated.length > 1 && stated.includes(undefined))
    )
      report(
        "qg-contained-value-set-1",
        `The contained value sets with the URL ${url} need distinct versions.`,
        "Questionnaire.contained",
      );
};

/** Whether any element of a resource carries an extension with `url`. */
const carries = (node: unknown, url: string): boolean => {
  if (Array.isArray(node)) return node.some((child) => carries(child, url));
  if (!isObject(node)) return false;
  return (
    extensionsOf(node, url).length > 0 ||
    Object.values(node).some((child) => carries(child, url))
  );
};

const checkOccurrences = (item: Element, report: Report) => {
  const minimum = firstValue(item, URLS.minOccurs)?.[1];
  const maximum = firstValue(item, URLS.maxOccurs)?.[1];
  if ((minimum !== undefined || maximum !== undefined) && item.repeats !== true)
    report(
      "qg-occurrence-1",
      "minOccurs and maxOccurs apply only to repeating items.",
    );
  if (minimum !== undefined && item.required !== true)
    report("qg-occurrence-1", "minOccurs needs required set to true.");
  if (
    (minimum !== undefined && (!isInteger(minimum) || minimum < 0)) ||
    (maximum !== undefined && (!isInteger(maximum) || maximum < 1)) ||
    (isInteger(minimum) && isInteger(maximum) && minimum > maximum)
  )
    report(
      "qg-min-max-1",
      "minOccurs must not be negative or exceed maxOccurs, and maxOccurs must be at least 1.",
    );
};

/** Validates the Grove Questionnaire profile's static rules. */
export const validateGroveQuestionnaire: Validator = ({
  questionnaire,
  items,
}: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const root = questionnaire as unknown as Element;
  const keys = new Set<string>();
  const rootReport: Report = (code, message, path = "Questionnaire") =>
    issues.push({ severity: "error", code, message, path });
  checkRoot(root, rootReport);
  for (const path of ucumDisplays(root, "Questionnaire")) {
    const itemPath = itemPathOf(path);
    const linkId = items.find(
      (visit) => visit.itemPath.join(".") === itemPath?.join("."),
    )?.item.linkId;
    issues.push({
      severity: "warning",
      code: "qg-ucum-display-1",
      message: "The display of a UCUM code is the code itself.",
      path,
      ...(itemPath && { itemPath }),
      ...(nonBlank(linkId) && { linkId }),
    });
  }
  const contained: unknown[] =
    Array.isArray(root.contained) ? root.contained : [];
  checkContainedValueSets(contained, rootReport);
  contained.forEach((resource, index) => {
    if (
      isObject(resource) &&
      resource.resourceType === "ValueSet" &&
      carries(resource, URLS.itemWeight)
    )
      rootReport(
        "qg-weight-1",
        "Item weights belong on inline answer options, not in a contained ValueSet.",
        `Questionnaire.contained[${String(index)}]`,
      );
  });
  checkExpressions(root, "Questionnaire", keys, rootReport);
  // Items come in document order, so an enclosing item is seen before the items beneath it.
  const hidden = new Set<string>();
  for (const visit of items) {
    const item = visit.item as unknown as Element;
    const report: Report = (code, message, path = visit.path) =>
      issues.push({
        severity: "error",
        code,
        message,
        path,
        itemPath: visit.itemPath,
        ...(nonBlank(visit.item.linkId) && { linkId: visit.item.linkId }),
      });
    if (isHidden(item) || hidden.has(visit.itemPath.slice(0, -1).join("."))) {
      hidden.add(visit.itemPath.join("."));
      checkHiddenRequired(item, report);
    }
    checkForms(item, visit.path, report);
    checkExpressions(item, visit.path, keys, report);
    checkText(item, report);
    checkValueBounds(item, report);
    checkQuantityBounds(item, report);
    checkUnits(item, report);
    checkAttachment(item, report);
    checkOccurrences(item, report);
    checkPresentation(item, report);
  }
  return issues;
};
