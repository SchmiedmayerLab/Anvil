//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  enableExpression,
  type FlowRow,
  isObject,
  issueIsAt,
  layoutFlow,
} from "@schmiedmayerlab/anvil-core";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { previewLocale } from "../preview/language";
import {
  useDocument,
  useEditor,
  useSelection,
  useValidationState,
} from "../store/context";
import {
  flowGeometry,
  flowRowViews,
  keyOf,
  ownerOf,
  summaryOf,
} from "./FlowRows";
import { useUi } from "./locale";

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

  const geometry = useMemo(() => flowGeometry(flow), [flow]);
  const { rows } = flow;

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
    if (event.defaultPrevented) return;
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
  const views = flowRowViews({
    flow,
    geometry,
    t,
    locale,
    reader: { source: previewLocale(doc.root.language) },
    document: doc,
    selection,
    issuesOf,
    coreIssues,
  });
  const activeItem = selection && itemRows.get(selection);
  const activeExpression =
    activeItem && enableExpression(activeItem.item.data)?.valueExpression;
  return (
    <div className="anvil-flow" lang={locale}>
      <div className="anvil-flow-summary" id={summaryId}>
        {summary.join(" ")}
      </div>
      <div className="anvil-flow-graph">
        <div
          ref={treeRef}
          className="anvil-flow-rows"
          role="tree"
          aria-label={t("flowTree")}
          aria-describedby={summaryId}
          onKeyDown={onKeyDown}
        >
          {views.map(({ row, key, label, className, style, content }) => (
            <div
              key={key}
              ref={(el) => {
                if (el) rowElementsRef.current.set(key, el);
                else rowElementsRef.current.delete(key);
              }}
              role="treeitem"
              tabIndex={key === activeKey ? 0 : -1}
              aria-label={label}
              aria-level={row.depth + 1}
              aria-selected={row.kind === "item" && row.item.uid === selection}
              data-uid={row.kind === "item" ? row.item.uid : undefined}
              className={className}
              style={style}
              onClick={(event) => {
                const onQuestion =
                  event.target instanceof Element &&
                  event.target.closest(".anvil-flow-source-link");
                if (!onQuestion || !goToSource(row)) activate(row);
              }}
            >
              {content}
            </div>
          ))}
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
