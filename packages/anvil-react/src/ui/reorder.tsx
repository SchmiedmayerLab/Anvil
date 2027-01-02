//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Drag-to-reorder for short lists in the inspector (answer options, value set
 * codes, units). Rows are dragged by a handle; the handle also moves its row
 * with ↑ ↓ (and Home / End) for keyboard users.
 */
import { Button } from "@schmiedmayerlab/grove-design-system/components/Button";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { GripVertical } from "lucide-react";
import {
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

const DRAG_TYPE = "application/x-anvil-reorder";

interface DragState {
  from: number;
  over?: number;
  after?: boolean;
}

/** Whether the pointer is in the lower half of the row. */
const lowerHalf = (event: DragEvent<HTMLElement>) => {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2;
};

/**
 * Reordering for a list of `count` rows. `onMove(from, to)` moves the row at
 * `from` so it ends up at index `to`. Put `listRef` on the list, spread
 * `rows.rowProps(i)` on each row and `rows.handleProps(i)` on its `<DragHandle>`.
 */
export const useReorder = <T extends HTMLElement = HTMLOListElement>(
  count: number,
  onMove: (from: number, to: number) => void,
) => {
  const listRef = useRef<T>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const rowProps = (index: number, className?: string) => ({
    className: cn(
      className,
      drag?.over === index &&
        drag.from !== index &&
        (drag.after ? "anvil-sort-after" : "anvil-sort-before"),
      drag?.from === index && "anvil-sort-dragging",
    ),
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!drag) return; // a drag from another list (or the outline)
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const after = lowerHalf(event);
      if (drag.over !== index || drag.after !== after)
        setDrag({ ...drag, over: index, after });
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!drag) return;
      event.preventDefault();
      let to = lowerHalf(event) ? index + 1 : index;
      if (drag.from < to) to -= 1;
      setDrag(null);
      if (to !== drag.from) onMove(drag.from, to);
    },
  });

  const handleProps = (index: number) => ({
    draggable: true,
    "data-reorder-handle": index,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(DRAG_TYPE, String(index));
      // Show the whole row under the pointer, not just the handle.
      const row = event.currentTarget.closest("li");
      // Some environments, such as jsdom, do not implement setDragImage.
      if (row && "setDragImage" in event.dataTransfer) {
        const rect = row.getBoundingClientRect();
        event.dataTransfer.setDragImage(
          row,
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
      }
      setDrag({ from: index });
    },
    onDragEnd: () => setDrag(null),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented) return;
      const targets: Record<string, number> = {
        ArrowUp: index - 1,
        ArrowDown: index + 1,
        Home: 0,
        End: count - 1,
      };
      const target = targets[event.key];
      if (target === undefined) return;
      event.preventDefault();
      if (target < 0 || target >= count || target === index) return;
      onMove(index, target);
      // The rows re-render in their new order; keep the focus on the moved row's handle.
      requestAnimationFrame(() =>
        listRef.current
          ?.querySelector<HTMLElement>(`[data-reorder-handle="${target}"]`)
          ?.focus(),
      );
    },
  });

  return { listRef, rows: { rowProps, handleProps, dragging: drag !== null } };
};

/** Props for the rows and their drag handles. */
export type Reorder = ReturnType<typeof useReorder>["rows"];

/**
 * An `<ol>` whose rows can be reordered. `children` gets the row and handle
 * props; use it where a hook cannot go (e.g. one list per loop iteration).
 */
export const ReorderList = ({
  count,
  onMove,
  className,
  children,
}: {
  count: number;
  onMove: (from: number, to: number) => void;
  className?: string;
  children: (reorder: Reorder) => ReactNode;
}) => {
  const { listRef, rows } = useReorder(count, onMove);
  return (
    <ol ref={listRef} className={className}>
      {children(rows)}
    </ol>
  );
};

/** Move the item at `from` to index `to`, in place. */
export const moveInArray = (
  list: unknown[],
  from: number,
  to: number,
): void => {
  const [moved] = list.splice(from, 1);
  if (moved !== undefined) list.splice(to, 0, moved);
};

/** The grip a row is dragged by. Focus it and press ↑ ↓ to move the row with the keyboard. */
export const DragHandle = ({
  label,
  ...props
}: { label: string } & ReturnType<Reorder["handleProps"]>) => (
  <Button
    variant="ghost"
    size={null}
    className="text-muted-foreground h-7 w-4.5 flex-none cursor-grab rounded-sm p-0 active:cursor-grabbing"
    aria-label={label}
    title={`${label}: drag, or press ↑ ↓`}
    {...props}
  >
    <GripVertical size={14} />
  </Button>
);
