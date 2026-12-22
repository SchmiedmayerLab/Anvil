//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type UiKey, uiMessages, uiText } from "../src/ui/locale";

it("formats placeholders and plurals with the UI locale", () => {
  const en = uiText("en-US").t;
  const de = uiText("de-CH").t;
  expect(en("counts", { items: 1, conditions: 2 })).toBe(
    "1 item, 2 conditions.",
  );
  expect(de("counts", { items: 2, conditions: 1 })).toBe(
    "2 Elemente, 1 Bedingung.",
  );
  expect(en("removeGroup", { number: 1200 })).toBe("Remove group 1,200");
  expect(uiText("de").t("removeGroup", { number: 1200 })).toBe(
    "Gruppe 1.200 entfernen",
  );
  expect(en("emptySet", { reference: "#units" })).toBe(
    "The value set #units has no codes yet.",
  );
  // Values are inserted as text, never read as message syntax.
  expect(en("emptySet", { reference: "{count, plural, other {#}}" })).toBe(
    "The value set {count, plural, other {#}} has no codes yet.",
  );
  expect(de("removeGroup", { number: "#{number}" })).toBe(
    "Gruppe #{number} entfernen",
  );
  expect(uiText("fr").locale).toBe("en");
});

it("resolves every message in every built-in language", () => {
  for (const [language, messages] of Object.entries(uiMessages)) {
    const { t } = uiText(language);
    for (const key of Object.keys(messages) as UiKey[]) {
      const values: Record<string, number> = {};
      for (const [, name = ""] of messages[key].matchAll(/\{(\w+)/g))
        values[name] = 2;
      expect(t(key, values), `${language}.${key}`).not.toMatch(/[{}#]/);
    }
  }
});
