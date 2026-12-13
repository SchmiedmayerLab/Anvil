//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  enableExpression,
  isObject,
  type FlowCondition,
  type FlowConditionStatus,
  type FlowEdge,
  type FlowLayout,
  type FlowRow,
  issueIsAt,
  ITEM_TYPE_LABELS,
  layoutFlow,
  type Severity,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import { Badge } from "@schmiedmayerlab/grove-design-system/components/Badge";
import { CircleAlert, EyeOff, FileText, TriangleAlert } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ITEM_TYPE_ICONS } from "../plugins/core/templates";
import {
  useDocument,
  useEditor,
  useSelection,
  useValidationState,
} from "../store/context";
import { cx } from "./controls";
import { useUi, type UiText } from "./locale";

// Every row has a fixed height, so the edges can be drawn next to the rows without measuring them.
const ITEM_HEIGHT = 34;
const CONDITION_HEIGHT = 26;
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

/** A stable key for a row: an item's uid, or `uid#index` for one of its conditions. */
const keyOf = (row: FlowRow): string =>
  row.kind === "item" ? row.item.uid : `${row.uid}#${row.condition.index}`;

const ownerOf = (row: FlowRow): string =>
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

/** How a condition reads after its question: `= Yes (y)` or `is answered`. */
const comparisonText = (condition: FlowCondition, t: UiText): string => {
  if (condition.operator === "exists")
    return t(condition.answered === false ? "unanswered" : "answered");
  const operator =
    condition.operator ? OPERATOR_TEXT[condition.operator] : t("noOperator");
  return `${operator} ${condition.answer ?? t("noAnswer")}`;
};

/** The condition status, followed by findings it does not cover. */
const notesOf = (
  status: FlowConditionStatus,
  issues: readonly ValidationIssue[],
  coreIssues: ReadonlySet<ValidationIssue>,
  locale: string,
  t: UiText,
): string[] => {
  const text = status === "ok" ? undefined : t(STATUS_TEXT[status]);
  return [
    ...(text ? [text] : []),
    ...issues
      .filter(
        (issue) =>
          !(text && coreIssues.has(issue) && STATUS_CODES.has(issue.code)),
      )
      .map((issue) => {
        if (locale.startsWith("de") && coreIssues.has(issue)) {
          if (issue.code === "anvil.enableWhen.answer-type")
            return t("conditionType");
          if (issue.code === "anvil.enableWhen.operator")
            return t("conditionOperator");
        }
        return issue.message;
      }),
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
const summaryOf = (flow: FlowLayout, t: UiText): string[] => {
  const items = flow.rows.filter((row) => row.kind === "item");
  const conditions = flow.rows.filter((row) => row.kind === "condition");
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
      "missingCount",
      conditions.filter((row) => row.condition.status === "missing").length,
    ],
    [
      "laterCount",
      conditions.filter((row) => row.condition.status === "later").length,
    ],
  ] as const;
  return [
    t("counts", { items: items.length, conditions: conditions.length }),
    ...counts.flatMap(([key, count]) => (count > 0 ? [t(key, { count })] : [])),
  ];
};

/** An edge as an SVG path from the source row's left edge, out to its lane, and in to the condition. */
const edgePath = (
  edge: FlowEdge,
  geometry: {
    x: (row: number) => number;
    y: (row: number) => number;
    lane: (lane: number) => number;
  },
): string => {
  const sx = geometry.x(edge.from);
  const sy = geometry.y(edge.from);
  const tx = geometry.x(edge.to);
  const ty = geometry.y(edge.to);
  const lx = geometry.lane(edge.lane);
  const r = Math.min(5, Math.abs(ty - sy) / 2, Math.max(0, sx - lx));
  const dir = ty > sy ? 1 : -1;
  return [
    `M ${sx} ${sy}`,
    `H ${lx + r}`,
    `Q ${lx} ${sy} ${lx} ${sy + dir * r}`,
    `V ${ty - dir * r}`,
    `Q ${lx} ${ty} ${lx + r} ${ty}`,
    `H ${tx - 1}`,
  ].join(" ");
};

/**
 * The flow of the questionnaire: every item in document order with its enableWhen
 * conditions, and an edge from the question each condition refers to. The rows form a
 * tree that keyboards and screen readers use; the edges repeat what the rows say.
 */
