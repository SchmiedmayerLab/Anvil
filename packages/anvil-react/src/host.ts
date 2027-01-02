//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type EditorStore,
  type QuestionnaireResponseItem,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import { type ComponentType, type ReactNode } from "react";

/** Findings a host computed elsewhere, such as on a server, for one revision of the document. */
export interface ExternalIssues {
  /** The store whose questionnaire was checked. */
  store: EditorStore;
  /** The store revision the findings were computed for (`store.getState().revision`). */
  revision: number;
  issues: readonly ValidationIssue[];
}

/** An extra side panel tab that the host renders. */
export interface SidePanelDefinition {
  id: string;
  label: string;
  icon?: ComponentType<{ size?: number }>;
  /** Renders the panel. It can read the document and select items through the store. */
  render: (context: { store: EditorStore }) => ReactNode;
}

/** Exact editor content and synthetic answer data for a host result below Preview. */
export interface PreviewResultContext {
  questionnaire: string;
  revision: number;
  items: readonly QuestionnaireResponseItem[];
  language?: string;
}

export type PreviewResultRenderer = (
  context: PreviewResultContext,
) => ReactNode;
