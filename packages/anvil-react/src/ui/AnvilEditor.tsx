//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createRegistry,
  describeChange,
  type EditorDocument,
  type EditorStore,
  focusOfChange,
  fromQuestionnaire,
  isObject,
  type HistoryStep,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { Badge } from "@schmiedmayerlab/grove-design-system/components/Badge";
import { Button as GroveButton } from "@schmiedmayerlab/grove-design-system/components/Button";
import {
  Dialog as GroveDialog,
  DialogCloseX,
  DialogContentElement,
  DialogDescription,
  DialogFooter,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@schmiedmayerlab/grove-design-system/components/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@schmiedmayerlab/grove-design-system/components/DropdownMenu";
import {
  Toaster,
  toast,
} from "@schmiedmayerlab/grove-design-system/components/Toaster";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import {
  Braces,
  ChevronDown,
  GitCompare,
  Languages,
  ListTree,
  PanelRight,
  Play,
  Redo2,
  Undo2,
  Workflow,
} from "lucide-react";
import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from "react";
import {
  type ExternalIssues,
  type PreviewResultRenderer,
  type SidePanelDefinition,
} from "../host";
import { corePlugin } from "../plugins/core";
import { standardExtensionsPlugin } from "../plugins/standard";
import { type Plugin, type Registry } from "../plugins/types";
import {
  EditorProvider,
  useEditor,
  useEditorState,
  useValidation,
  type ConfirmOptions,
  type NoticeKind,
  type NoticeOptions,
} from "../store/context";
import { Button } from "./controls";
import {
  EditorRootContext,
  EditorSessionContext,
  isAvailable,
  PortalContext,
  useCloseWhenHidden,
  useIsAvailable,
  usePortal,
} from "./editorRoot";
import { PaneBoundary } from "./ErrorBoundary";
import { FlashContext, type Flash } from "./flash";
import { Inspector } from "./Inspector";
import { UiLocaleContext, uiText, useUi } from "./locale";
import { Outline } from "./Outline";
import { SidePanel } from "./SidePanel";
import { Changes, Translations } from "./Translations";

/** The saved version as a document, or `undefined` when the text is not a Questionnaire. */
const readBaseline = (text: string | undefined): EditorDocument | undefined => {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) && value.resourceType === "Questionnaire" ?
        fromQuestionnaire(value as Questionnaire)
      : undefined;
  } catch {
    return undefined;
  }
};

/** The plugins every editor starts from: the FHIR elements and the common FHIR and SDC extensions. */
export const defaultPlugins: readonly Plugin[] = [
  corePlugin,
  standardExtensionsPlugin,
];

export interface AnvilEditorProps {
  /** The store that holds the questionnaire. The host creates and owns it. */
  store: EditorStore;
  /** Every plugin of the editor, in order. Default: `defaultPlugins`. */
  plugins?: readonly Plugin[];
  /** Called with the current questionnaire after every change of the document. */
  onChange?: (questionnaire: Questionnaire) => void;
  /**
   * Findings computed outside the editor. They show next to local findings
   * while `revision` matches the store's revision, and are hidden as stale
   * as soon as the document changes.
   */
  externalIssues?: ExternalIssues;
  /** Show the built-in JSON toolbar toggle and tab. Defaults to true. */
  showJsonPanel?: boolean;
  /** Extra side panel tabs, after the built-in ones. */
  sidePanels?: readonly SidePanelDefinition[];
  /** Renders an optional host result from the current synthetic Preview answers. */
  renderPreviewResult?: PreviewResultRenderer;
  /** Content at the start and the end of the toolbar, such as a brand or host actions. */
  toolbar?: { start?: ReactNode; end?: ReactNode };
  /** Interface language for Preview and Flow. Independent of the questionnaire language. */
  uiLocale?: string;
  /**
   * The saved version as JSON text. The Changes tab lists what differs from
   * it, and the translation view marks the texts whose wording changed.
   */
  baseline?: string;
  /** Host content next to each language in the translation view, such as its approval. */
  renderLanguageStatus?: (language: string) => ReactNode;
  /** Why the host does not accept a new language tag, or `undefined` when it does. */
  validateLanguage?: (tag: string) => string | undefined;
  /** The main view; omit it to let the editor keep its own. */
  view?: EditorView;
  onViewChange?: (view: EditorView) => void;
  className?: string;
}

/** The items with the outline and the inspector, or the translation view. */
export type EditorView = "items" | "translations";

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

const NO_PANELS: readonly SidePanelDefinition[] = [];

/** Numbers the editors' toasters on the page. */
let toasterCount = 0;

/** How long a notice stays: errors longest, notices with an action long enough to use it. */
const noticeDuration = (kind: NoticeKind, options: NoticeOptions) => {
  if (kind === "error") return 8000;
  return options.action ? 5000 : 3500;
};

