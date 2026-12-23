//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  findItem,
  ITEM_TYPE_LABELS,
  type SectionDefinition,
  whyCannotIndent,
  whyCannotOutdent,
} from "@schmiedmayerlab/anvil-core";
import { ErrorState } from "@schmiedmayerlab/grove-design-system/components/ErrorState";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  IndentDecrease,
  IndentIncrease,
  Trash2,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ITEM_TYPE_ICONS } from "../plugins/core/templates";
import {
  type ItemField,
  type ItemFieldProps,
  type QuestionnaireField,
} from "../plugins/types";
import { useDocument, useEditor, useSelection } from "../store/context";
import * as actions from "./actions";
import { IconButton } from "./controls";
import { useDeleteItem } from "./deleteItem";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  clearFlashes,
  fieldMatchesFlash,
  flashElement,
  matchFlashPaths,
  useFlash,
  type Flash,
} from "./flash";
import { AddItemMenu } from "./Outline";

// Imported items can carry a type these tables do not list.
const typeIcons: Partial<
  Record<string, (typeof ITEM_TYPE_ICONS)[keyof typeof ITEM_TYPE_ICONS]>
> = ITEM_TYPE_ICONS;
const typeLabels: Partial<Record<string, string>> = ITEM_TYPE_LABELS;

