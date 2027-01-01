//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type EditorDocument,
  type EditorItem,
  type FlowCondition,
  type FlowConditionStatus,
  type FlowConditionWarning,
  type FlowEdge,
  type FlowItemRow,
  type FlowItemWarning,
  type FlowLayout,
  type FlowRow,
  enableExpression,
  getChoice,
  initialAnswerEntries,
  INITIAL_VALUE_TYPES,
  isObject,
  ITEM_TYPE_LABELS,
  recordedTime,
  type QuestionnaireAnswerOption,
  type Severity,
  type ValidationIssue,
  valuesEqual,
} from "@schmiedmayerlab/anvil-core";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { CircleAlert, EyeOff, FileText, TriangleAlert } from "lucide-react";
import { type ReactNode } from "react";
import { ITEM_TYPE_ICONS } from "../plugins/core/templates";
import {
  languageName,
  type ReaderLanguage,
  readerText,
  type ReaderText,
} from "../preview/language";
import { type UiText } from "./locale";
import {
  type Detail,
  distinguished,
  literalOf,
  type Option,
  OptionLabel,
  optionLabelText,
  optionSource,
  readOption,
} from "./options";

const INDENT = 16;
const LANE_WIDTH = 10;
const MAX_GUTTER = 120;

// Imported items can carry a type these tables do not list.
const typeIcons: Partial<
  Record<string, (typeof ITEM_TYPE_ICONS)[keyof typeof ITEM_TYPE_ICONS]>
> = ITEM_TYPE_ICONS;
const typeLabels: Partial<Record<string, string>> = ITEM_TYPE_LABELS;

const OPERATOR_TEXT: Record<string, string> = {
  "=": "=",
  "!=": "≠",
  ">": ">",
  "<": "<",
  ">=": "≥",
  "<=": "≤",
};

/** What a condition's status means, for statuses that need the author's attention. */
const STATUS_TEXT = {
  missing: "missing",
  ambiguous: "ambiguous",
  "not-a-question": "unanswerable",
  self: "self",
  later: "later",
} as const satisfies Partial<Record<FlowConditionStatus, string>>;

const WARNING_TEXT = {
  "other-instance": "otherInstance",
  "no-system": "noSystem",
  open: "conditionOpen",
} as const satisfies Record<FlowConditionWarning, string>;

const ITEM_WARNING_TEXT = {
  "link-id": "itemLinkId",
  type: "itemType",
  "option-system": "itemOptionSystem",
  expression: "itemExpression",
} as const satisfies Record<FlowItemWarning, string>;

/** A stable key for a row: an item's uid, or `uid#index` for one of its conditions. */
export const keyOf = (row: FlowRow): string =>
  row.kind === "item" ? row.item.uid : `${row.uid}#${row.condition.index}`;

export const ownerOf = (row: FlowRow): string =>
  row.kind === "item" ? row.item.uid : row.uid;

/** A string element of an item, or undefined when it is empty or, in imported JSON, not a string. */
const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** Findings that repeat what a condition's status already says. */
const STATUS_CODES = new Set([
  "anvil.enableWhen.unknown-question",
  "anvil.enableWhen.not-a-question",
  "anvil.enableWhen.self",
]);

interface AnswerText extends ReaderText {
  /** What tells the answer apart from other answers that read the same. */
  details: Detail[];
}

/**
 * The answer option of a condition's question that the condition compares with, and what the
 * overview shows to tell it apart from the other options.
 */
/** The string as written, where it reads otherwise and no detail shows it yet. */
const literalDetail = (
  string: Option,
  details: readonly Detail[],
): Detail | undefined => {
  const literal = string.type === "String" && string.identity;
  return (
      literal &&
        literal !== string.text &&
        !details.some(({ text }) => text === literal)
    ) ?
      { text: quote(literal), lang: string.identityLang, literal: true }
    : undefined;
};

/**
 * What tells an option named by the condition apart: what told it apart from the other options
 * before, its code, which the display no longer shows, and what tells the display apart from them.
 */
