//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  fromQuestionnaire,
  isObject,
  isValidPreviewTemporalValue,
  previewOccurrences,
  previewResponseItems,
  type PreviewOccurrenceInput,
  type QuestionnaireItem,
} from "../src";

const preview = (item: QuestionnaireItem[], input: PreviewOccurrenceInput) =>
  previewOccurrences(
    fromQuestionnaire({ resourceType: "Questionnaire", status: "active", item })
      .items,
    input,
  );

describe("previewResponseItems", () => {
  it("preserves the values and units of two vital measurements", () => {
    const system = "http://unitsofmeasure.org";
    const weight = { value: 72.5, unit: "kilogram", system, code: "kg" };
    const systolic = {
      value: 121,
      unit: "mmHg",
      system,
      code: "mm[Hg]",
    };
    const roots = preview(
      [
        { linkId: "weight", type: "quantity", text: "Weight" },
        {
          linkId: "blood-pressure",
          type: "group",
          item: [{ linkId: "systolic", type: "quantity" }],
        },
      ],
      {
        answers: ({ item }) => [
          {
            type: "Quantity",
            value: item.data.linkId === "weight" ? weight : systolic,
          },
        ],
      },
    );
    const response = previewResponseItems(roots);
    expect(response).toEqual([
      { linkId: "weight", answer: [{ valueQuantity: weight }] },
      {
        linkId: "blood-pressure",
        item: [{ linkId: "systolic", answer: [{ valueQuantity: systolic }] }],
      },
    ]);
    expect(response[0]?.answer?.[0]?.valueQuantity).not.toBe(weight);
  });

  it("keeps repeated group positions and attaches each follow-up to its original answer", () => {
    const identity = {
      system: "https://example.test/drinks",
      code: "tea",
      version: "1.0",
    };
    const coding = { ...identity, display: "Tea" };
    const input: PreviewOccurrenceInput = {
      groupInstances: () => ["empty", "first", "second"],
      isAnswerActive: (_, answer) => answer.value !== "",
      answers: ({ item, instance }) => {
        const index = instance[0]?.index;
        if (index === 0) return [];
        if (item.data.linkId === "drink")
          return index === 1 ?
              [
                { type: "String", value: "" },
                { type: "Integer", value: 7 },
                { type: "String", value: " Café " },
                { type: "Coding", value: coding },
              ]
            : [{ type: "Coding", value: coding }];
        return [
          { type: "String", value: `${index}/${instance.at(-1)?.index}` },
        ];
      },
    };
    const roots = preview(
      [
        {
          linkId: "visit",
          type: "group",
          repeats: true,
          item: [
            {
              linkId: "drink",
              type: "open-choice",
              repeats: true,
              item: [{ linkId: "note", type: "string" }],
            },
          ],
        },
      ],
      input,
    );
    expect(
      roots[1]?.children[0]?.children.map(({ answerIndex }) => answerIndex),
    ).toEqual([1, 2, 3]);
    expect(roots[1]?.children[0]?.activeAnswerIndexes).toEqual([1, 2, 3]);
    expect(previewResponseItems(roots)).toEqual([
      { linkId: "visit" },
      {
        linkId: "visit",
        item: [
          {
            linkId: "drink",
            answer: [
              {
                valueString: " Café ",
                item: [{ linkId: "note", answer: [{ valueString: "1/2" }] }],
              },
              {
                valueCoding: identity,
                item: [{ linkId: "note", answer: [{ valueString: "1/3" }] }],
              },
            ],
          },
        ],
      },
      {
        linkId: "visit",
        item: [
          {
            linkId: "drink",
            answer: [
              {
                valueCoding: identity,
                item: [{ linkId: "note", answer: [{ valueString: "2/0" }] }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("exports a unit code without a system as unit text, as Grove does", () => {
    const roots = preview([{ linkId: "w", type: "quantity", repeats: true }], {
      answers: () => [
        { type: "Quantity", value: { value: 2, code: "kg" } },
        { type: "Quantity", value: { value: 3, unit: "Kilogram", code: "kg" } },
      ],
    });
    expect(previewResponseItems(roots)).toEqual([
      {
        linkId: "w",
        answer: [
          { valueQuantity: { value: 2, unit: "kg" } },
          { valueQuantity: { value: 3, unit: "Kilogram" } },
        ],
      },
    ]);
  });

  it("omits answers rejected by Preview and drops their answerless scopes", () => {
    const input: PreviewOccurrenceInput = {
      isAnswerActive: (_, answer) => {
        if (answer.type === "DateTime")
          return isValidPreviewTemporalValue(answer.type, answer.value);
        if (answer.type === "Quantity")
          return isObject(answer.value) && answer.value.code === "kg";
        return true;
      },
      answers: ({ item }) => {
        if (item.data.linkId === "weight")
          return [{ type: "Quantity", value: { value: 10, code: "cm" } }];
        if (item.data.linkId === "time")
          return [{ type: "DateTime", value: "2026-12-13T25:15:00Z" }];
        return [
          { type: "String", value: "answerable without a parent answer" },
        ];
      },
    };
    const roots = preview(
      [
        {
          linkId: "weight",
          type: "quantity",
          item: [{ linkId: "follow-up", type: "string" }],
        },
        { linkId: "time", type: "dateTime" },
        { linkId: "closed", type: "choice" },
      ],
      input,
    );
    // As in Grove, the follow-up stays hidden while its question has no active answer.
    expect(roots[0]?.children[0]?.state).toBe("disabled");
    expect(roots[0]?.activeAnswerIndexes).toEqual([]);
    expect(previewResponseItems(roots)).toEqual([]);
  });

  it("omits enabled answers beneath disabled or unevaluated conditions", () => {
    const roots = preview(
      [
        { linkId: "gate", type: "boolean" },
        {
          linkId: "disabled",
          type: "string",
          enableWhen: [
            { question: "gate", operator: "=", answerBoolean: true },
          ],
        },
        {
          linkId: "unevaluated",
          type: "string",
          extension: [
            {
              url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
              valueExpression: {
                language: "text/fhirpath",
                expression: "true",
              },
            },
          ],
        },
      ],
      {
        answers: ({ item }) =>
          item.data.linkId === "gate" ?
            [{ type: "Boolean", value: false }]
          : [{ type: "String", value: "stale draft value" }],
      },
    );
    expect(roots.map(({ state }) => state)).toEqual([
      "enabled",
      "disabled",
      "notEvaluated",
    ]);
    expect(previewResponseItems(roots)).toEqual([
      { linkId: "gate", answer: [{ valueBoolean: false }] },
    ]);
  });

  it("omits Reference answers", () => {
    const roots = preview([{ linkId: "subject", type: "reference" }], {
      answers: () => [
        { type: "Reference", value: { reference: "Patient/example" } },
      ],
    });
    expect(roots[0]?.activeAnswerIndexes).toEqual([0]);
    expect(previewResponseItems(roots)).toEqual([]);
  });

  it("projects Coding identity fields without changing the original answer", () => {
    const identity = {
      system: "https://example.test/drinks",
      version: "1.0",
      code: "coffee",
      userSelected: true,
    };
    const coding = Object.freeze({
      ...identity,
      id: "editor-id",
      display: "Kaffee",
      _display: { extension: [{ url: "https://example.test/translation" }] },
      _code: { id: "editor-primitive-id" },
      extension: [{ url: "https://example.test/answer-note" }],
      modifierExtension: [{ url: "https://example.test/modifier" }],
      draftFlag: true,
    });
    const roots = preview(
      [
        { linkId: "closed", type: "choice" },
        { linkId: "open", type: "open-choice" },
      ],
      { answers: () => [{ type: "Coding", value: coding }] },
    );
    const result = previewResponseItems(roots);
    expect(result).toEqual([
      { linkId: "closed", answer: [{ valueCoding: identity }] },
      { linkId: "open", answer: [{ valueCoding: identity }] },
    ]);
    expect(roots[0]?.answers[0]?.value).toBe(coding);
    expect(coding.display).toBe("Kaffee");
    expect(coding._display.extension[0]?.url).toBe(
      "https://example.test/translation",
    );
    expect(coding.extension[0]?.url).toBe("https://example.test/answer-note");
  });

  it("projects only the supported Quantity and Attachment fields", () => {
    const editorFields = {
      id: "editor-id",
      extension: [{ url: "https://example.test/extension" }],
      modifierExtension: [{ url: "https://example.test/modifier" }],
      arbitrary: { message: "draft" },
    };
    const quantity = {
      value: 72.5,
      comparator: "<",
      unit: "kilogram",
      system: "http://unitsofmeasure.org",
      code: "kg",
    };
    const attachment = {
      contentType: "text/plain",
      language: "de",
      data: "QQ==",
      url: "https://example.test/attachment",
      size: 1,
      hash: "QQ==",
      title: "Synthetic note",
      creation: "2026-12-13T10:00:00Z",
    };
    const draftQuantity = Object.freeze({
      ...quantity,
      ...editorFields,
      _unit: { id: "unit-meta" },
    });
    const draftAttachment = Object.freeze({
      ...attachment,
      ...editorFields,
      _title: { id: "title-meta" },
    });
    const roots = preview(
      [
        { linkId: "weight", type: "quantity" },
        { linkId: "note", type: "attachment" },
      ],
      {
        answers: ({ item }) =>
          item.data.linkId === "weight" ?
            [{ type: "Quantity", value: draftQuantity }]
          : [{ type: "Attachment", value: draftAttachment }],
      },
    );
    expect(previewResponseItems(roots)).toEqual([
      { linkId: "weight", answer: [{ valueQuantity: quantity }] },
      { linkId: "note", answer: [{ valueAttachment: attachment }] },
    ]);
    expect(draftQuantity._unit).toEqual({ id: "unit-meta" });
    expect(draftAttachment.arbitrary).toBe(editorFields.arbitrary);
  });

  it.each<{
    questionType: QuestionnaireItem["type"];
    answerType: string;
    kept: unknown[];
    rejected: unknown[];
  }>([
    {
      questionType: "boolean",
      answerType: "Boolean",
      kept: [false, true],
      rejected: ["false", 0, null],
    },
    {
      questionType: "text",
      answerType: "String",
      kept: [" Café\n"],
      rejected: ["", "Caf\0é", 1, null],
    },
    {
      questionType: "integer",
      answerType: "Integer",
      kept: [-2147483648, 0, 2147483647],
      rejected: [-2147483649, 2147483648, 0.5, "1", NaN, Infinity],
    },
    {
      questionType: "decimal",
      answerType: "Decimal",
      kept: [0, 0.5],
      rejected: ["0", NaN, Infinity],
    },
    {
      questionType: "quantity",
      answerType: "Quantity",
      kept: [
        { value: 0, comparator: "<", unit: "kg" },
        { value: 72.5, system: "http://unitsofmeasure.org", code: "kg" },
      ],
      rejected: [
        { value: "2", unit: "kg" },
        { unit: "kg" },
        { value: NaN },
        { value: Infinity },
        { value: 2, code: 123 },
        { value: 2, code: "kg", system: "" },
        { value: 2, code: "kg", system: " " },
      ],
    },
    {
      questionType: "date",
      answerType: "Date",
      kept: ["2024-02", "2024-02-29"],
      rejected: ["2023-02-29", "2024-02-30", "x2024-02-29"],
    },
    {
      questionType: "dateTime",
      answerType: "DateTime",
      kept: ["2026-12-13T15:30:00.0100+01:00"],
      rejected: ["2026-12-13T15:30:00", "2026-12-13T15:30:00+14:30"],
    },
    {
      questionType: "time",
      answerType: "Time",
      kept: ["12:00:00.250", "23:59:60"],
      rejected: ["24:00:00", "23:59:60.01", "12:00:00Z"],
    },
    {
      questionType: "url",
      answerType: "Uri",
      kept: ["urn:example:test", "relative/path"],
      rejected: ["contains spaces", "urn:example:bad\0value", "", 1],
    },
    {
      questionType: "attachment",
      answerType: "Attachment",
      kept: [
        { contentType: "text/plain", data: "QQ==", size: 1 },
        { url: "https://example.test/attachment" },
      ],
      rejected: [
        {},
        { title: "Only a title" },
        { title: "scan.pdf", contentType: "application/pdf", size: 10 },
        { contentType: "text/plain", data: "" },
        { data: "QQ==" },
        { data: "QQ==", contentType: "" },
        { data: "QQ==", contentType: " " },
        { data: "QQ==", url: "https://example.test/attachment" },
        { size: "1" },
        { contentType: [] },
        false,
      ],
    },
    {
      questionType: "choice",
      answerType: "Coding",
      kept: [{ system: "urn:example:test", code: "valid" }, { code: "local" }],
      rejected: [
        {},
        { system: "", code: "" },
        { system: "urn:example:test" },
        { system: " ", code: "valid" },
        { system: "urn:example:test", code: " " },
        { code: 123 },
        { system: true },
        "display only",
      ],
    },
  ])(
    "filters malformed $answerType wire values",
    ({ questionType, answerType, kept, rejected }) => {
      const roots = preview(
        [{ linkId: "answer", type: questionType, repeats: true }],
        {
          answers: () =>
            [...rejected, ...kept].map((value) => ({
              type: answerType,
              value,
            })),
        },
      );
      expect(roots[0]?.activeAnswerIndexes).toHaveLength(
        rejected.length + kept.length,
      );
      expect(previewResponseItems(roots)).toEqual([
        {
          linkId: "answer",
          answer: kept.map((value) => ({ [`value${answerType}`]: value })),
        },
      ]);
    },
  );

  it.each([false, true])(
    "keeps only answers of the option types, Coding: %s",
    (isCoding) => {
      const roots = preview(
        [
          {
            linkId: "rating",
            type: "choice",
            answerOption: [{ valueInteger: 2 }],
          },
          {
            linkId: "time",
            type: "open-choice",
            answerOption: [{ valueTime: "23:59:60.0" }],
          },
          {
            linkId: "coded",
            type: "choice",
            answerOption: [{ valueCoding: { code: "a" } }],
          },
        ],
        {
          answers: ({ item }) =>
            item.data.linkId === "time" ?
              [{ type: "Time", value: "23:59:60.0" }]
            : [
                item.data.linkId === "rating" && isCoding ?
                  { type: "Coding", value: { code: "a" } }
                : { type: "Integer", value: 2 },
              ],
        },
      );
      expect(previewResponseItems(roots)).toEqual([
        ...(isCoding ?
          []
        : [{ linkId: "rating", answer: [{ valueInteger: 2 }] }]),
        { linkId: "time", answer: [{ valueTime: "23:59:60" }] },
      ]);
    },
  );

  it.each(["12:00:00..42", "12:00:00.000000000oops", "12:00:00."])(
    "leaves out the malformed time %s of an option",
    (value) => {
      const roots = preview(
        [
          {
            linkId: "time",
            type: "choice",
            answerOption: [{ valueTime: "12:00:00" }],
          },
        ],
        { answers: () => [{ type: "Time", value }] },
      );
      expect(previewResponseItems(roots)).toEqual([]);
    },
  );
});
