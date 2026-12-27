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
  type QuestionnaireItem,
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
    type: ITEM_TYPES[(answers[0] ?? expected).type],
    text: "Source",
    ...(answers.length > 1 && { repeats: true }),
    ...(expected.type === "Coding" && {
      answerOption: [...answers, expected].map(({ value }) => ({
        valueCoding: value,
      })),
    }),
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

interface ResponseItem {
  linkId: string;
  answer?: Array<Record<string, unknown> & { item?: ResponseItem[] }>;
  item?: ResponseItem[];
}

interface EnablementCase {
  id: string;
  items: QuestionnaireItem[];
  responseItems: ResponseItem[];
  enabled: Record<string, boolean | null>;
}

const { enablementCases } = guideJSON(
  "questionnaire/fixtures/pairs/cases.json",
) as { enablementCases: EnablementCase[] };

/** The answers of a response by linkId; every linkId of a case has one occurrence. */
const responseAnswers = (
  items: readonly ResponseItem[],
  answers = new Map<string, PreviewAnswer[]>(),
) => {
  for (const { linkId, answer = [], item = [] } of items) {
    answers.set(linkId, [
      ...(answers.get(linkId) ?? []),
      // An answer without a value still counts as an answer.
      ...answer.map((element) =>
        Object.keys(element).some((key) => key.startsWith("value")) ?
          choiceOf(element, "value")
        : { type: "", value: undefined },
      ),
    ]);
    responseAnswers(item, answers);
    for (const { item: nested = [] } of answer)
      responseAnswers(nested, answers);
  }
  return answers;
};

describe("grove-fhir enablement cases", () => {
  it("reads the cases from the pinned revision", () => {
    expect(enablementCases.length).toBeGreaterThan(0);
  });

  it.each(enablementCases)(
    "$id",
    ({ items: definition, responseItems, enabled }) => {
      const { items } = fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        item: definition,
      });
      const states = previewEnablement(items, responseAnswers(responseItems));
      const byLinkId: Record<string, string | undefined> = {};
      const visit = (list: typeof items) => {
        for (const item of list) {
          byLinkId[item.data.linkId] = states.get(item.uid);
          visit(item.children);
        }
      };
      visit(items);
      expect(byLinkId).toEqual(
        Object.fromEntries(
          Object.entries(enabled).map(([linkId, state]) => [
            linkId,
            STATES[String(state) as keyof typeof STATES],
          ]),
        ),
      );
    },
  );
});
