//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  allowedEnableWhenAnswerTypes,
  checkStructure,
  containedValueSets,
  countIssues,
  findLocalReferences,
  fromQuestionnaire,
  getExtensions,
  isValid,
  issueIsAt,
  itemFhirPath,
  operatorsForAnswerType,
  previewEnablement,
  removeExtension,
  resolveContained,
  resolveValueSet,
  setExtensionValue,
  sortIssues,
  validateQuestionnaire,
  valueSetCodings,
  valueSetLabel,
  unitChoices,
  type Element,
  type Questionnaire,
  type ValidationIssue,
  type ValueSet,
} from "../src";
import { defined } from "../src/assert";
import { guideJSON } from "./guide/files";
import { at } from "./helpers";

const { refusedConditionCases } = guideJSON(
  "questionnaire/fixtures/pairs/cases.json",
) as {
  refusedConditionCases: Array<{
    id: string;
    items: unknown[];
    refused: Array<{ linkId: string; question: string; reasons: string[] }>;
  }>;
};

const questionnaire = (extra: Record<string, unknown>): unknown => ({
  resourceType: "Questionnaire",
  status: "draft",
  ...extra,
});

const withItems = (...item: unknown[]): unknown => questionnaire({ item });

const issuesWith = (
  issues: readonly ValidationIssue[],
  code: string,
): ValidationIssue[] => issues.filter((i) => i.code === code);

const messages = (issues: readonly ValidationIssue[], code: string): string[] =>
  issuesWith(issues, code).map((i) => i.message);

const paths = (issues: readonly ValidationIssue[], code: string): string[] =>
  issuesWith(issues, code).map((i) => i.path);

const question = (linkId: string, type: string, extra = {}) => ({
  linkId,
  type,
  text: linkId,
  ...extra,
});

