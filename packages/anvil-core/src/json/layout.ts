//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/** The layout of written containers, detected from a source or given as an indentation unit. */

import { type ArrayNode, type ObjectNode, type SourceNode } from "./reader";

/** How written objects and arrays are laid out. */
export interface Layout {
  /** The indentation of one nesting level. */
  readonly unit: string;
  /** The indentation of the line with the root value. */
  readonly base: string;
  /** The line break between members, or an empty string to write members on one line. */
  readonly newline: string;
  /** The text between a key and its value. */
  readonly separator: string;
  /** The text between members written on one line. */
  readonly comma: string;
}

const isIndentation = (character: string | undefined): boolean =>
  character === " " || character === "\t";

/** The leading whitespace of the line that contains `position`. */
const lineIndentation = (text: string, position: number): string => {
  const lineStart = text.lastIndexOf("\n", position - 1) + 1;
  let end = lineStart;
  while (end < position && isIndentation(text[end])) end += 1;
  return text.slice(lineStart, end);
};

/** Whether only indentation precedes `position` on its line. */
const startsLine = (text: string, position: number): boolean => {
  let index = position - 1;
  while (index >= 0 && isIndentation(text[index])) index -= 1;
  return index >= 0 && text[index] === "\n";
};

const childNodes = (node: SourceNode): readonly SourceNode[] => {
  if (node.kind === "array") return node.elements;
  if (node.kind === "object") {
    return [...node.members.values()].map((member) => member.node);
  }
  return [];
};

/** The start of each member of a container: its key for objects. */
const childStarts = (node: ArrayNode | ObjectNode): number[] =>
  node.kind === "array" ?
    node.elements.map((element) => element.start)
  : [...node.members.values()].map((member) => member.keyStart);

/** Visits nodes depth first in source order until `visit` returns a result. */
const find = <Result>(
  root: SourceNode,
  visit: (node: SourceNode) => Result | undefined,
): Result | undefined => {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const result = visit(node);
    if (result !== undefined) return result;
    const children = childNodes(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child !== undefined) pending.push(child);
    }
  }
  return undefined;
};

/** The indentation one level of nesting adds in the source, which can be empty. */
const detectUnit = (text: string, root: SourceNode): string | undefined =>
  find(root, (node) => {
    if (node.kind === "primitive") return undefined;
    const first = childStarts(node)[0];
    if (first === undefined || !startsLine(text, first)) return undefined;
    const outer = lineIndentation(text, node.start);
    const inner = lineIndentation(text, first);
    return inner.startsWith(outer) ? inner.slice(outer.length) : undefined;
  });

/** The text between a key and its value in the first single-line member of the source. */
const detectSeparator = (text: string, root: SourceNode): string | undefined =>
  find(root, (node) => {
    if (node.kind !== "object") return undefined;
    for (const member of node.members.values()) {
      const separator = text.slice(member.keyEnd, member.node.start);
      if (!/[\n\r]/.test(separator)) return separator;
    }
    return undefined;
  });

const commaPattern = /[\t\n\r ]*,[\t\n\r ]*/y;

/** The text from the end of a member to the start of the next one, in the first container with two. */
const detectComma = (text: string, root: SourceNode): string | undefined =>
  find(root, (node) => {
    for (const child of childNodes(node)) {
      commaPattern.lastIndex = child.end;
      const comma = commaPattern.exec(text)?.[0];
      if (comma !== undefined) return comma;
    }
    return undefined;
  });

const detectNewline = (text: string): string => {
  const index = text.indexOf("\n");
  return index > 0 && text[index - 1] === "\r" ? "\r\n" : "\n";
};

/**
 * The layout of a source document. A source whose root value has members and no line breaks is
 * written on one line; otherwise the indentation unit of the source is used, or `indent` when the
 * source shows none.
 */
export const detectLayout = (
  text: string,
  root: SourceNode,
  indent: string,
): Layout => {
  const separator = detectSeparator(text, root) ?? ": ";
  const breakAt = text.indexOf("\n", root.start);
  const singleLine = breakAt === -1 || breakAt >= root.end;
  if (singleLine && childNodes(root).length > 0) {
    const comma = detectComma(text, root) ?? ",";
    return { unit: "", base: "", newline: "", separator, comma };
  }
  return {
    unit: detectUnit(text, root) ?? indent,
    base: lineIndentation(text, root.start),
    newline: detectNewline(text),
    separator,
    comma: ",",
  };
};

/** The indentation at `depth` levels below the root. */
export const indentation = (layout: Layout, depth: number): string =>
  layout.base + layout.unit.repeat(depth);
