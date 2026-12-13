//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Coding, QuestionnaireAnswerOption } from "../fhir/types";
import { isObject } from "../json";
import type { EditorDocument, ItemData } from "./model";
import { findItem, walkItems } from "./tree";

/** A FHIR code made from display text: "Trouble concentrating" → "trouble-concentrating". Empty if nothing usable is left. */
export const codeFromText = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // accents: "Café" → "Cafe"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // leaves no two dashes in a row
    .replace(/^-|-$/g, "")
    .slice(0, 64)
    .replace(/-$/, "");

/**
 * Whether the item is a choice question with plain-text answer options. Those store the
 * option's text as the answer, so rewording an option changes what responses contain.
 */
export const hasStringOptions = (item: ItemData): boolean => {
  if (item.type !== "choice" && item.type !== "open-choice") return false;
  return (
    Array.isArray(item.answerOption) &&
    item.answerOption.some(
      (o) =>
        isObject<QuestionnaireAnswerOption>(o) &&
        typeof o.valueString === "string",
    )
  );
};

export interface CodeConversion {
  /** Answer options changed from valueString to valueCoding. */
  options: number;
  /** The item's own initial values that matched an option and now use its Coding. */
  initial: number;
  /** enableWhen conditions on other items that compared with an option's text and now compare with its code. */
  conditions: number;
}

/**
 * Turn a choice item's valueString answer options into valueCoding options: the code is
 * made from the text, the text becomes the display, and the system is the one the item's
 * other Coding options already share (if any). Initial values and enableWhen conditions
 * that compared with one of the texts are rewritten to compare with its code; free-text
 * values that match no option (open-choice) are left alone.
 *
 * Mutates `doc`, so call it inside `store.update`.
 */
export const convertStringOptionsToCodes = (
  doc: EditorDocument,
  uid: string,
): CodeConversion => {
  const result: CodeConversion = { options: 0, initial: 0, conditions: 0 };
  const item = findItem(doc, uid)?.item;
  if (!item || !hasStringOptions(item.data)) return result;
  const data = item.data;
  const options = (data.answerOption ?? []).filter((o) =>
    isObject<QuestionnaireAnswerOption>(o),
  );

  const existing = options.flatMap((o) =>
    isObject<Coding>(o.valueCoding) ? [o.valueCoding] : [],
  );
  const systems = new Set(existing.map((c) => c.system));
  const system = systems.size === 1 ? [...systems][0] : undefined;
  const taken = new Set(existing.flatMap((c) => (c.code ? [c.code] : [])));

  // Equal texts get the same code, so conditions on either keep working.
  const byText = new Map<string, Coding>();
  options.forEach((option, i) => {
    const text = option.valueString;
    if (typeof text !== "string") return;
    let coding = byText.get(text);
    if (!coding) {
      const base = codeFromText(text) || `option-${i + 1}`;
      let code = base;
      let n = 2;
      while (taken.has(code)) {
        code = `${base}-${n}`;
        n += 1;
      }
      taken.add(code);
      coding = {
        ...(system ? { system } : {}),
        code,
        ...(text.trim() ? { display: text } : {}),
      };
      byText.set(text, coding);
    }
    // Extensions on the text itself (`_valueString`, e.g. rendering-xhtml) move to the display.
    const primitive = option._valueString;
    delete option.valueString;
    delete option._valueString;
    option.valueCoding = {
      ...coding,
      ...(primitive !== undefined ? { _display: primitive } : {}),
    };
    result.options += 1;
  });

  for (const init of Array.isArray(data.initial) ? data.initial : []) {
    const coding =
      (
        isObject<{ valueString?: unknown }>(init) &&
        typeof init.valueString === "string"
      ) ?
        byText.get(init.valueString)
      : undefined;
    if (!coding) continue;
    const primitive = (init as Record<string, unknown>)._valueString;
    delete init.valueString;
    delete (init as Record<string, unknown>)._valueString;
    init.valueCoding = {
      ...coding,
      ...(primitive !== undefined ? { _display: primitive } : {}),
    };
    result.initial += 1;
  }

  // Conditions refer to the item by linkId. With a duplicate linkId (a que-2 error) they may
  // mean the other item, so leave them alone rather than guess.
  let sameLinkId = 0;
  walkItems(doc.items, (other) => {
    if (other.data.linkId === data.linkId) sameLinkId += 1;
  });
  if (data.linkId && sameLinkId === 1) {
    walkItems(doc.items, (other) => {
      for (const ew of Array.isArray(other.data.enableWhen) ?
        other.data.enableWhen
      : []) {
        if (
          !isObject<typeof ew>(ew) ||
          ew.question !== data.linkId ||
          typeof ew.answerString !== "string"
        )
          continue;
        const coding = byText.get(ew.answerString);
        if (!coding) continue;
        delete ew.answerString;
        // Conditions match on system and code; the display would only be noise.
        ew.answerCoding = {
          ...(coding.system ? { system: coding.system } : {}),
          code: coding.code,
        };
        result.conditions += 1;
      }
    });
  }
  return result;
};
