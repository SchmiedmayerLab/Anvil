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
  Toaster,
  toast,
} from "@schmiedmayerlab/grove-design-system/components/Toaster";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import {
  Braces,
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
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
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
  EditorUseContext,
  PortalContext,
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
            markUsed(rootRef.current);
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
  const markThisUsed = useCallback(() => {
    markUsed(otherFocused(rootRef.current) ?? rootRef.current);
  }, []);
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
          <EditorUseContext value={markThisUsed}>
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
                {/* The editor's notices and questions count as using it, not an editor around it. */}
                <div
                  className="contents"
                  onFocus={(event) => markUsedBy(event, rootRef.current)}
                  onPointerDown={(event) => markUsedBy(event, rootRef.current)}
                  onKeyDown={(event) => markUsedByKey(event, rootRef.current)}
                >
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
          </EditorUseContext>
        </EditorRootContext>
      </EditorProvider>
    </UiLocaleContext>
  );
};

interface SideState {
  open: boolean;
  tab: string;
}

/** The editors of the page; the last one was used last. */
const editors: HTMLDivElement[] = [];
/** The session of its store that each editor started with, and the one it was used in last. */
const firstSession = new WeakMap<HTMLDivElement, string | undefined>();
const usedSession = new WeakMap<HTMLDivElement, string | undefined>();

const markUsed = (root: HTMLDivElement | null) => {
  const index = root ? editors.indexOf(root) : -1;
  if (!root || index < 0) return;
  editors.push(...editors.splice(index, 1));
  usedSession.set(root, root.dataset.session);
};

/**
 * The innermost editor of each element that took the focus in an editor. Its notices and dialogs
 * render outside its element, into a portal that can be inside an editor around it.
 */
const focusOwners = new WeakMap<Element, HTMLDivElement>();

/**
 * The editor the focus is in, when that is another than `root`. A handler of a key, or a listener
 * of the host that runs before the editor's, can have moved it there; that editor then counts.
 */
const otherFocused = (root: HTMLDivElement | null) => {
  const focused = document.activeElement;
  if (!focused) return undefined;
  const owner =
    focusOwners.get(focused) ??
    focused.closest<HTMLDivElement>(".anvil-editor");
  return owner && owner !== root ? owner : undefined;
};

/** Marks the innermost editor of a key as used, or the editor the focus is in by now. */
const markUsedByKey = (event: SyntheticEvent, root: HTMLDivElement | null) => {
  const other = otherFocused(root);
  if (other) {
    usedBy.add(event.nativeEvent);
    markUsed(other);
  } else markUsedBy(event, root);
};

/** The events an editor marked itself used by. */
const usedBy = new WeakSet<Event>();

/**
 * Marks the innermost editor of an event as used. The event reaches the editors around it later,
 * also from the menus and dialogs of an editor inside another, which render into a portal.
 */
const markUsedBy = (event: SyntheticEvent, root: HTMLDivElement | null) => {
  if (usedBy.has(event.nativeEvent)) return;
  usedBy.add(event.nativeEvent);
  // A focus during mounting comes before the editor has its element.
  if (root && event.type === "focus" && event.target instanceof Element)
    focusOwners.set(event.target, root);
  markUsed(root);
};

/** Whether an editor is shown: not hidden, inert or hidden from assistive technology, for example behind a modal dialog. */
const isAvailable = (root: HTMLDivElement) =>
  !root.closest('[hidden], [inert], [aria-hidden="true"]') &&
  (!("checkVisibility" in root) ||
    root.checkVisibility({ visibilityProperty: true }));

/**
 * The editor that takes a shortcut while nothing has the focus: of those available, the one used
 * last with its current store, or the only one while it has the store it started with.
 */
