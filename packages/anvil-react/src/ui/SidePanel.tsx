//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type EditorStore,
  isObject,
  sortIssues,
} from "@schmiedmayerlab/anvil-core";
import { Badge } from "@schmiedmayerlab/grove-design-system/components/Badge";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@schmiedmayerlab/grove-design-system/components/Tabs";
import { Textarea } from "@schmiedmayerlab/grove-design-system/components/Textarea";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import {
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Info,
  PanelRightClose,
  TriangleAlert,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { type PreviewResultRenderer, type SidePanelDefinition } from "../host";
import { Preview } from "../preview/Preview";
import { useEditor, useEditorState, useValidation } from "../store/context";
import { Button, IconButton, InputError } from "./controls";
import { FlowPanel } from "./FlowPanel";
import { useUi } from "./locale";

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

/** True when the text is a FHIR Bundle, which the JSON panel cannot load. */
const isBundleText = (text: string): boolean => {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) && value.resourceType === "Bundle";
  } catch {
    return false;
  }
};

const lineEnding = /\r\n?|\n/;

const textareaText = (source: string): string => source.replace(/\r\n?/g, "\n");

const sourceOffset = (source: string, offset: number): number => {
  // CRLF occupies two source characters but one textarea character.
  for (const { index } of source.matchAll(/\r\n/g)) {
    if (index >= offset) break;
    offset += 1;
  }
  return offset;
};

const positionsByLine = (lines: string[]): Map<string, number[]> => {
  const positions = new Map<string, number[]>();
  for (const [i, line] of lines.entries()) {
    const matches = positions.get(line);
    if (matches) matches.push(i);
    else positions.set(line, [i]);
  }
  return positions;
};

const joinPreservingBreaks = (
  parts: ReadonlyArray<{ text: string; retained: boolean }>,
): string => {
  const joined: string[] = [];
  let previousRetained = false;
  for (const { text, retained } of parts) {
    if (!text) continue;
    // Keep two adjacent breaks distinct, preferring a retained ending.
    if (text.startsWith("\n") && joined.at(-1)?.endsWith("\r"))
      joined.push(previousRetained && !retained ? "\r" : "\n");
    joined.push(text);
    previousRetained = retained;
  }
  return joined.join("");
};

const replaceLineEndings = (
  original: string,
  replacement: string,
  fallback: string,
): string => {
  if (!replacement.includes("\n")) return replacement;
  const originalParts = original.split(/(\r\n?|\n)/);
  const originalLines = originalParts.filter((_, i) => i % 2 === 0);
  originalLines.pop();
  const replacementLines = replacement.split("\n");
  const trailingText = replacementLines.pop() ?? "";
  const originalPositions = positionsByLine(originalLines);
  const replacementPositions = positionsByLine(replacementLines);
  const preserved = new Map<number, number>();
  const used = new Set<number>();
  const matchRun = (from: number, to: number, step: 1 | -1) => {
    while (
      originalLines[from] !== undefined &&
      originalLines[from] === replacementLines[to] &&
      !used.has(from) &&
      !preserved.has(to)
    ) {
      used.add(from);
      preserved.set(to, from);
      from += step;
      to += step;
    }
  };

  // Extend unchanged runs from unique lines before matching isolated duplicates.
  for (const [line, from] of originalPositions) {
    const to = replacementPositions.get(line);
    if (from.length !== 1 || to?.length !== 1) continue;
    const [fromIndex] = from;
    const [toIndex] = to;
    if (fromIndex === undefined || toIndex === undefined) continue;
    matchRun(fromIndex, toIndex, 1);
    matchRun(fromIndex - 1, toIndex - 1, -1);
  }

  // Identical runs can be ambiguous. Assign remaining matches in source order.
  for (const positions of originalPositions.values()) positions.reverse();
  const parts = replacementLines.map((line, i) => {
    let from = preserved.get(i);
    if (from === undefined) {
      const positions = originalPositions.get(line);
      do {
        from = positions?.pop();
      } while (from !== undefined && used.has(from));
    }
    const ending = from === undefined ? undefined : originalParts[2 * from + 1];
    return {
      text: line + (ending ?? fallback),
      retained: ending !== undefined,
    };
  });
  return joinPreservingBreaks(parts) + trailingText;
};

