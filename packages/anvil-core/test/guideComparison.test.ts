//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  fromQuestionnaire,
  previewEnablement,
  type PreviewAnswer,
  type Questionnaire,
  UNIT_OPTION_URL,
} from "../src";
import { guideJSON } from "./guide/files";
import { at } from "./helpers";

interface ComparisonCase {
  id: string;
  sourceAnswer?: Record<string, unknown>;
  sourceAnswers?: Array<Record<string, unknown>>;
  operator: string;
  conditionAnswer: Record<string, unknown>;
  expected: boolean | null;
}

const { enableWhenComparisonCases } = guideJSON(
  "questionnaire/fixtures/pairs/cases.json",
) as {
  enableWhenComparisonCases: ComparisonCase[];
};

const ITEM_TYPES: Record<string, string> = {
  Boolean: "boolean",
  Coding: "choice",
  Date: "date",
  DateTime: "dateTime",
  Decimal: "decimal",
  Integer: "integer",
  Quantity: "quantity",
  String: "string",
  Time: "time",
};

/** The single `value[x]` or `answer[x]` of an element, as a Preview answer. */
const choiceOf = (
  element: Record<string, unknown>,
  prefix: string,
): PreviewAnswer => {
  const [key, value] = at(
    Object.entries(element).filter(([name]) => name.startsWith(prefix)),
    0,
  );
  return { type: key.slice(prefix.length), value };
};

/** A unit option for each coded unit of the answers. */
const unitOptions = (answers: readonly PreviewAnswer[]) =>
  [
    ...new Map(
      answers.map(({ value }) => {
        const { system, code, unit } = value as Record<string, unknown>;
        return [
          `${String(system)}|${String(code)}`,
          { system, code, display: unit },
        ];
      }),
    ).values(),
  ].map((valueCoding) => ({ url: UNIT_OPTION_URL, valueCoding }));

/** The enablement Preview gives an item whose only condition is the guide case's comparison. */
const enablement = ({
  sourceAnswer,
  sourceAnswers,
  operator,
  conditionAnswer,
}: ComparisonCase) => {
  const answers = (sourceAnswers ?? (sourceAnswer ? [sourceAnswer] : [])).map(
    (answer) => choiceOf(answer, "value"),
  );
  const expected = choiceOf(conditionAnswer, "answer");
  const source = {
    linkId: "source",
    type: ITEM_TYPES[expected.type],
    text: "Source",
    ...(answers.length > 1 && { repeats: true }),
    ...(expected.type === "Coding" && {
      answerOption: [...answers, expected].map(({ value }) => ({
        valueCoding: value,
      })),
    }),
    // A form records a coded unit only where the question offers it.
    ...(expected.type === "Quantity" && { extension: unitOptions(answers) }),
  };
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      source,
      {
        linkId: "target",
        type: "display",
        text: "Target",
        enableWhen: [{ question: "source", operator, ...conditionAnswer }],
      },
    ],
  } as unknown as Questionnaire);
  return previewEnablement(items, new Map([["source", answers]])).get(
    at(items, 1).uid,
  );
};

const STATES = {
  true: "enabled",
  false: "disabled",
  null: "notEvaluated",
} as const;

describe("grove-fhir enableWhen comparison cases", () => {
  it("reads the cases from the pinned release", () => {
    expect(enableWhenComparisonCases.length).toBeGreaterThan(0);
  });

  it.each(enableWhenComparisonCases)("$id", (testCase) => {
    expect(enablement(testCase)).toBe(
      STATES[String(testCase.expected) as keyof typeof STATES],
    );
  });
});
