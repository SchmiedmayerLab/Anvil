//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  countIssues,
  type EditorDocument,
  type EditorItem,
  type EditorState,
  type EditorStore,
  findItem,
  issueIsAt,
  itemPathOf,
  itemAtPath,
  type Severity,
  toQuestionnaire,
  validateQuestionnaire,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import {
  createContext,
  use,
  useCallback,
  useDeferredValue,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { type ExternalIssues } from "../host";
import { type Registry } from "../plugins/types";

export interface NoticeOptions {
  /** A new notice with the same key replaces the old one (e.g. repeated undos). */
  key?: string;
  /** A button on the notice, e.g. "Redo" after an undo. */
  action?: { label: string; run: () => void };
}

export interface Notice extends NoticeOptions {
  id: number;
  kind: "success" | "error" | "info";
  message: string;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** Label of the button that goes ahead. Default "OK". */
  confirmLabel?: string;
  /** A destructive action: the button that goes ahead is red. */
  danger?: boolean;
}

interface EditorContextValue {
  store: EditorStore;
  registry: Registry;
  notify: (
    kind: Notice["kind"],
    message: string,
    options?: NoticeOptions,
  ) => void;
  /** Ask the author to confirm; resolves to true when they go ahead. */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  /** Findings the host computed for one revision of the document. */
  externalIssues?: ExternalIssues;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export const EditorProvider = ({
  value,
  children,
}: {
  value: EditorContextValue;
  children: ReactNode;
}) => (
  <EditorContext value={value}>
    <ValidationProvider>{children}</ValidationProvider>
  </EditorContext>
);

/** The editor's store, plugin registry and notifier. Use inside `<AnvilEditor>`. */
export const useEditor = (): EditorContextValue => {
  const ctx = use(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside <AnvilEditor>");
  return ctx;
};

/** Subscribe to a slice of editor state. The selector must return a stable reference. */
export const useEditorState = <T,>(selector: (state: EditorState) => T): T => {
  const { store } = useEditor();
  const get = useCallback(() => selector(store.getState()), [store, selector]);
  return useSyncExternalStore(store.subscribe, get, get);
};

/** Source-backed documents require raw text rather than decoded field replacements. */
export const useSourceBacked = (): boolean => {
  const store = use(EditorContext)?.store;
  const get = useCallback(
    () => store?.getState().sourceBacked ?? false,
    [store],
  );
  return useSyncExternalStore(store?.subscribe ?? noSubscription, get, get);
};

const noSubscription = () => () => undefined;

const selectDocument = (s: EditorState) => s.document;
const selectSelection = (s: EditorState) => s.selection;

export const useDocument = (): EditorDocument => useEditorState(selectDocument);

export const useSelection = (): string | null =>
  useEditorState(selectSelection);

/** The selected item, or undefined when the questionnaire itself is selected. */
export const useSelectedItem = (): EditorItem | undefined => {
  const doc = useDocument();
  const selection = useSelection();
  return useMemo(
    () => (selection ? findItem(doc, selection)?.item : undefined),
    [doc, selection],
  );
};

export interface ValidationResult {
  issues: ValidationIssue[];
  counts: Record<Severity, number>;
  /** Issues by item uid. Questionnaire-level issues are under `root`. */
  byUid: Map<string, ValidationIssue[]>;
  root: ValidationIssue[];
  /** The uid of the item each item-level issue belongs to. */
  uidOf: Map<ValidationIssue, string>;
}

interface ValidationState extends ValidationResult {
  coreIssues: ReadonlySet<ValidationIssue>;
}

const ValidationContext = createContext<ValidationState | null>(null);

const NO_ISSUES: readonly ValidationIssue[] = [];

const withItemPath = (path: string): { itemPath?: number[] } => {
  const itemPath = itemPathOf(path);
  return itemPath ? { itemPath } : {};
};

const ValidationProvider = ({ children }: { children: ReactNode }) => {
  const { store, registry, externalIssues } = useEditor();
  // Validation can lag a keystroke behind; typing stays responsive on large questionnaires.
  const { document, revision } = useEditorState((state) => state);
  const doc = useDeferredValue(document);
  const external =
    externalIssues?.store === store && externalIssues.revision === revision ?
      externalIssues.issues
    : NO_ISSUES;
  const local = useMemo(
    () =>
      validateQuestionnaire(toQuestionnaire(doc), {
        validators: registry.validators,
      }),
    [doc, registry],
  );
  const value = useMemo<ValidationState>(() => {
    // Keep host findings distinct even if the host returns a local issue object.
    const resolvedExternal = external.map((issue) => ({
      ...issue,
      ...(issue.itemPath === undefined ? withItemPath(issue.path) : {}),
    }));
    const issues = [...local, ...resolvedExternal];
    const byUid = new Map<string, ValidationIssue[]>();
    const uidOf = new Map<ValidationIssue, string>();
    const root: ValidationIssue[] = [];
    for (const [index, issue] of issues.entries()) {
      const issueDocument = index < local.length ? doc : document;
      const item =
        issue.itemPath ? itemAtPath(issueDocument, issue.itemPath) : undefined;
      if (!item) {
        root.push(issue);
        continue;
      }
      uidOf.set(issue, item.uid);
      const list = byUid.get(item.uid) ?? [];
      list.push(issue);
      byUid.set(item.uid, list);
    }
    const coreIssues = new Set(
      local.filter((issue) => issue.source === undefined),
    );
    return {
      issues,
      counts: countIssues(issues),
      byUid,
      root,
      uidOf,
      coreIssues,
    };
  }, [doc, document, local, external]);
  return <ValidationContext value={value}>{children}</ValidationContext>;
};

export const useValidationState = (): ValidationState => {
  const ctx = use(ValidationContext);
  if (!ctx) throw new Error("useValidation must be used inside <AnvilEditor>");
  return ctx;
};

export const useValidation = (): ValidationResult => useValidationState();

/** Issues for one item, optionally only those whose path ends in a given element (e.g. "linkId"). */
export const useItemIssues = (
  uid: string | null,
  element?: string,
): ValidationIssue[] => {
  const { byUid, root } = useValidation();
  return useMemo(() => {
    const list = uid ? (byUid.get(uid) ?? []) : root;
    return element ? list.filter((i) => issueIsAt(i, element)) : list;
  }, [byUid, root, uid, element]);
};