/** Numbers the notices of all editors, so an id never names a notice of another toaster. */
let noticeCount = 0;

/** What an editor shows for one store: its notices and its open question. */
interface Session {
  /** Distinguishes the sessions of an editor, for the views that start anew with each store. */
  id: number;
  /** Set once the editor shows another store or is gone; later notices and questions are dropped. */
  ended: boolean;
  /** The id of each notice shown, by its key or else by the id. */
  notices: Map<string | symbol, string>;
  /** Answers the open question. */
  answer?: (ok: boolean) => void;
  dismiss: (key: string | symbol) => void;
}

let sessionCount = 0;

/** The key of the notice after an undo or redo, apart from the keys that plugins and hosts give. */
const HISTORY_NOTICE = Symbol("history notice");

const createSession = (): Session => {
  const notices = new Map<string | symbol, string>();
  return {
    id: ++sessionCount,
    ended: false,
    notices,
    dismiss: (key) => {
      const shown = notices.get(key);
      if (shown !== undefined) toast.dismiss(shown);
      notices.delete(key);
    },
  };
};

/** Ends a session with its store or its editor. The first child, so the others can use the session on mount. */
const SessionLifetime = ({
  session,
  onEnd,
}: {
  session: Session;
  onEnd: () => void;
}) => {
  useLayoutEffect(() => {
    session.ended = false;
    return () => {
      session.ended = true;
      for (const key of [...session.notices.keys()]) session.dismiss(key);
      session.answer?.(false);
      session.answer = undefined;
      onEnd();
    };
  }, [session, onEnd]);
  return null;
};

/** The editor: toolbar, outline, inspector, and preview / JSON / flow / issues panel. */
export const AnvilEditor = ({
  store,
  plugins = defaultPlugins,
  onChange,
  externalIssues,
  showJsonPanel = true,
  sidePanels = NO_PANELS,
  renderPreviewResult,
  toolbar,
  uiLocale = "en",
  baseline,
  renderLanguageStatus,
  validateLanguage,
  view,
  onViewChange,
  className,
}: AnvilEditorProps) => {
  const registry = useMemo(() => createRegistry(plugins), [plugins]);
  // The editor's own toaster, so a host's Grove toaster neither repeats nor swallows its notices.
  // Unique across React roots, unlike useId, so two editors on one page keep their notices apart.
  const [toasterId] = useState(() => `anvil-notices-${++toasterCount}`);
  const rootRef = useRef<HTMLDivElement>(null);
  // Notices, questions and highlights belong to the store they came from and end with it.
  const session = useMemo(createSession, [store]);
  const notify = useCallback(
    (
      kind: NoticeKind,
      message: string,
      options: NoticeOptions = {},
      ownKey?: symbol,
    ) => {
      if (session.ended) return;
      const { action } = options;
      const id = `${toasterId}-${++noticeCount}`;
      const key = ownKey ?? options.key ?? id;
      session.dismiss(key);
      const forget = () => {
        if (session.notices.get(key) === id) session.notices.delete(key);
      };
      const show = kind === "info" ? toast : toast[kind];
      show(message, {
        id,
        toasterId,
        duration: noticeDuration(kind, options),
        action: action && {
          label: action.label,
          onClick: () => {
            // A used or dismissed notice stays on the page while it fades out.
            if (session.notices.get(key) !== id) return;
            session.notices.delete(key);
            action.run();
          },
        },
        onAutoClose: forget,
        onDismiss: forget,
      });
      session.notices.set(key, id);
    },
    [session, toasterId],
  );
  // One confirmation at a time; a new one answers an open one with "no".
  const [question, setQuestion] = useState<{
    session: Session;
    options: ConfirmOptions;
  } | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        if (session.ended) {
          resolve(false);
          return;
        }
        session.answer?.(false);
        session.answer = resolve;
        setQuestion({ session, options });
      }),
    [session],
  );
  const settleConfirm = (ok: boolean) => {
    session.answer?.(ok);
    session.answer = undefined;
    setQuestion(null);
  };
  const dropQuestion = useCallback(() => setQuestion(null), []);
  const context = useMemo(
    () => ({ store, registry, notify, confirm, externalIssues }),
    [store, registry, notify, confirm, externalIssues],
  );

  // After an undo or redo: select what changed, highlight it, and say what it was.
  const [flash, setFlash] = useState<(Flash & { session: Session }) | null>(
    null,
  );
  useEffect(() => {
    let last = store.getState().lastHistoryMove?.id;
    let shown = store.getState().revision;
    return store.subscribe(() => {
      const { lastHistoryMove: move, revision } = store.getState();
      if (!move || move.id === last) {
        // Another change made the notice's undo or redo stand for that change.
        if (revision !== shown) session.dismiss(HISTORY_NOTICE);
        shown = revision;
        return;
      }
      shown = revision;
      last = move.id;
      const focus = focusOfChange(
        move.from,
        move.to,
        store.getState().selection,
      );
      if (
        focus.select !== undefined &&
        focus.select !== store.getState().selection
      ) {
        store.select(focus.select);
        // A host's onChange can have changed the document again in between.
        if (store.getState().revision !== revision) return;
      }
      setFlash({
        session,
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
      notify(
        "info",
        `${undo ? "Undid" : "Redid"}: ${what}`,
        {
          action: {
            label: undo ? "Redo" : "Undo",
            run: () => (undo ? store.redo(n) : store.undo(n)),
          },
        },
        HISTORY_NOTICE,
      );
    });
  }, [store, registry, notify, session]);

  // Report document changes.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    let last = store.getState().revision;
    return store.subscribe(() => {
      const { revision } = store.getState();
      if (revision === last) return;
      last = revision;
      onChangeRef.current?.(store.questionnaire());
    });
  }, [store]);

  const ui = useMemo(() => uiText(uiLocale), [uiLocale]);
  const [portal, setPortal] = useState<HTMLElement>();
  const placePortal = useCallback(
    (element: HTMLDivElement | null) =>
      setPortal(element ? (element.closest("dialog") ?? element) : undefined),
    [],
  );
  return (
    <UiLocaleContext value={ui}>
      <EditorProvider value={context}>
        <EditorRootContext value={rootRef}>
          <PortalContext value={portal}>
            <EditorSessionContext value={session}>
              <SessionLifetime session={session} onEnd={dropQuestion} />
              <FlashContext value={flash?.session === session ? flash : null}>
                <EditorLayout
                  sessionId={session.id}
                  rootRef={rootRef}
                  toolbar={toolbar}
                  showJsonPanel={showJsonPanel}
                  sidePanels={sidePanels}
                  renderPreviewResult={renderPreviewResult}
                  baseline={baseline}
                  renderLanguageStatus={renderLanguageStatus}
                  validateLanguage={validateLanguage}
                  view={view}
                  onViewChange={onViewChange}
                  className={className}
                />
              </FlashContext>
              <div className="contents">
                <Toaster id={toasterId} position="bottom-right" closeButton />
                {question?.session === session && (
                  <ConfirmDialog
                    options={question.options}
                    onSettle={settleConfirm}
                  />
                )}
                <div ref={placePortal} data-anvil-portals="" />
              </div>
            </EditorSessionContext>
          </PortalContext>
        </EditorRootContext>
      </EditorProvider>
    </UiLocaleContext>
  );
};

