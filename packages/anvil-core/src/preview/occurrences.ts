//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EditorItem } from "../document/model";
import type { PreviewAnswer } from "../plugins/types";
import { answerTypesOf } from "./comparison";

export interface PreviewInstance {
  /** Questionnaire definition path of the repeated group or enclosing question. */
  path: string;
  index: number;
}

export interface PreviewOccurrenceLocation {
  item: EditorItem;
  /** Stable key when the caller supplies stable group and answer keys. */
  key: string;
  /** Questionnaire definition path, independent of the occurrence. */
  path: string;
  instance: readonly PreviewInstance[];
}

export interface PreviewOccurrenceInput {
  /** The questionnaire that holds the items, for the unit value sets it contains. */
  root?: { contained?: unknown };
  /**
   * The questionnaire's JSON text, for the exact digits of the decimals its conditions compare
   * with. Without it, decimals compare at JavaScript precision.
   */
  source?: string;
  /** Distinct, stable identifiers for the instances of a repeating group within its container. */
  groupInstances?: (
    group: PreviewOccurrenceLocation,
  ) => readonly string[] | undefined;
  /** Answers to this occurrence in response order. Keys identify their child containers. */
  answers?: (
    question: PreviewOccurrenceLocation,
  ) => ReadonlyArray<PreviewAnswer & { key?: string }> | undefined;
  /** Whether an answer can contribute to conditions and create child occurrences. */
  isAnswerActive?: (
    question: PreviewOccurrenceLocation,
    answer: PreviewAnswer,
  ) => boolean;
  /**
   * Whether the answers come from a stored QuestionnaireResponse. Conditions then compare with
   * them as they are: an expression of a question no longer changes its answer, and no unit or
   * system is added from the questionnaire. An answer of a type that the question does not take,
   * or one after the first of a question that does not repeat, does not count, and neither do
   * the answers beneath it.
   */
  recorded?: boolean;
}

export type PreviewEnablement = "enabled" | "disabled" | "notEvaluated";

export interface PreviewOccurrenceCondition {
  state: "met" | "notMet" | "notEvaluated";
  source?: Pick<PreviewOccurrenceLocation, "path" | "instance">;
  /** Active answers carried by the resolved question, or none if it is disabled. */
  answers: readonly PreviewAnswer[];
}

export interface PreviewOccurrenceAnswer extends PreviewAnswer {
  /** Stable identifier of this answer's child container within the question. */
  key: string;
}

export interface PreviewOccurrence extends PreviewOccurrenceLocation {
  group?: { key: string; id: string; index: number; count: number };
  /** The parent question's answer index, when this item is directly beneath an answer. */
  answerIndex?: number;
  answers: PreviewOccurrenceAnswer[];
  /** Original indexes in answers admitted for branch evaluation and child scopes. */
  readonly activeAnswerIndexes: readonly number[];
  children: PreviewOccurrence[];
  conditions: PreviewOccurrenceCondition[];
  state: PreviewEnablement;
}

interface IndexedOccurrence {
  occurrence: PreviewOccurrence;
  parent: number | undefined;
  activeAnswers: readonly PreviewAnswer[];
  /** First index after this subtree in the document order. */
  end: number;
}

interface Container {
  parent?: number;
  /** Beneath a question without an answer that counts, so a stored response has no answers here. */
  unanswered?: boolean;
  answerIndex?: number;
  key: string;
  instance: readonly PreviewInstance[];
  path: string;
}

const initialGroupKey = "first";

/**
 * An identifier as part of a key. A lone surrogate cannot be encoded for a URI, so it becomes `%u`
 * and four hex digits, which `encodeURIComponent` never writes.
 */
const keyPart = (id: string): string =>
  id
    .split(/(\p{Surrogate})/u)
    .map((part, index) =>
      index % 2 === 1 ?
        `%u${part.charCodeAt(0).toString(16).padStart(4, "0")}`
      : encodeURIComponent(part),
    )
    .join("");