const namedDetails = (all: Option[], at: number, named: Option): Detail[] => {
  const details = [
    ...(named.code !== undefined && named.code !== named.text ?
      [{ text: named.code }]
    : []),
    ...(distinguished(all)[at] ?? []),
    ...(distinguished(all.with(at, named))[at] ?? []),
  ];
  return details.filter(
    (detail, index) =>
      details.findIndex(({ text }) => text === detail.text) === index,
  );
};

/** The starting answers of a question as the overview lists them. */
const startingOptions = (
  source: EditorItem,
  document: EditorDocument,
  reader: ReaderLanguage,
): Option[] =>
  initialAnswerEntries(source.data, document.root).flatMap(({ answer }) => {
    const option = readOption(
      { [`value${answer.type}`]: answer.value },
      reader,
      INITIAL_VALUE_TYPES,
    );
    return option ? [option] : [];
  });

/** An option without a display of its own, read as the condition names it. */
const namedOption = (
  entry: QuestionnaireAnswerOption,
  answer: { type: string; value: unknown },
  reader: ReaderLanguage,
): Option | undefined =>
  (
    answer.type === "Coding" &&
    isObject(answer.value) &&
    isObject(entry.valueCoding) &&
    !textOf(entry.valueCoding.display)
  ) ?
    readOption(
      {
        valueCoding: {
          ...entry.valueCoding,
          display: answer.value.display,
          _display: answer.value._display,
        },
      } as QuestionnaireAnswerOption,
      reader,
    )
  : undefined;

/**
 * What a participant types for the answer of a condition. A string that is not an option, or
 * free text of an open choice, is entered as written, not as translated. Choosing an option of an
 * open choice records the option's value, so a string that is none of them holds only when typed,
 * also when it reads like an option.
 */
const typedDetails = (
  own: Option | undefined,
  option: Option,
  details: readonly Detail[],
  openChoice: boolean,
  /** No option holds the answer, also none that cannot be shown. */
  unmatched: boolean,
  t: UiText,
): Detail[] => {
  const string = own ?? (openChoice ? option : undefined);
  const literal = string && literalDetail(string, details);
  return [
    ...(literal ? [literal] : []),
    ...(own?.type === "String" && openChoice && unmatched ?
      [{ text: t("freeText") }]
    : []),
  ];
};

const optionOf = (
  condition: FlowCondition,
  owner: EditorItem | undefined,
  source: EditorItem | undefined,
  { document, reader, t }: Pick<FlowRowsOptions, "document" | "reader" | "t">,
):
  | {
      option: Option;
      details: Detail[];
      /** The reader of the options' texts, which a value set can change. */
      reader: ReaderLanguage;
      /** The answer is none of the options. */
      unlisted: boolean;
    }
  | undefined => {
  const { enableWhen } = owner?.data ?? {};
  const rule: unknown =
    Array.isArray(enableWhen) ? enableWhen[condition.index] : undefined;
  if (!isObject(rule) || !source || condition.answerUnreadable)
    return undefined;
  const answer = getChoice(rule, "answer");
  if (!answer) return undefined;
  const offered = optionSource(source.data, document, reader);
  const starting = startingOptions(source, document, reader);
  // Free text of an open choice is marked also when there are no options to tell it from.
  const freeText =
    source.data.type === "open-choice" && answer.type === "String";
  if (offered.entries.length + starting.length === 0 && !freeText)
    return undefined;
  const index = offered.entries.findIndex((entry) => {
    const value = getChoice(entry, "value");
    // Preview records a time option of another question type without trailing zeros in its
    // fraction, and compares it with the condition as written.
    const recorded =
      value?.type === "Time" && source.data.type !== "time" ?
        recordedTime(value.value)
      : value?.value;
    return (
      value?.type === answer.type &&
      valuesEqual(answer.type, recorded, answer.value)
    );
  });
  const options = offered.entries.flatMap((entry) => {
    const option = readOption(entry, offered.reader);
    return option ? [{ entry, option }] : [];
  });
  const at = options.findIndex(({ entry }) => entry === offered.entries[index]);
  // An answer that is none of the options is told apart from them as one more.
  const own: Option | undefined =
    at < 0 ?
      readOption(
        // The condition holds the answer as an option holds its value.
        {
          [`value${answer.type}`]: answer.value,
          ...(answer.type === "String" && { _valueString: rule._answerString }),
        } as QuestionnaireAnswerOption,
        reader,
      )
    : undefined;
  const listed = options[at];
  const named = listed && namedOption(listed.entry, answer, reader);
  // A time keeps the spelling of the condition, which can differ from the option's.
  const spelled =
    (
      listed?.entry.valueTime !== undefined &&
      typeof answer.value === "string" &&
      listed.entry.valueTime !== answer.value
    ) ?
      { ...listed.option, text: answer.value }
    : undefined;
  const option = own ?? named ?? spelled ?? listed?.option;
  if (!option) return undefined;
  // Starting answers tell the condition's answer apart, too, also beside a value set elsewhere.
  const all: Option[] = [...options.map((entry) => entry.option), ...starting];
  if (own) all.push(own);
  const position = own ? all.length - 1 : at;
  const details =
    named ?
      namedDetails(all, position, named)
    : (distinguished(all)[position] ?? []);
  details.push(
    ...typedDetails(
      own,
      option,
      details,
      source.data.type === "open-choice",
      index < 0,
      t,
    ),
  );
  return {
    option,
    details,
    reader: own ? reader : offered.reader,
    // Free text of an open choice is an answer too.
    unlisted:
      own !== undefined &&
      offered.entries.length > 0 &&
      !(source.data.type === "open-choice" && answer.type === "String"),
  };
};

