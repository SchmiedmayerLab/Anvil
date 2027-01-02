//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  addValueSet,
  answerQuantityUnit,
  canMoveOptionsToValueSet,
  composeCodings,
  convertStringOptionsToCodes,
  fromQuestionnaire,
  itemsReferencing,
  moveOptionsToValueSet,
  renameContainedReferences,
  resolveValueSet,
  serializeQuestionnaire,
  toQuestionnaire,
  unitChoices,
  validateQuestionnaire,
  validateStandardExtensions,
  validateUnits,
  valueSetCodings,
  type Questionnaire,
  type ValueSet,
} from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

const SD = "http://hl7.org/fhir/StructureDefinition";
const UCUM = "http://unitsofmeasure.org";
const frequency = {
  resourceType: "ValueSet",
  id: "frequency",
  status: "active",
  compose: {
    include: [
      {
        system: "http://example.org/frequency",
        concept: [
          { code: "never", display: "Never" },
          { code: "often", display: "Often" },
        ],
      },
    ],
  },
};

const base: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  contained: [frequency],
  item: [
    {
      linkId: "stress",
      type: "choice",
      text: "Stressed?",
      answerValueSet: "#frequency",
    },
    {
      linkId: "weight",
      type: "quantity",
      text: "Weight",
      extension: [
        {
          url: `${SD}/questionnaire-unitOption`,
          valueCoding: { system: UCUM, code: "kg", display: "kg" },
        },
        {
          url: `${SD}/questionnaire-unitOption`,
          valueCoding: { system: UCUM, code: "[lb_av]", display: "lb" },
        },
      ],
    },
  ],
};
const baseItems = defined(base.item, "the base items");

const validators = [
  { source: "standard", validate: validateStandardExtensions },
  { source: "standard", validate: validateUnits },
];
const problems = (q: Questionnaire) =>
  validateQuestionnaire(q, { validators })
    .filter((i) => i.severity !== "info")
    .map((i) => `${i.severity} ${i.code} ${i.path}`);

describe("contained value sets: validation", () => {
  it("accepts a value set that a question uses", () => {
    expect(problems(base)).toEqual([]);
  });

  it("reports value sets that break FHIR rules", () => {
    const q: Questionnaire = {
      ...base,
      contained: [
        frequency,
        {
          resourceType: "ValueSet",
          id: "unused",
          status: "active",
          compose: { include: [{ system: "s", concept: [{ code: "a" }] }] },
        },
        {
          resourceType: "ValueSet",
          id: "broken",
          compose: {
            include: [
              {
                concept: [{ display: "No code" }, { code: "x" }, { code: "x" }],
              },
            ],
          },
        },
        {
          resourceType: "ValueSet",
          id: "frequency",
          status: "active",
          compose: { include: [] },
        },
      ],
      item: [
        ...baseItems,
        { linkId: "b", type: "choice", text: "B", answerValueSet: "#broken" },
      ],
    };
    expect(problems(q)).toEqual(
      expect.arrayContaining([
        "error anvil.contained.duplicate-id Questionnaire.contained[0].id",
        "error dom-3 Questionnaire.contained[1]",
        "error anvil.valueSet.status Questionnaire.contained[2].status",
        "error vsd-1 Questionnaire.contained[2].compose.include[0].system",
        "error anvil.valueSet.code Questionnaire.contained[2].compose.include[0].concept[0].code",
        "warning anvil.valueSet.duplicate Questionnaire.contained[2].compose.include[0].concept[2]",
        "error anvil.valueSet.include Questionnaire.contained[3].compose",
      ]),
    );
  });

  it("reports references to value sets that do not exist, but not text that starts with #", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "x",
          type: "choice",
          prefix: "#1",
          text: "X",
          answerValueSet: "#missing",
        },
      ],
    };
    const issues = validateQuestionnaire(q).filter(
      (i) => i.code === "anvil.answerValueSet.unresolved",
    );
    expect(issues).toEqual([
      expect.objectContaining({
        path: "Questionnaire.item[2].answerValueSet",
        itemPath: [2],
        linkId: "x",
      }),
    ]);
    expect(problems(q).filter((p) => p.includes("prefix"))).toEqual([]);
  });

  it("checks condition answers against the value set", () => {
    const condition = (code: string): Questionnaire => ({
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "more",
          type: "string",
          text: "More",
          enableWhen: [
            {
              question: "stress",
              operator: "=",
              answerCoding: { system: "http://example.org/frequency", code },
            },
          ],
        },
      ],
    });
    expect(problems(condition("often"))).toEqual([]);
    expect(problems(condition("daily"))).toEqual([
      "warning anvil.enableWhen.no-such-option Questionnaire.item[2].enableWhen[0].answerCoding",
    ]);
  });
});

