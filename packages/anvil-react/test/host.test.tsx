//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  moveItem,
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
import { useLayoutEffect } from "react";
import {
  AnvilEditor,
  defaultPlugins,
  definePlugin,
  type PreviewItemProps,
  type SidePanelDefinition,
  useValidation,
} from "../src";
import { at, isChecked } from "./helpers";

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
      externalIssues={{ store, revision, issues: [serverIssue] }}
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

  it("ignores findings from a replaced store at the same revision", () => {
    const store = createEditorStore(questionnaire);
    const replacement = createEditorStore(questionnaire);
    const findings = { store, revision: 0, issues: [serverIssue] };
    const editor = (activeStore: EditorStore) => (
      <AnvilEditor
        store={activeStore}
        externalIssues={findings}
        toolbar={{ end: <IssueList /> }}
      />
    );
    const { rerender } = render(editor(store));
    expect(screen.getByText(serverIssue.message)).toBeTruthy();
    expect(replacement.getState().revision).toBe(store.getState().revision);
    rerender(editor(replacement));
    expect(screen.queryByText(serverIssue.message)).toBeNull();
  });

  it("ignores findings computed for another revision", () => {
    const store = createEditorStore(questionnaire);
    renderWithIssues(store, store.getState().revision + 1);
    expect(screen.queryByText("The server rejects this text.")).toBeNull();
  });

  it("never maps a restored finding through the previous item order", () => {
    const store = createEditorStore(questionnaire);
    const expectedUID = at(store.getState().document.items, 1).uid;
    const seen: Array<string | undefined> = [];
    const Probe = () => {
      const { issues, uidOf } = useValidation();
      useLayoutEffect(() => {
        const issue = issues.find(({ code }) => code === serverIssue.code);
        if (issue) seen.push(uidOf.get(issue));
      }, [issues, uidOf]);
      return null;
    };
    render(
      <AnvilEditor
        store={store}
        externalIssues={{ store, revision: 0, issues: [serverIssue] }}
        toolbar={{ end: <Probe /> }}
      />,
    );
    act(() => {
      store.update((draft) => {
        draft.items.reverse();
      });
    });
    seen.length = 0;
    act(() => {
      store.undo();
    });
    expect(seen).not.toHaveLength(0);
    expect(new Set(seen)).toEqual(new Set([expectedUID]));
  });
});

