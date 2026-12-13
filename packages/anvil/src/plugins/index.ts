//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { definePlugin, type Plugin } from "@schmiedmayerlab/anvil-react";

/**
 * Anvil's own additions to the generic editor in anvil-core: custom item
 * controls, extension fields, item templates, validators and preview
 * renderers. See the anvil-react README for the plugin API.
 *
 * Empty for now; our custom extensions get added here.
 */
const anvilPlugin = definePlugin({
  id: "anvil",
  name: "Anvil",
});

/** Every plugin the app adds on top of anvil-core's defaults. */
export const appPlugins: readonly Plugin[] = [anvilPlugin];