describe("contained value sets: editing helpers", () => {
  it("takes units from the compose of a set named by its id, as Grove does", () => {
    const units = (valueCanonical: string) => {
      const doc = fromQuestionnaire({
        ...base,
        contained: [
          {
            resourceType: "ValueSet",
            id: "units",
            url: "urn:units",
            version: "2",
            status: "active",
            compose: {
              include: [{ system: UCUM, concept: [{ code: "g" }] }],
            },
            expansion: {
              contains: [{ system: UCUM, code: "mg", display: "milligram" }],
            },
          },
        ],
        item: [
          {
            linkId: "weight",
            type: "quantity",
            extension: [
              { url: `${SD}/questionnaire-unitValueSet`, valueCanonical },
            ],
          },
        ],
      });
      const item = at(doc.items, 0).data;
      return {
        choices: unitChoices(item, doc),
        recorded: answerQuantityUnit(item, "g", doc.root),
        issues: validateQuestionnaire(toQuestionnaire(doc), { validators })
          .filter(({ code }) => code.startsWith("std.unit"))
          .map(({ code, message }) => `${code}: ${message}`),
      };
    };
    expect(units("#units")).toEqual({
      choices: [{ system: UCUM, code: "g" }],
      recorded: { system: UCUM, code: "g", unit: "g" },
      issues: [
        "std.unit.expansion: Grove offers the compose.include concepts of a unit value set as units, not its expansion, whose displays the translation view lists instead",
      ],
    });
    for (const reference of ["urn:units", "urn:units|2"])
      expect(units(reference)).toEqual({
        choices: [],
        recorded: { code: "g", unit: "g" },
        issues: [
          'std.unit.reference: Grove offers units only from a value set named by its id, such as "#units", so this question offers none',
        ],
      });
  });

  it("renames references in answerValueSet and extensions", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "h",
          type: "quantity",
          text: "H",
          extension: [
            {
              url: `${SD}/questionnaire-unitValueSet`,
              valueCanonical: "#frequency",
            },
          ],
        },
      ],
    };
    const doc = fromQuestionnaire(q);
    expect(itemsReferencing(doc, "frequency")).toHaveLength(2);
    const renamed = produce(doc, (d) => {
      expect(renameContainedReferences(d, "frequency", "how-often")).toBe(2);
    });
    const out = toQuestionnaire(renamed);
    expect(at(out.item, 0).answerValueSet).toBe("#how-often");
    expect(at(at(out.item, 2).extension, 0).valueCanonical).toBe("#how-often");
  });

  it("adds value sets with unique ids and exports them in FHIR key order", () => {
    const doc = produce(fromQuestionnaire(base), (d) => {
      expect(addValueSet(d, "frequency")).toBe("frequency-2");
      defined(d.root.contained, "the contained resources").push({
        compose: {
          include: [{ concept: [{ display: "D", code: "c" }], system: "s" }],
        },
        status: "active",
        id: "z",
        resourceType: "ValueSet",
      });
    });
    const json = JSON.parse(
      serializeQuestionnaire(toQuestionnaire(doc)),
    ) as Questionnaire;
    const last = defined(json.contained?.at(-1), "the last contained resource");
    expect(Object.keys(last)).toEqual([
      "resourceType",
      "id",
      "status",
      "compose",
    ]);
    expect(JSON.stringify(last)).toBe(
      '{"resourceType":"ValueSet","id":"z","status":"active","compose":{"include":[{"system":"s","concept":[{"code":"c","display":"D"}]}]}}',
    );
  });

  it("lists value set codes as answer choices and unit choices", () => {
    const doc = fromQuestionnaire(base);
    expect(
      valueSetCodings(
        defined(
          resolveValueSet(doc.root, at(doc.items, 0).data.answerValueSet),
          "the answer value set",
        ),
      ).map((entry) => entry.display),
    ).toEqual(["Never", "Often"]);
    expect(unitChoices(at(doc.items, 1).data).map((u) => u.code)).toEqual([
      "kg",
      "[lb_av]",
    ]);
    const viaValueSet = {
      linkId: "h",
      type: "quantity" as const,
      extension: [
        {
          url: `${SD}/questionnaire-unitValueSet`,
          valueCanonical: "#frequency",
        },
      ],
    };
    expect(unitChoices(viaValueSet, doc).map((u) => u.code)).toEqual([
      "never",
      "often",
    ]);
  });

  it("lists the composed concepts of a value set", () => {
    expect(composeCodings(frequency as ValueSet).map((u) => u.code)).toEqual([
      "never",
      "often",
    ]);
  });
});