describe("JSON and preview sessions", () => {
  it("clears a pending JSON edit when the host opens another questionnaire", () => {
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: { value: '{"resourceType":"Questionnaire","title":"Old draft"}' },
    });
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
    act(() => {
      store.load(
        { ...questionnaire, title: "Host replacement" },
        { resetHistory: true },
      );
    });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON").value,
    ).toContain("Host replacement");
  });

  it("refuses a pending JSON edit when a visual edit changed its base", () => {
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: { value: '{"resourceType":"Questionnaire","title":"Old draft"}' },
    });
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Visual edit";
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.questionnaire().title).toBe("Visual edit");
    expect(
      screen.getByText(/changed while you were editing JSON/),
    ).toBeTruthy();
  });

  it("uses the rendered JSON revision for a first edit batched with a host update", () => {
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const textarea =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    const editedJson = textarea.value.replace('"Mood"', '"Draft mood"');
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Host edit";
      });
      expect(textarea.value).not.toContain("Host edit");
      fireEvent.change(textarea, { target: { value: editedJson } });
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.questionnaire().title).toBe("Host edit");
    expect(
      screen.getByText(/changed while you were editing JSON/),
    ).toBeTruthy();
  });

  it.each(["before", "with"])(
    "returns to live JSON when a host edit renders %s a draft revert",
    (timing) => {
      const store = createEditorStore(questionnaire);
      render(<AnvilEditor store={store} />);
      fireEvent.click(screen.getByRole("button", { name: "JSON" }));
      const textarea =
        screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
      const original = textarea.value;
      fireEvent.change(textarea, {
        target: { value: original.replace('"Mood"', '"Draft mood"') },
      });
      expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();

      const hostEdit = () =>
        store.updateRoot((draft) => {
          draft.title = "Live title";
        });
      const revert = () =>
        fireEvent.change(textarea, { target: { value: original } });
      if (timing === "before") {
        act(hostEdit);
        expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
        revert();
      } else {
        act(() => {
          hostEdit();
          revert();
        });
      }
      expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
      expect(textarea.value).toContain("Live title");
    },
  );

  it.each(["load", "store swap", "reset"])(
    "ignores delayed custom answers after %s with the same item UIDs",
    async (replacement) => {
      const store = createEditorStore(questionnaire);
      const document = store.getState().document;
      let finish: (() => Promise<void>) | undefined;
      const DeferredControl = ({ answers, setAnswers }: PreviewItemProps) => (
        <button
          type="button"
          onClick={() => {
            finish = async () => {
              await Promise.resolve();
              setAnswers([{ type: "String", value: "Late answer" }]);
            };
          }}
        >
          {typeof answers[0]?.value === "string" ?
            answers[0].value
          : "No answer"}
        </button>
      );
      const plugin = definePlugin({
        id: "deferred-answer",
        previewRenderers: [
          {
            id: "deferred-answer",
            matches: (item) => item.linkId === "mood",
            component: DeferredControl,
          },
        ],
      });
      const plugins = [...defaultPlugins, plugin];
      const editor = (activeStore: EditorStore) => (
        <AnvilEditor store={activeStore} plugins={plugins} />
      );
      const { rerender } = render(editor(store));
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      fireEvent.click(screen.getByRole("button", { name: "No answer" }));
      expect(finish).toBeTypeOf("function");

      await act(async () => {
        if (replacement === "load") store.load(document);
        else if (replacement === "store swap")
          rerender(editor(createEditorStore(document)));
        else
          fireEvent.click(
            screen.getByRole("button", { name: "Reset answers" }),
          );
        await finish?.();
      });
      expect(screen.queryByRole("button", { name: "Late answer" })).toBeNull();
      // Invoke the retained callback again once the replacement has rendered.
      await act(async () => {
        await finish?.();
      });
      expect(screen.getByRole("button", { name: "No answer" })).toBeTruthy();
    },
  );

  it("syncs autocomplete with current defaults and clears search on a store swap", () => {
    const store = createEditorStore({
      ...questionnaire,
      item: [
        {
          linkId: "mood",
          type: "choice",
          text: "Mood",
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
              valueCodeableConcept: { coding: [{ code: "autocomplete" }] },
            },
          ],
          answerOption: [
            { valueCoding: { code: "rested", display: "Rested" } },
            { valueCoding: { code: "energized", display: "Energized" } },
          ],
          initial: [{ valueCoding: { code: "rested", display: "Rested" } }],
        },
        {
          linkId: "sleep",
          type: "string",
          text: "Sleep notes",
          enableWhen: [
            {
              question: "mood",
              operator: "=",
              answerCoding: { code: "energized" },
            },
          ],
        },
      ],
    });
    const { rerender } = render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const search = () =>
      screen.getByPlaceholderText<HTMLInputElement>("Start typing…");
    expect(search().value).toBe("Rested");
    expect(screen.queryByLabelText("Sleep notes")).toBeNull();
    act(() => {
      store.updateItem(at(store.getState().document.items, 0).uid, (item) => {
        item.initial = [
          { valueCoding: { code: "energized", display: "Energized" } },
        ];
      });
    });
    expect(screen.getByLabelText("Sleep notes")).toBeTruthy();
    expect(search().value).toBe("Energized");

    const document = store.getState().document;
    fireEvent.change(search(), { target: { value: "Res" } });
    expect(search().value).toBe("Res");
    rerender(<AnvilEditor store={createEditorStore(document)} />);
    expect(search().value).toBe("Energized");

    fireEvent.change(search(), { target: { value: "Rested" } });
    expect(search().value).toBe("Rested");
    expect(screen.queryByLabelText("Sleep notes")).toBeNull();
    rerender(<AnvilEditor store={createEditorStore(document)} />);
    expect(search().value).toBe("Energized");
    expect(screen.getByLabelText("Sleep notes")).toBeTruthy();
  });

  it("uses live defaults for unanswered items and preserves intentional clears", () => {
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const input = () => screen.getByLabelText<HTMLInputElement>("Mood");
    const moodUid = at(store.getState().document.items, 0).uid;
    const setDefault = (text: string) =>
      act(() => {
        store.updateItem(moodUid, (item) => {
          item.initial = [{ valueString: text }];
        });
      });

    expect(input().value).toBe("");
    setDefault("Rested");
    expect(input().value).toBe("Rested");
    fireEvent.change(input(), { target: { value: "" } });
    setDefault("Energized");
    expect(input().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Reset answers" }));
    expect(input().value).toBe("Energized");
  });

  it.each(["choice", "open-choice"] as const)(
    "keeps valid %s selections across moves and forgets removed or excess selections",
    (type) => {
      const store = createEditorStore({
        ...questionnaire,
        item: [
          {
            linkId: "mood",
            type,
            text: "Mood",
            repeats: true,
            answerOption: [
              ...["Rested", "Energized", "Relaxed"].map((display) => ({
                valueCoding: { code: display.toLowerCase(), display },
              })),
            ],
          },
          { linkId: "group", type: "group", text: "Group" },
          ...["Rested", "Energized", "Relaxed"].map((value) => ({
            linkId: value,
            type: "string" as const,
            text: `${value} notes`,
            enableWhen: [
              {
                question: "mood",
                operator: "=" as const,
                answerCoding: { code: value.toLowerCase() },
              },
            ],
          })),
        ],
      });
      render(<AnvilEditor store={store} />);
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      for (const name of ["Rested", "Energized", "Relaxed"]) {
        fireEvent.click(screen.getByRole("checkbox", { name }));
        expect(screen.getByLabelText(`${name} notes`)).toBeTruthy();
      }
      const items = store.getState().document.items;
      const moodUid = at(items, 0).uid;
      act(() => {
        store.update((doc) => {
          moveItem(doc, moodUid, { parentUid: at(items, 1).uid, index: 0 });
        });
        store.updateItem(moodUid, (item) => {
          item.answerOption?.shift();
        });
      });
      expect(screen.queryByLabelText("Rested notes")).toBeNull();
      expect(screen.getByLabelText("Energized notes")).toBeTruthy();
      expect(screen.getByLabelText("Relaxed notes")).toBeTruthy();
      if (type === "open-choice") {
        const other = screen.getByPlaceholderText<HTMLInputElement>("Other…");
        expect(other.value).toBe("");
        fireEvent.change(other, { target: { value: "My own answer" } });
        act(() =>
          store.updateRoot((root) => {
            root.title = "Mood study";
          }),
        );
        expect(other.value).toBe("My own answer");
      }

      act(() =>
        store.updateItem(moodUid, (item) => {
          item.repeats = false;
        }),
      );
      expect(screen.getByLabelText("Energized notes")).toBeTruthy();
      expect(screen.queryByLabelText("Relaxed notes")).toBeNull();
      act(() =>
        store.updateItem(moodUid, (item) => {
          item.answerOption?.unshift({
            valueCoding: { code: "rested", display: "Rested" },
          });
          item.repeats = true;
        }),
      );
      expect(screen.queryByLabelText("Rested notes")).toBeNull();
      expect(screen.queryByLabelText("Relaxed notes")).toBeNull();
    },
  );

  it("reconciles a selection when its contained value set changes", () => {
    const coding = { code: "rested", display: "Rested" };
    const valueSet = {
      resourceType: "ValueSet",
      id: "moods",
      status: "draft",
      expansion: { contains: [coding] },
    };
    const store = createEditorStore({
      ...questionnaire,
      contained: [valueSet],
      item: [
        {
          linkId: "mood",
          type: "choice",
          text: "Mood",
          answerValueSet: "#moods",
        },
        {
          linkId: "notes",
          type: "string",
          text: "Notes",
          enableWhen: [
            { question: "mood", operator: "=", answerCoding: coding },
          ],
        },
      ],
    });
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(screen.getByRole("radio", { name: "Rested" }));
    expect(screen.getByLabelText("Notes")).toBeTruthy();
    act(() =>
      store.updateRoot((root) => {
        root.contained = [{ ...valueSet, expansion: { contains: [] } }];
      }),
    );
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("keeps manual string answers while an external value set is unresolved", () => {
    const store = createEditorStore({
      ...questionnaire,
      item: [
        {
          linkId: "mood",
          type: "string",
          text: "Mood",
          answerValueSet: "https://example.org/ValueSet/moods",
        },
        {
          linkId: "notes",
          type: "string",
          text: "Notes",
          enableWhen: [
            { question: "mood", operator: "=", answerString: "Rested" },
          ],
        },
      ],
    });
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const mood = screen.getByLabelText<HTMLInputElement>("Mood");
    expect(screen.queryByLabelText("Notes")).toBeNull();
    fireEvent.change(mood, { target: { value: "Rested" } });
    expect(mood.value).toBe("Rested");
    expect(screen.getByLabelText("Notes")).toBeTruthy();

    act(() =>
      store.updateItem(at(store.getState().document.items, 0).uid, (item) => {
        delete item.answerValueSet;
        item.answerOption = [{ valueString: "Energized" }];
      }),
    );
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("keeps repeating Other text when a matching option is added, toggled and removed", () => {
    const store = createEditorStore({
      ...questionnaire,
      item: [
        {
          linkId: "mood",
          type: "open-choice",
          text: "Mood",
          repeats: true,
          answerOption: [{ valueString: "Rested" }],
        },
        {
          linkId: "notes",
          type: "string",
          text: "Notes",
          enableWhen: [
            { question: "mood", operator: "=", answerString: "Calm" },
          ],
        },
      ],
    });
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const other = screen.getByPlaceholderText<HTMLInputElement>("Other…");
    fireEvent.change(other, { target: { value: "Calm" } });
    const moodUid = at(store.getState().document.items, 0).uid;
    act(() =>
      store.updateItem(moodUid, (item) => {
        item.answerOption?.push({ valueString: "Calm" });
      }),
    );
    const calm = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Calm",
    });
    const rested = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Rested",
    });
    expect(isChecked(calm)).toBe(false);
    expect(other.value).toBe("Calm");
    fireEvent.click(rested);
    expect(isChecked(rested)).toBe(true);
    expect(isChecked(calm)).toBe(false);
    expect(other.value).toBe("Calm");
    fireEvent.click(calm);
    expect(isChecked(calm)).toBe(true);
    expect(other.value).toBe("Calm");
    fireEvent.click(calm);
    expect(isChecked(calm)).toBe(false);
    expect(other.value).toBe("Calm");
    fireEvent.click(calm);
    act(() =>
      store.updateItem(moodUid, (item) => {
        item.answerOption?.pop();
      }),
    );
    expect(isChecked(rested)).toBe(true);
    expect(other.value).toBe("Calm");
    expect(screen.getByLabelText("Notes")).toBeTruthy();
    fireEvent.change(other, { target: { value: "" } });
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("drops an overridden answer whose value type no longer matches the question", () => {
    const store = createEditorStore({
      ...questionnaire,
      item: [
        { linkId: "mood", type: "string", text: "Mood" },
        {
          linkId: "notes",
          type: "string",
          text: "Notes",
          enableWhen: [
            { question: "mood", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    });
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.change(screen.getByLabelText("Mood"), {
      target: { value: "Rested" },
    });
    expect(screen.getByLabelText("Notes")).toBeTruthy();
    const moodUid = at(store.getState().document.items, 0).uid;
    act(() =>
      store.updateItem(moodUid, (item) => {
        item.type = "boolean";
      }),
    );
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("clears preview answers after a store swap even with the same item UIDs", () => {
    const store = createEditorStore(questionnaire);
    const replacement = createEditorStore(store.getState().document);
    const { rerender } = render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const input = () => screen.getByLabelText<HTMLInputElement>("Mood");
    fireEvent.change(input(), { target: { value: "Rested" } });
    expect(input().value).toBe("Rested");
    rerender(<AnvilEditor store={replacement} />);
    expect(input().value).toBe("");
  });

  it("keeps preview answers and evaluates conditions after renaming a linkId", () => {
    const store = createEditorStore({
      ...questionnaire,
      item: [
        { linkId: "mood", type: "string", text: "Mood" },
        {
          linkId: "sleep",
          type: "string",
          text: "Sleep notes",
          enableWhen: [
            { question: "mood", operator: "=", answerString: "Rested" },
          ],
        },
      ],
    });
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const input = () => screen.getByLabelText<HTMLInputElement>("Mood");
    expect(screen.queryByLabelText("Sleep notes")).toBeNull();
    fireEvent.change(input(), { target: { value: "Rested" } });
    expect(screen.getByLabelText("Sleep notes")).toBeTruthy();
    act(() => {
      store.update((draft) => {
        at(draft.items, 0).data.linkId = "renamed-mood";
        const conditions = at(draft.items, 1).data.enableWhen ?? [];
        at(conditions, 0).question = "renamed-mood";
      });
    });
    expect(input().value).toBe("Rested");
    expect(screen.getByLabelText("Sleep notes")).toBeTruthy();
  });

  it("keeps preview answers through edits and resets them on load", () => {
    const store = createEditorStore(questionnaire);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const input = () => screen.getByLabelText<HTMLInputElement>("Mood");
    fireEvent.change(input(), { target: { value: "Rested" } });
    expect(input().value).toBe("Rested");
    act(() => {
      store.updateRoot((draft) => {
        draft.title = "Visual edit";
      });
    });
    expect(input().value).toBe("Rested");
    act(() => {
      store.load(questionnaire);
    });
    expect(input().value).toBe("");
  });
});

describe("side panels", () => {
  it("omits the built-in JSON panel while keeping host and editor controls usable", () => {
    const store = createEditorStore(JSON.stringify(questionnaire));
    const panel: SidePanelDefinition = {
      id: "graph",
      label: "Graph",
      render: () => "Host graph",
    };
    render(
      <AnvilEditor
        store={store}
        showJsonPanel={false}
        sidePanels={[panel]}
        externalIssues={{ store, revision: 0, issues: [serverIssue] }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "JSON", hidden: true }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByLabelText("Mood")).toBeTruthy();
    expect(
      screen.queryByRole("tab", { name: "JSON", hidden: true }),
    ).toBeNull();
    expect(screen.queryByLabelText("Questionnaire JSON")).toBeNull();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Issues/ }));
    expect(
      screen.getByRole("button", { name: /The server rejects this text/ }),
    ).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Graph" }));
    expect(screen.getByText("Host graph")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Edited visually" },
    });
    expect(store.questionnaire().title).toBe("Edited visually");
    expect(screen.getByText("Host graph")).toBeTruthy();
  });

  it("closes an open JSON panel when disabled and reopens from the saved document", () => {
    const original = JSON.stringify(questionnaire);
    const store = createEditorStore(original);
    const { rerender } = render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    expect(screen.getByRole("tab", { name: "JSON" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: { value: original.replace("Mood", "Unapplied draft") },
    });
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();

    rerender(<AnvilEditor store={store} showJsonPanel={false} />);
    expect(
      screen.queryByRole("complementary", { name: "Side panel" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Questionnaire JSON")).toBeNull();
    expect(store.text()).toBe(original);

    rerender(<AnvilEditor store={store} showJsonPanel />);
    expect(screen.queryByLabelText("Questionnaire JSON")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    expect(screen.getByLabelText("Questionnaire JSON")).toHaveProperty(
      "value",
      original,
    );
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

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
    // The brand and the title share the start group, which spaces them apart.
    expect(screen.getByText("Brand").parentElement).toBe(
      document.querySelector(".anvil-doc-title")?.parentElement,
    );
    expect(screen.getByText("Brand").parentElement?.classList).toContain(
      "anvil-toolbar-start",
    );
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