const restoreLineEndings = (
  source: string,
  before: string,
  after: string,
  caret: number,
): string => {
  if (before === after) return source;

  const sharedLength = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < sharedLength && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < sharedLength &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }

  // Use the caret to locate an edit that could fall on either side of repeated text.
  const editStart = caret - Math.max(0, after.length - before.length);
  const start = Math.min(prefix, Math.max(sharedLength - suffix, editStart));
  const keptSuffix = Math.min(suffix, sharedLength - start);
  const sourceStart = sourceOffset(source, start);
  const sourceEnd = sourceOffset(source, before.length - keptSuffix);
  const ending =
    lineEnding.exec(source.slice(sourceStart))?.[0] ??
    source
      .slice(0, sourceStart)
      .match(/\r\n?|\n/g)
      ?.at(-1) ??
    "\n";
  const replacement = replaceLineEndings(
    source.slice(sourceStart, sourceEnd),
    after.slice(start, after.length - keptSuffix),
    ending,
  );
  return joinPreservingBreaks([
    { text: source.slice(0, sourceStart), retained: true },
    { text: replacement, retained: false },
    { text: source.slice(sourceEnd), retained: true },
  ]);
};

const JsonPanel = () => {
  const errorId = useId();
  const { revision, session } = useEditorState((state) => state);
  const { store, notify } = useEditor();
  const json = store.text();
  const [pending, setPending] = useState<{
    store: EditorStore;
    revision: number;
    session: number;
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

  const source = draft?.text ?? json;
  const displayed = textareaText(source);
  const edit = (text: string) => {
    const baseText = draft?.baseText ?? json;
    setPending(
      text === baseText || text === json ?
        null
      : {
          store,
          revision: draft?.revision ?? revision,
          session,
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
      const reason = error instanceof Error ? error.message : String(error);
      setError(
        isBundleText(draft.text) ?
          "Paste a single Questionnaire here; use Import for Bundles."
        : reason,
      );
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
              {(json.length / 1024).toFixed(1)} KB. Edit the JSON to change the
              questionnaire.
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
      {draft && error && <InputError id={errorId} message={error} />}
      <Textarea
        className="min-h-75 flex-1 resize-none rounded-none border-0 p-3 font-mono text-xs leading-normal whitespace-pre focus-visible:ring-offset-0 focus-visible:ring-inset"
        spellCheck={false}
        aria-label="Questionnaire JSON"
        aria-invalid={draft && error ? true : undefined}
        aria-describedby={draft && error ? errorId : undefined}
        value={displayed}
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
          edit(raw);
        }}
        onChange={(event) => {
          const { value, selectionEnd } = event.currentTarget;
          edit(restoreLineEndings(source, displayed, value, selectionEnd));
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
              className={cn("anvil-issue", `anvil-sev-${issue.severity}`)}
              onClick={() => store.select(uid ?? null)}
            >
              <Icon size={14} />
              <span className="anvil-issue-body">
                <span>{issue.message}</span>
                <span className="anvil-issue-where">
                  <code>{where}</code> <span>{issue.code}</span>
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
  renderPreviewResult,
  onTab,
  onClose,
}: {
  tab: string;
  showJsonPanel: boolean;
  /** The host's extra panels, after the built-in ones. */
  panels: readonly SidePanelDefinition[];
  renderPreviewResult?: PreviewResultRenderer;
  onTab: (tab: string) => void;
  onClose?: () => void;
}) => {
  const { counts } = useValidation();
  const { store } = useEditor();
  const { t } = useUi();
  const tabs: Array<{ id: string; label: string; badge?: number }> = [
    { id: "preview", label: t("preview") },
    ...(showJsonPanel ? [{ id: "json", label: "JSON" }] : []),
    { id: "flow", label: t("flow") },
    { id: "issues", label: "Issues", badge: counts.error + counts.warning },
    ...panels.map((panel) => ({ id: panel.id, label: panel.label })),
  ];
  const hostPanel = panels.find((panel) => panel.id === tab);
  return (
    <aside className="anvil-side" aria-label="Side panel">
      <Tabs
        value={tab}
        onValueChange={onTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="anvil-tabs">
          <TabsList className="h-auto justify-start p-0">
            {tabs.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="gap-1.5">
                {t.label}
                {t.badge ?
                  <Badge
                    variant={
                      counts.error > 0 ? "destructiveLight" : "warningLight"
                    }
                    className="px-1.5"
                  >
                    {t.badge}
                  </Badge>
                : null}
              </TabsTrigger>
            ))}
          </TabsList>
          {onClose && (
            <IconButton
              icon={PanelRightClose}
              label="Close panel"
              className="ml-auto"
              onClick={onClose}
            />
          )}
        </div>
        <TabsContent value={tab} className="anvil-tab-body mt-0">
          {tab === "preview" && <Preview renderResult={renderPreviewResult} />}
          {showJsonPanel && tab === "json" && <JsonPanel />}
          {tab === "flow" && <FlowPanel />}
          {tab === "issues" && <IssuesPanel />}
          {hostPanel?.render({ store })}
        </TabsContent>
      </Tabs>
    </aside>
  );
};
