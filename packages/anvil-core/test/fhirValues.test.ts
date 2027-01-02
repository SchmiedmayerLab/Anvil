//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defaultValueFor, formatValue, setChoice, valuesEqual } from "../src";

describe("choice values", () => {
  it("replaces a value and removes it without a type or value", () => {
    const option: Record<string, unknown> = {
      valueString: "a",
      initialSelected: true,
    };
    setChoice(option, "value", "Integer", 3);
    expect(option).toEqual({ valueInteger: 3, initialSelected: true });
    setChoice(option, "value", undefined, 4);
    expect(option).toEqual({ initialSelected: true });
    setChoice(option, "value", "String", undefined);
    expect(option).toEqual({ initialSelected: true });
  });

  it("creates empty values for every kind of type", () => {
    expect(defaultValueFor("Reference")).toEqual({ reference: "" });
    expect(defaultValueFor("Attachment")).toEqual({
      contentType: "text/plain",
    });
    expect(defaultValueFor("Uri")).toBe("");
  });
});

describe("formatValue", () => {
  it("formats missing values as empty text", () => {
    expect(formatValue("String", undefined)).toBe("");
    expect(formatValue("String", null)).toBe("");
  });

  it("formats codings by display and code", () => {
    expect(formatValue("Coding", { code: "a", display: "A" })).toBe("A (a)");
    expect(formatValue("Coding", { display: "A" })).toBe("A");
    expect(formatValue("Coding", { code: "a" })).toBe("a");
    expect(formatValue("Coding", {})).toBe("");
  });

  it("formats members of the wrong type as no text", () => {
    expect(formatValue("Coding", { code: 1, display: {} })).toBe("");
    expect(formatValue("Coding", { code: "a", display: ["A"] })).toBe("a");
    expect(formatValue("Quantity", { value: "3", unit: {} })).toBe("");
    expect(formatValue("Reference", { display: {}, reference: 1 })).toBe("");
    expect(formatValue("Attachment", { title: {}, url: "u" })).toBe("u");
    expect(formatValue("Attachment", { title: {} })).toBe("attachment");
  });

  it("formats quantities with their unit or code", () => {
    expect(formatValue("Quantity", { value: 3, unit: "kg" })).toBe("3 kg");
    expect(formatValue("Quantity", { value: 3, code: "kg" })).toBe("3 kg");
    expect(formatValue("Quantity", { unit: "kg" })).toBe("kg");
    expect(formatValue("Quantity", {})).toBe("");
  });

  it("formats references and attachments by their most readable field", () => {
    expect(
      formatValue("Reference", { reference: "Patient/1", display: "Pat" }),
    ).toBe("Pat");
    expect(formatValue("Reference", { reference: "Patient/1" })).toBe(
      "Patient/1",
    );
    expect(formatValue("Reference", {})).toBe("");
    expect(
      formatValue("Attachment", {
        title: "Scan",
        url: "https://example.org/a",
      }),
    ).toBe("Scan");
    expect(formatValue("Attachment", { url: "https://example.org/a" })).toBe(
      "https://example.org/a",
    );
    expect(formatValue("Attachment", { contentType: "image/png" })).toBe(
      "image/png",
    );
    expect(formatValue("Attachment", {})).toBe("attachment");
  });

  it("formats other values as text", () => {
    expect(formatValue("String", "text")).toBe("text");
    expect(formatValue("Integer", 4)).toBe("4");
    expect(formatValue("Boolean", false)).toBe("false");
    expect(formatValue("Integer", 5n)).toBe("5");
    expect(formatValue(undefined, { a: 1 })).toBe('{"a":1}');
    expect(formatValue("String", Symbol("s"))).toBe("");
  });
});

describe("valuesEqual", () => {
  it("compares quantities by value and by system and code, or else by unit text", () => {
    const ucum = "http://unitsofmeasure.org";
    const same = (a: object, b: object) =>
      valuesEqual("Quantity", { value: 1, ...a }, { value: 1, ...b });
    // A code without a system is unit text, compared as written.
    expect(same({ unit: "kg" }, { code: "kg" })).toBe(true);
    expect(same({ unit: "kg" }, { unit: "Kg" })).toBe(false);
    expect(same({ unit: "kg" }, { unit: "kg " })).toBe(false);
    expect(same({}, {})).toBe(true);
    // A system without a code matches nothing, not even itself.
    expect(same({ system: ucum }, { system: ucum })).toBe(false);
    expect(same({ system: ucum, unit: "kg" }, { unit: "kg" })).toBe(false);
    expect(
      valuesEqual(
        "Quantity",
        { value: 1, unit: "kilogram", system: ucum, code: "kg" },
        { value: 1, unit: "kg", system: ucum, code: "kg" },
      ),
    ).toBe(true);
    expect(
      valuesEqual(
        "Quantity",
        { value: 1, system: ucum, code: "kg" },
        { value: 1, system: "urn:local", code: "kg" },
      ),
    ).toBe(false);
    expect(
      valuesEqual(
        "Quantity",
        { value: 1, unit: "kg", system: ucum, code: "kg" },
        { value: 1, unit: "kg" },
      ),
    ).toBe(false);
    expect(
      valuesEqual(
        "Quantity",
        { value: 1, unit: "kg" },
        { value: 1, unit: "kg" },
      ),
    ).toBe(true);
    expect(
      valuesEqual(
        "Quantity",
        { value: 1, unit: "kg" },
        { value: 1, unit: "g" },
      ),
    ).toBe(false);
    expect(valuesEqual("Quantity", { value: 1 }, { value: 2 })).toBe(false);
    expect(valuesEqual("Quantity", undefined, { value: 1 })).toBe(false);
    expect(valuesEqual("Quantity", { value: 1 }, undefined)).toBe(false);
  });

  it("compares references by their reference", () => {
    expect(
      valuesEqual(
        "Reference",
        { reference: "Patient/1", display: "A" },
        { reference: "Patient/1" },
      ),
    ).toBe(true);
    expect(
      valuesEqual(
        "Reference",
        { reference: "Patient/1" },
        { reference: "Patient/2" },
      ),
    ).toBe(false);
    expect(
      valuesEqual("Reference", undefined, { reference: "Patient/1" }),
    ).toBe(false);
  });

  it("compares other values by identity", () => {
    expect(valuesEqual("String", "a", "a")).toBe(true);
    expect(valuesEqual("Integer", 1, 2)).toBe(false);
  });
});
