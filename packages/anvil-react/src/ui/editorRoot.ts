//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { usePortalContainer } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import {
  createContext,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

/** The root element of the editor a component belongs to; a page can hold several editors. */
export const EditorRootContext = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);

/** The session of the editor a component belongs to; it ends when the editor shows another store or is gone. */
export const EditorSessionContext = createContext<
  { readonly ended: boolean } | undefined
>(undefined);

/** The element the editor places for its menus and dialogs, or the `<dialog>` element around the editor. */
export const PortalContext = createContext<HTMLElement | undefined>(undefined);

/**
 * The element the editor's menus and dialogs render into: the `root` of the surrounding
 * `GroveProvider` when there is one inside the nearest `<dialog>` element around the editor, else
 * that `<dialog>` element, which stays usable while a modal dialog leaves the rest of the page inert,
 * else the editor's own element.
 */
export const usePortal = (): HTMLElement | undefined => {
  const own = use(PortalContext);
  const root = usePortalContainer<HTMLElement>();
  // Outside a modal `<dialog>` around the editor, content is inert.
  if (own?.localName === "dialog" && root && !own.contains(root)) return own;
  return root ?? own;
};

/** Whether a `<dialog>` element is open as a modal, which makes the rest of the page inert. */
const isModal = (dialog: Element) => {
  try {
    return dialog.matches(":modal");
  } catch {
    // Without support for the selector, no dialog counts as modal.
    return false;
  }
};

/**
 * The modal dialog on top, which leaves everything outside it inert: the one that holds the focus,
 * since the focus cannot leave it, or else the last one in the document.
 */
const topModal = (document: Document) => {
  const modals = [...document.querySelectorAll("dialog[open]")].filter(isModal);
  const { activeElement } = document;
  return (
    modals.findLast(
      (dialog) => !!activeElement && dialog.contains(activeElement),
    ) ?? modals.at(-1)
  );
};

/** Whether an element is displayed and visible, also where `checkVisibility` is missing. */
const isDisplayed = (root: HTMLElement) => {
  // Older browsers and test environments lack it.
  const { checkVisibility } = root as Partial<
    Pick<HTMLElement, "checkVisibility">
  >;
  if (checkVisibility)
    return checkVisibility.call(root, { visibilityProperty: true });
  const view = root.ownerDocument.defaultView;
  if (!view) return true;
  const { visibility } = view.getComputedStyle(root);
  if (visibility === "hidden" || visibility === "collapse") return false;
  for (let at: Element | null = root; at; at = at.parentElement)
    if (view.getComputedStyle(at).display === "none") return false;
  return true;
};

/**
 * Whether an editor is shown and usable: in the document, not hidden, inert or hidden from
 * assistive technology, and not behind the modal dialog on top.
 */
export const isAvailable = (root: HTMLElement): boolean => {
  if (!root.isConnected) return false;
  if (root.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  if (!isDisplayed(root)) return false;
  const modal = topModal(root.ownerDocument);
  return !modal || modal.contains(root);
};

/**
 * Whether the editor a component belongs to is available now, checked again before a menu entry
 * acts, since a change of style alone can hide the editor without a change the menu observes.
 */
export const useIsAvailable = (): (() => boolean) => {
  const rootRef = use(EditorRootContext);
  return () => {
    const root = rootRef?.current;
    return !root || isAvailable(root);
  };
};

/**
 * Closes a menu of the editor while it is open and the editor stops being available, for example
 * because the host hides it or opens a modal dialog over it.
 */
export const useCloseWhenHidden = (open: boolean, close: () => void) => {
  const rootRef = use(EditorRootContext);
  const closeRef = useRef(close);
  const openRef = useRef(open);
  useLayoutEffect(() => {
    closeRef.current = close;
    openRef.current = open;
  });
  useEffect(() => {
    const root = rootRef?.current;
    if (!open || !root) return undefined;
    const check = () => {
      if (!isAvailable(root)) closeRef.current();
    };
    // Hiding changes attributes around the editor, which style rules can depend on, or its size
    // to nothing. Entries check again before they act.
    const changes = new MutationObserver(check);
    changes.observe(root.ownerDocument.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    const sizes =
      typeof ResizeObserver === "undefined" ? undefined : (
        new ResizeObserver(check)
      );
    sizes?.observe(root);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
      // Still open at the last render: React disconnects the editor's effects while keeping its
      // state, as a hidden `<Activity>` does, so the menu must not open again when it returns.
      if (openRef.current) closeRef.current();
    };
  }, [open, rootRef]);
};
