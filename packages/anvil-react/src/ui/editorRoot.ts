//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { usePortalContainer } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import { createContext, type RefObject, use } from "react";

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
  if (own instanceof HTMLDialogElement && root && !own.contains(root))
    return own;
  return root ?? own;
};