describe("moving answer options into a shared value set", () => {
  const ordinal = { url: `${SD}/ordinalValue`, valueDecimal: 2 };
  const source: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "sleep",
        type: "choice",
        text: "How did you sleep?",
        answerOption: [
          {
            valueCoding: {
              system: "http://example.org/sleep",
              code: "well",
              display: "Well",
            },
          },
          {
            valueCoding: {
              system: "http://example.org/sleep",
              code: "poorly",
              display: "Poorly",
            },
            initialSelected: true,
            extension: [ordinal],
          },
          {
            valueCoding: {
              system: "http://example.org/other",
              code: "na",
              display: "Not sure",
            },
          },
        ],
      },
      {
        linkId: "why",
        type: "string",
        text: "Why?",
        enableWhen: [
          {
            question: "sleep",
            operator: "=",
            answerCoding: {
              system: "http://example.org/sleep",
              code: "poorly",
            },
          },
        ],
      },
    ],
  };

  it("creates the value set, points the question at it and keeps conditions valid", () => {
    let moved;
    const doc = produce(fromQuestionnaire(source), (d) => {
      moved = moveOptionsToValueSet(d, at(d.items, 0).uid);
    });
    expect(moved).toMatchObject({ id: "sleep", options: 3 });
    const out = toQuestionnaire(doc);
    expect(at(out.item, 0)).toEqual({
      linkId: "sleep",
      type: "choice",
      text: "How did you sleep?",
      answerValueSet: "#sleep",
      initial: [
        {
          valueCoding: {
            system: "http://example.org/sleep",
            code: "poorly",
            display: "Poorly",
          },
        },
      ],
    });
    expect(out.contained).toEqual([
      {
        resourceType: "ValueSet",
        id: "sleep",
        title: "How did you sleep?",
        status: "active",
        compose: {
          include: [
            {
              system: "http://example.org/sleep",
              concept: [
                { code: "well", display: "Well" },
                { extension: [ordinal], code: "poorly", display: "Poorly" },
              ],
            },
            {
              system: "http://example.org/other",
              concept: [{ code: "na", display: "Not sure" }],
            },
          ],
        },
      },
    ]);
    expect(problems(out)).toEqual([]);
    expect(
      valueSetCodings(
        defined(
          resolveValueSet(doc.root, at(doc.items, 0).data.answerValueSet),
          "the answer value set",
        ),
      ).map((entry) => entry.display),
    ).toEqual(["Well", "Poorly", "Not sure"]);
  });

  it("offers only the codes of nested lists", () => {
    expect(
      valueSetCodings({
        resourceType: "ValueSet",
        expansion: { contains: [{ code: "a", contains: { code: "b" } }] },
      } as never).map(({ code }) => code),
    ).toEqual(["a"]);
  });

  it("turns text options into codes on the way", () => {
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          text: "Pick",
          answerOption: [{ valueString: "Yes please" }, { valueString: "No" }],
        },
        {
          linkId: "d",
          type: "display",
          text: "Shown for no",
          enableWhen: [{ question: "c", operator: "=", answerString: "No" }],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        moveOptionsToValueSet(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.contained, 0)).toMatchObject({
      id: "c",
      compose: {
        include: [
          {
            concept: [
              { code: "yes-please", display: "Yes please" },
              { code: "no", display: "No" },
            ],
          },
        ],
      },
    });
    expect(at(out.item, 1).enableWhen).toEqual([
      { question: "c", operator: "=", answerCoding: { code: "no" } },
    ]);
  });

  it("is only offered for choice questions with code or text options", () => {
    const doc = fromQuestionnaire(source);
    expect(canMoveOptionsToValueSet(at(doc.items, 0).data)).toBe(true);
    const extension = [
      {
        url: "http://hl7.org/fhir/StructureDefinition/itemWeight",
        valueDecimal: 1,
      },
    ];
    const exclusive = {
      url: "http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive",
      valueBoolean: true,
    };
    for (const option of [
      { valueCoding: { code: "a" }, extension: [exclusive] },
      { valueCoding: { code: "a" }, extension },
      { valueCoding: { code: "a", extension } },
    ])
      expect(
        canMoveOptionsToValueSet({
          linkId: "i",
          type: "choice",
          answerOption: [option],
        }),
      ).toBe(false);
    expect(
      canMoveOptionsToValueSet({
        linkId: "i",
        type: "choice",
        answerOption: [
          { valueCoding: { code: "weight", display: extension[0]?.url } },
        ],
      }),
    ).toBe(true);
    expect(
      canMoveOptionsToValueSet({
        linkId: "i",
        type: "choice",
        answerOption: [{ valueInteger: 1 }],
      }),
    ).toBe(false);
    expect(
      canMoveOptionsToValueSet({
        linkId: "i",
        type: "integer",
        answerOption: [{ valueInteger: 1 }],
      }),
    ).toBe(false);
    expect(
      canMoveOptionsToValueSet({
        linkId: "v",
        type: "choice",
        answerValueSet: "#x",
        answerOption: [{ valueString: "a" }],
      }),
    ).toBe(false);
    expect(canMoveOptionsToValueSet({ linkId: "e", type: "choice" })).toBe(
      false,
    );
  });
});

