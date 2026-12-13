//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  Braces,
  ClipboardPaste,
  Copy,
  Download,
  FilePlus,
  FileUp,
  Play,
  Redo2,
  Undo2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { defined } from "../assert";
import { describeChange, focusOfChange } from "../document/diff";
import {
  parseQuestionnaireJson,
  serializeQuestionnaire,
  suggestFileName,
} from "../document/io";
import {
  type EditorDocument,
  createEmptyQuestionnaire,
  toQuestionnaire,
} from "../document/model";
import type { Questionnaire } from "../fhir/types";
import { corePlugin } from "../plugins/core";
import { createRegistry, type PluginRegistry } from "../plugins/registry";
import { standardExtensionsPlugin } from "../plugins/standard";
import type { AnvilPlugin } from "../plugins/types";
import {
  EditorProvider,
  useEditor,
  useEditorState,
  useValidation,
  type ConfirmOptions,
  type Notice,
  type NoticeOptions,
} from "../store/context";
import {
  createEditorStore,
  type EditorStore,
  type HistoryStep,
} from "../store/store";
import { Button, cx, IconButton } from "./controls";
import { PaneBoundary } from "./ErrorBoundary";
import { FlashContext, type Flash } from "./flash";
import { Inspector } from "./Inspector";
import { Outline } from "./Outline";
import { copyText, SidePanel, type SidePanelTab } from "./SidePanel";

/** The plugins every editor gets unless `includeDefaultPlugins` is false. */
export const defaultPlugins: readonly AnvilPlugin[] = [
  corePlugin,
  standardExtensionsPlugin,
];

export interface AnvilEditorProps {
  /** Extra plugins, applied after the default ones (so they can override them). */
  plugins?: readonly AnvilPlugin[];
  /** Include `corePlugin` and `standardExtensionsPlugin`. Default true. */
  includeDefaultPlugins?: boolean;
  /** What to open with when nothing was saved under `persistKey`. Default: an empty questionnaire. */
  initialQuestionnaire?: Questionnaire;
  /** Use an existing store (e.g. to drive the editor from outside). */
  store?: EditorStore;
  /** Save the document in localStorage under this key and restore it on load. */
  persistKey?: string;
  /** Called with the current questionnaire after every change. */
  onChange?: (questionnaire: Questionnaire) => void;
  /** Shown at the left of the toolbar (logo, app name). */
  brand?: ReactNode;
  /** Extra toolbar buttons. */
  toolbarActions?: ReactNode;
  className?: string;
}

const readPersisted = (key: string | undefined): Questionnaire | undefined => {
  if (!key) return undefined;
  try {
    const text = window.localStorage.getItem(key);
    if (!text) return undefined;
    const result = parseQuestionnaireJson(text);
    return result.ok ? result.questionnaires[0] : undefined;
  } catch {
    return undefined;
  }
};

const writePersisted = (key: string, q: Questionnaire) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(q));
  } catch {
    // Storage full or blocked: the editor works without it.
  }
};

const isTextEntry = (el: Element | null): boolean => {
  if (!el) return false;
  if (
    el instanceof HTMLTextAreaElement ||
    (el as HTMLElement).isContentEditable
  )
    return true;
  if (el instanceof HTMLInputElement)
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "reset",
      "range",
      "color",
      "file",
      "image",
    ].includes(el.type);
  return false;
};