describe("contained resources", () => {
  const valueSet = (id: string, extra = {}) => ({
    resourceType: "ValueSet",
    id,
    status: "active",
    compose: {
      include: [
        { system: "http://example.org/codes", concept: [{ code: "a" }] },
      ],
    },
    ...extra,
  });

  const choiceUsing = (ref: string) =>
    question("c", "choice", { answerValueSet: ref });

  it("names contained resources by resource type and id or position", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          { resourceType: "Library", id: "lib" },
          { resourceType: 5 },
          { resourceType: true },
          { resourceType: null },
          { resourceType: { nested: 1 } },
          { id: "orphan" },
          "not a resource",
          7,
        ],
        item: [question("q", "string")],
      }),
    );
    expect(messages(issues, "dom-3")).toEqual([
      'Contained Library "lib" has no reference by its id: FHIR requires one, such as "#lib", to every contained resource',
      'Contained resource "orphan" has no reference by its id: FHIR requires one, such as "#orphan", to every contained resource',
    ]);
    expect(messages(issues, "anvil.contained.id")).toEqual([
      "Contained 5 #2 needs an id, so questions can refer to it",
      "Contained true #3 needs an id, so questions can refer to it",
      "Contained resource #4 needs an id, so questions can refer to it",
      'Contained {"nested":1} #5 needs an id, so questions can refer to it',
    ]);
    expect(paths(issues, "anvil.contained.resourceType")).toEqual([
      "Questionnaire.contained[1].resourceType",
      "Questionnaire.contained[2].resourceType",
      "Questionnaire.contained[3].resourceType",
      "Questionnaire.contained[4].resourceType",
      "Questionnaire.contained[5].resourceType",
    ]);
  });

  it("checks ids, nesting and meta of contained resources", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          valueSet("bad id!"),
          valueSet("nested", { contained: [] }),
          valueSet("versioned", { meta: { versionId: "1" } }),
          valueSet("updated", {
            meta: { lastUpdated: "2020-01-01T00:00:00Z" },
          }),
          valueSet("tagged", { meta: { tag: [] } }),
          valueSet("plain", { meta: "x" }),
          valueSet("numbered", { id: 3 }),
        ],
        item: [
          choiceUsing("#bad id!"),
          question("n", "choice", { answerValueSet: "#nested" }),
          question("v", "choice", { answerValueSet: "#versioned" }),
          question("u", "choice", { answerValueSet: "#updated" }),
          question("t", "choice", { answerValueSet: "#tagged" }),
          question("p", "choice", { answerValueSet: "#plain" }),
        ],
      }),
    );
    expect(paths(issues, "anvil.contained.id-format")).toEqual([
      "Questionnaire.contained[0].id",
    ]);
    expect(messages(issues, "dom-2")).toEqual([
      'Value set "nested" cannot contain resources itself',
    ]);
    expect(paths(issues, "dom-4")).toEqual([
      "Questionnaire.contained[2].meta",
      "Questionnaire.contained[3].meta",
    ]);
    expect(messages(issues, "anvil.contained.id")).toEqual([
      "Value set #7 needs an id, so questions can refer to it",
    ]);
  });

  it("checks the status, includes and codes of contained value sets", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          valueSet("unknown-status", { status: "final" }),
          valueSet("no-status", { status: undefined }),
          valueSet("no-compose", { compose: undefined }),
          valueSet("by-reference", {
            compose: { include: [{ valueSet: ["http://example.org/vs"] }] },
          }),
          valueSet("by-filter", {
            compose: {
              include: [{ system: "http://example.org", filter: [{}] }],
            },
          }),
          valueSet("empty-filter", {
            compose: {
              include: [{ system: "http://example.org", filter: [] }],
            },
          }),
        ],
        item: [
          "unknown-status",
          "no-status",
          "no-compose",
          "by-reference",
          "by-filter",
          "empty-filter",
        ].map((id) => question(id, "choice", { answerValueSet: `#${id}` })),
      }),
    );
    expect(messages(issues, "anvil.valueSet.status")).toEqual([
      '"final" is not a value set status (draft, active, retired, unknown)',
      'Value set "no-status" needs a status',
    ]);
    expect(messages(issues, "anvil.valueSet.empty")).toEqual([
      'Value set "no-compose" has no codes yet',
      'Value set "empty-filter" has no codes yet',
    ]);
  });

  it("counts entries that are not objects in the paths of a value set", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          valueSet("vs", {
            compose: {
              include: [
                null,
                { system: "s", concept: [null, { display: "x" }] },
              ],
            },
          }),
        ],
        item: [choiceUsing("#vs")],
      }),
    );
    expect(paths(issues, "anvil.valueSet.code")).toEqual([
      "Questionnaire.contained[0].compose.include[1].concept[1].code",
    ]);
  });

  it("reads units from compose and starting options from the first level of the expansion", () => {
    const system = "http://unitsofmeasure.org";
    const units = valueSet("units", {
      compose: { include: [{ system, concept: [{ code: "kg" }] }] },
      expansion: {
        timestamp: "2026-10-01T12:00:00Z",
        contains: [{ system, code: "g", contains: [{ system, code: "kg" }] }],
      },
    });
    const weight = question("weight", "quantity", {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unitValueSet",
          valueCanonical: "#units",
        },
      ],
    });
    const issuesWith = (code: string) =>
      validateQuestionnaire(
        questionnaire({
          contained: [units],
          item: [
            weight,
            question("unit", "choice", {
              answerValueSet: "#units",
              initial: [{ valueCoding: { system, code } }],
            }),
          ],
        }),
      );
    const document = fromQuestionnaire(
      questionnaire({ contained: [units], item: [weight] }) as Questionnaire,
    );
    expect(
      unitChoices(defined(document.items[0], "weight").data, document),
    ).toEqual([{ system, code: "kg" }]);
    expect(messages(issuesWith("kg"), "anvil.initial.not-used")).toEqual([
      "Grove cannot open a questionnaire with this starting value.",
    ]);
    expect(messages(issuesWith("g"), "anvil.initial.not-used")).toEqual([]);
    expect(
      messages(
        validateQuestionnaire(
          questionnaire({
            contained: [
              valueSet("units", {
                compose: { include: [{ system, concept: [{ code: "kg" }] }] },
                expansion: { contains: [{ display: "Mass" }] },
              }),
            ],
            item: [weight],
          }),
        ),
        "anvil.valueSet.empty",
      ),
    ).toEqual([]);
  });

  it("refuses a starting Coding found only beneath an uncoded first-level entry", () => {
    const system = "http://unitsofmeasure.org";
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          valueSet("units", {
            expansion: {
              timestamp: "2026-10-01T12:00:00Z",
              contains: [
                { display: "Mass", contains: [{ system, code: "kg" }] },
              ],
            },
          }),
        ],
        item: [
          question("unit", "choice", {
            answerValueSet: "#units",
            initial: [{ valueCoding: { system, code: "kg" } }],
          }),
        ],
      }),
    );
    expect(messages(issues, "anvil.valueSet.grove-options")).toHaveLength(1);
    expect(messages(issues, "anvil.initial.not-used")).toEqual([
      "Grove cannot open a questionnaire with this starting value.",
    ]);
  });

  it("warns about an expansion entry without a system and a code at the first level", () => {
    const system = "http://unitsofmeasure.org";
    const issuesWith = (contains: unknown[]) =>
      validateQuestionnaire(
        questionnaire({
          contained: [
            valueSet("units", {
              expansion: { timestamp: "2026-10-01T12:00:00Z", contains },
            }),
          ],
          item: [question("unit", "choice", { answerValueSet: "#units" })],
        }),
      );
    const nested = { display: "Mass", contains: [{ system, code: "kg" }] };
    expect(
      issuesWith([nested, { system, code: "g" }, null])
        .filter(({ code }) => code === "anvil.valueSet.grove-options")
        .map(({ path }) => path),
    ).toEqual(["Questionnaire.item[0].answerValueSet"]);
    expect(
      messages(
        issuesWith([{ system, code: "g" }, null]),
        "anvil.valueSet.grove-options",
      ),
    ).toHaveLength(1);
    expect(
      messages(
        issuesWith([{ system, code: "g" }]),
        "anvil.valueSet.grove-options",
      ),
    ).toEqual([]);
  });

  it("warns about an answer value set from which Grove reads no options", () => {
    const system = "https://example.org/colors";
    const warnings = (compose: unknown) =>
      messages(
        validateQuestionnaire(
          questionnaire({
            contained: [valueSet("colors", { compose })],
            item: [question("color", "choice", { answerValueSet: "#colors" })],
          }),
        ),
        "anvil.valueSet.grove-options",
      ).length;
    const filter = [{ property: "color", op: "=", value: "red" }];
    expect(warnings({ include: [{ system, filter }] })).toBe(1);
    expect(warnings({ include: [{ concept: [{ code: "red" }] }] })).toBe(1);
    const red = { include: [{ system, concept: [{ code: "red" }] }] };
    expect(warnings(red)).toBe(0);
    const withExpansion = (contains: unknown) =>
      messages(
        validateQuestionnaire(
          questionnaire({
            contained: [
              valueSet("colors", {
                compose: red,
                expansion: { timestamp: "2026-10-01T12:00:00Z", contains },
              }),
            ],
            item: [question("color", "choice", { answerValueSet: "#colors" })],
          }),
        ),
        "anvil.valueSet.grove-options",
      ).length;
    expect(withExpansion({ system, code: "blue" })).toBe(1);
    expect(withExpansion([])).toBe(0);
    expect(withExpansion(null)).toBe(0);
    expect(
      messages(
        validateQuestionnaire(
          questionnaire({
            contained: [valueSet("colors", { compose: red, expansion: [] })],
            item: [question("color", "choice", { answerValueSet: "#colors" })],
          }),
        ),
        "anvil.valueSet.grove-options",
      ),
    ).toHaveLength(1);
  });

  it("reports answer value sets that point at other resource types", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          { resourceType: "Library", id: "lib" },
          { id: "untyped" },
          { resourceType: "Observation", id: "obs" },
          valueSet("vs"),
        ],
        extension: [
          { url: "http://example.org/ext", valueCanonical: "#vs" },
          { url: "http://example.org/ext", valueCanonical: "#untyped" },
        ],
        item: [
          choiceUsing("#lib"),
          question("other", "choice", { answerValueSet: "#vs" }),
          question("untyped", "choice", { answerValueSet: "#untyped" }),
          question("observed", "choice", { answerValueSet: "#obs" }),
        ],
      }),
    );
    const notValueSets = messages(
      issues,
      "anvil.answerValueSet.not-a-value-set",
    );
    expect(notValueSets).toEqual([
      '"lib" is a Library, not a value set',
      '"untyped" is not a value set',
      '"obs" is an Observation, not a value set',
    ]);
    expect(issuesWith(issues, "anvil.reference.unresolved")).toEqual([]);
  });
});