interface SideState {
  open: boolean;
  tab: string;
}

const EditorLayout = ({
  sessionId,
  rootRef,
  toolbar,
  showJsonPanel,
  sidePanels,
  renderPreviewResult,
  baseline,
  renderLanguageStatus,
  validateLanguage,
  view,
  onViewChange,
  className,
}: Pick<
  AnvilEditorProps,
  | "toolbar"
  | "className"
  | "renderPreviewResult"
  | "baseline"
  | "renderLanguageStatus"
  | "validateLanguage"
  | "view"
  | "onViewChange"
> & {
  sessionId: number;
  rootRef: RefObject<HTMLDivElement | null>;
  showJsonPanel: boolean;
  sidePanels: readonly SidePanelDefinition[];
}) => {
  const { store } = useEditor();
  // The editor's own view belongs to the store it was chosen for.
  const [ownView, setOwnView] = useState<{
    session: number;
    view: EditorView;
  }>({ session: sessionId, view: "items" });
  const shownView =
    view ?? (ownView.session === sessionId ? ownView.view : "items");
  const changeView = (next: EditorView) => {
    setOwnView({ session: sessionId, view: next });
    onViewChange?.(next);
  };
  // Work deferred to a later frame applies only while its store is still the editor's.
  const sessionRef = useRef(sessionId);
  useEffect(() => {
    sessionRef.current = sessionId;
  }, [sessionId]);
  const { t } = useUi();
  const saved = useMemo(() => readBaseline(baseline), [baseline]);
  const panels = useMemo(
    () =>
      saved ?
        [
          {
            id: "changes",
            label: t("changes"),
            icon: GitCompare,
            render: () => (
              <Changes baseline={saved} baselineText={baseline ?? ""} />
            ),
          },
          ...sidePanels,
        ]
      : sidePanels,
    [saved, baseline, sidePanels, t],
  );
  // Closed at first: the preview, JSON, flow and issues open on demand.
  const [side, setSide] = useState<SideState>({ open: false, tab: "preview" });
  // A tab that is no longer offered, such as Changes without a baseline, closes.
  const offered =
    ["preview", "flow", "issues"].includes(side.tab) ||
    (showJsonPanel && side.tab === "json") ||
    panels.some((panel) => panel.id === side.tab);
  if (!offered) setSide({ open: false, tab: "preview" });
  /** Show `tab`, or close the panel when that tab is already showing. */
  const toggleSide = (tab: string) =>
    setSide((s) =>
      s.open && s.tab === tab ? { ...s, open: false } : { open: true, tab },
    );

  // Undo / redo shortcuts for the document. They apply when the focus is in the editor or its
  // history list, but not in a text field, which keeps the browser's own undo for its text. With
  // the focus nowhere they do nothing, since no editor is known to be meant.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const step = historyShortcut(event);
      if (!step) return;
      const undo = step === "undo";
      // The path, unlike the target, reaches into open shadow roots, such as one that holds an
      // editor inside another, nearest element first.
      const path = event
        .composedPath()
        .filter((node): node is Element => node instanceof Element);
      const target = path[0];
      if (!target) return;
      const nearest = (selector: string) =>
        path.find((element) => element.matches(selector));
      // A history list renders outside its editor and takes its editor's shortcuts while it is
      // shown for the editor's current store.
      const list = nearest(".anvil-history-menu");
      const owner = list && historyOwners.get(list);
      if (list && (!list.isConnected || !owner || owner.session.ended)) return;
      // The innermost editor takes the key when one is inside another.
      const editor =
        owner ?
          owner.root
        : (nearest(".anvil-editor") as HTMLDivElement | undefined);
      // Dialogs and menus render into a portal, and notices into a toaster, which can lie in
      // another editor. A dialog around the whole editor is the host's.
      const portal = nearest(
        '[role="dialog"], [data-radix-popper-content-wrapper], [data-sonner-toaster]',
      );
      const around =
        !!editor && !!portal && path.indexOf(portal) > path.indexOf(editor);
      if (!list && portal && !around) return;
      if (!editor || editor !== rootRef.current || isTextEntry(target)) return;
      if (!isAvailable(editor)) return;
      const { canUndo, canRedo } = store.getState();
      if (!(undo ? canUndo : canRedo)) return;
      event.preventDefault();
      if (undo) store.undo();
      else store.redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, rootRef]);

  return (
    <div
      ref={rootRef}
      className={cn("anvil-editor", className)}
      data-session={sessionId}
    >
      <Toolbar
        sessionId={sessionId}
        start={toolbar?.start}
        end={toolbar?.end}
        side={side}
        showJsonPanel={showJsonPanel}
        sidePanels={panels}
        view={shownView}
        onView={changeView}
        onToggleSide={toggleSide}
      />
      <div
        className={cn(
          "anvil-main",
          !side.open && "anvil-side-closed",
          shownView === "translations" && "anvil-main-translations",
        )}
      >
        {shownView === "translations" ?
          <PaneBoundary
            key={`translations-${sessionId}`}
            name="The translations"
          >
            <Translations
              onShowItem={(uid) => {
                store.select(uid);
                changeView("items");
                // The outline renders on the next frame, and expands the item's ancestors on the one after.
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    if (sessionRef.current === sessionId)
                      selectedRow(rootRef.current)?.focus();
                  }),
                );
              }}
              baseline={saved}
              renderLanguageStatus={renderLanguageStatus}
              validateLanguage={validateLanguage}
            />
          </PaneBoundary>
        : <>
            <PaneBoundary key={`outline-${sessionId}`} name="The outline">
              <Outline />
            </PaneBoundary>
            <PaneBoundary key={`inspector-${sessionId}`} name="The inspector">
              <Inspector />
            </PaneBoundary>
          </>
        }
        {side.open && (
          <PaneBoundary name="This panel">
            <SidePanel
              tab={side.tab}
              showJsonPanel={showJsonPanel}
              panels={panels}
              renderPreviewResult={renderPreviewResult}
              onTab={(tab) => setSide({ open: true, tab })}
              onClose={() => setSide((s) => ({ ...s, open: false }))}
            />
          </PaneBoundary>
        )}
      </div>
    </div>
  );
};