const downloadFile = (name: string, text: string) => {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/fhir+json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const NO_PLUGINS: readonly AnvilPlugin[] = [];

/** How long a notice stays: errors longest, notices with an action long enough to use it. */
const noticeDuration = (kind: Notice["kind"], options: NoticeOptions) => {
  if (kind === "error") return 8000;
  return options.action ? 5000 : 3500;
};

/** The editor: toolbar, outline, inspector, and preview / JSON / issues panel. */
export const AnvilEditor = ({
  plugins = NO_PLUGINS,
  includeDefaultPlugins = true,
  initialQuestionnaire,
  store: externalStore,
  persistKey,
  onChange,
  brand,
  toolbarActions,
  className,
}: AnvilEditorProps) => {
  const [store] = useState(
    () =>
      externalStore ??
      createEditorStore(
        readPersisted(persistKey) ??
          initialQuestionnaire ??
          createEmptyQuestionnaire(),
      ),
  );
  const registry = useMemo(
    () =>
      createRegistry(
        includeDefaultPlugins ? [...defaultPlugins, ...plugins] : plugins,
      ),
    [plugins, includeDefaultPlugins],
  );
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextNoticeRef = useRef(1);
  const notify = useCallback(
    (kind: Notice["kind"], message: string, options: NoticeOptions = {}) => {
      const id = nextNoticeRef.current++;
      setNotices((n) => [
        ...n.filter((x) => !options.key || x.key !== options.key).slice(-3),
        { ...options, id, kind, message },
      ]);
      setTimeout(
        () => setNotices((n) => n.filter((x) => x.id !== id)),
        noticeDuration(kind, options),
      );
    },
    [],
  );
  // One confirmation at a time; a new one answers an open one with "no".
  const [confirmation, setConfirmation] = useState<ConfirmOptions | null>(null);
  const pendingConfirmRef = useRef<((ok: boolean) => void) | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        pendingConfirmRef.current?.(false);
        pendingConfirmRef.current = resolve;
        setConfirmation(options);
      }),
    [],
  );
  const settleConfirm = (ok: boolean) => {
    pendingConfirmRef.current?.(ok);
    pendingConfirmRef.current = null;
    setConfirmation(null);
  };
  const context = useMemo(
    () => ({ store, registry, notify, confirm }),
    [store, registry, notify, confirm],
  );

  // After an undo or redo: select what changed, highlight it, and say what it was.
  const [flash, setFlash] = useState<Flash | null>(null);
  useEffect(() => {
    let last = store.getState().lastHistoryMove?.id;
    return store.subscribe(() => {
      const move = store.getState().lastHistoryMove;
      if (!move || move.id === last) return;
      last = move.id;
      const focus = focusOfChange(
        move.from,
        move.to,
        store.getState().selection,
      );
      if (
        focus.select !== undefined &&
        focus.select !== store.getState().selection
      )
        store.select(focus.select);
      setFlash({
        id: move.id,
        uid: focus.select,
        elements: focus.elements,
        extensionUrls: focus.extensionUrls,
        paths: focus.paths,
        rows: focus.rows,
      });
      const n = move.steps.length;
      const [first] = move.steps;
      const what =
        n === 1 && first ? describeStep(first, registry) : `${n} changes`;
      const undo = move.kind === "undo";
      notify("info", `${undo ? "Undid" : "Redid"}: ${what}`, {
        key: "history",
        action: {
          label: undo ? "Redo" : "Undo",
          run: () => (undo ? store.redo(n) : store.undo(n)),
        },
      });
    });
  }, [store, registry, notify]);

  // Persist and report changes.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = store.getState().document;
    const unsubscribe = store.subscribe(() => {
      const doc = store.getState().document;
      if (doc === last) return;
      last = doc;
      onChangeRef.current?.(toQuestionnaire(doc));
      if (persistKey) {
        clearTimeout(timer);
        timer = setTimeout(
          () => writePersisted(persistKey, toQuestionnaire(doc)),
          400,
        );
      }
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [store, persistKey]);

  return (
    <EditorProvider value={context}>
      <FlashContext value={flash}>
        <EditorLayout
          brand={brand}
          toolbarActions={toolbarActions}
          className={className}
          persistKey={persistKey}
        />
      </FlashContext>
      <div className="anvil-notices" role="status" aria-live="polite">
        {notices.map((n) => {
          const { action } = n;
          const dismiss = () =>
            setNotices((list) => list.filter((x) => x.id !== n.id));
          return (
            <div
              key={n.id}
              className={cx("anvil-notice", `anvil-notice-${n.kind}`)}
            >
              <span>{n.message}</span>
              {action && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    action.run();
                    dismiss();
                  }}
                >
                  {action.label}
                </Button>
              )}
              <IconButton icon={X} label="Dismiss" onClick={dismiss} />
            </div>
          );
        })}
      </div>
      {confirmation && (
        <ConfirmDialog options={confirmation} onSettle={settleConfirm} />
      )}
    </EditorProvider>
  );
};