describe("structure checks", () => {
  it("checks primitive values", () => {
    const issues = checkStructure(
      questionnaire({
        language: "en  US",
        meta: "x",
        id: ["a"],
        item: [
          question("int", "string", { maxLength: "5" }),
          question("frac", "string", { maxLength: 2.5 }),
          question("dec", "decimal", { initial: [{ valueDecimal: "x" }] }),
          question("nan", "decimal", {
            initial: [{ valueDecimal: Number.NaN }],
          }),
          { linkId: "txt", type: "string", text: 5 },
        ],
      }),
    );
    expect(messages(issues, "anvil.structure.value")).toEqual([
      "Questionnaire.language must be a code (no leading, trailing or repeated whitespace)",
      "Questionnaire.item[0].maxLength must be an integer",
      "Questionnaire.item[1].maxLength must be an integer",
      "Questionnaire.item[2].initial[0].valueDecimal must be a number",
      "Questionnaire.item[3].initial[0].valueDecimal must be a number",
      "Questionnaire.item[4].text must be a string",
    ]);
    expect(messages(issues, "anvil.structure.type")).toEqual([
      "Questionnaire.meta must be an object",
    ]);
    expect(messages(issues, "anvil.structure.cardinality")).toEqual([
      "Questionnaire.id must be a single value, not an array",
    ]);
  });

  it("checks lists and choice values", () => {
    expect(
      messages(
        checkStructure(questionnaire({ item: {} })),
        "anvil.structure.cardinality",
      ),
    ).toEqual(["Questionnaire.item must be an array"]);
    expect(
      messages(
        checkStructure(questionnaire({ item: [] })),
        "anvil.structure.empty",
      ),
    ).toEqual(["Questionnaire.item must not be an empty array"]);
    const issues = checkStructure(
      withItems(
        question("r", "choice", {
          answerOption: [
            { valueReference: "Patient/1" },
            { valueReference: { reference: "Patient/2" } },
          ],
        }),
        {
          linkId: "g",
          type: "group",
          item: [{ linkId: "child", type: "string", answerOption: "x" }],
        },
      ),
    );
    expect(paths(issues, "anvil.structure.type")).toEqual([
      "Questionnaire.item[0].answerOption[0].valueReference",
    ]);
    const nested = issuesWith(issues, "anvil.structure.cardinality");
    expect(nested.map((i) => [i.path, i.itemPath])).toEqual([
      ["Questionnaire.item[1].item[0].answerOption", [1, 0]],
    ]);
  });

  it("warns about unknown elements, allowing primitive extensions", () => {
    const issues = checkStructure(
      questionnaire({
        _status: { extension: [] },
        _unknown: {},
        unknown: 1,
        item: [question("q", "string", { _text: {}, resourceType: "Item" })],
      }),
    );
    expect(paths(issues, "anvil.structure.unknown-element")).toEqual([
      "Questionnaire.item[0].resourceType",
      "Questionnaire._unknown",
      "Questionnaire.unknown",
    ]);
  });

  it("checks extensions", () => {
    const issues = checkStructure(
      questionnaire({
        extension: [
          "x",
          { valueString: "no url" },
          { url: "  ", valueString: "blank url" },
          { url: "http://example.org/a", valueString: "a", valueInteger: 1 },
          { url: "http://example.org/b", valueFoo: 1 },
          { url: "http://example.org/c", extension: {} },
        ],
      }),
    );
    expect(paths(issues, "anvil.structure.type")).toEqual([
      "Questionnaire.extension[0]",
    ]);
    expect(paths(issues, "anvil.extension.url")).toEqual([
      "Questionnaire.extension[1].url",
      "Questionnaire.extension[2].url",
    ]);
    expect(paths(issues, "anvil.extension.value")).toEqual([
      "Questionnaire.extension[3]",
      "Questionnaire.extension[4].valueFoo",
    ]);
    expect(paths(issues, "anvil.structure.cardinality")).toEqual([
      "Questionnaire.extension[5].extension",
    ]);
  });
});

