//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  buildValidationContext,
  type Questionnaire,
  validateGroveQuestionnaire,
  validateQuestionnaire,
} from "../src";
import { guideJSON } from "./guide/files";

interface Mutation {
  op: "add" | "copy" | "remove" | "replace";
  path: string;
  from?: string;
  value?: unknown;
}

interface InvalidCase {
  id: string;
  base: string;
  expectedRule: string;
  mutation: Mutation | Mutation[];
}

const VALIDATOR = "questionnaire/fixtures/validator";
const { valid, warnings, invalid } = guideJSON(`${VALIDATOR}/cases.json`) as {
  valid: string[];
  warnings: Array<InvalidCase & { expectedPath: string }>;
  invalid: InvalidCase[];
};
const { temporalBoundCases } = guideJSON(
  "questionnaire/fixtures/pairs/cases.json",
) as {
  temporalBoundCases: Array<{
    id: string;
    itemType: string;
    minimum: Record<string, unknown>;
    maximum: Record<string, unknown>;
    expectedValid: boolean;
  }>;
};

const isQuestionnaire = (path: string) =>
  (guideJSON(`${VALIDATOR}/${path}`) as { resourceType?: string })
    .resourceType === "Questionnaire";

/** The core rules' findings for a condition without an outcome. */
const REFUSED = new Set([
  "anvil.enableWhen.answer-incomplete",
  "anvil.enableWhen.answer-type",
  "anvil.enableWhen.answer-unordered",
  "anvil.enableWhen.answer-unreadable",
  "anvil.enableWhen.quantity-comparator",
  "anvil.enableWhen.unit-code-without-system",
  "que-7",
]);

/** The guide's rules a questionnaire breaks; the core rules check its conditions. */
const rules = (questionnaire: unknown) => {
  const refused = validateQuestionnaire(questionnaire).some(
    ({ severity, code }) => severity === "error" && REFUSED.has(code),
  );
  return [
    ...validateGroveQuestionnaire(
      buildValidationContext(questionnaire as Questionnaire),
    ).map(({ severity, code }) =>
      severity === "error" ? code : `${severity} ${code}`,
    ),
    ...(refused ? ["qg-enable-condition-1"] : []),
  ];
};

/** Applies an RFC 6902 operation, as the guide's cases use them. */
const apply = (document: unknown, { op, path, from, value }: Mutation) => {
  const steps = (pointer: string) =>
    pointer
      .split("/")
      .slice(1)
      .map((step) => step.replaceAll("~1", "/").replaceAll("~0", "~"));
  const resolve = (pointer: string) => {
    const keys = steps(pointer);
    const last = keys.pop() ?? "";
    const parent = keys.reduce<unknown>(
      (node, key) => (node as Record<string, unknown>)[key],
      document,
    ) as Record<string, unknown> | unknown[];
    return { parent, last };
  };
  const read = (pointer: string) => {
    const { parent, last } = resolve(pointer);
    return structuredClone((parent as Record<string, unknown>)[last]);
  };
  const { parent, last } = resolve(path);
  const inserted = op === "copy" ? read(from ?? "") : value;
  if (Array.isArray(parent)) {
    const index = last === "-" ? parent.length : Number(last);
    if (op === "remove") parent.splice(index, 1);
    else if (op === "replace") parent[index] = inserted;
    else parent.splice(index, 0, inserted);
  } else if (op === "remove") Reflect.deleteProperty(parent, last);
  else parent[last] = inserted;
};

describe("grove-fhir validator cases", () => {
  const questionnaires = valid.filter(isQuestionnaire);

  it("reads the cases from the pinned release", () => {
    expect(questionnaires.length).toBeGreaterThan(0);
  });

  it.each(questionnaires)("accepts %s", (path) => {
    const questionnaire = guideJSON(`${VALIDATOR}/${path}`);
    expect(rules(questionnaire)).toEqual([]);
    expect(
      validateQuestionnaire(questionnaire).filter(
        ({ severity }) => severity === "error",
      ),
    ).toEqual([]);
  });

  it.each(warnings)(
    "warns with $expectedRule for $id",
    ({ base, mutation, expectedRule, expectedPath }) => {
      const document = guideJSON(`${VALIDATOR}/${base}`);
      for (const step of Array.isArray(mutation) ? mutation : [mutation])
        apply(document, step);
      const issues = validateGroveQuestionnaire(
        buildValidationContext(document as Questionnaire),
      );
      expect(
        issues.map(({ severity, code, path }) => ({ severity, code, path })),
      ).toEqual([
        { severity: "warning", code: expectedRule, path: expectedPath },
      ]);
    },
  );

  it("names the item of a UCUM display", () => {
    const coding = {
      system: "http://unitsofmeasure.org",
      code: "kg",
      display: "kilogram",
    };
    const item = { linkId: "weight", type: "choice", code: [coding] };
    const issues = validateGroveQuestionnaire(
      buildValidationContext({
        resourceType: "Questionnaire",
        status: "draft",
        item: [{ linkId: "group", type: "group", item: [item] }],
      } as Questionnaire),
    );
    expect(issues.find(({ code }) => code === "qg-ucum-display-1")).toEqual(
      expect.objectContaining({ itemPath: [0, 0], linkId: "weight" }),
    );
  });

  it.each(invalid.filter(({ base }) => isQuestionnaire(base)))(
    "reports $expectedRule for $id",
    ({ base, mutation, expectedRule }) => {
      const document = guideJSON(`${VALIDATOR}/${base}`);
      for (const step of Array.isArray(mutation) ? mutation : [mutation])
        apply(document, step);
      expect([...new Set(rules(document))]).toEqual([expectedRule]);
    },
  );
});