const Toolbar = ({
  sessionId,
  start,
  end,
  side,
  showJsonPanel,
  sidePanels,
  view,
  onView,
  onToggleSide,
}: {
  sessionId: number;
  start: ReactNode;
  end: ReactNode;
  side: SideState;
  showJsonPanel: boolean;
  sidePanels: readonly SidePanelDefinition[];
  view: EditorView;
  onView: (view: EditorView) => void;
  onToggleSide: (tab: string) => void;
}) => {
  const canUndo = useEditorState((s) => s.canUndo);
  const canRedo = useEditorState((s) => s.canRedo);
  // One list at a time, opened by the pointer or the keyboard.
  const [history, setHistory] = useState<HistoryKind | null>(null);
  const [historyOf, setHistoryOf] = useState(sessionId);
  if (historyOf !== sessionId) {
    setHistoryOf(sessionId);
    setHistory(null);
  }
  if (history && !(history === "undo" ? canUndo : canRedo)) setHistory(null);
  const title = useEditorState(
    (s) => s.document.root.title ?? s.document.root.name,
  );
  const { counts } = useValidation();

  const { t } = useUi();
  return (
    <header className="anvil-toolbar">
      <div className="anvil-toolbar-group anvil-toolbar-start">
        {start}
        <span className="anvil-doc-title" title={title}>
          {title === undefined || title === "" ? "Untitled" : title}
        </span>
      </div>
      <div className="anvil-toolbar-group" role="group" aria-label={t("view")}>
        {(["items", "translations"] as const).map((option) => (
          <Button
            key={option}
            size="sm"
            variant={view === option ? "default" : "ghost"}
            icon={option === "items" ? ListTree : Languages}
            aria-pressed={view === option}
            onClick={() => onView(option)}
          >
            {t(option)}
          </Button>
        ))}
      </div>
      <div className="anvil-toolbar-group">
        {(["undo", "redo"] as const).map((kind) => (
          <HistoryButton
            key={`${kind}-${sessionId}`}
            kind={kind}
            enabled={kind === "undo" ? canUndo : canRedo}
            open={history === kind}
            onOpenChange={(open) =>
              setHistory((current) => {
                if (open) return kind;
                return current === kind ? null : current;
              })
            }
          />
        ))}
        {end}
      </div>
      <div className="anvil-toolbar-group anvil-toolbar-end">
        <PanelToggle
          tab="preview"
          icon={Play}
          label={t("preview")}
          hint="Try the questionnaire as a respondent would"
          side={side}
          onToggle={onToggleSide}
        />
        {showJsonPanel && (
          <PanelToggle
            tab="json"
            icon={Braces}
            label="JSON"
            hint="Show the questionnaire's FHIR JSON"
            side={side}
            onToggle={onToggleSide}
          />
        )}
        <PanelToggle
          tab="flow"
          icon={Workflow}
          label={t("flow")}
          hint="Show which questions depend on which answers"
          side={side}
          onToggle={onToggleSide}
        />
        {sidePanels.map((panel) => (
          <PanelToggle
            key={panel.id}
            tab={panel.id}
            icon={panel.icon ?? PanelRight}
            label={panel.label}
            hint={panel.label}
            side={side}
            onToggle={onToggleSide}
          />
        ))}
        <Badge
          asChild
          variant={statusVariant(counts)}
          className="ml-1 rounded-full px-3 py-1 text-xs"
        >
          <button
            type="button"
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
                .join(", ")
            }
          </button>
        </Badge>
      </div>
    </header>
  );
};

