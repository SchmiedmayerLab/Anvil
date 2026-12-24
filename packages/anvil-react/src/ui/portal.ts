//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createContext, use, type RefObject } from "react";

/**
 * The element inside the editor that its menus and dialogs portal into. It sits inside the
 * host's `GroveProvider`, so portaled content takes that provider's light or dark theme;
 * `document.body` would not. Grove's own themed portal container, which grove-ts does not
 * have yet, would replace it.
 */
export const PortalContext = createContext<HTMLElement | undefined>(undefined);

export const usePortal = (): HTMLElement | undefined => use(PortalContext);

/** The root element of the editor a component belongs to; a page can hold several editors. */
export const EditorRootContext = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);
