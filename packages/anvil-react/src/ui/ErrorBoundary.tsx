//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { ErrorState } from "@schmiedmayerlab/grove-design-system/components/ErrorState";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useDocument, useEditor } from "../store/context";
import { Button } from "./controls";

interface Props {
  /** Shown in the console and the fallback, e.g. a field id or "Outline". */
  name: string;
  /** When this value changes, a crashed boundary tries rendering its children again. */
  resetKey?: unknown;
  fallback: (error: Error, retry: () => void) => ReactNode;
  children: ReactNode;
}

interface State {
  error?: Error;
  resetKey?: unknown;
}

/** Contains a crash (typically from a plugin or unusual data) to one part of the editor. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: Props,
    state: State,
  ): Partial<State> | null {
    return props.resetKey !== state.resetKey ?
        { resetKey: props.resetKey, error: undefined }
      : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[anvil] ${this.props.name} crashed`,
      error,
      info.componentStack,
    );
  }

  override render() {
    if (this.state.error)
      return this.props.fallback(this.state.error, () =>
        this.setState({ error: undefined }),
      );
    return this.props.children;
  }
}

/** Boundary for a whole pane: offers to undo the change that broke it, and retries after any change. */
export const PaneBoundary = ({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) => {
  const doc = useDocument();
  const { store } = useEditor();
  return (
    <ErrorBoundary
      name={name}
      resetKey={doc}
      fallback={(error) => (
        <ErrorState className="m-4 items-start justify-start">
          <span className="flex flex-col items-start gap-2">
            <strong>{name} could not be shown.</strong>
            <span>{error.message}</span>
            <Button
              size="sm"
              onClick={() => store.undo()}
              disabled={!store.getState().canUndo}
            >
              Undo last change
            </Button>
          </span>
        </ErrorState>
      )}
    >
      {children}
    </ErrorBoundary>
  );
};
