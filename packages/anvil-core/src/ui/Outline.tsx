//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  Copy,
  CornerDownRight,
  FileText,
  Hash,
  IndentDecrease,
  IndentIncrease,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { itemName } from '../document/diff';
import { prepareForExport } from '../document/io';
import { itemToFhir, type EditorItem } from '../document/model';
import { findItem, isDescendant, moveItem, walkItems, whyCannotIndent, whyCannotOutdent } from '../document/tree';
import { ITEM_TYPE_LABELS } from '../fhir/constants';
import { ITEM_TYPE_ICONS } from '../plugins/core/templates';
import type { ItemTemplate } from '../plugins/types';
import { useDocument, useEditor, useSelection, useValidation } from '../store/context';
import * as actions from './actions';
import { ContextMenu, type MenuEntry } from './ContextMenu';
import { Button, cx, IconButton } from './controls';
import { useDeleteItem } from './deleteItem';
import { clearFlashes, flashElement, useFlash } from './flash';
import { copyText } from './SidePanel';

const DRAG_TYPE = 'application/x-anvil-item';

interface Row {
  item: EditorItem;
  depth: number;
  parentUid: string | null;
  index: number;
}

type DropPosition = 'before' | 'after' | 'inside';

function visibleRows(items: readonly EditorItem[], collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const visit = (list: readonly EditorItem[], depth: number, parentUid: string | null) => {
    list.forEach((item, index) => {
      rows.push({ item, depth, parentUid, index });
      if (!collapsed.has(item.uid)) visit(item.children, depth + 1, item.uid);
    });
  };
  visit(items, 0, null);
  return rows;
}

