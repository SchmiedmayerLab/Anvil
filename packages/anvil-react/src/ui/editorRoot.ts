//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createContext, type RefObject } from "react";

/** The root element of the editor a component belongs to; a page can hold several editors. */
export const EditorRootContext = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);

/** The session of the editor a component belongs to; it ends when the editor shows another store or is gone. */
export const EditorSessionContext = createContext<
  { readonly ended: boolean } | undefined
>(undefined);
