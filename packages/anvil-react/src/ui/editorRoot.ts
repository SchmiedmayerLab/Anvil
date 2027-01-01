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
  useEffectEvent,
} from "react";

/** The root element of the editor a component belongs to; a page can hold several editors. */
export const EditorRootContext = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);

/**
 * Marks the editor a component belongs to as used, or the editor the focus is in by now, for a
 * control that keeps a key from reaching the editor.
 */
export const EditorUseContext = createContext<(() => void) | undefined>(
  undefined,
);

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
 * Whether an editor is shown and usable: in the document, not hidden, inert or hidden from
 * assistive technology, and not behind an open modal dialog. Of several modal dialogs, each must
 * hold the editor.
 */
export const isAvailable = (root: HTMLElement): boolean =>
  root.isConnected &&
  !root.closest('[hidden], [inert], [aria-hidden="true"]') &&
  (!("checkVisibility" in root) ||
    root.checkVisibility({ visibilityProperty: true })) &&
  [...root.ownerDocument.querySelectorAll("dialog[open]")]
    .filter(isModal)
    .every((dialog) => dialog.contains(root));

/**
 * Closes a menu of the editor while it is open and the editor stops being available, for example
 * because the host hides it or opens a modal dialog over it.
 */
export const useCloseWhenHidden = (open: boolean, close: () => void) => {
  const rootRef = use(EditorRootContext);
  const onHidden = useEffectEvent(close);
  useEffect(() => {
    const root = rootRef?.current;
    if (!open || !root) return undefined;
    const check = () => {
      if (!isAvailable(root)) onHidden();
    };
    // Hiding changes attributes around the editor, or its size to nothing.
    const changes = new MutationObserver(check);
    changes.observe(root.ownerDocument.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "inert",
        "aria-hidden",
        "open",
        "style",
        "class",
      ],
    });
    const sizes =
      typeof ResizeObserver === "undefined" ? undefined : (
        new ResizeObserver(check)
      );
    sizes?.observe(root);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
    };
  }, [open, rootRef]);
};
