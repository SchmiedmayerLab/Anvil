//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type InitialAnswerEntry,
  isObject,
  newUid,
  type PreviewAnswer,
} from "@schmiedmayerlab/anvil-core";

export interface DefaultAnswer {
  answer: PreviewAnswer & { key: string };
  identity: string;
  source: object;
}

/** Metadata such as a Coding's display does not identify the answer. */
const identityValue = ({ type, value }: PreviewAnswer): unknown => {
  if (!isObject(value)) return value;
  switch (type) {
    case "Coding":
      return { system: value.system, code: value.code };
    case "Reference":
      return {
        reference: value.reference,
        identifier:
          value.reference === undefined ? value.identifier : undefined,
      };
    case "Quantity":
      return {
        value: value.value,
        comparator: value.comparator,
        system: value.system,
        code: value.code,
        unit:
          value.code === undefined || value.system === undefined ?
            value.unit
          : undefined,
      };
    default:
      return value;
  }
};

const identityOf = (answer: PreviewAnswer): string =>
  JSON.stringify(
    [answer.type, identityValue(answer)],
    (_key, value: unknown) =>
      isObject(value) ?
        Object.fromEntries(
          Object.keys(value)
            .sort((left, right) => left.localeCompare(right, "en"))
            .map((key) => [key, value[key]]),
        )
      : value,
  );

export const identifyDefaults = (
  entries: readonly InitialAnswerEntry[],
  previous: readonly DefaultAnswer[] = [],
): readonly DefaultAnswer[] => {
  const next = entries.map((entry) => ({
    ...entry,
    identity: identityOf(entry.answer),
  }));
  const before = new Map<string, DefaultAnswer[]>();
  const counts = new Map<string, number>();
  for (const entry of previous) {
    const bucket = before.get(entry.identity);
    if (bucket) bucket.push(entry);
    else before.set(entry.identity, [entry]);
  }
  for (const { identity } of next)
    counts.set(identity, (counts.get(identity) ?? 0) + 1);
  const used = new Set<DefaultAnswer>();
  const answers = next.map((entry) => {
    const candidates = before.get(entry.identity) ?? [];
    const sourceMatch = candidates.find(
      (old) => old.source === entry.source && !used.has(old),
    );
    // With duplicate values, only the surviving authored element identifies its container.
    const old =
      sourceMatch ??
      (candidates.length === 1 && counts.get(entry.identity) === 1 ?
        candidates[0]
      : undefined);
    if (old) used.add(old);
    const next = {
      ...entry,
      answer: { ...entry.answer, key: old?.answer.key ?? newUid() },
    };
    // The text of a unit or a code can change while the answer stays the same.
    return (
        sourceMatch &&
          JSON.stringify(sourceMatch.answer) === JSON.stringify(next.answer)
      ) ?
        sourceMatch
      : next;
  });
  return (
      answers.length === previous.length &&
        answers.every((answer, i) => answer === previous[i])
    ) ?
      previous
    : answers;
};
