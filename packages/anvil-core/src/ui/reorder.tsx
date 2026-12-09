//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Drag-to-reorder for short lists in the inspector (answer options, value set
 * codes, units). Rows are dragged by a handle; the handle also moves its row
 * with ↑ ↓ (and Home / End) for keyboard users.
 */
import { GripVertical } from 'lucide-react';
import { useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './controls';

const DRAG_TYPE = 'application/x-anvil-reorder';

interface DragState {
  from: number;
  over?: number;
  after?: boolean;
}

/** Whether the pointer is in the lower half of the row. */
const lowerHalf = (e: DragEvent<HTMLElement>) => {
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientY > rect.top + rect.height / 2;
};

/**
 * Reordering for a list of `count` rows. `onMove(from, to)` moves the row at
 * `from` so it ends up at index `to`. Put `listRef` on the list, spread
 * `rows.rowProps(i)` on each row and `rows.handleProps(i)` on its `<DragHandle>`.
 */
export function useReorder<T extends HTMLElement = HTMLOListElement>(
  count: number,
  onMove: (from: number, to: number) => void,
) {
  const listRef = useRef<T>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const rowProps = (index: number, className?: string) => ({
    className: cx(
      className,
      drag?.over === index && drag.from !== index && (drag.after ? 'anvil-sort-after' : 'anvil-sort-before'),
      drag?.from === index && 'anvil-sort-dragging',
    ),
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!drag) return; // a drag from another list (or the outline)
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const after = lowerHalf(e);
      if (drag.over !== index || drag.after !== after) setDrag({ ...drag, over: index, after });
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!drag) return;
      e.preventDefault();
      let to = lowerHalf(e) ? index + 1 : index;
      if (drag.from < to) to -= 1;
      setDrag(null);
      if (to !== drag.from) onMove(drag.from, to);
    },
  });

  const handleProps = (index: number) => ({
    draggable: true,
    'data-reorder-handle': index,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(DRAG_TYPE, String(index));
      // Show the whole row under the pointer, not just the handle.
      const row = e.currentTarget.closest('li');
      if (row) {
        const rect = row.getBoundingClientRect();
        e.dataTransfer.setDragImage?.(row, e.clientX - rect.left, e.clientY - rect.top);
      }
      setDrag({ from: index });
    },
    onDragEnd: () => setDrag(null),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const targets: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: count - 1 };
      const target = targets[e.key];
      if (target === undefined) return;
      e.preventDefault();
      if (target < 0 || target >= count || target === index) return;
      onMove(index, target);
      // The rows re-render in their new order; keep the focus on the moved row's handle.
      requestAnimationFrame(() =>
        listRef.current?.querySelector<HTMLElement>(`[data-reorder-handle="${target}"]`)?.focus(),
      );
    },
  });

  return { listRef, rows: { rowProps, handleProps, dragging: drag !== null } };
}

/** Props for the rows and their drag handles. */
export type Reorder = ReturnType<typeof useReorder>['rows'];

/**
 * An `<ol>` whose rows can be reordered. `children` gets the row and handle
 * props; use it where a hook cannot go (e.g. one list per loop iteration).
 */
export function ReorderList({
  count,
  onMove,
  className,
  children,
}: {
  count: number;
  onMove: (from: number, to: number) => void;
  className?: string;
  children: (reorder: Reorder) => ReactNode;
}) {
  const { listRef, rows } = useReorder<HTMLOListElement>(count, onMove);
  return (
    <ol ref={listRef} className={className}>
      {children(rows)}
    </ol>
  );
}

/** Move the item at `from` to index `to`, in place. */
export function moveInArray<T>(list: T[], from: number, to: number): void {
  const [moved] = list.splice(from, 1);
  if (moved !== undefined) list.splice(to, 0, moved);
}

/** The grip a row is dragged by. Focus it and press ↑ ↓ to move the row with the keyboard. */
export function DragHandle({ label, ...props }: { label: string } & ReturnType<Reorder['handleProps']>) {
  return (
    <button
      type="button"
      className="anvil-drag-handle"
      aria-label={label}
      title={`${label}: drag, or press ↑ ↓`}
      {...props}
    >
      <GripVertical size={14} />
    </button>
  );
}
