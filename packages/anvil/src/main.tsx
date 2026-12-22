//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { GroveProvider } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import { type ComponentProps, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { App } from "./App";

// The app has no routes; links are plain anchors.
const router = { Link: (props: ComponentProps<"a">) => <a {...props} /> };

const container = document.getElementById("root");
if (!container) throw new Error("The page has no #root element");

createRoot(container).render(
  <StrictMode>
    <GroveProvider router={router} colorScheme="system">
      <App uiLocale={navigator.language} />
    </GroveProvider>
  </StrictMode>,
);