export const FlowPanel = () => {
  const { locale, t } = useUi();
  const doc = useDocument();
  const selection = useSelection();
  const { store } = useEditor();
  const { byUid, coreIssues } = useValidationState();
  const flow = useMemo(() => layoutFlow(doc), [doc]);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const summaryId = useId();
  const rowElementsRef = useRef(new Map<string, HTMLDivElement>());

  const { rows, edges, lanes } = flow;
  const tops = useMemo(() => {
    const out: number[] = [];
    let top = 0;
    for (const row of rows) {
      out.push(top);
      top += row.kind === "item" ? ITEM_HEIGHT : CONDITION_HEIGHT;
    }
    out.push(top);
    return out;
  }, [rows]);
  const maxDepth = rows.reduce((n, row) => Math.max(n, row.depth), 0);
  const laneWidth =
    lanes > 0 ? Math.max(3, Math.min(LANE_WIDTH, MAX_GUTTER / lanes)) : 0;
  const gutter = 8 + lanes * laneWidth;
  const geometry = {
    x: (row: number) => gutter + (rows[row]?.depth ?? 0) * INDENT,
    y: (row: number) =>
      (tops[row] ?? 0) +
      (rows[row]?.kind === "item" ? ITEM_HEIGHT : CONDITION_HEIGHT) / 2,
    lane: (lane: number) => gutter - 4 - lane * laneWidth,
  };

  // The row that takes focus: the one last focused while its item stays selected,
  // else the selected item, else the first row.
  const keys = useMemo(() => rows.map(keyOf), [rows]);
  const itemRows = useMemo(
    () =>
      new Map(
        rows.flatMap((row) =>
          row.kind === "item" ? [[row.item.uid, row] as const] : [],
        ),
      ),
    [rows],
  );
  const focusedRow = rows.find((row) => keyOf(row) === focusKey);
  let activeKey = keys[0] ?? null;
  if (focusedRow && ownerOf(focusedRow) === selection) activeKey = focusKey;
  else if (selection && keys.includes(selection)) activeKey = selection;

  // Keep the active row visible, and keep keyboard focus on it while it is in the tree.
  useEffect(() => {
    if (!activeKey) return;
    const el = rowElementsRef.current.get(activeKey);
    if (!el) return;
    // Some environments, such as jsdom, do not implement scrollIntoView.
    if ("scrollIntoView" in el) el.scrollIntoView({ block: "nearest" });
    if (treeRef.current?.contains(document.activeElement)) el.focus();
  }, [activeKey]);

  const issuesOf = (uid: string, index: number) =>
    (byUid.get(uid) ?? []).filter(
      (i) => i.severity !== "info" && issueIsAt(i, `enableWhen[${index}]`),
    );

  const activate = (row: FlowRow) => {
    setFocusKey(keyOf(row));
    const uid = ownerOf(row);
    if (store.getState().selection !== uid) store.select(uid);
  };

  const goToSource = (row: FlowRow) => {
    if (row.kind !== "condition" || !row.condition.sourceUid) return false;
    const source = itemRows.get(row.condition.sourceUid);
    if (source) activate(source);
    return !!source;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const i = keys.indexOf(activeKey ?? "");
    const row = rows[i];
    if (!row) return;
    const parentRow = () =>
      itemRows.get(row.kind === "condition" ? row.uid : (row.parentUid ?? ""));
    let target: FlowRow | undefined;
    switch (event.key) {
      case "ArrowDown":
        target = rows[i + 1];
        break;
      case "ArrowUp":
        target = rows[i - 1];
        break;
      case "Home":
        target = rows[0];
        break;
      case "End":
        target = rows.at(-1);
        break;
      case "ArrowLeft":
        target = parentRow();
        break;
      case "ArrowRight": {
        const next = rows[i + 1];
        target = next && next.depth > row.depth ? next : undefined;
        break;
      }
      case "Enter":
      case " ":
        event.preventDefault();
        goToSource(row);
        return;
      default:
        return;
    }
    event.preventDefault();
    if (target) activate(target);
  };

  if (rows.length === 0) return <p className="anvil-empty">{t("noItems")}</p>;

  const summary = summaryOf(flow, t);
  const activeItem = selection && itemRows.get(selection);
  const activeExpression =
    activeItem && enableExpression(activeItem.item.data)?.valueExpression;
  return (
    <div className="anvil-flow" lang={locale}>
      <div className="anvil-flow-summary" id={summaryId}>
        {summary.join(" ")}
      </div>
      <div className="anvil-flow-graph">
        <svg
          className="anvil-flow-edges"
          width={gutter + (maxDepth + 1) * INDENT}
          height={tops.at(-1)}
          aria-hidden="true"
          focusable="false"
        >
          {edges.map((edge) => {
            const tone =
              severityOf(issuesOf(edge.targetUid, edge.index)) ??
              (edge.status === "later" ? "warning" : undefined);
            const selected =
              selection !== null &&
              (edge.sourceUid === selection || edge.targetUid === selection);
            const tx = geometry.x(edge.to);
            const ty = geometry.y(edge.to);
            return (
              <g
                key={`${edge.targetUid}#${edge.index}`}
                className={cx(
                  "anvil-flow-edge",
                  tone && `anvil-flow-edge-${tone}`,
                  edge.status === "later" && "anvil-flow-edge-later",
                  selected && "anvil-flow-edge-selected",
                )}
                data-edge={`${edge.targetUid}#${edge.index}`}
              >
                <path d={edgePath(edge, geometry)} />
                <circle
                  cx={geometry.x(edge.from)}
                  cy={geometry.y(edge.from)}
                  r={2.5}
                />
                <path
                  className="anvil-flow-arrow"
                  d={`M ${tx - 6} ${ty - 3.5} L ${tx} ${ty} L ${tx - 6} ${ty + 3.5} Z`}
                />
              </g>
            );
          })}
          {rows.map((row, i) => {
            // A condition on a missing item has nothing to start from: a short stub marks it.
            if (row.kind !== "condition" || row.condition.sourceUid)
              return null;
            const tx = geometry.x(i);
            const ty = geometry.y(i);
            const key = keyOf(row);
            return (
              <g
                key={key}
                className="anvil-flow-edge anvil-flow-edge-error anvil-flow-edge-missing"
                data-edge={key}
              >
                <path d={`M ${tx - INDENT} ${ty} H ${tx - 1}`} />
                <path
                  className="anvil-flow-arrow"
                  d={`M ${tx - 6} ${ty - 3.5} L ${tx} ${ty} L ${tx - 6} ${ty + 3.5} Z`}
                />
              </g>
            );
          })}
        </svg>
        <div
          ref={treeRef}
          className="anvil-flow-rows"
          role="tree"
          aria-label={t("flowTree")}
          aria-describedby={summaryId}
          onKeyDown={onKeyDown}
        >
          {rows.map((row, i) => {
            const key = keyOf(row);
            const props = {
              ref: (el: HTMLDivElement | null) => {
                if (el) rowElementsRef.current.set(key, el);
                else rowElementsRef.current.delete(key);
              },
              role: "treeitem",
              tabIndex: key === activeKey ? 0 : -1,
              style: { marginLeft: geometry.x(i) },
              onClick: () => activate(row),
            } as const;
            if (row.kind === "item")
              return (
                <ItemRow
                  key={key}
                  {...props}
                  row={row}
                  selected={row.item.uid === selection}
                />
              );
            const previous = rows[i - 1];
            const first =
              previous?.kind !== "condition" || previous.uid !== row.uid;
            let joiner: "when" | "or" | "and" = "when";
            if (!first)
              joiner = itemRows.get(row.uid)?.behavior === "any" ? "or" : "and";
            const issues = issuesOf(row.uid, row.condition.index);
            return (
              <ConditionRow
                key={key}
                {...props}
                condition={row.condition}
                level={row.depth + 1}
                joiner={t(joiner)}
                issues={issues}
                notes={notesOf(
                  row.condition.status,
                  issues,
                  coreIssues,
                  locale,
                  t,
                )}
                onSource={() => goToSource(row)}
              />
            );
          })}
        </div>
      </div>
      {activeItem && (activeItem.cyclic || activeItem.unresolved) && (
        <div className="anvil-flow-details">
          {activeItem.cyclic && <p>{t("cycleDetail")}</p>}
          {activeItem.unresolved && !activeItem.expression && (
            <p>
              {t(
                activeItem.ancestorExpression ? "ancestorExpression" : (
                  "conditionUnresolved"
                ),
              )}
            </p>
          )}
          {activeItem.expression && (
            <p>
              <span>enableWhenExpression</span>{" "}
              {(
                isObject(activeExpression) &&
                typeof activeExpression.expression === "string"
              ) ?
                <code>{activeExpression.expression}</code>
              : t("noExpressionText")}
            </p>
          )}
        </div>
      )}
      <div className="anvil-outline-help">{t("flowHelp")}</div>
    </div>
  );
};