/** A literal in quotes; one with white space that a page does not show is quoted already. */
const quote = (literal: string) =>
  literal.startsWith('"') ? literal : `“${literal}”`;

/** What a condition compares with, in the reader's language where the answer has a text. */
const answerText = (
  condition: FlowCondition,
  match: ReturnType<typeof optionOf>,
  reader: ReaderLanguage,
  t: UiText,
): AnswerText => {
  const { answer, answerCode, answerTexts } = condition;
  // In the interface language, which the page states.
  if (condition.answerUnreadable)
    return {
      text: t("answerUnreadable"),
      lang: undefined,
      translated: true,
      details: [],
    };
  const quoted = answerCode === undefined && answer?.startsWith("“");
  if (match) {
    const { option, details } = match;
    return {
      ...option,
      text: option.type === "String" ? `“${option.text}”` : option.text,
      details,
    };
  }
  const texts = answerTexts.map(({ text, element }) =>
    readerText(text, element, reader),
  );
  const shown = texts.find((text) => text.translated && text.text) ?? texts[0];
  if (!shown?.text)
    return { text: answer, lang: undefined, translated: true, details: [] };
  if (quoted) {
    // A translated string explains the answer; the comparison uses the string itself.
    const literal = literalOf(answerTexts.at(-1)?.text);
    return {
      ...shown,
      text: `“${shown.text}”`,
      details:
        literal === undefined || literal === shown.text ?
          []
        : [
            {
              text: quote(literal),
              lang: reader.source?.baseName,
              literal: true,
            },
          ],
    };
  }
  if (!shown.translated) return { ...shown, text: answer, details: [] };
  return {
    ...shown,
    text: answerCode ? `${shown.text} (${answerCode})` : shown.text,
    details: [],
  };
};

/** The condition status, followed by the findings it does not cover in their supplied text. */
const notesOf = (
  { status, evaluated, warnings }: FlowCondition,
  issues: readonly ValidationIssue[],
  coreIssues: ReadonlySet<ValidationIssue>,
  t: UiText,
): string[] => {
  const text = status === "ok" ? undefined : t(STATUS_TEXT[status]);
  return [
    ...(text ? [text] : []),
    ...(!text && !evaluated && issues.length === 0 ?
      [t("conditionInvalid")]
    : []),
    ...warnings.map((warning) => t(WARNING_TEXT[warning])),
    ...issues
      .filter(
        (issue) =>
          !(text && coreIssues.has(issue) && STATUS_CODES.has(issue.code)),
      )
      .map((issue) => issue.message),
  ];
};

/** The most severe of some issues. */
const severityOf = (
  issues: readonly ValidationIssue[],
): Severity | undefined => {
  if (issues.some((i) => i.severity === "error")) return "error";
  if (issues.some((i) => i.severity === "warning")) return "warning";
  return undefined;
};