describe("questionnaire rules", () => {
  it("reports an empty questionnaire as information only", () => {
    const issues = validateQuestionnaire(questionnaire({}));
    expect(issues.map((i) => [i.severity, i.code])).toEqual([
      ["info", "anvil.empty"],
    ]);
    expect(isValid(issues)).toBe(true);
  });

  it("warns about long linkIds and ignores linkIds that are not strings", () => {
    const issues = validateQuestionnaire(
      withItems(
        question("x".repeat(256), "string"),
        question("short", "string"),
        {
          linkId: 5,
          type: "string",
          text: "number",
        },
      ),
    );
    expect(paths(issues, "anvil.linkId.length")).toEqual([
      "Questionnaire.item[0].linkId",
    ]);
    const structural = issuesWith(issues, "anvil.structure.value");
    expect(structural.map((i) => i.linkId)).toEqual([undefined]);
    expect(isValid(issues)).toBe(false);
  });

  it("leaves the linkId out of issues on items without one", () => {
    const issues = validateQuestionnaire(withItems({ type: "group" }));
    expect(issuesWith(issues, "que-1")).toEqual([
      {
        severity: "error",
        code: "que-1",
        message: "A group must contain at least one item",
        path: "Questionnaire.item[0]",
        itemPath: [0],
      },
    ]);
  });

  it("points display item rules at the element that breaks them", () => {
    const issues = validateQuestionnaire(
      withItems(
        { linkId: "d1", type: "display", text: "Shown", required: true },
        { linkId: "d2", type: "display", repeats: false },
      ),
    );
    expect(paths(issues, "que-6")).toEqual([
      "Questionnaire.item[0].required",
      "Questionnaire.item[1].repeats",
    ]);
    expect(messages(issues, "anvil.item.no-text")).toEqual([
      "Display item has no text",
    ]);
  });

  it("reports duplicate options and several initially selected options", () => {
    const coding = { system: "http://example.org", code: "a" };
    const issues = validateQuestionnaire(
      withItems(
        question("dup", "choice", {
          answerOption: [
            { valueCoding: coding },
            { valueCoding: { ...coding, code: "b" } },
            { valueCoding: coding },
          ],
        }),
        question("many", "choice", {
          answerOption: [
            { valueString: "x", initialSelected: true },
            { valueString: "y", initialSelected: true },
          ],
        }),
        question("one", "choice", {
          answerOption: [
            { valueString: "x", initialSelected: true },
            { valueString: "y" },
          ],
        }),
      ),
    );
    expect(paths(issues, "anvil.answerOption.duplicate")).toEqual([
      "Questionnaire.item[0].answerOption[2]",
    ]);
    expect(paths(issues, "anvil.answerOption.initialSelected")).toEqual([
      "Questionnaire.item[1].answerOption",
    ]);
  });

  it("checks what conditions refer to", () => {
    const issues = validateQuestionnaire(
      withItems(
        question("self", "boolean", {
          enableWhen: [
            { question: "self", operator: "=", answerBoolean: true },
          ],
        }),
        question("blank", "string", {
          enableWhen: [
            { question: "", operator: "exists", answerBoolean: true },
          ],
        }),
      ),
    );
    expect(paths(issues, "anvil.enableWhen.self")).toEqual([
      "Questionnaire.item[0].enableWhen[0].question",
    ]);
    expect(paths(issues, "anvil.enableWhen.unknown-question")).toEqual([]);
  });

  it("allows only exists on a url question", () => {
    const issues = validateQuestionnaire(
      withItems(
        question("link", "url"),
        question("dependent", "string", {
          enableBehavior: "any",
          enableWhen: [
            { question: "link", operator: "exists", answerBoolean: true },
            {
              question: "link",
              operator: "=",
              answerString: "http://example.org",
            },
          ],
        }),
      ),
    );
    expect(paths(issues, "anvil.enableWhen.answer-type")).toEqual([
      "Questionnaire.item[1].enableWhen[1].answerString",
    ]);
  });

  it("accepts conditions that match each question type", () => {
    const targets: Array<[string, string, unknown]> = [
      ["decimal", "Integer", 1],
      ["integer", "Decimal", 2.5],
      ["date", "Date", "2020-01-01"],
      ["dateTime", "DateTime", "2020-01-01T10:00:00Z"],
      ["time", "Time", "10:00:00"],
      ["string", "String", "a"],
      ["text", "String", "a"],
      ["quantity", "Quantity", { value: 1 }],
    ];
    const issues = validateQuestionnaire(
      withItems(
        ...targets.map(([type]) => question(type, type)),
        question("dependent", "string", {
          enableBehavior: "all",
          enableWhen: targets.map(([type, answerType, value]) => ({
            question: type,
            operator: ["decimal", "integer"].includes(type) ? ">" : "=",
            [`answer${answerType}`]: value,
          })),
        }),
      ),
    );
    expect(issues.filter((i) => i.code.startsWith("anvil.enableWhen"))).toEqual(
      [],
    );
    expect(allowedEnableWhenAnswerTypes({ type: "group" })).toEqual([]);
    // No question takes Reference answers, so a Reference condition has no outcome.
    expect(allowedEnableWhenAnswerTypes({ type: "reference" })).toEqual([]);
    expect(operatorsForAnswerType("Quantity")).toContain(">=");
    expect(operatorsForAnswerType(undefined)).toEqual(["exists", "=", "!="]);
  });

  it('notes that "!=" holds before its question is answered', () => {
    const notA = { question: "q", operator: "!=", answerString: "a" };
    const answered = { question: "q", operator: "exists", answerBoolean: true };
    const issues = validateQuestionnaire(
      withItems(
        question("q", "string"),
        question("alone", "string", { enableWhen: [notA] }),
        question("any", "string", {
          enableBehavior: "any",
          enableWhen: [answered, notA],
        }),
        question("waits", "string", {
          enableBehavior: "all",
          enableWhen: [answered, notA],
        }),
        {
          linkId: "group",
          type: "group",
          enableWhen: [answered],
          item: [question("nested", "string", { enableWhen: [notA] })],
        },
        question("unanswered", "string", {
          enableBehavior: "any",
          enableWhen: [{ ...answered, answerBoolean: false }, notA],
        }),
        question("self", "string", {
          enableWhen: [{ ...notA, question: "self" }],
        }),
        question("cycleA", "string", {
          enableBehavior: "all",
          enableWhen: [{ ...notA, question: "cycleB" }, notA],
        }),
        question("cycleB", "string", {
          enableWhen: [{ ...notA, question: "cycleA" }],
        }),
        {
          linkId: "absent",
          type: "group",
          enableWhen: [{ ...answered, answerBoolean: false }],
          item: [question("inside", "string", { enableWhen: [notA] })],
        },
        question("dup", "string"),
        question("dup", "string"),
        question("onDuplicate", "string", {
          enableWhen: [{ ...notA, question: "dup" }],
        }),
      ),
    );
    expect(paths(issues, "anvil.enableWhen.not-equal-unanswered")).toEqual([
      "Questionnaire.item[1].enableWhen[0].operator",
      "Questionnaire.item[2].enableWhen[1].operator",
      "Questionnaire.item[7].enableWhen[1].operator",
    ]);
    expect(paths(issues, "anvil.enableWhen.dependency-cycle")).toEqual([
      "Questionnaire.item[6]",
      "Questionnaire.item[7]",
      "Questionnaire.item[8]",
    ]);
    expect(
      issuesWith(issues, "anvil.enableWhen.not-equal-unanswered").map(
        (i) => i.severity,
      ),
    ).toEqual(["info", "info", "info"]);
  });

  it("compares conditions on value set questions only for equality", () => {
    const issues = validateQuestionnaire(
      questionnaire({
        contained: [
          {
            resourceType: "ValueSet",
            id: "colors",
            status: "active",
            compose: {
              include: [
                { system: "http://example.org", concept: [{ code: "red" }] },
              ],
            },
          },
        ],
        item: [
          question("color", "choice", { answerValueSet: "#colors" }),
          question("ordered", "string", {
            enableWhen: [
              {
                question: "color",
                operator: ">",
                answerCoding: { system: "http://example.org", code: "blue" },
              },
            ],
          }),
          question("equal", "string", {
            enableWhen: [
              {
                question: "color",
                operator: "=",
                answerCoding: { system: "http://example.org", code: "blue" },
              },
            ],
          }),
        ],
      }),
    );
    expect(paths(issues, "anvil.enableWhen.answer-unordered")).toEqual([
      "Questionnaire.item[1].enableWhen[0].answerCoding",
    ]);
    expect(paths(issues, "anvil.enableWhen.no-such-option")).toEqual([
      "Questionnaire.item[2].enableWhen[0].answerCoding",
    ]);
  });

  it("finds a time option whatever trailing zeros its fraction has", () => {
    const condition = (answerTime: string) => ({
      enableWhen: [{ question: "at", operator: "=" as const, answerTime }],
    });
    const issues = validateQuestionnaire(
      questionnaire({
        item: [
          question("at", "choice", {
            answerOption: [{ valueTime: "12:00:00.100" }],
          }),
          question("same", "string", condition("12:00:00.1")),
          question("other", "string", condition("12:00:00.2")),
        ],
      }),
    );
    expect(paths(issues, "anvil.enableWhen.no-such-option")).toEqual([
      "Questionnaire.item[2].enableWhen[0].answerTime",
    ]);
  });
});