/** Keeps a crashing plugin field from taking the whole editor down. */
const FieldBoundary = ({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) => (
  <ErrorBoundary
    name={`field "${id}"`}
    fallback={(error) => (
      <ErrorState size="sm" className="justify-start text-left">
        <span>
          Field <code>{id}</code> failed to render: {error.message}
        </span>
      </ErrorState>
    )}
  >
    {children}
  </ErrorBoundary>
);

/**
 * Wraps one inspector field. It is highlighted when the last undo or redo changed
 * what the field shows (its `elements` or `extensionUrls`) on this item.
 */
const FieldSlot = ({
  field,
  children,
}: {
  field: ItemField | QuestionnaireField;
  children: ReactNode;
}) => (
  <div className="anvil-field-slot" data-field={field.id}>
    <FieldBoundary id={field.id}>{children}</FieldBoundary>
  </div>
);

const claimed = (fields: ReadonlyArray<{ extensionUrls?: string[] }>) =>
  new Set(fields.flatMap((f) => f.extensionUrls ?? []));

interface SectionGroup<F> {
  section: SectionDefinition;
  fields: F[];
}

const groupBySection = <F extends { section: string }>(
  sections: SectionDefinition[],
  fields: F[],
  target: "item" | "questionnaire",
): Array<SectionGroup<F>> => {
  const groups: Array<SectionGroup<F>> = sections.map((section) => ({
    section,
    fields: fields.filter((f) => f.section === section.id),
  }));
  const known = new Set(sections.map((s) => s.id));
  const orphans = fields.filter((f) => !known.has(f.section));
  if (orphans.length > 0)
    groups.push({
      section: { id: "__other", label: "Other", order: 85, target },
      fields: orphans,
    });
  return groups
    .filter((g) => g.fields.length > 0)
    .sort((a, b) => (a.section.order ?? 100) - (b.section.order ?? 100));
};

const Section = ({
  section,
  open,
  onToggle,
  children,
}: {
  section: SectionDefinition;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) => (
  <section
    className={cn("anvil-section", !open && "anvil-section-closed")}
    data-section={section.id}
  >
    <button
      type="button"
      className="anvil-section-header"
      aria-expanded={open}
      onClick={onToggle}
    >
      {open ?
        <ChevronDown size={14} />
      : <ChevronRight size={14} />}
      <span>{section.label}</span>
    </button>
    {open && (
      <div className="anvil-section-body">
        {section.description && (
          <p className="anvil-field-hint">{section.description}</p>
        )}
        {children}
      </div>
    )}
  </section>
);

const useSectionState = () => {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const isOpen = (s: SectionDefinition) => overrides[s.id] ?? !s.collapsed;
  const toggle = (s: SectionDefinition) =>
    setOverrides((o) => ({ ...o, [s.id]: !isOpen(s) }));
  return { isOpen, toggle };
};

const ItemInspector = ({
  uid,
  sectionState,
}: {
  uid: string;
  sectionState: ReturnType<typeof useSectionState>;
}) => {
  const doc = useDocument();
  const { store, registry } = useEditor();
  const deleteItem = useDeleteItem();
  const loc = findItem(doc, uid);
  if (!loc) return null;
  const { item } = loc;
  const cannotIndent = whyCannotIndent(doc, uid);
  const cannotOutdent = whyCannotOutdent(doc, uid);
  const fields = registry.itemFieldsFor(item.data, doc);
  const groups = groupBySection<ItemField>(
    registry.sectionsFor("item"),
    fields,
    "item",
  );
  const template = registry.templateFor(item.data);
  const Icon = template?.icon ?? typeIcons[item.data.type] ?? FileText;
  const update: ItemFieldProps["update"] = (recipe, options) =>
    store.updateItem(uid, recipe, options);
  return (
    <>
      <div className="anvil-inspector-header">
        <Icon size={18} />
        <div className="anvil-inspector-title">
          <span>
            {template?.label ?? typeLabels[item.data.type] ?? item.data.type}
          </span>
          <code>{item.data.linkId}</code>
        </div>
        <div className="anvil-inspector-actions">
          {item.data.type !== "display" && (
            <AddItemMenu
              label="Add child"
              variant="default"
              onPick={(t) => actions.addItem(store, t, { parentUid: uid })}
            />
          )}
          <IconButton
            icon={IndentIncrease}
            label="Nest in item above (⌥→)"
            disabled={!!cannotIndent}
            tooltip={cannotIndent ?? "Nest in item above (⌥→)"}
            onClick={() => actions.indent(store, uid)}
          />
          <IconButton
            icon={IndentDecrease}
            label="Move out of parent item (⌥←)"
            disabled={!!cannotOutdent}
            tooltip={cannotOutdent ?? "Move out of parent item (⌥←)"}
            onClick={() => actions.outdent(store, uid)}
          />
          <IconButton
            icon={Copy}
            label="Duplicate (⌘D)"
            onClick={() => actions.duplicate(store, uid)}
          />
          <IconButton
            icon={Trash2}
            label="Delete"
            variant="danger"
            onClick={() => void deleteItem(uid)}
          />
        </div>
      </div>
      {groups.map(({ section, fields: list }) => (
        <Section
          key={section.id}
          section={section}
          open={sectionState.isOpen(section)}
          onToggle={() => sectionState.toggle(section)}
        >
          {list.map((f) => {
            const Field = f.component;
            return (
              <FieldSlot key={f.id} field={f}>
                <Field
                  item={item.data}
                  uid={uid}
                  document={doc}
                  update={update}
                  registry={registry}
                />
              </FieldSlot>
            );
          })}
        </Section>
      ))}
    </>
  );
};

const QuestionnaireInspector = ({
  sectionState,
}: {
  sectionState: ReturnType<typeof useSectionState>;
}) => {
  const doc = useDocument();
  const { store, registry } = useEditor();
  const fields = registry.questionnaireFieldsFor(doc.root, doc);
  const groups = groupBySection<QuestionnaireField>(
    registry.sectionsFor("questionnaire"),
    fields,
    "questionnaire",
  );
  return (
    <>
      <div className="anvil-inspector-header">
        <FileText size={18} />
        <div className="anvil-inspector-title">
          <span>Questionnaire</span>
          <code>{doc.root.url ?? doc.root.id ?? ""}</code>
        </div>
      </div>
      {groups.map(({ section, fields: list }) => (
        <Section
          key={section.id}
          section={section}
          open={sectionState.isOpen(section)}
          onToggle={() => sectionState.toggle(section)}
        >
          {list.map((f) => {
            const Field = f.component;
            return (
              <FieldSlot key={f.id} field={f}>
                <Field
                  data={doc.root}
                  document={doc}
                  update={(recipe, options) =>
                    store.updateRoot(recipe, options)
                  }
                  registry={registry}
                />
              </FieldSlot>
            );
          })}
        </Section>
      ))}
    </>
  );
};

/**
 * After an undo or redo, highlight what changed: the most specific marked
 * element (a value set code, an answer option…), and whole fields only for
 * changes no marked element shows.
 */
const useInspectorFlash = (
  container: RefObject<HTMLElement | null>,
  selection: string | null,
) => {
  const flash = useFlash();
  const doc = useDocument();
  const { registry } = useEditor();
  const handledRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    const root = container.current;
    if (!flash || !root || handledRef.current === flash.id) return;
    handledRef.current = flash.id;
    clearFlashes(root);
    const { targets, unmatched } = matchFlashPaths(root, flash.paths);
    if (flash.uid !== undefined && flash.uid === selection) {
      const item = selection ? findItem(doc, selection)?.item : undefined;
      const fields: Array<ItemField | QuestionnaireField> =
        item ?
          registry.itemFieldsFor(item.data, doc)
        : registry.questionnaireFieldsFor(doc.root, doc);
      // Elements whose changes no marked element showed (all of them when the change has no paths).
      const scope = `${selection ?? "root"}/`;
      const left = new Set(
        unmatched
          .filter((p) => p.startsWith(scope))
          .map((p) => /^[^.[]+/.exec(p.slice(scope.length))?.[0]),
      );
      const all = flash.paths.length === 0;
      const rest: Flash = {
        ...flash,
        elements:
          all ?
            flash.elements
          : flash.elements.filter((element) => left.has(element)),
        extensionUrls: all || left.has("extension") ? flash.extensionUrls : [],
      };
      const claimedUrls = claimed(fields);
      const slots = [...root.querySelectorAll<HTMLElement>("[data-field]")];
      for (const f of fields) {
        if (!fieldMatchesFlash(f, rest, claimedUrls)) continue;
        const slot = slots.find((s) => s.dataset.field === f.id);
        if (slot) targets.push(slot);
      }
    }
    targets.forEach((el, i) => flashElement(el, { scroll: i === 0 }));
  }, [flash, selection, doc, registry, container]);
};

export const Inspector = () => {
  const selection = useSelection();
  const itemSections = useSectionState();
  const rootSections = useSectionState();
  const ref = useRef<HTMLElement>(null);
  useInspectorFlash(ref, selection);
  // A newly selected item starts at the top, not at the previous item's scroll position.
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [selection]);
  return (
    <main className="anvil-inspector" aria-label="Properties" ref={ref}>
      {/* Keyed by selection so per-field drafts (e.g. linkId) reset when the selection changes. */}
      {selection ?
        <ItemInspector
          key={selection}
          uid={selection}
          sectionState={itemSections}
        />
      : <QuestionnaireInspector sectionState={rootSections} />}
    </main>
  );
};