/** One sentence per finding, such as "1 item is never shown". */
export const summaryOf = (flow: FlowLayout, t: UiText): string[] => {
  const items = flow.rows.filter((row) => row.kind === "item");
  const conditions = flow.rows.filter((row) => row.kind === "condition");
  const unresolved = new Set(
    items.filter((row) => row.unresolved).map((row) => row.item.uid),
  );
  const counts = [
    [
      "neverCount",
      items.filter((row) => !row.reachable && !row.cyclic && !row.unresolved)
        .length,
    ],
    ["cycleCount", items.filter((row) => row.cyclic).length],
    ["expressionCount", items.filter((row) => row.expression).length],
    ["unresolvedCount", items.filter((row) => row.ancestorExpression).length],
    [
      "invalidCount",
      items.filter(
        (row) => row.unresolved && !row.ancestorExpression && !row.expression,
      ).length,
    ],
    [
      "unevaluatedCount",
      conditions.filter(
        ({ uid, condition }) =>
          !condition.evaluated &&
          condition.status !== "missing" &&
          !unresolved.has(uid),
      ).length,
    ],
    [
      "missingCount",
      conditions.filter((row) => row.condition.status === "missing").length,
    ],
    [
      "laterCount",
      conditions.filter((row) => row.condition.status === "later").length,
    ],
    [
      "otherInstanceCount",
      conditions.filter((row) =>
        row.condition.warnings.includes("other-instance"),
      ).length,
    ],
    [
      "noSystemCount",
      conditions.filter((row) => row.condition.warnings.includes("no-system"))
        .length,
    ],
    [
      "openCount",
      conditions.filter((row) => row.condition.warnings.includes("open"))
        .length,
    ],
  ] as const;
  return [
    t("counts", { items: items.length, conditions: conditions.length }),
    ...counts.flatMap(([key, count]) => (count > 0 ? [t(key, { count })] : [])),
  ];
};

interface FlowGeometry {
  gutter: number;
  laneX: (lane: number) => number;
  /** The edges at each row: those that start or end there, and those that pass by. */
  edgesAt: ReadonlyArray<readonly FlowEdge[]>;
}

/**
 * Where the lanes of the edges lie. A bounded gutter, as a page fits it, draws dense lanes closer
 * than they can be told apart; the editor keeps them apart and scrolls instead.
 */
export const flowGeometry = (
  { rows, edges, lanes }: FlowLayout,
  bounded = false,
): FlowGeometry => {
  const narrowest = bounded ? 0 : 3;
  const laneWidth =
    lanes > 0 ?
      Math.max(narrowest, Math.min(LANE_WIDTH, MAX_GUTTER / lanes))
    : 0;
  const gutter = 8 + lanes * laneWidth;
  const edgesAt: FlowEdge[][] = rows.map(() => []);
  for (const edge of edges)
    for (
      let row = Math.min(edge.from, edge.to);
      row <= Math.max(edge.from, edge.to);
      row++
    )
      edgesAt[row]?.push(edge);
  return { gutter, laneX: (lane) => gutter - 4 - lane * laneWidth, edgesAt };
};

export interface FlowRowsOptions {
  flow: FlowLayout;
  geometry: FlowGeometry;
  t: UiText;
  /** The interface language that `t` writes. */
  locale: string;
  /** The language of the questionnaire's own texts. */
  reader: ReaderLanguage;
  /** The questionnaire, for the value sets of conditions' questions. */
  document: EditorDocument;
  /** Texts without a translation for the reader, by item uid. */
  untranslated?: ReadonlyMap<string, number>;
  /** Show the warnings about items, which the editor reports as validation findings. */
  itemWarnings?: boolean;
  /** Show the text of each enableWhenExpression, for rows that cannot be selected to read it. */
  expressions?: boolean;
  selection?: string | null;
  issuesOf?: (uid: string, index: number) => readonly ValidationIssue[];
  coreIssues?: ReadonlySet<ValidationIssue>;
}

export interface FlowRowView {
  row: FlowRow;
  key: string;
  /** Everything the row shows, as text for assistive technology. */
  label: string;
  className: string;
  style: { marginLeft: number };
  content: ReactNode;
}

const NO_ISSUES: ReadonlySet<ValidationIssue> = new Set();

/**
 * The rows of the flow. Each row draws its own piece of the edges beside it, so rows can
 * wrap and a page can break between any two of them.
 */
