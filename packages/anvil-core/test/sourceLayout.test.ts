//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { detectLayout, indentation } from "../src/json/layout";
import { readDocument } from "../src/json/reader";
import { readSource } from "../src/json/source";

const layoutOf = (text: string, indent = "  ") =>
  detectLayout(text, readDocument(text), indent);

describe("source layout detection", () => {
  it("writes a single-line source on one line with its own separator and comma", () => {
    expect(layoutOf('{"a" : 1 , "b" : [2 ,3]}')).toEqual({
      unit: "",
      base: "",
      newline: "",
      separator: " : ",
      comma: " , ",
    });
  });

  it("falls back to a plain comma and separator when the source shows none", () => {
    expect(layoutOf('{"a":\n1}')).toMatchObject({ separator: ": " });
    expect(layoutOf('{"a":{"b":1}}')).toEqual({
      unit: "",
      base: "",
      newline: "",
      separator: ":",
      comma: ",",
    });
  });

  it("uses the given indentation for an empty or unindented multi-line source", () => {
    expect(layoutOf("{}", "\t")).toEqual({
      unit: "\t",
      base: "",
      newline: "\n",
      separator: ": ",
      comma: ",",
    });
    expect(layoutOf('{\n"a": 1,\n"b": 2}', "    ").unit).toBe("");
    expect(layoutOf('{"a": 1,\n"b": 2}', "    ").unit).toBe("    ");
    expect(layoutOf("[1, [2,\n3]]", "    ")).toMatchObject({
      unit: "    ",
      separator: ": ",
    });
  });

  it("detects the indentation unit, base indentation and CRLF of a nested source", () => {
    const text =
      '  {\r\n    "a": [\r\n      1\r\n    ],\r\n    "b":\r\n 2\r\n  }';
    const layout = layoutOf(text);
    expect(layout).toEqual({
      unit: "  ",
      base: "  ",
      newline: "\r\n",
      separator: ": ",
      comma: ",",
    });
    expect(indentation(layout, 2)).toBe("      ");
  });

  it("skips containers whose members are indented differently from their parent line", () => {
    const text = '\t{"a": [\n  1\n],\n\t\t"b": {\n\t\t\t"c": 1\n\t\t}\n}';
    expect(layoutOf(text).unit).toBe("\t");
  });

  it("detects a separator in a nested object when the root members span lines", () => {
    expect(layoutOf('[\n  {"a":\n1},\n  {"b" :2}\n]').separator).toBe(" :");
  });

  it("treats a source whose root starts after a line break as multi-line only within the root", () => {
    expect(layoutOf('\n{"a": 1, "b": 2}')).toMatchObject({
      newline: "",
      comma: ", ",
    });
    expect(layoutOf('{"a": 1}\n')).toMatchObject({ newline: "" });
  });

  it("reads only JSON objects as questionnaire sources", () => {
    expect(() => readSource("[]")).toThrow("Expected a JSON object");
    const source = readSource(' {"a":1}\n');
    expect(source.leading).toBe(" ");
    expect(source.trailing).toBe("\n");
  });
});
