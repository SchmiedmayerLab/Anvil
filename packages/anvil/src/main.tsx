//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@schmiedmayerlab/anvil-react/styles.css";
import "./app.css";
import { App } from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("The page has no #root element");

createRoot(container).render(
  <StrictMode>
    <App uiLocale={navigator.language} />
  </StrictMode>,
);