export const flowRowViews = (options: FlowRowsOptions): FlowRowView[] => {
  const { flow, geometry, t, selection = null } = options;
  const { issuesOf = () => [], coreIssues = NO_ISSUES } = options;
  const behaviors = new Map(
    flow.rows.flatMap((row) =>
      row.kind === "item" ? [[row.item.uid, row.behavior] as const] : [],
    ),
  );
  const items = new Map(
    flow.rows.flatMap((row) =>
      row.kind === "item" ? [[row.item.uid, row.item] as const] : [],
    ),
  );
  const toneOf = (
    condition: FlowCondition,
    issues: readonly ValidationIssue[],
  ) =>
    severityOf(issues) ??
    (condition.status === "later" || condition.warnings.length > 0 ?
      "warning"
    : undefined);
  const isSelected = (edge: FlowEdge) =>
    selection !== null &&
    (edge.sourceUid === selection || edge.targetUid === selection);
  const edgeClasses = new Map(
    flow.edges.map((edge) => {
      const target = flow.rows[edge.to];
      const tone =
        target?.kind === "condition" &&
        toneOf(target.condition, issuesOf(edge.targetUid, edge.index));
      return [
        edge,
        cn(
          "anvil-flow-edge",
          tone && `anvil-flow-edge-${tone}`,
          edge.status === "later" && "anvil-flow-edge-later",
          isSelected(edge) && "anvil-flow-edge-selected",
        ),
      ];
    }),
  );
  return flow.rows.map((row, index) => {
    const key = keyOf(row);
    const x = geometry.gutter + row.depth * INDENT;
    const lines = (
      <EdgeLines
        index={index}
        x={x}
        geometry={geometry}
        edgeClasses={edgeClasses}
        isSelected={isSelected}
        missing={
          row.kind === "condition" && !row.condition.sourceUid ? key : undefined
        }
      />
    );
    const base = { row, key, style: { marginLeft: x } };
    if (row.kind === "item") {
      const item = itemView(row, options);
      return {
        ...base,
        label: item.label,
        className: cn(
          "anvil-flow-row",
          "anvil-flow-item",
          row.item.uid === selection && "anvil-selected",
          !row.reachable && "anvil-flow-never",
        ),
        content: (
          <>
            {lines}
            {item.content}
          </>
        ),
      };
    }
    const previous = flow.rows[index - 1];
    let joiner: "when" | "or" | "and" = "when";
    if (previous?.kind === "condition" && previous.uid === row.uid)
      joiner = behaviors.get(row.uid) === "any" ? "or" : "and";
    const issues = issuesOf(row.uid, row.condition.index);
    const match = optionOf(
      row.condition,
      items.get(row.uid),
      items.get(row.condition.sourceUid ?? ""),
      options,
    );
    const condition = conditionView(row.condition, match, {
      ...options,
      joiner: t(joiner),
      tone: toneOf(row.condition, issues),
      notes: notesOf(row.condition, issues, coreIssues, t),
    });
    return {
      ...base,
      label: condition.label,
      className: "anvil-flow-row anvil-flow-condition",
      content: (
        <>
          {lines}
          {condition.content}
        </>
      ),
    };
  });
};

/** The edges beside one row: elbows where an edge starts or ends, and lines that pass by. */
const EdgeLines = ({
  index,
  x,
  geometry,
  edgeClasses,
  isSelected,
  missing,
}: {
  index: number;
  /** Where the row's content starts. */
  x: number;
  geometry: FlowGeometry;
  edgeClasses: ReadonlyMap<FlowEdge, string>;
  isSelected: (edge: FlowEdge) => boolean;
  /** The key of a condition without a question to start from; a short stub marks it. */
  missing: string | undefined;
}) => {
  // Edges that leave one item in the same direction share a line; one element draws it.
  const lines = new Map<string, ReactNode>();
  for (const edge of geometry.edgesAt[index] ?? []) {
    const ends = edge.from === index || edge.to === index;
    const first = index === Math.min(edge.from, edge.to);
    let part = "pass";
    if (ends) part = first ? "down" : "up";
    const id = edge.to === index ? `to ${edge.index}` : `${edge.lane} ${part}`;
    if (lines.has(id) && !isSelected(edge)) continue;
    const left = geometry.laneX(edge.lane) - x;
    lines.set(
      id,
      <span
        key={id}
        className={cn(
          edgeClasses.get(edge),
          `anvil-flow-edge-${part}`,
          ends && (edge.to === index ? "anvil-flow-arrow" : "anvil-flow-start"),
        )}
        style={{ left, width: ends ? -left : undefined }}
        data-edge={
          edge.to === index ? `${edge.targetUid}#${edge.index}` : undefined
        }
      />,
    );
  }
  return (
    <span className="anvil-flow-lines" aria-hidden="true">
      {[...lines.values()]}
      {missing && (
        <span
          className="anvil-flow-edge anvil-flow-edge-error anvil-flow-edge-missing anvil-flow-arrow"
          style={{ left: -INDENT, width: INDENT }}
          data-edge={missing}
        />
      )}
    </span>
  );
};