describe("issue helpers", () => {
  const issue = (severity: ValidationIssue["severity"], path: string) => ({
    severity,
    code: severity,
    message: severity,
    path,
  });

  it("sorts issues by severity and counts them", () => {
    const issues = [
      issue("info", "Questionnaire"),
      issue("warning", "Questionnaire"),
      issue("error", "Questionnaire"),
    ];
    expect(sortIssues(issues).map((i) => i.severity)).toEqual([
      "error",
      "warning",
      "info",
    ]);
    expect(countIssues(issues)).toEqual({ error: 1, warning: 1, info: 1 });
    expect(isValid(issues)).toBe(false);
    expect(isValid(issues.slice(0, 2))).toBe(true);
  });

  it("locates issues on the questionnaire root without an item path", () => {
    expect(itemFhirPath(undefined)).toBe("Questionnaire");
    expect(issueIsAt(issue("error", "Questionnaire.status"), "status")).toBe(
      true,
    );
    expect(issueIsAt(issue("error", "Questionnaire.status"), "title")).toBe(
      false,
    );
  });
});

describe("FHIR helpers", () => {
  it("reads, sets and removes extensions in place", () => {
    const el: Element = {
      extension: [
        { url: "a", valueString: "1" },
        { url: "b", valueInteger: 2 },
        { url: "a", valueString: "3" },
      ],
    };
    expect(
      getExtensions(el, "a").map((extension) => extension.valueString),
    ).toEqual(["1", "3"]);
    expect(getExtensions(undefined, "a")).toEqual([]);

    setExtensionValue(el, "b", "Decimal", 2.5);
    expect(el.extension?.[1]).toEqual({ url: "b", valueDecimal: 2.5 });
    setExtensionValue(el, "b", "Decimal", null);
    setExtensionValue(el, "missing", "String", "");
    expect(el.extension?.map((extension) => extension.url)).toEqual(["a", "a"]);
    setExtensionValue(el, "c", "Boolean", false);
    expect(el.extension?.[2]).toEqual({ url: "c", valueBoolean: false });
    removeExtension(el, "c");

    removeExtension(el, "a");
    expect(el.extension).toBeUndefined();
    removeExtension(el, "a");
    expect(el).toEqual({});

    const other: Element = { extension: [{ url: "keep", valueBoolean: true }] };
    removeExtension(other, "a");
    expect(other.extension).toEqual([{ url: "keep", valueBoolean: true }]);

    const single = { extension: { url: "keep" } } as unknown as Element;
    setExtensionValue(single, "a", "Integer", 1);
    expect(single.extension).toEqual([
      { url: "keep" },
      { url: "a", valueInteger: 1 },
    ]);

    // Imported JSON can hold entries that are not extensions.
    const imported = {
      extension: [null, { url: "a", valueInteger: 1 }],
    } as unknown as Element;
    setExtensionValue(imported, "a", "Integer", 2);
    expect(imported.extension).toEqual([null, { url: "a", valueInteger: 2 }]);
    removeExtension(imported, "a");
    expect(imported.extension).toEqual([null]);
  });

  it("lists and resolves contained value sets", () => {
    const root = {
      contained: [
        { resourceType: "Library", id: "lib" },
        { resourceType: "ValueSet", id: "vs" },
      ],
    };
    expect(containedValueSets(root).map((c) => c.index)).toEqual([1]);
    expect(resolveContained(root, "#lib")?.index).toBe(0);
    expect(resolveContained(root, "#missing")).toBeUndefined();
    expect(resolveContained({}, "#vs")).toBeUndefined();
  });

  it("finds a contained value set by its canonical URL and version", () => {
    const versioned = (version: string) => ({
      resourceType: "ValueSet",
      url: "http://example.org/vs",
      version,
    });
    const root = { contained: [versioned("1"), versioned("2")] };
    const version = (ref: string) => resolveValueSet(root, ref)?.version;
    expect(version("http://example.org/vs")).toBe("1");
    expect(version("http://example.org/vs|")).toBe("1");
    expect(version("http://example.org/vs|2")).toBe("2");
    expect(version("http://example.org/vs|3")).toBeUndefined();
  });

  it("reads codes from a value set expansion", () => {
    const vs: ValueSet = {
      resourceType: "ValueSet",
      expansion: {
        contains: [
          {
            system: "http://example.org",
            code: "a",
            display: "A",
            contains: [{ code: "b" }, { system: "", code: "", display: "" }],
          },
          { display: "Abstract", contains: [{ code: "c", display: "C" }] },
        ],
      },
    };
    // Grove reads an expansion with entries instead of `compose`, also when none of them has a code.
    expect(
      valueSetCodings({
        ...vs,
        expansion: { contains: [{ abstract: true, display: "Categories" }] },
      }),
    ).toEqual([]);
    expect(valueSetCodings(vs)).toEqual([
      { system: "http://example.org", code: "a", display: "A" },
      { code: "b" },
      { code: "c", display: "C" },
    ]);
  });

  it("labels value sets by title, name or id", () => {
    const vs = (extra: Partial<ValueSet>): ValueSet => ({
      resourceType: "ValueSet",
      ...extra,
    });
    expect(valueSetLabel(vs({ title: "Title", name: "Name" }))).toBe("Title");
    expect(valueSetLabel(vs({ title: "", name: "Name" }))).toBe("Name");
    expect(valueSetLabel(vs({ id: "vs-id" }))).toBe("vs-id");
    expect(valueSetLabel(vs({}))).toBe("Untitled value set");
  });

  it("finds local references inside lists of canonicals", () => {
    expect(
      findLocalReferences(
        {
          compose: { include: [{ valueSet: ["http://example.org/vs", "#a"] }] },
        },
        "ValueSet",
      ),
    ).toEqual([{ ref: "#a", path: "ValueSet.compose.include[0].valueSet[1]" }]);
  });

  it("throws for missing values that the code requires", () => {
    expect(defined(0, "zero")).toBe(0);
    expect(() => defined(null, "a value")).toThrow(
      "Expected a value to be defined",
    );
    expect(() => defined(undefined, "a value")).toThrow(
      "Expected a value to be defined",
    );
  });
});