interface RowProps {
  ref: (el: HTMLDivElement | null) => void;
  role: "treeitem";
  tabIndex: number;
  style: { marginLeft: number };
  onClick: () => void;
}

const ItemRow = ({
  row,
  selected,
  ...props
}: RowProps & {
  row: Extract<FlowRow, { kind: "item" }>;
  selected: boolean;
}) => {
  const { t } = useUi();
  const { item } = row;
  const Icon = typeIcons[item.data.type] ?? FileText;
  const typeLabel =
    typeLabels[item.data.type] ?? textOf(item.data.type) ?? t("item");
  const title = textOf(item.data.text);
  const prefix = textOf(item.data.prefix);
  const linkId = textOf(item.data.linkId);
  const dependents = row.dependents.length;
  const label = [
    typeLabel,
    [prefix, title].filter(Boolean).join(" ") || undefined,
    linkId && `linkId ${linkId}`,
    row.cyclic && t("dependencyCycle"),
    row.expression && "enableWhenExpression",
    row.unresolved && t("unresolved"),
    !row.reachable && !row.cyclic && !row.unresolved && t("neverSpoken"),
    dependents > 0 && t("dependents", { count: dependents }),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div
      {...props}
      aria-label={label}
      aria-level={row.depth + 1}
      aria-selected={selected}
      data-uid={item.uid}
      className={cx(
        "anvil-flow-row",
        "anvil-flow-item",
        selected && "anvil-selected",
        !row.reachable && "anvil-flow-never",
      )}
    >
      <span className="anvil-row-icon">
        <Icon size={15} />
      </span>
      <span className="anvil-flow-text" title={title}>
        {prefix && <span className="anvil-row-prefix">{prefix} </span>}
        {title ?? <span className="anvil-muted">{typeLabel}</span>}
      </span>
      {row.cyclic && (
        <Badge
          asChild
          variant="destructiveLight"
          className="anvil-flow-diagnostic anvil-sev-error"
        >
          <span title={t("cycleDetail")}>{t("cycle")}</span>
        </Badge>
      )}
      {row.expression && (
        <Badge asChild variant="outline" className="anvil-flow-diagnostic">
          <span title={t("expressionHelp")}>{t("expression")}</span>
        </Badge>
      )}
      {row.unresolved && !row.expression && (
        <Badge asChild variant="outline" className="anvil-flow-diagnostic">
          <span
            title={t(
              row.ancestorExpression ? "ancestorExpression" : (
                "conditionUnresolved"
              ),
            )}
          >
            {t("unresolved")}
          </span>
        </Badge>
      )}
      {!row.reachable && !row.cyclic && !row.unresolved && (
        <span className="anvil-flow-note anvil-sev-warning">
          <EyeOff size={13} aria-hidden="true" />
          <span className="anvil-flow-note-text">{t("never")}</span>
        </span>
      )}
      {linkId && <code className="anvil-flow-link">{linkId}</code>}
    </div>
  );
};