/** The status button's variant: the most severe kind of issue, or success. */
const statusVariant = (counts: { error: number; warning: number }) => {
  if (counts.error > 0) return "destructiveLight";
  if (counts.warning > 0) return "warningLight";
  return "successLight";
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
  tab: string;
  icon: ComponentType<{ size?: number }>;
  label: string;
  hint: string;
  side: SideState;
  onToggle: (tab: string) => void;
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
  { before: EditorDocument; registry: Registry; text: string }
>();

/** How a history step reads: its label, else a description of what it changed. */
const describeStep = (step: HistoryStep, registry: Registry): string => {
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

type HistoryKind = "undo" | "redo";

/** The editor and its session of each open history list, which renders outside the editor. */
const historyOwners = new WeakMap<
  Element,
  { root: HTMLDivElement; session: { readonly ended: boolean } }
>();

/** The step a key asks for: ⌘Z or Ctrl+Z undoes, with Shift or as ⌘Y or Ctrl+Y redoes. */
const historyShortcut = (event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): HistoryKind | undefined => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return undefined;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" ? "redo" : undefined;
};

/**
 * Undo or redo button, and a button next to it that lists the steps; ↓ on the first opens the list
 * too, and choosing a step goes back (or forward) to it.
 */
// The event by which the menu moves a focus on the list on to a step (Radix RovingFocusGroup).
const ENTRY_FOCUS = "rovingFocusGroup.onEntryFocus";
/** Focuses a menu itself, without the menu moving the focus on to a step. */
const focusList = (list: HTMLElement) => {
  const stay = (event: Event) => event.preventDefault();
  list.addEventListener(ENTRY_FOCUS, stay);
  list.focus({ preventScroll: true });
  list.removeEventListener(ENTRY_FOCUS, stay);
};

const HistoryButton = ({
  kind,
  enabled,
  open,
  onOpenChange: setOpen,
}: {
  kind: HistoryKind;
  enabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const { store, registry } = useEditor();
  const { t } = useUi();
  const portal = usePortal();
  const editorRoot = use(EditorRootContext);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Re-render while open so the list follows the history, also after an edit of the source alone,
  // which keeps the document object. Unlike the revision, the history version never returns to
  // an earlier value.
  const history = useEditorState((s) => s.history);
  const entries = () => [
    ...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
      []),
  ];
  const owns = (element: Element | null) =>
    !!element &&
    (!!ref.current?.contains(element) || !!listRef.current?.contains(element));
  // Set by a chosen step or Escape: focus the button again, or the other one when no step is left.
  const focusButtonRef = useRef(false);
  // The button or step of this control that has the focus.
  const focusedRef = useRef<HTMLElement>(null);
  // Set when the list closes by the menu's own dismissal, such as a click elsewhere, which takes
  // its focused step away without a reason to take the focus back.
  const dismissedRef = useRef(false);
  const changeOpen = (next: boolean) => {
    dismissedRef.current = !next;
    setOpen(next);
  };
  // A new history replaces every step. Before React removes the step with the focus, the store
  // tells its listeners; the focus then waits on the list itself, so it never falls to the page,
  // and returns to the same place once the new steps are shown.
  const placeRef = useRef<number>(null);
  useEffect(() => {
    let seen = store.getState().history;
    return store.subscribe(() => {
      const next = store.getState().history;
      if (next === seen) return;
      seen = next;
      const list = listRef.current;
      const active = (list?.getRootNode() as Document | ShadowRoot | undefined)
        ?.activeElement;
      if (!list || !(active instanceof HTMLElement) || !list.contains(active))
        return;
      const step = active.closest<HTMLElement>("[data-step]");
      if (!step) return;
      placeRef.current = Number(step.dataset.step);
      focusList(list);
    });
  }, [store]);
  // Before the menu's own focus handling sees the focus on the body.
  useLayoutEffect(() => {
    const place = placeRef.current;
    placeRef.current = null;
    const list = listRef.current;
    if (place !== null && list) {
      const root = list.getRootNode() as Document | ShadowRoot;
      if (root.activeElement === list) {
        const steps = entries();
        const next = steps[Math.min(place, steps.length - 1)];
        if (next) next.focus();
        else focusButtonRef.current = true;
      }
    }
    // A shortcut can remove the step that had the focus, or disable the button that had it. A new
    // history replaces every step; the focus stays at the same place in the list.
    const focused = focusedRef.current;
    if (focused && (!focused.isConnected || focused.matches(":disabled"))) {
      focusedRef.current = null;
      if (dismissedRef.current) {
        // Escape and a chosen step ask for the focus below.
      } else {
        const steps = entries();
        const place = Number(focused.dataset.step ?? steps.length);
        const next = steps[Math.min(place, steps.length - 1)];
        const active = document.activeElement;
        if (active !== document.body && active !== focused)
          focusButtonRef.current = false;
        else if (next) next.focus();
        else focusButtonRef.current = true;
      }
    }
    dismissedRef.current = false;
    if (focusButtonRef.current) focusButton();
    focusButtonRef.current = false;
  });
  // The button, or the other one when this one is disabled; only while the focus is still here or
  // nowhere, since the host can have moved it meanwhile.
  const focusButton = () => {
    const active = document.activeElement;
    if (active !== document.body && !owns(active)) return;
    // The other control is a sibling; the toolbar's host content can hold another editor's.
    const button = "button:not(:disabled)";
    const next =
      ref.current?.querySelector<HTMLElement>(button) ??
      ref.current?.parentElement?.querySelector<HTMLElement>(
        `:scope > .anvil-history ${button}`,
      );
    next?.focus();
  };
  // Which button or step has the focus, seen before anything in the page can stop the event, and
  // after the menu has moved the focus on to a step while its own focus event was under way.
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const target = event.composedPath()[0];
      if (target instanceof HTMLElement && owns(target))
        focusedRef.current = target;
    };
    document.addEventListener("focusin", track, true);
    return () => document.removeEventListener("focusin", track, true);
  });
  const undo = kind === "undo";
  const steps = open && enabled ? store.getHistory()[kind] : [];
  const shown = steps.length > 0;
  useCloseWhenHidden(shown, () => changeOpen(false));
  const available = useIsAvailable();
  const session = use(EditorSessionContext);
  const placeList = useCallback(
    (list: HTMLDivElement | null) => {
      listRef.current = list;
      const root = editorRoot?.current;
      if (!list || !root || !session) return undefined;
      historyOwners.set(list, { root, session });
      // With a cleanup, React no longer calls the ref with null.
      return () => {
        listRef.current = null;
        historyOwners.delete(list);
      };
    },
    [editorRoot, session],
  );
  const shortcut = undo ? "⌘Z" : "⇧⌘Z";
  return (
    <div
      ref={ref}
      className="anvil-history"
      onBlur={(event) => {
        // A step that a new history replaces can lose the focus with a blur event as it is
        // removed; the focus moves to its replacement.
        if (!event.target.isConnected) return;
        // A button that a shortcut disables can lose the focus with a blur event.
        if (!event.target.matches(":disabled")) focusedRef.current = null;
        // The list closes when the focus leaves it, also to nowhere, for example because the host
        // took it away, and leaves Escape to the host; not when the window loses the focus.
        if (open && !owns(event.relatedTarget) && document.hasFocus())
          changeOpen(false);
      }}
      onKeyDownCapture={(event) => {
        // A held key repeats, and the focus moves on after a step: into the list, to the other
        // action or to the next step.
        if (event.repeat && (event.key === "Enter" || event.key === " "))
          event.preventDefault();
      }}
    >
      <GroveButton
        aria-label={`${undo ? "Undo" : "Redo"} (${shortcut})`}
        variant="ghost"
        size="xs"
        className="size-7 px-0"
        disabled={!enabled}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || event.defaultPrevented) return;
          event.preventDefault();
          changeOpen(true);
        }}
        onClick={() => {
          if (undo) store.undo();
          else store.redo();
        }}
      >
        {undo ?
          <Undo2 size={15} />
        : <Redo2 size={15} />}
      </GroveButton>
      <DropdownMenu open={shown} modal={false} onOpenChange={changeOpen}>
        <DropdownMenuTrigger asChild>
          <GroveButton
            aria-label={t(undo ? "undoHistory" : "redoHistory")}
            variant="ghost"
            size="xs"
            className="anvil-history-toggle h-7 px-0"
            disabled={!enabled}
            onClick={(event) => {
              // The menu opens on a pointer or key press; assistive technology can send a click
              // alone.
              if (event.detail === 0) changeOpen(!shown);
            }}
          >
            <ChevronDown size={12} />
          </GroveButton>
        </DropdownMenuTrigger>
        {/* Gone at once on close, without the exit animation, so no closing list keeps keys. */}
        {shown && (
          <DropdownMenuContent
            ref={placeList}
            container={portal}
            align="start"
            loop
            aria-label={t(undo ? "undoHistory" : "redoHistory")}
            className="anvil-history-menu"
            // The focus goes back to the Undo or Redo button, or the other one when no step is left.
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={() => {
              focusButtonRef.current = true;
            }}
          >
            <div className="anvil-history-title">
              <span>{undo ? "Undo" : "Redo"}</span>
              <kbd>{shortcut}</kbd>
            </div>
            <ol>
              {steps.slice(0, HISTORY_SHOWN).map((step, i) => {
                const label = describeStep(step, registry);
                return (
                  // Keyed by the history they show: a new history replaces every entry, so a
                  // click, key or release under way on an entry never reaches its replacement.
                  <li key={`${history}-${i}`}>
                    <DropdownMenuItem
                      data-step={i}
                      className="anvil-history-step"
                      title={label}
                      // A pointer chooses an entry by a click on it, as on a button. The menu's
                      // own choice on a release without a press on the entry, such as after a
                      // drag from the toggle, could choose an entry that replaced the one under
                      // the pointer while it was pressed.
                      onPointerUp={(event) => {
                        event.preventDefault();
                      }}
                      onSelect={(event) => {
                        if (!available()) return;
                        // The entries show the steps of the history they were rendered for. When
                        // the history changed since, the same position can be another step, so the
                        // list stays open and shows the current steps instead. An entry of a list
                        // the editor no longer shows, such as one for a replaced store, does nothing.
                        const target = event.target as Element | null;
                        if (
                          session?.ended ||
                          !target?.isConnected ||
                          store.getState().history !== history
                        ) {
                          event.preventDefault();
                          return;
                        }
                        // The focus moves to the button before the steps change, so it never falls
                        // to the page while the chosen entry is replaced.
                        focusButton();
                        // The host can have answered the move of the focus with a change.
                        if (
                          !available() ||
                          session?.ended ||
                          store.getState().history !== history
                        )
                          return;
                        if (undo) store.undo(i + 1);
                        else store.redo(i + 1);
                        focusButtonRef.current = true;
                      }}
                    >
                      {label}
                    </DropdownMenuItem>
                  </li>
                );
              })}
            </ol>
            <div className="anvil-history-hint">
              {steps.length > HISTORY_SHOWN ?
                `${steps.length - HISTORY_SHOWN} older steps not shown. `
              : ""}
              Click a step to {undo ? "undo" : "redo"} it and everything above
              it.
            </div>
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </div>
  );
};