export const expandOccurrences = (
  items: readonly EditorItem[],
  input: PreviewOccurrenceInput,
): { roots: PreviewOccurrence[]; entries: IndexedOccurrence[] } => {
  const entries: IndexedOccurrence[] = [];

  const place = (
    definitions: readonly EditorItem[],
    container: Container,
  ): PreviewOccurrence[] =>
    definitions.flatMap((item, position) => {
      const path = `${container.path}.item[${position}]`;
      const key = `${container.key}/${item.uid}`;
      const instance = container.instance;
      const location = { item, path, key, instance };
      if (item.data.type !== "group" || item.data.repeats !== true)
        return [append(location, container)];
      const supplied =
        input.recorded && container.unanswered ?
          undefined
        : input.groupInstances?.(location);
      const ids = supplied?.length ? supplied : [initialGroupKey];
      return ids.map((id, index) =>
        append(
          {
            ...location,
            key: `${key}:${keyPart(id)}`,
            instance: [...instance, { path, index }],
            group: { key, id, index, count: ids.length },
          },
          container,
        ),
      );
    });

  const append = (
    location: PreviewOccurrenceLocation & Pick<PreviewOccurrence, "group">,
    container: Container,
  ): PreviewOccurrence => {
    const { item, path, key, instance } = location;
    const isGroup = item.data.type === "group";
    const { unanswered } = container;
    const supplied =
      isGroup || (input.recorded && unanswered) ?
        []
      : (input.answers?.(location) ?? []);
    const limit = item.data.repeats === true ? supplied.length : 1;
    const types = input.recorded ? answerTypesOf(item.data) : undefined;
    // A stored response can hold answers that do not count; they stay visible to the caller.
    const values = input.recorded ? supplied : supplied.slice(0, limit);
    // Each answer gets a key of its own: the supplied one, or its position, with a numbered mark
    // added while another answer has that key.
    const keys = values.map(({ key }) =>
      typeof key === "string" ? key : undefined,
    );
    const taken = new Set(keys);
    const used = new Set<string>();
    const marks = new Map<string, number>();
    const answers = values.map((answer, index) => {
      let key = keys[index];
      if (key === undefined || used.has(key)) {
        const base = key ?? String(index);
        key = base;
        while (taken.has(key) || used.has(key)) {
          const mark = (marks.get(base) ?? 0) + 1;
          marks.set(base, mark);
          key = `${base}'${mark}`;
        }
      }
      used.add(key);
      return { ...answer, key };
    });
    const contexts = answers
      .map((answer, answerIndex) => ({ answer, answerIndex }))
      .filter(
        ({ answer }) =>
          (!types || types.includes(answer.type)) &&
          input.isAnswerActive?.(location, answer) !== false,
      )
      .slice(0, limit);
    const occurrence: PreviewOccurrence = {
      ...location,
      answerIndex: container.answerIndex,
      answers,
      activeAnswerIndexes: contexts.map(({ answerIndex }) => answerIndex),
      children: [],
      conditions: [],
      state: "notEvaluated",
    };
    const index = entries.length;
    const entry = {
      occurrence,
      parent: container.parent,
      activeAnswers: contexts.map(({ answer }) => answer),
      end: index + 1,
    };
    entries.push(entry);
    if (item.children.length > 0) {
      if (isGroup) {
        occurrence.children = place(item.children, {
          parent: index,
          key: location.group ? key : container.key,
          path,
          instance,
          unanswered,
        });
      } else {
        // A question with no answer still places its children in an answerless container.
        const childContexts =
          contexts.length > 0 ?
            contexts
          : [{ answer: undefined, answerIndex: 0 }];
        occurrence.children = childContexts.flatMap(
          ({ answer, answerIndex }) => {
            const scope = answer ? `answer:${keyPart(answer.key)}` : "empty";
            return place(item.children, {
              parent: index,
              answerIndex,
              unanswered: unanswered === true || !answer,
              key: `${key}@${scope}`,
              path,
              instance: [...instance, { path, index: answerIndex }],
            });
          },
        );
      }
    }
    entry.end = entries.length;
    return occurrence;
  };

  return {
    roots: place(items, { key: "", path: "Questionnaire", instance: [] }),
    entries,
  };
};

/** Index of the first occurrence whose document position is at least `position`. */
const lowerBound = (
  candidates: readonly number[],
  position: number,
): number => {
  let low = 0;
  let high = candidates.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if ((candidates[middle] ?? Infinity) < position) low = middle + 1;
    else high = middle;
  }
  return low;
};

export const nearestOccurrence = (
  entries: readonly IndexedOccurrence[],
  from: number,
  target: string,
  candidates: readonly number[],
): number | undefined => {
  for (
    let ancestor: number | undefined = from;
    ancestor !== undefined;
    ancestor = entries[ancestor]?.parent
  ) {
    if (entries[ancestor]?.occurrence.item.uid === target) return ancestor;
  }
  const preceding = lowerBound(candidates, from);
  if (preceding > 0) return candidates[preceding - 1];
  // The following axis excludes this item's descendants.
  return candidates[lowerBound(candidates, entries[from]?.end ?? Infinity)];
};
