//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  fromQuestionnaire,
  getChoice,
  previewOccurrences,
  type PreviewInstance,
  type PreviewOccurrence,
  type PreviewOccurrenceLocation,
  type Questionnaire,
} from "../src";
import axes from "./fixtures/repeat-axes.json";
import contexts from "./fixtures/repeat-context.json";

interface ResponseItem {
  linkId: string;
  item?: ResponseItem[];
  answer?: ResponseAnswer[];
}

interface ResponseAnswer {
  item?: ResponseItem[];
  [key: string]: unknown;
}

const scenarioInput = (
  questionnaire: Questionnaire,
  response: ResponseItem[],
) => {
  const matches = ({
    path,
    instance,
  }: PreviewOccurrenceLocation): ResponseItem[] => {
    const parts = [...path.matchAll(/\.item\[(\d+)\]/g)];
    let definitions = questionnaire.item;
    let given: ResponseItem[] | undefined = response;
    let definitionPath = "Questionnaire";
    for (const [depth, part] of parts.entries()) {
      const definition = definitions?.[Number(part[1])];
      if (!definition) return [];
      definitionPath += part[0];
      const matching: ResponseItem[] =
        given?.filter((item) => item.linkId === definition.linkId) ?? [];
      if (depth === parts.length - 1) return matching;
      const index =
        instance.find((occurrence) => occurrence.path === definitionPath)
          ?.index ?? 0;
      given =
        definition.type === "group" ?
          matching[index]?.item
        : matching[0]?.answer?.[index]?.item;
      definitions = definition.item;
    }
    return [];
  };

  return {
    groupInstances: (location: PreviewOccurrenceLocation) =>
      matches(location).map((_, index) => String(index)),
    answers: (location: PreviewOccurrenceLocation) =>
      (matches(location)[0]?.answer ?? []).flatMap((answer) => {
        const choice = getChoice(answer, "value");
        return choice ? [{ type: choice.type, value: choice.value }] : [];
      }),
  };
};

const flatten = (roots: PreviewOccurrence[]): PreviewOccurrence[] =>
  roots.flatMap((entry) => [entry, ...flatten(entry.children)]);

interface ExpectedCondition {
  index?: number;
  answers?: ResponseAnswer[];
  outcome: string;
  questionInstance?: PreviewInstance[];
}

interface ExpectedItem {
  path: string;
  instance?: PreviewInstance[];
  state: string;
  conditions?: ExpectedCondition[];
}

/**
 * Where Grove's evaluator differs from a shared scenario. Grove shows an item beneath a
 * question only once that question has an answer (`nestedTasks` in Questionnaire+FromFHIR.swift),
 * so the unanswered allergy question keeps its follow-up hidden.
 */
const groveStates: Record<string, Record<string, string>> = {
  "no medication": { "Questionnaire.item[5].item[0]": "disabled" },
};

describe.each([axes, contexts])("$description", (fixture) => {
  const questionnaire = fixture.questionnaire as Questionnaire;
  const { items } = fromQuestionnaire(questionnaire);
  fixture.request.scenarios.forEach((scenario, index) => {
    it(scenario.name, () => {
      const expected = fixture.expected.scenarios[index]?.items as
        ExpectedItem[] | undefined;
      if (!expected) throw new Error("Missing expected scenario");
      const result = flatten(
        previewOccurrences(items, scenarioInput(questionnaire, scenario.item)),
      );
      const grove = fixture === contexts ? groveStates[scenario.name] : {};
      expect(result.map(({ path, state }) => ({ path, state }))).toEqual(
        expected.map(({ path, state }) => ({
          path,
          state: grove?.[path] ?? state,
        })),
      );
      for (const [index, item] of expected.entries()) {
        const occurrence = result[index];
        if (item.instance !== undefined)
          expect(occurrence?.instance, item.path).toEqual(item.instance);
        if (item.conditions !== undefined)
          expect(occurrence?.conditions).toHaveLength(item.conditions.length);
        for (const [position, condition] of (item.conditions ?? []).entries()) {
          const conditionIndex = condition.index ?? position;
          const actual = occurrence?.conditions[conditionIndex];
          expect(actual?.state, item.path).toBe(condition.outcome);
          if (condition.questionInstance !== undefined)
            expect(actual?.source?.instance, item.path).toEqual(
              condition.questionInstance,
            );
          if (condition.answers !== undefined)
            expect(
              actual?.answers.map(({ type, value }) => ({
                [`value${type}`]: value,
              })),
              item.path,
            ).toEqual(condition.answers);
          if (actual?.source) {
            const definition = result.find(
              ({ path }) => path === actual.source?.path,
            );
            expect(definition?.item.data.linkId).toBe(
              result[index]?.item.data.enableWhen?.[conditionIndex]?.question,
            );
          }
        }
      }
    });
  });
});