describe("units: validation", () => {
  it("flags units in the wrong place and initial values with unknown units", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        at(baseItems, 0),
        {
          ...at(baseItems, 1),
          initial: [{ valueQuantity: { value: 70, system: UCUM, code: "g" } }],
        },
        {
          linkId: "n",
          type: "decimal",
          text: "N",
          extension: [
            {
              url: `${SD}/questionnaire-unitOption`,
              valueCoding: { code: "kg" },
            },
          ],
        },
        {
          linkId: "both",
          type: "quantity",
          text: "Both",
          extension: [
            { url: `${SD}/questionnaire-unitOption`, valueCoding: {} },
            {
              url: `${SD}/questionnaire-unitValueSet`,
              valueCanonical: "#frequency",
            },
          ],
        },
      ],
    };
    expect(problems(q)).toEqual([
      "warning anvil.initial.not-used Questionnaire.item[1].initial[0]",
      "warning std.unit.initial Questionnaire.item[1].initial[0]",
      "warning std.unit.type Questionnaire.item[2].extension[0]",
      "warning std.unit.both Questionnaire.item[3].extension[1]",
      "warning std.unitOption.code Questionnaire.item[3].extension[0]",
    ]);
  });
});

describe("references between contained resources", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "yesno",
        status: "active",
        compose: {
          include: [{ system: "s", concept: [{ code: "y" }, { code: "n" }] }],
        },
      },
      {
        resourceType: "ValueSet",
        id: "yesno-unknown",
        status: "active",
        compose: {
          include: [
            { valueSet: ["#yesno"] },
            { system: "s", concept: [{ code: "u" }] },
          ],
        },
      },
    ],
    item: [
      {
        linkId: "q",
        type: "choice",
        text: "Q",
        answerValueSet: "#yesno-unknown",
      },
    ],
  };

  it("counts a value set that only another value set includes as used", () => {
    // Grove reads no options from an include without a system and listed codes.
    expect(problems(q)).toEqual([
      "warning anvil.valueSet.grove-options Questionnaire.item[0].answerValueSet",
    ]);
  });

  it("does not count a resource referring to itself, and reports includes that resolve to nothing", () => {
    const self: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "loop",
          status: "active",
          compose: { include: [{ valueSet: ["#loop", "#nope"] }] },
        },
      ],
      item: [{ linkId: "q", type: "string", text: "Q" }],
    };
    expect(problems(self)).toEqual(
      expect.arrayContaining([
        "error dom-3 Questionnaire.contained[0]",
        "error anvil.reference.unresolved Questionnaire.contained[0].compose.include[0].valueSet[1]",
      ]),
    );
  });

  it("renames references inside other contained resources too", () => {
    const doc = produce(fromQuestionnaire(q), (d) => {
      (at(d.root.contained, 0) as unknown as { id: string }).id = "yn";
      renameContainedReferences(d, "yesno", "yn");
    });
    expect(at(toQuestionnaire(doc).contained, 1)).toMatchObject({
      compose: { include: [{ valueSet: ["#yn"] }, {}] },
    });
  });
});

describe("keeping option data", () => {
  it("moves ids, modifier extensions and every extension into the value set", () => {
    const ordinal = {
      url: "http://hl7.org/fhir/StructureDefinition/ordinalValue",
      valueDecimal: 1,
    };
    const xhtml = {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/rendering-xhtml",
          valueString: "<b>A</b>",
        },
      ],
    };
    const mod = { url: "http://example.org/mod", valueBoolean: true };
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [
            {
              id: "opt-a",
              modifierExtension: [mod],
              valueCoding: {
                system: "s",
                code: "a",
                display: "A",
                _display: xhtml,
                extension: [ordinal],
                userSelected: true,
              },
            },
          ],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        moveOptionsToValueSet(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.contained, 0)).toMatchObject({
      compose: {
        include: [
          {
            system: "s",
            concept: [
              {
                id: "opt-a",
                extension: [ordinal],
                modifierExtension: [mod],
                code: "a",
                display: "A",
                _display: xhtml,
              },
            ],
          },
        ],
      },
    });
  });

  it("keeps extensions on text options when converting them to codes", () => {
    const xhtml = {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/rendering-xhtml",
          valueString: "<i>Yes</i>",
        },
      ],
    };
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [{ valueString: "Yes", _valueString: xhtml }],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        convertStringOptionsToCodes(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.item, 0).answerOption).toEqual([
      { valueCoding: { code: "yes", display: "Yes", _display: xhtml } },
    ]);
  });
});
