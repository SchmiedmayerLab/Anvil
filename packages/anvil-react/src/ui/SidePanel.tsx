//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  parseQuestionnaireJson,
  serializeQuestionnaire,
  sortIssues,
  toQuestionnaire,
} from "@schmiedmayerlab/anvil-core";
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
import { useDocument, useEditor, useValidation } from "../store/context";
import { Button, cx, IconButton, IssueMessages } from "./controls";

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const JsonPanel = () => {
  const doc = useDocument();
  const { store, notify } = useEditor();
  const json = useMemo(
    () => serializeQuestionnaire(toQuestionnaire(doc)),
    [doc],
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const dirty = draft !== null && draft !== json;

  const apply = () => {
    if (draft === null) return;
    const result = parseQuestionnaireJson(draft);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const [questionnaire] = result.questionnaires;
    if (result.questionnaires.length !== 1 || !questionnaire) {
      setError("Paste a single Questionnaire here; use Import for Bundles.");
      return;
    }
    store.load(questionnaire);
    setDraft(null);
    setError(undefined);
    notify("success", "Applied JSON changes");
  };

  return (
    <div className="anvil-json-panel">
      <div className="anvil-panel-toolbar">
        {dirty ?
          <>
            <span className="anvil-muted">Edited</span>
            <Button size="sm" variant="primary" icon={Check} onClick={apply}>
              Apply
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setDraft(null);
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
      {error && (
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
        value={draft ?? json}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(undefined);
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
  panels,
  onTab,
  onClose,
}: {
  tab: string;
  /** The host's extra panels, after the built-in ones. */
  panels: readonly SidePanelDefinition[];
  onTab: (tab: string) => void;
  onClose?: () => void;
}) => {
  const { counts } = useValidation();
  const { store } = useEditor();
  const tabs: Array<{ id: string; label: string; badge?: number }> = [
    { id: "preview", label: "Preview" },
    { id: "json", label: "JSON" },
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
        {tab === "json" && <JsonPanel />}
        {tab === "issues" && <IssuesPanel />}
        {hostPanel?.render({ store })}
      </div>
    </aside>
  );
};