interface SideState {
  open: boolean;
  tab: SidePanelTab;
}

const SIDE_TABS: readonly SidePanelTab[] = ["preview", "json", "issues"];

const readSide = (key: string | undefined): SideState => {
  try {
    const saved =
      key ?
        (JSON.parse(
          window.localStorage.getItem(key) ?? "null",
        ) as Partial<SideState> | null)
      : null;
    if (
      saved &&
      typeof saved.open === "boolean" &&
      saved.tab !== undefined &&
      SIDE_TABS.includes(saved.tab)
    )
      return saved as SideState;
  } catch {
    // Unreadable or blocked storage: use the default.
  }
  // Closed at first: the preview, JSON and issues open on demand.
  return { open: false, tab: "preview" };
};

const EditorLayout = ({
  brand,
  toolbarActions,
  className,
  persistKey,
}: Pick<
  AnvilEditorProps,
  "brand" | "toolbarActions" | "className" | "persistKey"
>) => {
  const { store, notify } = useEditor();
  const sideKey = persistKey ? `${persistKey}:panel` : undefined;
  const [side, setSide] = useState<SideState>(() => readSide(sideKey));
  useEffect(() => {
    if (!sideKey) return;
    try {
      window.localStorage.setItem(sideKey, JSON.stringify(side));
    } catch {
      // The panel state is a convenience; it is fine not to remember it.
    }
  }, [side, sideKey]);
  /** Show `tab`, or close the panel when that tab is already showing. */
  const toggleSide = (tab: SidePanelTab) =>
    setSide((s) =>
      s.open && s.tab === tab ? { ...s, open: false } : { open: true, tab },
    );
  const [pasteOpen, setPasteOpen] = useState(false);
  const [choices, setChoices] = useState<Questionnaire[] | null>(null);
  const [dropping, setDropping] = useState(false);

  const importText = useCallback(
    (text: string, source: string): string | undefined => {
      const result = parseQuestionnaireJson(text);
      if (!result.ok) {
        notify("error", `Could not import ${source}: ${result.error}`);
        return result.error;
      }
      if (result.questionnaires.length > 1) {
        setChoices(result.questionnaires);
        return undefined;
      }
      store.load(
        defined(result.questionnaires[0], "the imported questionnaire"),
        `Imported ${source}`,
      );
      notify("success", `Imported ${source}`);
      return undefined;
    },
    [store, notify],
  );

  const importFile = useCallback(
    async (file: File) => {
      importText(await file.text(), file.name);
    },
    [importText],
  );

  // Undo / redo shortcuts for the document. They apply when focus is in the editor (or
  // nowhere), but not in a text field, which keeps the browser's own undo for its text.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const inEditor =
        !target ||
        target === document.body ||
        target === document.documentElement ||
        !!rootRef.current?.contains(target);
      if (!inEditor || isTextEntry(target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) store.undo();
      else if ((key === "z" && event.shiftKey) || key === "y") store.redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return (
    <div
      ref={rootRef}
      className={cx("anvil-editor", className)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDropping(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropping(false);
        const file = event.dataTransfer.files[0];
        if (file) void importFile(file);
      }}
    >
      <Toolbar
        brand={brand}
        actions={toolbarActions}
        onPaste={() => setPasteOpen(true)}
        onImportFile={importFile}
        side={side}
        onToggleSide={toggleSide}
      />
      <div className={cx("anvil-main", !side.open && "anvil-side-closed")}>
        <PaneBoundary name="The outline">
          <Outline />
        </PaneBoundary>
        <PaneBoundary name="The inspector">
          <Inspector />
        </PaneBoundary>
        {side.open && (
          <PaneBoundary name="This panel">
            <SidePanel
              tab={side.tab}
              onTab={(tab) => setSide({ open: true, tab })}
              onClose={() => setSide((s) => ({ ...s, open: false }))}
            />
          </PaneBoundary>
        )}
      </div>
      {dropping && (
        <div className="anvil-drop-overlay">
          Drop a Questionnaire JSON file to open it
        </div>
      )}
      {pasteOpen && (
        <PasteDialog
          onClose={() => setPasteOpen(false)}
          onImport={(text) => importText(text, "pasted JSON")}
        />
      )}
      {choices && (
        <ChooseDialog
          questionnaires={choices}
          onClose={() => setChoices(null)}
          onChoose={(q) => {
            store.load(
              q,
              `Imported ${q.title ?? q.name ?? q.id ?? "a questionnaire"} from a Bundle`,
            );
            setChoices(null);
            notify(
              "success",
              `Imported ${q.title ?? q.name ?? q.id ?? "questionnaire"} from the Bundle`,
            );
          }}
        />
      )}
    </div>
  );
};

const Toolbar = ({
  brand,
  actions,
  onPaste,
  onImportFile,
  side,
  onToggleSide,
}: {
  brand: ReactNode;
  actions: ReactNode;
  onPaste: () => void;
  onImportFile: (file: File) => void;
  side: SideState;
  onToggleSide: (tab: SidePanelTab) => void;
}) => {
  const { store, notify } = useEditor();
  const canUndo = useEditorState((s) => s.canUndo);
  const canRedo = useEditorState((s) => s.canRedo);
  const title = useEditorState(
    (s) => s.document.data.title ?? s.document.data.name,
  );
  const { counts } = useValidation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const exportJson = () =>
    serializeQuestionnaire(toQuestionnaire(store.getState().document));
  const confirmIfInvalid = (verb: string) =>
    counts.error === 0 ||
    window.confirm(
      `This questionnaire has ${counts.error} validation error${counts.error === 1 ? "" : "s"}. ${verb} anyway?`,
    );

  return (
    <header className="anvil-toolbar">
      <div className="anvil-toolbar-group">
        {brand ?
          <div className="anvil-brand">{brand}</div>
        : null}
        <span className="anvil-doc-title" title={title}>
          {title === undefined || title === "" ? "Untitled" : title}
        </span>
      </div>
      <div className="anvil-toolbar-group">
        <Button
          size="sm"
          variant="ghost"
          icon={FilePlus}
          onClick={() => {
            if (
              store.getState().document.items.length > 0 &&
              !window.confirm(
                "Start a new questionnaire? (Undo brings the current one back.)",
              )
            )
              return;
            store.load(
              createEmptyQuestionnaire(),
              "Started a new questionnaire",
            );
          }}
        >
          New
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={FileUp}
          onClick={() => fileInputRef.current?.click()}
        >
          Open
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json,application/fhir+json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onImportFile(file);
            event.target.value = "";
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          icon={ClipboardPaste}
          onClick={onPaste}
        >
          Paste
        </Button>
        <span className="anvil-toolbar-sep" />
        <Button
          size="sm"
          variant="ghost"
          icon={Download}
          onClick={() => {
            if (!confirmIfInvalid("Download")) return;
            downloadFile(
              suggestFileName(toQuestionnaire(store.getState().document)),
              exportJson(),
            );
          }}
        >
          Download
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={Copy}
          onClick={async () => {
            const ok = await copyText(exportJson());
            notify(
              ok ? "success" : "error",
              ok ?
                "Copied the questionnaire JSON"
              : "Could not copy to the clipboard",
            );
          }}
        >
          Copy JSON
        </Button>
        <span className="anvil-toolbar-sep" />
        <HistoryButton kind="undo" enabled={canUndo} />
        <HistoryButton kind="redo" enabled={canRedo} />
        {actions}
      </div>
      <div className="anvil-toolbar-group anvil-toolbar-end">
        <PanelToggle
          tab="preview"
          icon={Play}
          label="Preview"
          hint="Try the questionnaire as a respondent would"
          side={side}
          onToggle={onToggleSide}
        />
        <PanelToggle
          tab="json"
          icon={Braces}
          label="JSON"
          hint="Show the questionnaire's FHIR JSON"
          side={side}
          onToggle={onToggleSide}
        />
        <button
          type="button"
          className={cx("anvil-status", statusClass(counts))}
          aria-pressed={side.open && side.tab === "issues"}
          title={
            side.open && side.tab === "issues" ?
              "Hide the issues"
            : "Show the issues"
          }
          onClick={() => onToggleSide("issues")}
        >
          {counts.error === 0 && counts.warning === 0 ?
            "Valid"
          : [
              counts.error &&
                `${counts.error} error${counts.error === 1 ? "" : "s"}`,
              counts.warning &&
                `${counts.warning} warning${counts.warning === 1 ? "" : "s"}`,
            ]
              .filter(Boolean)
              .join(" · ")
          }
        </button>
      </div>
    </header>
  );
};

/** The status button's colour: the most severe kind of issue, or ok. */
const statusClass = (counts: { error: number; warning: number }) => {
  if (counts.error > 0) return "anvil-sev-error";
  if (counts.warning > 0) return "anvil-sev-warning";
  return "anvil-sev-ok";
};

/** Toolbar button that opens the side panel on one tab, or closes it when that tab is showing. */
const PanelToggle = ({
  tab,
  icon,
  label,
  hint,
  side,
  onToggle,
}: {
  tab: SidePanelTab;
  icon: ComponentType<{ size?: number }>;
  label: string;
  hint: string;
  side: SideState;
  onToggle: (tab: SidePanelTab) => void;
}) => {
  const showing = side.open && side.tab === tab;
  return (
    <Button
      size="sm"
      variant={showing ? "default" : "ghost"}
      icon={icon}
      aria-pressed={showing}
      title={showing ? "Close the panel" : hint}
      onClick={() => onToggle(tab)}
    >
      {label}
    </Button>
  );
};

// Descriptions of history steps, by the document after the step. The open history list
// re-renders on every edit, and describing a step means diffing two documents.
const stepDescriptions = new WeakMap<
  EditorDocument,
  { before: EditorDocument; registry: PluginRegistry; text: string }
>();

/** How a history step reads: its label, else a description of what it changed. */
const describeStep = (step: HistoryStep, registry: PluginRegistry): string => {
  if (step.label) return step.label;
  const cached = stepDescriptions.get(step.after);
  if (cached?.before === step.before && cached.registry === registry)
    return cached.text;
  const text = describeChange(step.before, step.after, {
    extensionLabel: (url) => registry.extensions.get(url)?.label,
  });
  stepDescriptions.set(step.after, { before: step.before, registry, text });
  return text;
};

const HISTORY_SHOWN = 15;

/** Undo or redo button; hovering or focusing it lists the steps, and clicking one goes back (or forward) to it. */
const HistoryButton = ({
  kind,
  enabled,
}: {
  kind: "undo" | "redo";
  enabled: boolean;
}) => {
  const { store, registry } = useEditor();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Re-render while open so the list follows the history.
  useEditorState((s) => s.document);
  const entries = () => [
    ...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
  // Set by ↓ on the button: focus the first step once the list has rendered.
  const focusFirstRef = useRef(false);
  useEffect(() => {
    if (!focusFirstRef.current) return;
    const first = entries()[0];
    if (first) {
      focusFirstRef.current = false;
      first.focus();
    }
  });
  /** Keyboard use of the list, like a menu: ↓ from the button opens it, arrows move, Escape closes. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = entries();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      setOpen(false);
      ref.current?.querySelector<HTMLElement>("button")?.focus();
    } else if (event.key === "ArrowDown" && i < 0) {
      focusFirstRef.current = true;
      setOpen(true);
    } else if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      i >= 0
    ) {
      list[
        (i + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length
      ]?.focus();
    } else if (event.key === "Home" && i >= 0) list[0]?.focus();
    else if (event.key === "End" && i >= 0) list.at(-1)?.focus();
    else return;
    event.preventDefault();
  };
  const undo = kind === "undo";
  const steps = open && enabled ? store.getHistory()[kind] : [];
  const shortcut = undo ? "⌘Z" : "⇧⌘Z";
  return (
    <div
      ref={ref}
      className="anvil-history"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        aria-label={`${undo ? "Undo" : "Redo"} (${shortcut})`}
        aria-haspopup="menu"
        aria-expanded={open && enabled}
        className="anvil-btn anvil-icon-btn anvil-btn-ghost"
        disabled={!enabled}
        onClick={() => (undo ? store.undo() : store.redo())}
      >
        {undo ?
          <Undo2 size={15} />
        : <Redo2 size={15} />}
      </button>
      {steps.length > 0 && (
        <div className="anvil-history-menu">
          <div
            className="anvil-history-panel"
            role="menu"
            aria-label={undo ? "Undo history" : "Redo history"}
          >
            <div className="anvil-history-title">
              <span>{undo ? "Undo" : "Redo"}</span>
              <kbd>{shortcut}</kbd>
            </div>
            <ol>
              {steps.slice(0, HISTORY_SHOWN).map((step, i) => {
                const label = describeStep(step, registry);
                return (
                  <li key={i}>
                    <button
                      type="button"
                      role="menuitem"
                      title={label}
                      onClick={() => {
                        if (undo) store.undo(i + 1);
                        else store.redo(i + 1);
                        setOpen(false);
                      }}
                    >
                      {label}
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="anvil-history-hint">
              {steps.length > HISTORY_SHOWN ?
                `${steps.length - HISTORY_SHOWN} older not shown · `
              : ""}
              Click a step to {undo ? "undo" : "redo"} it and everything above
              it
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const Dialog = ({
  title,
  onClose,
  children,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    // Some environments, such as jsdom, do not implement showModal.
    if (dialog && !dialog.open && "showModal" in dialog) dialog.showModal();
    // showModal focuses the first button (Close); prefer the one marked for it.
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className={cx("anvil-dialog", className)}
      onClose={onClose}
      onCancel={onClose}
      aria-label={title}
    >
      <div className="anvil-dialog-header">
        <h2>{title}</h2>
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
};

const ConfirmDialog = ({
  options,
  onSettle,
}: {
  options: ConfirmOptions;
  onSettle: (ok: boolean) => void;
}) => (
  <Dialog
    title={options.title}
    onClose={() => onSettle(false)}
    className="anvil-dialog-narrow"
  >
    {options.message && (
      <p className="anvil-confirm-message">{options.message}</p>
    )}
    <div className="anvil-dialog-actions">
      <Button onClick={() => onSettle(false)}>Cancel</Button>
      <Button
        variant="primary"
        className={options.danger ? "anvil-btn-destructive" : undefined}
        data-autofocus
        onClick={() => onSettle(true)}
      >
        {options.confirmLabel ?? "OK"}
      </Button>
    </div>
  </Dialog>
);

const PasteDialog = ({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (text: string) => string | undefined;
}) => {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  return (
    <Dialog title="Paste Questionnaire JSON" onClose={onClose}>
      <p className="anvil-field-hint">
        Paste a FHIR R4 Questionnaire, or a Bundle that contains Questionnaires.
      </p>
      <textarea
        className="anvil-input anvil-mono anvil-paste"
        autoFocus
        rows={16}
        value={text}
        spellCheck={false}
        aria-label="Questionnaire JSON"
        onChange={(event) => {
          setText(event.target.value);
          setError(undefined);
        }}
      />
      {error && <p className="anvil-sev-error anvil-dialog-error">{error}</p>}
      <div className="anvil-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!text.trim()}
          onClick={() => {
            const problem = onImport(text);
            if (problem) setError(problem);
            else onClose();
          }}
        >
          Import
        </Button>
      </div>
    </Dialog>
  );
};

const ChooseDialog = ({
  questionnaires,
  onChoose,
  onClose,
}: {
  questionnaires: Questionnaire[];
  onChoose: (q: Questionnaire) => void;
  onClose: () => void;
}) => (
  <Dialog title="Choose a Questionnaire" onClose={onClose}>
    <p className="anvil-field-hint">
      The Bundle contains {questionnaires.length} Questionnaires.
    </p>
    <ul className="anvil-choice-list">
      {questionnaires.map((q, i) => (
        <li key={i}>
          <button
            type="button"
            className="anvil-choice"
            onClick={() => onChoose(q)}
          >
            <strong>{q.title ?? q.name ?? `Questionnaire ${i + 1}`}</strong>
            <span className="anvil-muted">
              {[q.url, q.version, `${q.item?.length ?? 0} items`]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  </Dialog>
);
