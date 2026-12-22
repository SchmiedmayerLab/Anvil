//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * A context menu: opens at a point, stays on screen, has submenus, and works
 * with the keyboard (arrows, Enter, Escape) as well as the mouse.
 */
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { ChevronRight } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";

export type MenuEntry =
  | {
      kind?: "item";
      id: string;
      label: string;
      icon?: ComponentType<{ size?: number }>;
      /** Shown on the right, e.g. "⌘D". */
      shortcut?: string;
      title?: string;
      disabled?: boolean;
      /** Destructive: shown in red. */
      danger?: boolean;
      onSelect?: () => void;
      submenu?: MenuEntry[];
    }
  | { kind: "separator"; id: string }
  | { kind: "heading"; id: string; label: string };

type ItemEntry = Extract<MenuEntry, { label: string; kind?: "item" }>;

const isItem = (entry: MenuEntry): entry is ItemEntry =>
  entry.kind === undefined || entry.kind === "item";
const MARGIN = 8;

const menuItems = (list: HTMLElement | null): HTMLElement[] =>
  list ?
    [
      ...list.querySelectorAll<HTMLElement>(
        ':scope > [role="menuitem"]:not(:disabled)',
      ),
    ]
  : [];

interface ListProps {
  entries: MenuEntry[];
  /** Where to open: a point (root menu) or beside a parent entry (submenu). */
  at: { x: number; y: number } | { beside: DOMRect };
  label?: string;
  onDone: () => void;
  /** Submenus: go back to the parent entry. */
  onBack?: () => void;
}

const MenuList = ({ entries, at, label, onDone, onBack }: ListProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{
    id: string;
    rect: DOMRect;
    focus: boolean;
  } | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);

  // Place the menu, then nudge it back on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if ("beside" in at) {
      left =
        at.beside.right + width + MARGIN <= vw ?
          at.beside.right
        : at.beside.left - width;
      top = at.beside.top - 6;
    } else {
      left = at.x + width + MARGIN <= vw ? at.x : at.x - width;
      top = at.y + height + MARGIN <= vh ? at.y : at.y - height;
    }
    setPosition({
      left: Math.max(MARGIN, Math.min(left, vw - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(top, vh - height - MARGIN)),
    });
    menuItems(el)[0]?.focus();
  }, [at]);

  const openSubmenu = (
    entry: ItemEntry,
    target: HTMLElement,
    focus: boolean,
  ) => {
    if (!entry.submenu || entry.disabled) return;
    setOpen({ id: entry.id, rect: target.getBoundingClientRect(), focus });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation(); // a submenu handles its own keys
    const items = menuItems(ref.current);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(i + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home") items[0]?.focus();
    else if (event.key === "End") items.at(-1)?.focus();
    else if (event.key === "ArrowRight") {
      const entry = entries.find(
        (x) => isItem(x) && x.id === items[i]?.dataset.id,
      );
      if (entry && isItem(entry) && items[i])
        openSubmenu(entry, items[i], true);
    } else if (event.key === "ArrowLeft" && onBack) onBack();
    else if (event.key === "Escape") {
      if (onBack) onBack();
      else onDone();
    } else if (event.key === "Tab") onDone();
    else return;
    event.preventDefault();
  };

  const sub =
    open ? entries.find((x) => isItem(x) && x.id === open.id) : undefined;
  return (
    <>
      <div
        ref={ref}
        className="anvil-menu anvil-context-menu"
        role="menu"
        aria-label={label}
        style={position ?? { left: -9999, top: -9999 }}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {entries.map((entry) => {
          if (entry.kind === "separator")
            return (
              <div
                key={entry.id}
                className="anvil-menu-separator"
                role="separator"
              />
            );
          if (entry.kind === "heading")
            return (
              <div key={entry.id} className="anvil-menu-heading">
                {entry.label}
              </div>
            );
          const Icon = entry.icon;
          return (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              data-id={entry.id}
              title={entry.title}
              disabled={entry.disabled}
              aria-haspopup={entry.submenu ? "menu" : undefined}
              aria-expanded={entry.submenu ? open?.id === entry.id : undefined}
              className={cn(
                "anvil-menu-item",
                entry.danger && "anvil-menu-danger",
                open?.id === entry.id && "anvil-menu-open",
              )}
              onMouseEnter={(event) => {
                // Hovering moves the keyboard focus too, so arrows continue from there.
                if (!entry.disabled) event.currentTarget.focus();
                if (entry.submenu)
                  openSubmenu(entry, event.currentTarget, false);
                else setOpen(null);
              }}
              onClick={(event) => {
                if (entry.submenu)
                  openSubmenu(entry, event.currentTarget, true);
                else {
                  onDone();
                  entry.onSelect?.();
                }
              }}
            >
              <span className="anvil-menu-icon">
                {Icon && <Icon size={15} />}
              </span>
              <span className="anvil-menu-label">{entry.label}</span>
              {entry.shortcut && (
                <kbd className="anvil-menu-shortcut">{entry.shortcut}</kbd>
              )}
              {entry.submenu && (
                <ChevronRight size={14} className="anvil-menu-more" />
              )}
            </button>
          );
        })}
      </div>
      {open && sub && isItem(sub) && sub.submenu && (
        <SubmenuList
          key={open.id}
          entries={sub.submenu}
          rect={open.rect}
          focus={open.focus}
          label={sub.label}
          onDone={onDone}
          onBack={() => {
            setOpen(null);
            menuItems(ref.current)
              .find((el) => el.dataset.id === sub.id)
              ?.focus();
          }}
        />
      )}
    </>
  );
};

/** A submenu: takes focus only when opened from the keyboard or by a click. */
const SubmenuList = ({
  rect,
  focus,
  ...rest
}: Omit<ListProps, "at"> & { rect: DOMRect; focus: boolean }) => {
  const [at] = useState(() => ({ beside: rect }));
  const ref = useRef<HTMLDivElement>(null);
  const restoreRef = useRef(document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    // MenuList focuses its first item; when the pointer merely hovers, keep focus where it was.
    if (!focus) restoreRef.current?.focus();
  }, [focus]);
  return (
    <div ref={ref} className="anvil-submenu">
      <MenuList {...rest} at={at} />
    </div>
  );
};

export interface ContextMenuProps {
  x: number;
  y: number;
  entries: MenuEntry[];
  /** Accessible name, e.g. "Actions for “Weight”". */
  label?: string;
  onClose: () => void;
}

/** A context menu at a point. It closes on Escape, a click outside, scrolling or resizing. */
export const ContextMenu = ({
  x,
  y,
  entries,
  label,
  onClose,
}: ContextMenuProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [at] = useState(() => ({ x, y }));
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) closeRef.current();
    };
    const dismiss = () => closeRef.current();
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, []);
  return (
    <div ref={ref} className="anvil-context-root">
      <MenuList
        entries={entries}
        at={at}
        label={label}
        onDone={() => closeRef.current()}
      />
    </div>
  );
};