const SD = "http://hl7.org/fhir/StructureDefinition";

// Rules the guide's validator checks but no case of the release exercises.
const localCases: InvalidCase[] = [
  {
    id: "questionnaire-subject-type",
    base: "valid/questionnaire.json",
    expectedRule: "qg-subject-type",
    mutation: { op: "replace", path: "/subjectType", value: ["Group"] },
  },
  {
    id: "questionnaire-target-constraint-key-duplicate",
    base: "valid/questionnaire-expressions.json",
    expectedRule: "qg-target-constraint-key",
    mutation: { op: "copy", from: "/extension/2", path: "/extension/-" },
  },
  {
    id: "questionnaire-quantity-bound-with-comparator",
    base: "valid/questionnaire-typed-constraints.json",
    expectedRule: "qg-quantity-comparator-1",
    mutation: {
      op: "add",
      path: "/item/1/extension/1/valueQuantity/comparator",
      value: "<",
    },
  },
  {
    id: "questionnaire-quantity-bound-unit",
    base: "valid/questionnaire-typed-constraints.json",
    expectedRule: "qg-quantity-bound-unit",
    mutation: {
      op: "replace",
      path: "/item/1/extension/1/valueQuantity/system",
      value: "urn:example:units",
    },
  },
  {
    id: "questionnaire-style-sensitive",
    base: "valid/questionnaire.json",
    expectedRule: "qg-style-sensitive-1",
    mutation: {
      op: "add",
      path: "/extension/-",
      value: { url: `${SD}/rendering-styleSensitive`, valueBoolean: true },
    },
  },
  {
    id: "questionnaire-fixed-unit-on-text",
    base: "valid/questionnaire.json",
    expectedRule: "qg-unit-1",
    mutation: {
      op: "add",
      path: "/item/-",
      value: {
        linkId: "unit-on-text",
        type: "string",
        text: "Text",
        extension: [
          {
            url: `${SD}/questionnaire-unit`,
            valueCoding: { system: "http://unitsofmeasure.org", code: "kg" },
          },
        ],
      },
    },
  },
  {
    id: "questionnaire-min-occurs-not-required",
    base: "valid/questionnaire.json",
    expectedRule: "qg-occurrence-1",
    mutation: {
      op: "add",
      path: "/item/-",
      value: {
        linkId: "optional-repeats",
        type: "string",
        text: "Text",
        repeats: true,
        extension: [{ url: `${SD}/questionnaire-minOccurs`, valueInteger: 1 }],
      },
    },
  },
  {
    id: "questionnaire-target-constraint-without-severity",
    base: "valid/questionnaire.json",
    expectedRule: "qg-target-constraint-shape",
    mutation: {
      op: "add",
      path: "/extension/-",
      value: {
        url: `${SD}/targetConstraint`,
        extension: [
          { url: "key", valueId: "constraint" },
          { url: "human", valueString: "Check the answers." },
          {
            url: "expression",
            valueExpression: { language: "text/fhirpath", expression: "true" },
          },
        ],
      },
    },
  },
];

describe("local validator cases", () => {
  it.each(localCases)(
    "reports $expectedRule for $id",
    ({ base, mutation, expectedRule }) => {
      const document = guideJSON(`${VALIDATOR}/${base}`);
      for (const step of Array.isArray(mutation) ? mutation : [mutation])
        apply(document, step);
      expect([...new Set(rules(document))]).toEqual([expectedRule]);
    },
  );
});

describe("grove-fhir temporal bound cases", () => {
  const [base] = valid.filter(isQuestionnaire);

  it.each(temporalBoundCases)(
    "$id",
    ({ itemType, minimum, maximum, expectedValid }) => {
      const document = guideJSON(
        `${VALIDATOR}/${String(base)}`,
      ) as Questionnaire;
      const value = (bound: Record<string, unknown>) => Object.entries(bound);
      document.item = [
        {
          linkId: "bounded",
          type: itemType as "date",
          text: "Bounded",
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/minValue",
              ...Object.fromEntries(value(minimum)),
            },
            {
              url: "http://hl7.org/fhir/StructureDefinition/maxValue",
              ...Object.fromEntries(value(maximum)),
            },
          ],
        },
      ];
      expect(rules(document)).toEqual(
        expectedValid ? [] : ["qg-value-bounds-order"],
      );
    },
  );
});

it("checks an item whose type is no string", () => {
  const item = { linkId: "q", type: { toString: null }, text: "Pick" };
  const document = {
    ...(guideJSON(
      `${VALIDATOR}/${String(valid.find(isQuestionnaire))}`,
    ) as object),
    item: [item],
  };
  expect(() => rules(document)).not.toThrow();
});

it.each([
  { versions: [null, "2"], refused: true },
  { versions: ["1", "2"], refused: false },
])("reads the contained versions $versions", ({ versions, refused }) => {
  const document = {
    ...(guideJSON(
      `${VALIDATOR}/${String(valid.find(isQuestionnaire))}`,
    ) as object),
    contained: versions.map((version, index) => ({
      resourceType: "ValueSet",
      id: `v${String(index)}`,
      status: "active",
      url: "https://example.org/v",
      version,
    })),
  };
  expect(rules(document).includes("qg-contained-value-set-1")).toBe(refused);
});
