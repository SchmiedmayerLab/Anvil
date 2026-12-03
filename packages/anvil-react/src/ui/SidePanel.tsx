//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type EditorStore, sortIssues } from "@schmiedmayerlab/anvil-core";
import {
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Info,
  PanelRightClose,
  TriangleAlert,
} from "lucide-react";
import { useMemo, useState } from "react";
import { type SidePanelDefinition } from "../host";
import { Preview } from "../preview/Preview";
import { useEditor, useEditorState, useValidation } from "../store/context";
import { Button, cx, IconButton, IssueMessages } from "./controls";

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const usesCrlf = (text: string): boolean =>
  text.includes("\r\n") && !/(?<!\r)\n/.test(text);

const JsonPanel = () => {
  const { revision, session } = useEditorState((state) => state);
  const { store, notify } = useEditor();
  const json = store.text();
  const [pending, setPending] = useState<{
    store: EditorStore;
    revision: number;
    session: number;
    crlf: boolean;
    baseText: string;
    text: string;
  } | null>(null);
  const [error, setError] = useState<string>();
  const draft =
    pending?.store === store && pending.session === session ? pending : null;
  if (pending && (!draft || draft.text === json)) {
    setPending(null);
    setError(undefined);
  }

  const crlf = draft?.crlf ?? usesCrlf(json);
  const edit = (text: string, lineStyle = crlf) => {
    const baseText = draft?.baseText ?? json;
    setPending(
      text === baseText || text === json ?
        null
      : {
          store,
          revision: draft?.revision ?? revision,
          session,
          crlf: lineStyle,
          baseText,
          text,
        },
    );
    setError(undefined);
  };

  const apply = () => {
    if (draft === null) return;
    if (
      store.getState().revision !== draft.revision ||
      store.getState().session !== draft.session
    ) {
      setError(
        "The questionnaire changed while you were editing JSON. Discard this draft before applying new changes.",
      );
      return;
    }
    try {
      store.load(draft.text, { label: "Applied JSON changes" });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      return;
    }
    setPending(null);
    setError(undefined);
    notify("success", "Applied JSON changes");
  };

  return (
    <div className="anvil-json-panel">
      <div className="anvil-panel-toolbar">
        {draft ?
          <>
            <span className="anvil-muted">Edited</span>
            <Button size="sm" variant="primary" icon={Check} onClick={apply}>
              Apply
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setPending(null);
                setError(undefined);
              }}
            >
              Discard
            </Button>
          </>
        : <>
            <span className="anvil-muted">
              {(json.length / 1024).toFixed(1)} KB · edit to change
            </span>
            <Button
              size="sm"
              icon={Copy}
              onClick={async () => {
                const ok = await copyText(json);
                notify(
                  ok ? "success" : "error",
                  ok ? "Copied JSON" : "Could not copy to the clipboard",
                );
              }}
            >
              Copy
            </Button>
          </>
        }
      </div>
      {draft && error && (
        <IssueMessages
          issues={[
            { severity: "error", code: "json", message: error, path: "" },
          ]}
        />
      )}
      <textarea
        className="anvil-json-editor"
        spellCheck={false}
        aria-label="Questionnaire JSON"
        value={draft?.text ?? json}
        onPaste={(event) => {
          const input = event.currentTarget;
          if (
            input.selectionStart !== 0 ||
            input.selectionEnd !== input.value.length
          )
            return;
          const raw = event.clipboardData.getData("text/plain");
          if (!raw) return;
          event.preventDefault();
          edit(raw, usesCrlf(raw));
        }}
        onChange={(event) => {
          // Browsers normalize textarea newlines. Preserve a uniform CRLF source on edit.
          const raw = event.target.value;
          edit(crlf ? raw.replaceAll("\n", "\r\n") : raw);
        }}
      />
    </div>
  );
};

const ICONS = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
} as const;

const IssuesPanel = () => {
  const { issues, uidOf } = useValidation();
  const { store } = useEditor();
  const sorted = useMemo(() => sortIssues(issues), [issues]);
  if (sorted.length === 0) {
    return (
      <div className="anvil-all-good">
        <CircleCheck size={28} />
        <p>No problems found.</p>
      </div>
    );
  }
  return (
    <ul className="anvil-issues">
      {sorted.map((issue, i) => {
        const Icon = ICONS[issue.severity];
        const uid = uidOf.get(issue);
        const where = uid ? (issue.linkId ?? issue.path) : "Questionnaire";
        return (
          <li key={i}>
            <button
              type="button"
              className={cx("anvil-issue", `anvil-sev-${issue.severity}`)}
              onClick={() => store.select(uid ?? null)}
            >
              <Icon size={14} />
              <span className="anvil-issue-body">
                <span>{issue.message}</span>
                <span className="anvil-issue-where">
                  <code>{where}</code> · {issue.code}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

export const SidePanel = ({
  tab,
  showJsonPanel,
  panels,
  onTab,
  onClose,
}: {
  tab: string;
  showJsonPanel: boolean;
  /** The host's extra panels, after the built-in ones. */
  panels: readonly SidePanelDefinition[];
  onTab: (tab: string) => void;
  onClose?: () => void;
}) => {
  const { counts } = useValidation();
  const { store } = useEditor();
  const tabs: Array<{ id: string; label: string; badge?: number }> = [
    { id: "preview", label: "Preview" },
    ...(showJsonPanel ? [{ id: "json", label: "JSON" }] : []),
    { id: "issues", label: "Issues", badge: counts.error + counts.warning },
    ...panels.map((panel) => ({ id: panel.id, label: panel.label })),
  ];
  const hostPanel = panels.find((panel) => panel.id === tab);
  return (
    <aside className="anvil-side" aria-label="Side panel">
      <div className="anvil-tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={cx("anvil-tab", tab === t.id && "anvil-tab-active")}
            onClick={() => onTab(t.id)}
          >
            {t.label}
            {t.badge ?
              <span
                className={cx(
                  "anvil-badge",
                  counts.error > 0 ? "anvil-sev-error" : "anvil-sev-warning",
                )}
              >
                {t.badge}
              </span>
            : null}
          </button>
        ))}
        {onClose && (
          <IconButton
            icon={PanelRightClose}
            label="Close panel"
            className="anvil-tabs-close"
            onClick={onClose}
          />
        )}
      </div>
      <div className="anvil-tab-body" role="tabpanel">
        {tab === "preview" && <Preview />}
        {showJsonPanel && tab === "json" && <JsonPanel />}
        {tab === "issues" && <IssuesPanel />}
        {hostPanel?.render({ store })}
      </div>
    </aside>
  );
};