/** The controls each open dialog gives the focus back to, by its content element. */
const dialogOpeners = new WeakMap<Element, readonly HTMLElement[]>();

/**
 * The control that has the focus while a dialog opens, such as the button that opens it. When that
 * control is in another dialog, which can close in between, that dialog's openers follow it.
 */
const currentOpeners = (): readonly HTMLElement[] => {
  if (typeof globalThis.document === "undefined") return [];
  const { activeElement, body } = globalThis.document;
  if (!(activeElement instanceof HTMLElement) || activeElement === body)
    return [];
  const dialog = activeElement.closest('[role="dialog"]');
  return [activeElement, ...((dialog && dialogOpeners.get(dialog)) ?? [])];
};

/** Focuses `element`; false when it cannot take the focus, for example because it is gone, hidden or disabled. */
const takesFocus = (element: HTMLElement | null | undefined): boolean => {
  element?.focus();
  return !!element && globalThis.document.activeElement === element;
};

/** The selected row of the editor's own outline, not of an editor inside its toolbar. */
const selectedRow = (root: HTMLElement | null | undefined) =>
  [
    ...(root?.querySelectorAll<HTMLElement>(
      '.anvil-outline [role="treeitem"][aria-selected="true"]',
    ) ?? []),
  ].find((row) => row.closest<HTMLElement>(".anvil-editor") === root);