const activeEditor = () => {
  const available = editors.filter(isAvailable);
  const [only] = available;
  if (
    available.length === 1 &&
    only &&
    firstSession.get(only) === only.dataset.session
  )
    return only;
  return available.findLast(
    (root) => usedSession.get(root) === root.dataset.session,
  );
};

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

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    editors.unshift(root);
    firstSession.set(root, root.dataset.session);
    // A field of the toolbar can have taken the focus before.
    if (
      document.activeElement?.closest<HTMLDivElement>(".anvil-editor") === root
    )
      markUsed(root);
    return () => {
      editors.splice(editors.indexOf(root), 1);
    };
  }, [rootRef]);

  // Undo / redo shortcuts for the document. They apply when focus is in the editor (or
  // nowhere, for the editor used last), but not in a text field, which keeps the browser's
  // own undo for its text.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      const undo = key === "z" && !event.shiftKey;
      const redo = key === "y" || (key === "z" && event.shiftKey);
      if (!undo && !redo) return;
      const target = event.target instanceof Element ? event.target : null;
      const nowhere =
        !target ||
        target === document.body ||
        target === document.documentElement;
      // The innermost editor takes the key when one is inside another.
      const editor =
        nowhere ? activeEditor() : (
          target.closest<HTMLDivElement>(".anvil-editor")
        );
      // Dialogs and menus render into a portal, and notices into a toaster, which can lie in
      // another editor. A dialog around the whole editor is the host's.
      const portal = target?.closest(
        '[role="dialog"], [data-radix-popper-content-wrapper], [data-sonner-toaster]',
      );
      if (portal && !portal.contains(editor ?? null)) return;
      if (!editor || editor !== rootRef.current || isTextEntry(target)) return;
      const { canUndo, canRedo } = store.getState();
      if (!(undo ? canUndo : canRedo)) return;
      event.preventDefault();
      // Before the step, so that a focus the step's callbacks move elsewhere wins, as does a
      // focus that a handler of the key moved into another editor.
      markUsed(otherFocused(editor) ?? editor);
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
      onFocus={(event) => markUsedBy(event, rootRef.current)}
      onPointerDown={(event) => markUsedBy(event, rootRef.current)}
      onKeyDown={(event) => markUsedByKey(event, rootRef.current)}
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
  const editorRoot = use(EditorRootContext);
  useEffect(() => {
    if (!history) return undefined;
    // The pointer can open a list while the focus is elsewhere.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setHistory(null);
      // With the focus outside this editor, the key is also for the host.
      const target = event.target instanceof Element ? event.target : null;
      const editor = target?.closest<HTMLDivElement>(".anvil-editor");
      if (editor && editor === editorRoot?.current) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history, editorRoot]);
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

/** Undo or redo button; hovering it or ↓ lists the steps, and clicking one goes back (or forward) to it. */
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
  const ref = useRef<HTMLDivElement>(null);
  // Re-render while open so the list follows the history.
  useEditorState((s) => s.document);
  const entries = () => [
    ...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
  // Set by ↓ on the button: focus the first step once the list has rendered.
  const focusFirstRef = useRef(false);
  // Set by a chosen step: focus the button again, or the other one when no step is left.
  const focusButtonRef = useRef(false);
  // The button or step of this control that has the focus.
  const focusedRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // A shortcut can remove the step that had the focus, or disable the button that had it.
    const focused = focusedRef.current;
    if (focused && (!focused.isConnected || focused.matches(":disabled"))) {
      focusedRef.current = null;
      const last = entries().at(-1);
      const active = document.activeElement;
      if (active !== document.body && active !== focused)
        focusButtonRef.current = false;
      else if (last) last.focus();
      else focusButtonRef.current = true;
    }
    // Only while the focus is still here or nowhere; the host can have moved it meanwhile.
    const active = document.activeElement;
    if (
      focusButtonRef.current &&
      (active === document.body || ref.current?.contains(active))
    ) {
      // The other control is a sibling; the toolbar's host content can hold another editor's.
      const button = "button:not(:disabled)";
      const focused =
        ref.current?.querySelector<HTMLElement>(button) ??
        ref.current?.parentElement?.querySelector<HTMLElement>(
          `:scope > .anvil-history ${button}`,
        );
      focused?.focus();
    }
    focusButtonRef.current = false;
    if (!focusFirstRef.current) return;
    const first = entries()[0];
    if (first) {
      focusFirstRef.current = false;
      first.focus();
    }
  });
  /** Keyboard use of the list, like a menu: ↓ from the button opens it, arrows move, Escape closes. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    // A held key repeats, and the focus moves to the other action after a step.
    if (event.repeat && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      return;
    }
    const list = entries();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape" && open) {
      setOpen(false);
      ref.current?.querySelector<HTMLElement>("button")?.focus();
    } else if (event.key === "ArrowDown" && i < 0) {
      // Hovering can have opened the list already.
      if (list[0]) list[0].focus();
      else focusFirstRef.current = true;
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
  const shown = steps.length > 0;
  const menuRef = useRef<HTMLDivElement>(null);
  // Fixed, so that an element around the editor that scrolls, such as a dialog, does not clip the
  // list. It follows the button in every frame while it is shown, as the page scrolls or reflows.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const button = ref.current;
    if (!shown || !menu || !button) return undefined;
    let placed = "";
    let frame = 0;
    // Placed again when the button moves, when the area the list shows in changes, or when the
    // list changes its size or is moved by a change around the editor, such as a new containing
    // block.
    const follow = () => {
      const anchor = button.getBoundingClientRect();
      const { left, top, width, height } = menu.getBoundingClientRect();
      const area = visibleArea(menu);
      const key = `${anchor.left} ${anchor.top} ${anchor.bottom} ${area.top} ${area.left} ${area.bottom} ${area.right}`;
      if (`${key} ${left} ${top} ${width} ${height}` !== placed) {
        placeList(menu, anchor);
        const after = menu.getBoundingClientRect();
        placed = `${key} ${after.left} ${after.top} ${after.width} ${after.height}`;
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  const shortcut = undo ? "⌘Z" : "⇧⌘Z";
  return (
    <div
      ref={ref}
      className="anvil-history"
      onMouseEnter={() => {
        // The other list stays while the keyboard is in it.
        const focused = document.activeElement;
        const other = focused?.closest(".anvil-history");
        const isInOther =
          other !== ref.current &&
          other?.parentElement === ref.current?.parentElement &&
          focused?.closest(".anvil-history-menu");
        if (!isInOther) setOpen(true);
      }}
      onMouseLeave={() => {
        // The list stays while the keyboard is in it.
        if (!entries().some((entry) => entry === document.activeElement))
          setOpen(false);
      }}
      onFocus={(event) => {
        focusedRef.current = event.target;
      }}
      onBlur={(event) => {
        // A button that a shortcut disables can lose the focus with a blur event.
        if (!event.target.matches(":disabled")) focusedRef.current = null;
        if (event.currentTarget.contains(event.relatedTarget)) return;
        // A list that the keyboard asked for no longer takes the focus once it is elsewhere.
        focusFirstRef.current = false;
        setOpen(false);
      }}
      onKeyDown={onKeyDown}
    >
      <GroveButton
        aria-label={`${undo ? "Undo" : "Redo"} (${shortcut})`}
        aria-haspopup="menu"
        aria-expanded={open && enabled}
        variant="ghost"
        size="xs"
        className="size-7 px-0"
        disabled={!enabled}
        onClick={() => {
          if (undo) store.undo();
          else store.redo();
        }}
      >
        {undo ?
          <Undo2 size={15} />
        : <Redo2 size={15} />}
      </GroveButton>
      {shown && (
        <div ref={menuRef} className="anvil-history-menu">
          <div
            className="anvil-history-panel bg-popover text-popover-foreground rounded-md border shadow-md"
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
                        focusButtonRef.current = true;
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
                `${steps.length - HISTORY_SHOWN} older steps not shown. `
              : ""}
              Click a step to {undo ? "undo" : "redo"} it and everything above
              it.
            </div>
          </div>
        </div>
      )}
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

/** Whether a computed value of a property is set; an unsupported property has none. */
const isSet = (value: string, unset: string) => value !== "" && value !== unset;