const ConditionRow = ({
  condition,
  level,
  joiner,
  issues,
  notes,
  onSource,
  ...props
}: RowProps & {
  condition: FlowCondition;
  level: number;
  joiner: string;
  issues: ValidationIssue[];
  notes: string[];
  /** Selects the question the condition refers to; false when there is none. */
  onSource: () => boolean;
}) => {
  const { t } = useUi();
  const tone =
    severityOf(issues) ??
    (condition.status === "later" ? "warning" : undefined);
  const Icon = tone === "error" ? CircleAlert : TriangleAlert;
  const question = condition.question || t("noQuestion");
  const comparison = comparisonText(condition, t);
  const text = `${joiner} ${question} ${comparison}`;
  return (
    <div
      {...props}
      aria-label={[text, ...notes].join(", ")}
      aria-level={level}
      aria-selected={false}
      className={cx("anvil-flow-row", "anvil-flow-condition")}
    >
      <span className="anvil-flow-joiner">{joiner}</span>
      <span className="anvil-flow-text" title={`${question} ${comparison}`}>
        <code
          className={cx(
            "anvil-flow-source",
            condition.sourceUid && "anvil-flow-source-link",
          )}
          onClick={(event) => {
            if (onSource()) event.stopPropagation();
          }}
        >
          {question}
        </code>{" "}
        {comparison}
      </span>
      {notes.length > 0 && (
        <span
          className={cx("anvil-flow-note", tone && `anvil-sev-${tone}`)}
          title={notes.join("\n")}
        >
          {tone && <Icon size={13} aria-hidden="true" />}
          <span className="anvil-flow-note-text">{notes.join("; ")}</span>
        </span>
      )}
    </div>
  );
};
