import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, FileText, IndentDecrease, IndentIncrease, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { findItem } from '../document/tree';
import { ITEM_TYPE_LABELS } from '../fhir/constants';
import { ITEM_TYPE_ICONS } from '../plugins/core/templates';
import type { ItemField, ItemFieldProps, QuestionnaireField, SectionDefinition } from '../plugins/types';
import { useDocument, useEditor, useSelection } from '../store/context';
import * as actions from './actions';
import { cx, IconButton } from './controls';
import { useDeleteItem } from './deleteItem';
import { ErrorBoundary } from './ErrorBoundary';
import { fieldMatchesFlash, flashElement, useFlash } from './flash';
import { AddItemMenu } from './Outline';

/** Keeps a crashing plugin field from taking the whole editor down. */
function FieldBoundary({ id, children }: { id: string; children: ReactNode }) {
  return (
    <ErrorBoundary
      name={`field "${id}"`}
      fallback={(error) => (
        <div className="anvil-field-crash">
          Field <code>{id}</code> failed to render: {error.message}
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

/**
 * Wraps one inspector field. It is highlighted when the last undo or redo changed
 * what the field shows (its `elements` or `extensionUrls`) on this item.
 */
function FieldSlot({
  field,
  uid,
  claimedUrls,
  children,
}: {
  field: ItemField | QuestionnaireField;
  uid: string | null;
  claimedUrls: ReadonlySet<string>;
  children: ReactNode;
}) {
  const flash = useFlash();
  const ref = useRef<HTMLDivElement>(null);
  const flashId = flash && flash.uid === uid && fieldMatchesFlash(field, flash, claimedUrls) ? flash.id : undefined;
  useEffect(() => {
    if (flashId !== undefined && ref.current) flashElement(ref.current, { scroll: true });
  }, [flashId]);
  return (
    <div ref={ref} className="anvil-field-slot" data-field={field.id}>
      <FieldBoundary id={field.id}>{children}</FieldBoundary>
    </div>
  );
}

const claimed = (fields: ReadonlyArray<{ extensionUrls?: string[] }>) => new Set(fields.flatMap((f) => f.extensionUrls ?? []));

interface SectionGroup<F> {
  section: SectionDefinition;
  fields: F[];
}

function groupBySection<F extends { section: string }>(sections: SectionDefinition[], fields: F[], target: 'item' | 'questionnaire'): Array<SectionGroup<F>> {
  const groups: Array<SectionGroup<F>> = sections.map((section) => ({ section, fields: fields.filter((f) => f.section === section.id) }));
  const known = new Set(sections.map((s) => s.id));
  const orphans = fields.filter((f) => !known.has(f.section));
  if (orphans.length > 0) groups.push({ section: { id: '__other', label: 'Other', order: 85, target }, fields: orphans });
  return groups.filter((g) => g.fields.length > 0).sort((a, b) => (a.section.order ?? 100) - (b.section.order ?? 100));
}

function Section({ section, open, onToggle, children }: { section: SectionDefinition; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={cx('anvil-section', !open && 'anvil-section-closed')} data-section={section.id}>
      <button type="button" className="anvil-section-header" aria-expanded={open} onClick={onToggle}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>{section.label}</span>
      </button>
      {open && (
        <div className="anvil-section-body">
          {section.description && <p className="anvil-field-hint">{section.description}</p>}
          {children}
        </div>
      )}
    </section>
  );
}

function useSectionState() {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const isOpen = (s: SectionDefinition) => overrides[s.id] ?? !s.collapsed;
  const toggle = (s: SectionDefinition) => setOverrides((o) => ({ ...o, [s.id]: !isOpen(s) }));
  return { isOpen, toggle };
}

function ItemInspector({ uid, sectionState }: { uid: string; sectionState: ReturnType<typeof useSectionState> }) {
  const doc = useDocument();
  const { store, registry } = useEditor();
  const deleteItem = useDeleteItem();
  const loc = findItem(doc, uid);
  if (!loc) return null;
  const { item } = loc;
  const fields = registry.itemFieldsFor(item.data, doc);
  const groups = groupBySection<ItemField>(registry.sectionsFor('item'), fields, 'item');
  const template = registry.templateFor(item.data);
  const Icon = template?.icon ?? ITEM_TYPE_ICONS[item.data.type] ?? FileText;
  const update: ItemFieldProps['update'] = (recipe, options) => store.updateItem(uid, recipe, options);
  const claimedUrls = claimed(fields);
  return (
    <>
      <div className="anvil-inspector-header">
        <Icon size={18} />
        <div className="anvil-inspector-title">
          <span>{template?.label ?? ITEM_TYPE_LABELS[item.data.type] ?? item.data.type}</span>
          <code>{item.data.linkId}</code>
        </div>
        <div className="anvil-inspector-actions">
          {item.data.type !== 'display' && (
            <AddItemMenu
              label="Add child"
              variant="default"
              onPick={(t) => actions.addItem(store, t, { parentUid: uid })}
            />
          )}
          <IconButton icon={ArrowUp} label="Move up (⌥↑)" disabled={loc.index === 0} onClick={() => actions.moveUp(store, uid)} />
          <IconButton icon={ArrowDown} label="Move down (⌥↓)" disabled={loc.index === loc.siblings.length - 1} onClick={() => actions.moveDown(store, uid)} />
          <IconButton icon={IndentIncrease} label="Nest in previous item (⌥→)" disabled={loc.index === 0} onClick={() => actions.indent(store, uid)} />
          <IconButton icon={IndentDecrease} label="Move out of parent (⌥←)" disabled={!loc.parent} onClick={() => actions.outdent(store, uid)} />
          <IconButton icon={Copy} label="Duplicate (⌘D)" onClick={() => actions.duplicate(store, uid)} />
          <IconButton icon={Trash2} label="Delete" variant="danger" onClick={() => void deleteItem(uid)} />
        </div>
      </div>
      {groups.map(({ section, fields: list }) => (
        <Section key={section.id} section={section} open={sectionState.isOpen(section)} onToggle={() => sectionState.toggle(section)}>
          {list.map((f) => {
            const Field = f.component;
            return (
              <FieldSlot key={f.id} field={f} uid={uid} claimedUrls={claimedUrls}>
                <Field item={item.data} uid={uid} document={doc} update={update} registry={registry} />
              </FieldSlot>
            );
          })}
        </Section>
      ))}
    </>
  );
}

function QuestionnaireInspector({ sectionState }: { sectionState: ReturnType<typeof useSectionState> }) {
  const doc = useDocument();
  const { store, registry } = useEditor();
  const fields = registry.questionnaireFieldsFor(doc.data, doc);
  const groups = groupBySection<QuestionnaireField>(registry.sectionsFor('questionnaire'), fields, 'questionnaire');
  const claimedUrls = claimed(fields);
  return (
    <>
      <div className="anvil-inspector-header">
        <FileText size={18} />
        <div className="anvil-inspector-title">
          <span>Questionnaire</span>
          <code>{doc.data.url ?? doc.data.id ?? ''}</code>
        </div>
      </div>
      {groups.map(({ section, fields: list }) => (
        <Section key={section.id} section={section} open={sectionState.isOpen(section)} onToggle={() => sectionState.toggle(section)}>
          {list.map((f) => {
            const Field = f.component;
            return (
              <FieldSlot key={f.id} field={f} uid={null} claimedUrls={claimedUrls}>
                <Field data={doc.data} document={doc} update={(recipe, options) => store.updateRoot(recipe, options)} registry={registry} />
              </FieldSlot>
            );
          })}
        </Section>
      ))}
    </>
  );
}

export function Inspector() {
  const selection = useSelection();
  const itemSections = useSectionState();
  const rootSections = useSectionState();
  const ref = useRef<HTMLElement>(null);
  // A newly selected item starts at the top, not at the previous item's scroll position.
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [selection]);
  return (
    <main className="anvil-inspector" aria-label="Properties" ref={ref}>
      {/* Keyed by selection so per-field drafts (e.g. linkId) reset when the selection changes. */}
      {selection ? (
        <ItemInspector key={selection} uid={selection} sectionState={itemSections} />
      ) : (
        <QuestionnaireInspector sectionState={rootSections} />
      )}
    </main>
  );
}