/** Whether a style makes an element the containing block of its fixed descendants. */
const holdsFixed = (style: CSSStyleDeclaration) =>
  ["transform", "translate", "scale", "rotate", "perspective", "filter"].some(
    (property) => isSet(style.getPropertyValue(property), "none"),
  ) ||
  isSet(style.backdropFilter, "none") ||
  /paint|layout|strict|content/.test(style.contain) ||
  /transform|translate|scale|rotate|perspective|filter/.test(style.willChange);

/**
 * The part of the viewport in which a fixed element shows: an element that clips its overflow
 * clips fixed content too when it is, or contains, the fixed element's containing block.
 */
const visibleArea = (menu: HTMLElement) => {
  const area = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
  let holder = false;
  for (
    let element = menu.parentElement;
    element;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element);
    holder ||= holdsFixed(style);
    const clipsX = isSet(style.overflowX, "visible");
    const clipsY = isSet(style.overflowY, "visible");
    if (!holder || (!clipsX && !clipsY)) continue;
    const rect = element.getBoundingClientRect();
    if (clipsX) {
      area.left = Math.max(area.left, rect.left);
      area.right = Math.min(area.right, rect.right);
    }
    if (clipsY) {
      area.top = Math.max(area.top, rect.top);
      area.bottom = Math.min(area.bottom, rect.bottom);
    }
  }
  return area;
};

/**
 * Places a fixed list below `anchor`, or above it where more room is, within the area in which it
 * shows, and limits its height to the room there. A transformed element around the editor moves
 * and scales fixed content; two trial positions measure by how much.
 */
const placeList = (menu: HTMLElement, anchor: DOMRect) => {
  menu.style.maxHeight = "";
  menu.style.left = menu.style.top = "0px";
  const origin = menu.getBoundingClientRect();
  menu.style.left = menu.style.top = "100px";
  const moved = menu.getBoundingClientRect();
  const scaleX = (moved.left - origin.left) / 100 || 1;
  const scaleY = (moved.top - origin.top) / 100 || 1;
  const area = visibleArea(menu);
  const below = area.bottom - anchor.bottom;
  const above = anchor.top - area.top;
  const up = moved.height > below && above > below;
  const room = Math.max(up ? above : below, 0);
  menu.dataset.side = up ? "top" : "bottom";
  menu.style.maxHeight = `${room / scaleY}px`;
  const top = up ? anchor.top - Math.min(moved.height, room) : anchor.bottom;
  // Within the area horizontally too, still under the button so that the pointer can reach it.
  const left = Math.max(
    area.left,
    Math.min(anchor.left, area.right - moved.width),
  );
  menu.style.left = `${(left - origin.left) / scaleX}px`;
  menu.style.top = `${(top - origin.top) / scaleY}px`;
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