const Localized = ({ text }: { text: ReaderText }) => (
  <span lang={text.lang} dir="auto">
    {text.text}
  </span>
);

/** The text of an item's enableWhenExpression, or a note that it has none. */
const expressionView = (item: EditorItem, t: UiText) => {
  const expression = enableExpression(item.data)?.valueExpression;
  const text = isObject(expression) ? textOf(expression.expression) : undefined;
  if (text === undefined) {
    const missing = t("expressionMissing");
    return {
      text: missing,
      content: <span className="anvil-muted">{missing}</span>,
    };
  }
  return {
    text,
    content: <code className="anvil-flow-expression">{text}</code>,
  };
};

const itemView = (
  row: FlowItemRow,
  {
    t,
    locale,
    reader,
    untranslated,
    itemWarnings,
    expressions,
  }: FlowRowsOptions,
) => {
  const { item } = row;
  const { type } = item.data;
  const isKnown = Object.hasOwn(typeLabels, type);
  const Icon = (isKnown ? typeIcons[type] : undefined) ?? FileText;
  const typeLabel = (isKnown ? typeLabels[type] : textOf(type)) ?? t("item");
  // The names of the types are English in every language of the page.
  const typeLang = isKnown ? "en" : undefined;
  const title = readerText(item.data.text, item.data._text, reader);
  const prefix = readerText(item.data.prefix, item.data._prefix, reader);
  const linkId = textOf(item.data.linkId);
  const missing = untranslated?.get(item.uid) ?? 0;
  const ownMissing = !title.translated || !prefix.translated;
  // A single missing text that the row shows needs no count.
  const translationNote =
    (missing > 0 || ownMissing) &&
    untranslatedNote(
      ownMissing && missing < 2 ? 0 : missing,
      reader,
      t,
      locale,
    );
  const notes = [
    ...(translationNote ? [translationNote] : []),
    ...(itemWarnings ?
      row.warnings
        // The row already says that enableWhenExpression gates it.
        .filter((warning) => !(warning === "expression" && row.expression))
        .map((warning) => t(ITEM_WARNING_TEXT[warning]))
    : []),
  ].join("; ");
  const never = !row.reachable && !row.cyclic && !row.unresolved;
  const shownExpression =
    expressions && row.expression ? expressionView(item, t) : undefined;
  const dependents =
    row.dependents.length > 0 &&
    t("dependents", { count: row.dependents.length });
  const label = [
    typeLabel,
    [prefix.text, title.text].filter(Boolean).join(" ") || undefined,
    notes,
    linkId && `linkId ${linkId}`,
    row.cyclic && t("dependencyCycle"),
    row.expression &&
      ["enableWhenExpression", shownExpression?.text].filter(Boolean).join(" "),
    row.unresolved && t("unresolved"),
    never && t("neverSpoken"),
    dependents,
  ]
    .filter(Boolean)
    .join(", ");
  const content = (
    <>
      <span className="anvil-row-icon">
        <Icon size={15} aria-hidden="true" />
      </span>
      {title.text && (
        <span className="sr-only" lang={typeLang}>
          {typeLabel}
        </span>
      )}
      <span className="anvil-flow-text" title={title.text}>
        {prefix.text && (
          <span className="anvil-row-prefix">
            <Localized text={prefix} />{" "}
          </span>
        )}
        {title.text ?
          <Localized text={title} />
        : <span className="anvil-muted" lang={typeLang}>
            {typeLabel}
          </span>
        }
      </span>
      {notes && (
        <span className="anvil-flow-note anvil-sev-warning">
          <TriangleAlert size={13} aria-hidden="true" />
          <span className="anvil-flow-note-text">{notes}</span>
        </span>
      )}
      {row.cyclic && (
        <span
          className="anvil-flow-diagnostic anvil-sev-error"
          title={t("cycleDetail")}
        >
          {t("cycle")}
        </span>
      )}
      {row.expression && (
        <span
          className="anvil-flow-diagnostic"
          title={shownExpression ? undefined : t("expressionHelp")}
        >
          {t("expression")}
        </span>
      )}
      {shownExpression?.content}
      {row.unresolved && !row.expression && (
        <span
          className="anvil-flow-diagnostic"
          title={t(
            row.ancestorExpression ? "ancestorExpression" : (
              "conditionUnresolved"
            ),
          )}
        >
          {t("unresolved")}
        </span>
      )}
      {never && (
        <span className="anvil-flow-note anvil-sev-warning">
          <EyeOff size={13} aria-hidden="true" />
          <span className="anvil-flow-note-text">{t("never")}</span>
        </span>
      )}
      {linkId && (
        <code className="anvil-flow-link">
          <span className="sr-only">linkId </span>
          {linkId}
        </code>
      )}
      {dependents && <span className="sr-only">{dependents}</span>}
    </>
  );
  return { label, content };
};