/** A modal dialog with a title and a close button, in the design system's style. */
export const Dialog = ({
  title,
  description,
  onClose,
  children,
  size = "2xl",
  closeOnOutsideClick = true,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Maximum width of the dialog. */
  size?: ComponentProps<typeof DialogContentElement>["size"];
  /** Whether a click outside the dialog closes it. Escape and the close button always do. */
  closeOnOutsideClick?: boolean;
}) => {
  const [openers] = useState(currentOpeners);
  // Through the ref, because no focus event reports a dialog whose own field takes the focus first.
  const rememberOpeners = useCallback(
    (content: HTMLElement | null) => {
      if (content) dialogOpeners.set(content, openers);
    },
    [openers],
  );
  const editorRoot = use(EditorRootContext);
  const session = use(EditorSessionContext);
  const portal = usePortal();
  return (
    <GroveDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPortal container={portal}>
        <DialogOverlay />
        <DialogContentElement
          ref={rememberOpeners}
          size={size}
          className="max-h-[calc(100dvh-2rem)] animate-none grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-5"
          // Centered without a translation and shown without the zoom animation, either of which
          // would make the dialog the containing block of the fixed menus of an editor inside it:
          // its scrolling could clip them, and a menu opened while it animates would move.
          style={{
            translate: "none",
            inset: 0,
            margin: "auto",
            height: "fit-content",
          }}
          // Without a description there is nothing to refer to.
          {...(description === undefined && { "aria-describedby": undefined })}
          onInteractOutside={(event) => {
            if (!closeOnOutsideClick) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            // The focus has gone elsewhere since, such as into another editor, and stays there. After
            // the editor got another store, nothing of it takes the focus.
            const { activeElement, body } = globalThis.document;
            if (session?.ended || (activeElement && activeElement !== body)) {
              event.preventDefault();
              return;
            }
            // Back to the control that opened the dialog, also when the dialog unmounts. When that
            // control cannot take the focus, such as an entry of a closed menu, to the selected row
            // of this editor's outline.
            if (
              openers.some(takesFocus) ||
              takesFocus(selectedRow(editorRoot?.current))
            )
              event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            // Prefer the control marked for it over the first one.
            const preferred = (
              event.currentTarget as HTMLElement
            ).querySelector<HTMLElement>("[data-autofocus]");
            if (!preferred) return;
            event.preventDefault();
            preferred.focus();
          }}
        >
          <DialogTitle className="pr-8 text-base">{title}</DialogTitle>
          {description !== undefined && (
            <DialogDescription>{description}</DialogDescription>
          )}
          {children}
          <DialogCloseX />
        </DialogContentElement>
      </DialogPortal>
    </GroveDialog>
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
    description={options.message}
    onClose={() => onSettle(false)}
    size="md"
  >
    <DialogFooter className="gap-2 sm:space-x-0">
      <Button onClick={() => onSettle(false)}>Cancel</Button>
      <GroveButton
        variant={options.danger ? "destructive" : "default"}
        size="sm"
        className="font-medium"
        data-autofocus
        onClick={() => onSettle(true)}
      >
        {options.confirmLabel ?? "OK"}
      </GroveButton>
    </DialogFooter>
  </Dialog>
);
