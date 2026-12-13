//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type EditorStore,
  type Questionnaire,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { AnvilEditor, type SidePanelDefinition, useValidation } from "../src";
import { at } from "./helpers";

afterEach(cleanup);

const questionnaire: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  item: [
    { linkId: "mood", type: "string", text: "Mood" },
    { linkId: "sleep", type: "boolean", text: "Slept well?" },
  ],
};

const serverIssue: ValidationIssue = {
  severity: "error",
  code: "server-rule",
  message: "The server rejects this text.",
  path: "Questionnaire.item[1].text",
  source: "server",
};

/** Shows the issues the editor merged, so a test can read them. */
const IssueList = () => {
  const { issues } = useValidation();
  return (
    <ul aria-label="merged issues">
      {issues.map((issue) => (
        <li key={`${issue.code}:${issue.path}`}>{issue.message}</li>
      ))}
    </ul>
  );
};

const renderWithIssues = (store: EditorStore, revision: number) =>
  render(
    <AnvilEditor
      store={store}
      externalIssues={{ revision, issues: [serverIssue] }}
      toolbar={{ end: <IssueList /> }}
    />,
  );

describe("external issues", () => {
  it("shows findings for the current revision at their item", () => {
    const store = createEditorStore(questionnaire);
    renderWithIssues(store, store.getState().revision);
    expect(screen.getByText("The server rejects this text.")).toBeTruthy();
    act(() => {
      store.selectPath([1]);
    });
    expect(
      screen.getAllByText("The server rejects this text.").length,
    ).toBeGreaterThan(1);
  });

  it("hides findings as stale when the document changes, and shows them again after undo", () => {
    const store = createEditorStore(questionnaire);
    renderWithIssues(store, store.getState().revision);
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Changed";
      });
    });
    expect(screen.queryByText("The server rejects this text.")).toBeNull();
    act(() => {
      store.undo();
    });
    expect(screen.getByText("The server rejects this text.")).toBeTruthy();
  });

  it("ignores findings computed for another revision", () => {
    const store = createEditorStore(questionnaire);
    renderWithIssues(store, store.getState().revision + 1);
    expect(screen.queryByText("The server rejects this text.")).toBeNull();
  });
});

describe("side panels", () => {
  it("adds a host tab that can select an item through the store", () => {
    const store = createEditorStore(questionnaire);
    const panel: SidePanelDefinition = {
      id: "graph",
      label: "Graph",
      render: ({ store: panelStore }) => (
        <button type="button" onClick={() => panelStore.selectPath([1])}>
          Show the sleep question
        </button>
      ),
    };
    render(<AnvilEditor store={store} sidePanels={[panel]} />);
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    expect(screen.getByRole("tab", { name: "Graph" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Show the sleep question" }),
    );
    expect(store.getState().selection).toBe(
      at(store.getState().document.items, 1).uid,
    );
  });
});

describe("toolbar", () => {
  it("renders host content at the start and the end", () => {
    render(
      <AnvilEditor
        store={createEditorStore(questionnaire)}
        toolbar={{
          start: <span>Brand</span>,
          end: <button type="button">Save</button>,
        }}
      />,
    );
    expect(screen.getByText("Brand")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });
});

describe("changes", () => {
  it("reports every document change and nothing else", () => {
    const store = createEditorStore(questionnaire);
    const onChange = vi.fn();
    render(<AnvilEditor store={store} onChange={onChange} />);
    act(() => {
      store.selectPath([0]);
    });
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Mood check";
      });
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ title: "Mood check" });
  });

  it("writes nothing to browser storage", () => {
    window.localStorage.clear();
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Stored?";
      });
    });
    expect(window.localStorage.length).toBe(0);
  });
});