describe("conditions that cannot be evaluated", () => {
  const REASONS: Record<string, string> = {
    "its answer is not a valid value": "answer-unreadable",
    "its answer has a type that does not fit the question": "answer-type",
    "its operator needs an order that its answer type does not have":
      "answer-unordered",
    "its answer has no code or value to compare": "answer-incomplete",
    "its unit has a code but no system": "unit-code-without-system",
    "its quantity has a comparator": "quantity-comparator",
  };
  const refusals = (issues: readonly ValidationIssue[]) =>
    issues.flatMap(({ severity, message }) => {
      const match =
        /^The condition on item '(.*)' about question '(.*)' cannot be evaluated: ([^.]*)\. ./.exec(
          message,
        );
      return match ?
          [
            {
              severity,
              linkId: match[1],
              question: match[2],
              reason: REASONS[String(match[3])],
            },
          ]
        : [];
    });

  it.each(refusedConditionCases)("$id", ({ items, refused }) => {
    const issues = validateQuestionnaire(withItems(...items));
    expect(refusals(issues)).toEqual(
      refused.flatMap(({ linkId, question, reasons }) =>
        reasons.map((reason) => ({
          severity: "error",
          linkId,
          question,
          reason,
        })),
      ),
    );
    expect(isValid(issues)).toBe(refused.length === 0);
  });

  const refusedFor = (condition: object, type = "quantity") =>
    refusals(
      validateQuestionnaire(
        withItems(
          { linkId: "q", type },
          { linkId: "target", type: "string", enableWhen: [condition] },
        ),
      ),
    ).map(({ reason }) => reason);

  it("checks a condition whose question is missing", () => {
    expect(
      refusedFor({ question: "gone", operator: ">", answerCoding: {} }),
    ).toEqual(["answer-unordered", "answer-incomplete"]);
  });

  it.each([
    ["time", { answerTime: "23:59:60.5" }],
    ["integer", { answerInteger: 2 ** 40 }],
    ["choice", { answerCoding: { code: null } }],
    ["choice", { answerCoding: { code: "a", system: 5 } }],
    ["quantity", { answerQuantity: { value: null } }],
    ["quantity", { answerQuantity: { value: "1" } }],
    ["quantity", { answerQuantity: { value: 1, unit: 5 } }],
  ])("refuses an unreadable answer on a %s question: %j", (type, answer) => {
    expect(
      refusedFor({ question: "q", operator: "=", ...answer }, type),
    ).toEqual(["answer-unreadable"]);
  });

  it("evaluates every condition it accepts", () => {
    const answers = [
      { answerBoolean: true },
      { answerString: "a" },
      { answerString: 5 },
      { answerInteger: 1 },
      { answerInteger: 1.5 },
      { answerDecimal: 1.5 },
      { answerDate: "2026-02" },
      { answerDate: "2026-02-30" },
      { answerDateTime: "2026-02-01T10:00:00Z" },
      { answerDateTime: "2026-06-30T23:59:60.5Z" },
      { answerTime: "10:00:00" },
      { answerTime: "25:00:00" },
      { answerCoding: { code: "a" } },
      { answerCoding: { display: "A" } },
      { answerQuantity: { value: 1 } },
      { answerQuantity: { value: 1, code: "kg" } },
      { answerQuantity: { value: 1, comparator: "<" } },
      { answerQuantity: { unit: "kg" } },
      { answerQuantity: [] },
    ];
    const types = [
      "boolean",
      "decimal",
      "integer",
      "date",
      "dateTime",
      "time",
      "string",
      "text",
      "url",
      "choice",
      "open-choice",
      "attachment",
      "quantity",
    ];
    for (const type of types)
      for (const operator of ["exists", "=", "!=", ">", "<="])
        for (const answer of answers) {
          const questionnaire = withItems(
            { linkId: "q", type },
            {
              linkId: "target",
              type: "string",
              enableWhen: [{ question: "q", operator, ...answer }],
            },
          ) as Questionnaire;
          const { items } = fromQuestionnaire(questionnaire);
          const evaluated =
            previewEnablement(items, new Map(), questionnaire).get(
              at(items, 1).uid,
            ) !== "notEvaluated";
          expect(
            isValid(validateQuestionnaire(questionnaire)),
            JSON.stringify([type, operator, answer]),
          ).toBe(evaluated);
        }
  });

  it.each([
    [
      "a linkId that several items share",
      [
        { linkId: "q", type: "date" },
        { linkId: "q", type: "date" },
      ],
    ],
    ["a reference question", [{ linkId: "q", type: "reference" }]],
  ])("only warns about a condition on %s", (_name, sources) => {
    const issues = validateQuestionnaire(
      withItems(...sources, {
        linkId: "target",
        type: "string",
        enableWhen: [{ question: "q", operator: "=", answerString: "x" }],
      }),
    );
    expect(refusals(issues)).toEqual([
      {
        severity: "warning",
        linkId: "target",
        question: "q",
        reason: "answer-type",
      },
    ]);
  });
});