const conditionView = (
  condition: FlowCondition,
  match: ReturnType<typeof optionOf>,
  {
    t,
    locale,
    reader,
    joiner,
    tone,
    notes: findings,
  }: FlowRowsOptions & {
    joiner: string;
    tone: Severity | undefined;
    notes: string[];
  },
) => {
  const Icon = tone === "error" ? CircleAlert : TriangleAlert;
  const question = condition.question || t("noQuestion");
  const answer = answerText(condition, match, reader, t);
  const notes = [
    ...findings,
    ...((
      match?.unlisted &&
      (condition.operator === "=" || condition.operator === "!=")
    ) ?
      [t("conditionUnlisted")]
    : []),
    // A condition on whether a question is answered shows no answer to translate.
    ...(answer.translated || condition.operator === "exists" ?
      []
    : [untranslatedNote(0, match?.reader ?? reader, t, locale)]),
  ];
  let operator = t("noOperator");
  if (condition.operator === "exists")
    operator = t(condition.answered === false ? "unanswered" : "answered");
  else if (condition.operator)
    operator = OPERATOR_TEXT[condition.operator] ?? condition.operator;
  const expected =
    condition.operator === "exists" ?
      undefined
    : { ...answer, text: answer.text ?? t("noAnswer") };
  const comparison = [
    operator,
    expected && optionLabelText(expected.text, expected.details),
  ]
    .filter(Boolean)
    .join(" ");
  const content = (
    <>
      <span className="anvil-flow-joiner">{joiner}</span>
      <span className="anvil-flow-text" title={`${question} ${comparison}`}>
        <code
          className={cn(
            "anvil-flow-source",
            condition.sourceUid && "anvil-flow-source-link",
          )}
        >
          {question}
        </code>{" "}
        {operator}
        {expected && (
          <>
            {" "}
            <OptionLabel text={expected} details={expected.details} />
          </>
        )}
      </span>
      {notes.length > 0 && (
        <span
          className={cn("anvil-flow-note", tone && `anvil-sev-${tone}`)}
          title={notes.join("\n")}
        >
          {tone && <Icon size={13} aria-hidden="true" />}
          <span className="anvil-flow-note-text">{notes.join("; ")}</span>
        </span>
      )}
    </>
  );
  return {
    label: [`${joiner} ${question} ${comparison}`, ...notes].join(", "),
    content,
  };
};

/** Says that source texts stand in for missing translations; a count of 0 speaks of the text beside it. */
export const untranslatedNote = (
  count: number,
  { language }: ReaderLanguage,
  t: UiText,
  locale: string,
): string =>
  t("untranslated", {
    count,
    language: languageName(language?.baseName ?? "", locale),
  });
