//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/** Reads valid JSON text into a tree that records the source span of every value. */

/** A string, number, boolean or `null` and its span in the source text. */
export interface PrimitiveNode {
  readonly kind: "primitive";
  readonly start: number;
  readonly end: number;
  readonly value: string | number | boolean | null;
}

/** An array and its span in the source text. */
export interface ArrayNode {
  readonly kind: "array";
  readonly start: number;
  readonly end: number;
  readonly elements: readonly SourceNode[];
}

/** An object member: the span of its key and its value. */
export interface SourceMember {
  readonly keyStart: number;
  readonly keyEnd: number;
  readonly node: SourceNode;
}

/**
 * An object and its span in the source text. Members are in source order.
 */
export interface ObjectNode {
  readonly kind: "object";
  readonly start: number;
  readonly end: number;
  readonly members: ReadonlyMap<string, SourceMember>;
}

/** A value in the source text. */
export type SourceNode = PrimitiveNode | ArrayNode | ObjectNode;

interface Cursor {
  readonly text: string;
  position: number;
}

const numberPattern = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

const isWhitespace = (code: number): boolean =>
  code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09;

const skipWhitespace = (cursor: Cursor): void => {
  while (isWhitespace(cursor.text.charCodeAt(cursor.position))) {
    cursor.position += 1;
  }
};

const primitive = (
  cursor: Cursor,
  length: number,
  value: PrimitiveNode["value"],
): PrimitiveNode => {
  const start = cursor.position;
  cursor.position += length;
  return { kind: "primitive", start, end: cursor.position, value };
};

/** The length of the string literal at the cursor, including its quotes. */
const stringLength = (cursor: Cursor): number => {
  const { text } = cursor;
  let index = cursor.position + 1;
  while (text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
  return index + 1 - cursor.position;
};

const readString = (cursor: Cursor): PrimitiveNode => {
  const length = stringLength(cursor);
  const literal = cursor.text.slice(cursor.position, cursor.position + length);
  return primitive(cursor, length, JSON.parse(literal) as string);
};

const readNumber = (cursor: Cursor): PrimitiveNode => {
  numberPattern.lastIndex = cursor.position;
  const literal = numberPattern.exec(cursor.text)?.[0] ?? "";
  return primitive(cursor, literal.length, Number(literal));
};

/** Skips whitespace and a comma after a member or element. */
const skipSeparator = (cursor: Cursor): void => {
  skipWhitespace(cursor);
  if (cursor.text[cursor.position] === ",") cursor.position += 1;
  skipWhitespace(cursor);
};

const readArray = (cursor: Cursor): ArrayNode => {
  const start = cursor.position;
  const elements: SourceNode[] = [];
  cursor.position += 1;
  skipWhitespace(cursor);
  while (cursor.text[cursor.position] !== "]") {
    elements.push(readValue(cursor));
    skipSeparator(cursor);
  }
  cursor.position += 1;
  return { kind: "array", start, end: cursor.position, elements };
};

const readObject = (cursor: Cursor): ObjectNode => {
  const start = cursor.position;
  const members = new Map<string, SourceMember>();
  cursor.position += 1;
  skipWhitespace(cursor);
  while (cursor.text[cursor.position] !== "}") {
    const keyStart = cursor.position;
    const key = readString(cursor);
    const keyEnd = cursor.position;
    skipWhitespace(cursor);
    cursor.position += 1;
    const name = String(key.value);
    if (members.has(name))
      throw new SyntaxError(`Repeated JSON member "${name}"`);
    members.set(name, {
      keyStart,
      keyEnd,
      node: readValue(cursor),
    });
    skipSeparator(cursor);
  }
  cursor.position += 1;
  return { kind: "object", start, end: cursor.position, members };
};

const readValue = (cursor: Cursor): SourceNode => {
  skipWhitespace(cursor);
  switch (cursor.text[cursor.position]) {
    case "{":
      return readObject(cursor);
    case "[":
      return readArray(cursor);
    case '"':
      return readString(cursor);
    case "t":
      return primitive(cursor, 4, true);
    case "f":
      return primitive(cursor, 5, false);
    case "n":
      return primitive(cursor, 4, null);
    default:
      return readNumber(cursor);
  }
};

/** Reads the root value of `text`, which must be JSON that `JSON.parse` accepts. */
export const readDocument = (text: string): SourceNode =>
  readValue({ text, position: 0 });