/** Item templates by category, in registration order. */
function useTemplateGroups(): Array<[string, ItemTemplate[]]> {
  const { registry } = useEditor();
  return useMemo(() => {
    const map = new Map<string, ItemTemplate[]>();
    for (const t of registry.itemTemplates) {
      const key = t.category ?? 'Other';
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return [...map];
  }, [registry]);
}

/** Menu entries for every item template, under category headings. */
function templateEntries(groups: Array<[string, ItemTemplate[]]>, onPick: (t: ItemTemplate) => void): MenuEntry[] {
  return groups.flatMap(([category, templates]) => [
    { kind: 'heading' as const, id: `h:${category}`, label: category },
    ...templates.map((t) => ({
      id: t.id,
      label: t.label,
      title: t.description,
      icon: t.icon ?? FileText,
      onSelect: () => onPick(t),
    })),
  ]);
}

/** "Add item" button with a menu of every registered item template. */
export function AddItemMenu({
  onPick,
  label = 'Add item',
  variant = 'primary',
}: {
  onPick: (t: ItemTemplate) => void;
  label?: string;
  variant?: 'primary' | 'default';
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const groups = useTemplateGroups();
  return (
    <div className="anvil-menu-anchor" ref={ref}>
      <Button
        variant={variant}
        size="sm"
        icon={Plus}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // Fixed positioning, so the menu is not clipped by the scrolling pane it sits in.
          const rect = e.currentTarget.getBoundingClientRect();
          const width = 248;
          setPosition({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) });
          setOpen((o) => !o);
        }}
      >
        {label}
      </Button>
      {open && (
        <div
          className="anvil-menu"
          role="menu"
          style={{ top: position.top, left: position.left, maxHeight: `calc(100vh - ${position.top + 12}px)` }}
        >
          {groups.map(([category, templates]) => (
            <div key={category} className="anvil-menu-group">
              <div className="anvil-menu-heading">{category}</div>
              {templates.map((t) => {
                const Icon = t.icon ?? FileText;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitem"
                    className="anvil-menu-item"
                    title={t.description}
                    onClick={() => {
                      setOpen(false);
                      onPick(t);
                    }}
                  >
                    <Icon size={15} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Outline() {
  const doc = useDocument();
  const selection = useSelection();
  const { store, registry } = useEditor();
  const { byUid, root } = useValidation();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ uid: string; position: DropPosition } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const rootRef = useRef<HTMLDivElement>(null);
  const deleteItem = useDeleteItem();
  const { notify } = useEditor();
  const groups = useTemplateGroups();
  // The right-click menu: for an item (uid) or the questionnaire (null).
  const [menu, setMenu] = useState<{ uid: string | null; x: number; y: number } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => visibleRows(doc.items, collapsed), [doc.items, collapsed]);

  // Highlight the rows an undo or redo changed (the root row for questionnaire-level changes).
  const flash = useFlash();
  useEffect(() => {
    if (!flash) return;
    if (treeRef.current) clearFlashes(treeRef.current);
    for (const uid of flash.rows) {
      const el = rowRefs.current.get(uid);
      if (el) flashElement(el);
    }
    if (flash.uid === null && flash.elements.length > 0) {
      const root = treeRef.current?.closest('.anvil-outline')?.querySelector<HTMLElement>('.anvil-row-root');
      if (root) flashElement(root);
    }
  }, [flash]);

  // Keep the selected row visible, and expand collapsed ancestors of a selection made elsewhere.
  useEffect(() => {
    if (!selection) return;
    const el = rowRefs.current.get(selection);
    if (el) {
      el.scrollIntoView?.({ block: 'nearest' });
      if (treeRef.current?.contains(document.activeElement)) el.focus();
    } else {
      setCollapsed((prev) => {
        const loc = findItem(doc, selection);
        if (!loc) return prev;
        const next = new Set(prev);
        let parent = loc.parent;
        while (parent) {
          next.delete(parent.uid);
          parent = findItem(doc, parent.uid)?.parent ?? null;
        }
        return next.size === prev.size ? prev : next;
      });
    }
  }, [selection, rows, doc]);

  const toggle = (uid: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      const isOpen = !prev.has(uid);
      if (open ?? !isOpen) next.delete(uid);
      else next.add(uid);
      return next;
    });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const i = rows.findIndex((r) => r.item.uid === selection);
    const row = rows[i];
    const mod = e.metaKey || e.ctrlKey;
    let handled = true;
    if (e.key === 'ArrowDown' && e.altKey && row) actions.moveDown(store, row.item.uid);
    else if (e.key === 'ArrowUp' && e.altKey && row) actions.moveUp(store, row.item.uid);
    else if (e.key === 'ArrowRight' && e.altKey && row) {
      const why = whyCannotIndent(doc, row.item.uid);
      if (why) notify('info', `Can’t nest it: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`, { key: 'nest' });
      else actions.indent(store, row.item.uid);
    } else if (e.key === 'ArrowLeft' && e.altKey && row) {
      const why = whyCannotOutdent(doc, row.item.uid);
      if (why) notify('info', `Can’t move it out: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`, { key: 'nest' });
      else actions.outdent(store, row.item.uid);
    } else if (e.key === 'ArrowDown') store.select(rows[Math.min(i + 1, rows.length - 1)]?.item.uid ?? null);
    else if (e.key === 'ArrowUp') store.select(i <= 0 ? null : rows[i - 1]!.item.uid);
    else if (e.key === 'ArrowRight' && row && row.item.children.length > 0) {
      if (collapsed.has(row.item.uid)) toggle(row.item.uid, true);
      else store.select(row.item.children[0]!.uid);
    } else if (e.key === 'ArrowLeft' && row) {
      if (row.item.children.length > 0 && !collapsed.has(row.item.uid)) toggle(row.item.uid, false);
      else if (row.parentUid) store.select(row.parentUid);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && row) void deleteItem(row.item.uid);
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const el = row ? rowRefs.current.get(row.item.uid) : rootRef.current;
      const rect = el?.getBoundingClientRect();
      if (rect) setMenu({ uid: row?.item.uid ?? null, x: rect.left + 24, y: rect.bottom });
    } else if (mod && e.key.toLowerCase() === 'd' && row) actions.duplicate(store, row.item.uid);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const positionFor = (e: DragEvent, row: Row): DropPosition => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    const canNest = row.item.data.type !== 'display';
    if (canNest && y > 0.3 && y < 0.7) return 'inside';
    return y < 0.5 ? 'before' : 'after';
  };

  const canDropOn = (target: Row) => {
    if (!dragging) return false;
    if (dragging === target.item.uid) return false;
    const loc = findItem(doc, dragging);
    return !!loc && !isDescendant(loc.item, target.item.uid);
  };

  const onDrop = (e: DragEvent, row: Row) => {
    e.preventDefault();
    const uid = e.dataTransfer.getData(DRAG_TYPE) || dragging;
    setDrop(null);
    setDragging(null);
    if (!uid || !canDropOn(row)) return;
    const position = positionFor(e, row);
    // Below an expanded parent the drop line sits between it and its first child.
    const expanded = row.item.children.length > 0 && !collapsed.has(row.item.uid);
    store.update(
      (d) => {
        if (position === 'inside') moveItem(d, uid, { parentUid: row.item.uid, index: row.item.children.length });
        else if (position === 'after' && expanded) moveItem(d, uid, { parentUid: row.item.uid, index: 0 });
        else moveItem(d, uid, { parentUid: row.parentUid, index: position === 'before' ? row.index : row.index + 1 });
      },
      { label: `Moved ${itemName(findItem(doc, uid)?.item)}` },
    );
    if (position === 'inside') toggle(row.item.uid, true);
  };

  const rootIssues = root.filter((i) => i.severity !== 'info');
  return (
    <nav className="anvil-outline" aria-label="Questionnaire outline">
      <div className="anvil-pane-header">
        <span>Outline</span>
        <AddItemMenu onPick={(t) => actions.addItem(store, t)} />
      </div>
      <div
        className="anvil-tree"
        role="tree"
        ref={treeRef}
        onKeyDown={onKeyDown}
        onDragEnd={() => (setDragging(null), setDrop(null))}
      >
        <div
          role="treeitem"
          aria-selected={selection === null}
          tabIndex={selection === null ? 0 : -1}
          ref={rootRef}
          className={cx('anvil-row-item', 'anvil-row-root', selection === null && 'anvil-selected')}
          onClick={() => store.select(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            store.select(null);
            setMenu({ uid: null, x: e.clientX, y: e.clientY });
          }}
        >
          <FileText size={15} className="anvil-row-icon" />
          <span className="anvil-row-text">{doc.data.title || doc.data.name || 'Questionnaire'}</span>
          <IssueDot issues={rootIssues} />
        </div>
        {rows.map((row) => {
          const { item, depth } = row;
          const template = registry.templateFor(item.data);
          const Icon = template?.icon ?? ITEM_TYPE_ICONS[item.data.type] ?? FileText;
          const typeLabel = template?.label ?? ITEM_TYPE_LABELS[item.data.type] ?? item.data.type;
          const selected = selection === item.uid;
          const hasChildren = item.children.length > 0;
          const isCollapsed = collapsed.has(item.uid);
          const dropHere = drop?.uid === item.uid ? drop.position : null;
          return (
            <div
              key={item.uid}
              ref={(el) => {
                if (el) rowRefs.current.set(item.uid, el);
                else rowRefs.current.delete(item.uid);
              }}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={selected}
              aria-expanded={hasChildren ? !isCollapsed : undefined}
              tabIndex={selected ? 0 : -1}
              data-uid={item.uid}
              className={cx(
                'anvil-row-item',
                selected && 'anvil-selected',
                dragging === item.uid && 'anvil-dragging',
                dropHere && `anvil-drop-${dropHere}`,
              )}
              style={{ paddingLeft: 8 + depth * 16 }}
              draggable
              onClick={() => store.select(item.uid)}
              onContextMenu={(e) => {
                e.preventDefault();
                store.select(item.uid);
                setMenu({ uid: item.uid, x: e.clientX, y: e.clientY });
              }}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, item.uid);
                e.dataTransfer.effectAllowed = 'move';
                setDragging(item.uid);
              }}
              onDragOver={(e) => {
                if (!canDropOn(row)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const position = positionFor(e, row);
                if (drop?.uid !== item.uid || drop.position !== position) setDrop({ uid: item.uid, position });
              }}
              onDragLeave={(e) => {
                if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node))
                  setDrop((d) => (d?.uid === item.uid ? null : d));
              }}
              onDrop={(e) => onDrop(e, row)}
            >
              <button
                type="button"
                tabIndex={-1}
                className={cx('anvil-twisty', !hasChildren && 'anvil-invisible')}
                aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(item.uid);
                }}
              >
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
              <span title={typeLabel} className="anvil-row-icon">
                <Icon size={15} />
              </span>
              <span className="anvil-row-text" title={item.data.linkId ? `Link ID: ${item.data.linkId}` : undefined}>
                {item.data.prefix && <span className="anvil-row-prefix">{item.data.prefix} </span>}
                {item.data.text || <span className="anvil-muted">{item.data.linkId || typeLabel}</span>}
              </span>
              <IssueDot issues={(byUid.get(item.uid) ?? []).filter((i) => i.severity !== 'info')} />
              <span className="anvil-row-actions">
                <IconButton
                  icon={Copy}
                  label="Duplicate"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.duplicate(store, item.uid);
                  }}
                />
                <IconButton
                  icon={Trash2}
                  label="Delete"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    void deleteItem(item.uid);
                  }}
                />
              </span>
            </div>
          );
        })}
        {doc.items.length === 0 && <p className="anvil-empty">No items yet. Use “Add item” to start.</p>}
      </div>
      <div className="anvil-outline-help">
        ↑↓ select · ⌥↑↓ move · ⌥←→ nest · ⌫ delete · drag to reorder · right-click for more
      </div>
      {menu && (
        <ContextMenu
          key={`${menu.uid}:${menu.x}:${menu.y}`}
          x={menu.x}
          y={menu.y}
          label={menu.uid ? `Actions for ${itemName(findItem(doc, menu.uid)?.item)}` : 'Questionnaire actions'}
          entries={menu.uid ? itemEntries(menu.uid) : rootEntries()}
          onClose={() => {
            // Keyboard focus goes back to the row the menu was for.
            (menu.uid ? rowRefs.current.get(menu.uid) : rootRef.current)?.focus();
            setMenu(null);
          }}
        />
      )}
    </nav>
  );

  function copy(text: string, what: string) {
    void copyText(text).then((ok) =>
      notify(ok ? 'success' : 'error', ok ? `Copied ${what}` : 'Could not copy to the clipboard'),
    );
  }

  function itemEntries(uid: string): MenuEntry[] {
    const loc = findItem(doc, uid);
    if (!loc) return [];
    const { item } = loc;
    const cannotIndent = whyCannotIndent(doc, uid);
    const cannotOutdent = whyCannotOutdent(doc, uid);
    const hasChildren = item.children.length > 0;
    const isCollapsed = collapsed.has(uid);
    return [
      {
        id: 'add-below',
        label: 'Add item below',
        icon: Plus,
        submenu: templateEntries(groups, (t) =>
          actions.addItem(store, t, { parentUid: loc.parent?.uid ?? null, index: loc.index + 1 }),
        ),
      },
      ...(item.data.type === 'display'
        ? []
        : [
            {
              id: 'add-child',
              label: 'Add item inside',
              icon: CornerDownRight,
              submenu: templateEntries(groups, (t) => actions.addItem(store, t, { parentUid: uid })),
            },
          ]),
      { kind: 'separator', id: 's1' },
      {
        id: 'duplicate',
        label: 'Duplicate',
        icon: Copy,
        shortcut: '⌘D',
        onSelect: () => actions.duplicate(store, uid),
      },
      {
        id: 'up',
        label: 'Move up',
        icon: ArrowUp,
        shortcut: '⌥↑',
        disabled: loc.index === 0,
        onSelect: () => actions.moveUp(store, uid),
      },
      {
        id: 'down',
        label: 'Move down',
        icon: ArrowDown,
        shortcut: '⌥↓',
        disabled: loc.index === loc.siblings.length - 1,
        onSelect: () => actions.moveDown(store, uid),
      },
      {
        id: 'indent',
        label: 'Nest in item above',
        icon: IndentIncrease,
        shortcut: '⌥→',
        disabled: !!cannotIndent,
        title: cannotIndent,
        onSelect: () => actions.indent(store, uid),
      },
      {
        id: 'outdent',
        label: 'Move out of parent item',
        icon: IndentDecrease,
        shortcut: '⌥←',
        disabled: !!cannotOutdent,
        title: cannotOutdent,
        onSelect: () => actions.outdent(store, uid),
      },
      ...(hasChildren
        ? [
            {
              id: 'toggle',
              label: isCollapsed ? 'Expand' : 'Collapse',
              icon: isCollapsed ? ChevronsUpDown : ChevronsDownUp,
              onSelect: () => toggle(uid),
            },
          ]
        : []),
      { kind: 'separator', id: 's2' },
      {
        id: 'copy-link-id',
        label: 'Copy link ID',
        icon: Hash,
        disabled: !item.data.linkId,
        onSelect: () => copy(item.data.linkId, `the link ID “${item.data.linkId}”`),
      },
      {
        id: 'copy-json',
        label: 'Copy as JSON',
        icon: Braces,
        onSelect: () => {
          const exported = prepareForExport({
            resourceType: 'Questionnaire',
            status: 'draft',
            item: [itemToFhir(item)],
          }).item?.[0];
          copy(`${JSON.stringify(exported, null, 2)}\n`, `${itemName(item)} as JSON`);
        },
      },
      { kind: 'separator', id: 's3' },
      {
        id: 'delete',
        label: 'Delete…',
        icon: Trash2,
        shortcut: '⌫',
        danger: true,
        onSelect: () => void deleteItem(uid),
      },
    ];
  }

  function rootEntries(): MenuEntry[] {
    const parents: string[] = [];
    walkItems(doc.items, (it) => void (it.children.length > 0 && parents.push(it.uid)));
    return [
      {
        id: 'add',
        label: 'Add item at the end',
        icon: Plus,
        submenu: templateEntries(groups, (t) => actions.addItem(store, t, { parentUid: null })),
      },
      { kind: 'separator', id: 's1' },
      {
        id: 'expand-all',
        label: 'Expand all',
        icon: ChevronsUpDown,
        disabled: collapsed.size === 0,
        onSelect: () => setCollapsed(new Set()),
      },
      {
        id: 'collapse-all',
        label: 'Collapse all',
        icon: ChevronsDownUp,
        disabled: parents.length === 0,
        onSelect: () => setCollapsed(new Set(parents)),
      },
    ];
  }
}

function IssueDot({ issues }: { issues: ReadonlyArray<{ severity: string; message: string }> }) {
  if (issues.length === 0) return null;
  const error = issues.some((i) => i.severity === 'error');
  const Icon = error ? CircleAlert : TriangleAlert;
  return (
    <span
      className={cx('anvil-issue-dot', error ? 'anvil-sev-error' : 'anvil-sev-warning')}
      title={issues.map((i) => i.message).join('\n')}
    >
      <Icon size={13} aria-label={`${issues.length} issue${issues.length === 1 ? '' : 's'}`} />
    </span>
  );
}
