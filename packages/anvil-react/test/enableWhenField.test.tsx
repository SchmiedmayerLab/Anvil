//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  toQuestionnaire,
  walkItems,
  type Questionnaire,
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LONG_TEXT =
  "Which of the following colors describes the sample best, in your opinion?";

const questions: QuestionnaireItem[] = [
  { linkId: "smoke", type: "boolean", text: "Smoker?" },
  {
    linkId: "color",
    type: "choice",
    text: LONG_TEXT,
    answerOption: [
      { valueCoding: { code: "red", display: "Red" } },
      { valueCoding: { code: "blue", display: "Blue" } },
      { valueCoding: {} },
    ],
  },
  { linkId: "count", type: "integer", text: "Count" },
  {
    linkId: "size",
    type: "open-choice",
    answerOption: [{ valueString: "S" }, { valueString: "M" }],
  },
  { linkId: "free", type: "choice", text: "Free choice" },
  { linkId: "file", type: "attachment", text: "File" },
  { linkId: "info", type: "display", text: "Info" },
];

/** Renders the editor with `target` selected after `before` and returns helpers for its conditions. */
const setup = (target: QuestionnaireItem, before = questions) => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    item: [...before, target],
  } satisfies Questionnaire);
  const utils = render(<AnvilEditor store={store} />);
  let uid: string | undefined;
  walkItems(store.getState().document.items, (i) => {
    if (i.data.linkId === target.linkId) uid = i.uid;
    return undefined;
  });
  act(() => store.select(defined(uid, "the target uid")));
  const exported = () =>
    defined(
      toQuestionnaire(store.getState().document).item?.find(
        (i) => i.linkId === target.linkId,
      ),
      "the exported target",
    );
  const field = () =>
    defined(
      utils.container.querySelector<HTMLElement>(".anvil-condition-list")
        ?.parentElement,
      "the conditions field",
    );
  const row = (index: number) =>
    at(
      [
        ...utils.container.querySelectorAll<HTMLElement>(
          ".anvil-condition-list > li",
        ),
      ],
      index,
    );
  const select = (container: HTMLElement, name: string) =>
    within(container).getByRole<HTMLSelectElement>("combobox", { name });
  const change = (element: HTMLElement, value: string) =>
    fireEvent.change(element, { target: { value } });
  return { ...utils, store, exported, field, row, select, change };
};

describe("enableWhen field", () => {
  it("adds conditions against the first question and combines them", () => {
    const { getByRole, exported, field, select, change } = setup({
      linkId: "t",
      type: "string",
    });
    expect(field().textContent).toContain("No conditions.");
    const add = getByRole("button", { name: "Add condition" });
    fireEvent.click(add);
    expect(exported().enableWhen).toEqual([
      { question: "smoke", operator: "=", answerBoolean: true },
    ]);
    expect(exported().enableBehavior).toBeUndefined();
    fireEvent.click(add);
    expect(exported().enableBehavior).toBe("all");

    const combine = select(field(), "Combine conditions");
    change(combine, "any");
    expect(exported().enableBehavior).toBe("any");
    change(combine, "");
    expect(exported().enableBehavior).toBeUndefined();
  });

  it("compares with the time of an option as Grove records it", () => {
    const { getByRole, exported, row, select } = setup(
      { linkId: "t", type: "string" },
      [
        {
          linkId: "when",
          type: "choice",
          answerOption: [
            { valueTime: "12:00:00.100" },
            { valueTime: "13:00:00" },
          ],
        },
      ],
    );
    fireEvent.click(getByRole("button", { name: "Add condition" }));
    expect(exported().enableWhen).toEqual([
      { question: "when", operator: "=", answerTime: "12:00:00.1" },
    ]);
    expect(select(row(0), "Answer").value).toBe("0");
  });

  it("offers only questions with a linkId and shortens long labels", () => {
    const { row, select } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [{ question: "count", operator: ">", answerInteger: 2 }],
    });
    const options = within(select(row(0), "Condition 1 question"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual([
      "(choose a question)",
      "smoke — Smoker?",
      `color — ${LONG_TEXT.slice(0, 50)}…`,
      "count — Count",
      "size",
      "free — Free choice",
      "file — File",
    ]);
    expect(
      within(select(row(0), "Condition 1 operator"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["is answered?", "=", "≠", ">", "<", "≥", "≤"]);
  });

  it("offers a link ID shared by several questions once, for the first of them", () => {
    const error = vi.spyOn(console, "error");
    const { row, select } = setup(
      {
        linkId: "t",
        type: "string",
        enableWhen: [{ question: "dup", operator: "=", answerString: "x" }],
      },
      [
        { linkId: "dup", type: "string", text: "First" },
        { linkId: "dup", type: "boolean", text: "Second" },
      ],
    );
    expect(
      within(select(row(0), "Condition 1 question"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["(choose a question)", "dup — First"]);
    // The answer follows the first question's type.
    expect(within(row(0)).getByLabelText("Answer").tagName).toBe("INPUT");
    expect(error).not.toHaveBeenCalled();
  });

  it("starts an attachment condition as an exists check", () => {
    const { getByRole, exported } = setup({ linkId: "t", type: "string" }, [
      { linkId: "file", type: "attachment", text: "File" },
    ]);
    fireEvent.click(getByRole("button", { name: "Add condition" }));
    expect(exported().enableWhen).toEqual([
      { question: "file", operator: "exists", answerBoolean: true },
    ]);
  });

  it("starts a choice condition with the first option", () => {
    const { getByRole, exported } = setup({ linkId: "t", type: "string" }, [
      at(questions, 1),
    ]);
    fireEvent.click(getByRole("button", { name: "Add condition" }));
    expect(exported().enableWhen).toEqual([
      {
        question: "color",
        operator: "=",
        answerCoding: { code: "red", display: "Red" },
      },
    ]);
  });

  it("starts a condition on a choice with string options from its first option", () => {
    const { getByRole, exported } = setup({ linkId: "t", type: "string" }, [
      {
        linkId: "mood",
        type: "choice",
        text: "Mood",
        answerOption: [{ valueString: "Calm" }],
      },
    ]);
    fireEvent.click(getByRole("button", { name: "Add condition" }));
    expect(exported().enableWhen).toEqual([
      { question: "mood", operator: "=", answerString: "Calm" },
    ]);
  });

  it("disables adding without questions", () => {
    const { getByRole, field } = setup({ linkId: "t", type: "string" }, [
      at(questions, 6),
    ]);
    expect(
      (getByRole("button", { name: "Add condition" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(field().textContent).toContain("No conditions.");
  });

  it("offers only exists on a question without comparable answers", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        { question: "color", operator: "=", answerCoding: { code: "red" } },
      ],
    });
    change(select(row(0), "Condition 1 question"), "file");
    expect(exported().enableWhen).toEqual([
      { question: "file", operator: "exists", answerBoolean: true },
    ]);
    const operators = select(row(0), "Condition 1 operator");
    expect([...operators.options].map(({ value }) => value)).toEqual([
      "exists",
    ]);
  });

  it("compares with the first option after exists, and offers no Reference option", () => {
    const { exported, row, select, change } = setup(
      {
        linkId: "t",
        type: "string",
        enableWhen: [
          { question: "mixed", operator: "exists", answerBoolean: true },
        ],
      },
      [
        {
          linkId: "mixed",
          type: "choice",
          text: "Mixed",
          answerOption: [
            { valueInteger: 3 },
            { valueReference: { reference: "Patient/1" } },
          ],
        },
      ],
    );
    change(select(row(0), "Condition 1 operator"), "=");
    expect(exported().enableWhen).toEqual([
      { question: "mixed", operator: "=", answerInteger: 3 },
    ]);
    expect(
      [...select(row(0), "Answer").options].map(({ value }) => value),
    ).toEqual(["0"]);
  });

  it("adapts the operator and answer when the question changes", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [{ question: "count", operator: ">", answerInteger: 2 }],
    });
    const question = () => select(row(0), "Condition 1 question");

    // ">" does not apply to a choice: the operator falls back to "=" and the first option is taken.
    change(question(), "color");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "color",
      operator: "=",
      answerCoding: { code: "red", display: "Red" },
    });
    // Same answer type: the answer stays.
    change(question(), "free");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "free",
      operator: "=",
      answerCoding: { code: "red", display: "Red" },
    });
    // A new type without a matching option gets a default value.
    change(question(), "count");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "count",
      operator: "=",
      answerInteger: 0,
    });
    change(question(), "size");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "size",
      operator: "=",
      answerString: "S",
    });
    // No question: no type, so the answer is kept as it is.
    change(question(), "");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "",
      operator: "=",
      answerString: "S",
    });
  });

  it("keeps an exists check when the question changes", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        { question: "count", operator: "exists", answerBoolean: false },
      ],
    });
    expect(select(row(0), "Exists").value).toBe("false");
    change(select(row(0), "Condition 1 question"), "color");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "color",
      operator: "exists",
      answerBoolean: false,
    });
    change(select(row(0), "Exists"), "true");
    expect(at(exported().enableWhen, 0).answerBoolean).toBe(true);
    change(select(row(0), "Exists"), "false");
    expect(at(exported().enableWhen, 0).answerBoolean).toBe(false);
  });

  it("switches between exists and comparison operators", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [{ question: "count", operator: "=", answerInteger: 3 }],
    });
    const operator = () => select(row(0), "Condition 1 operator");
    change(operator(), "exists");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "count",
      operator: "exists",
      answerBoolean: true,
    });
    expect(select(row(0), "Exists").value).toBe("true");
    change(operator(), ">=");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "count",
      operator: ">=",
      answerInteger: 0,
    });
    change(operator(), "<");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "count",
      operator: "<",
      answerInteger: 0,
    });
  });

  it("leaves the answer alone when an exists check without question becomes a comparison", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [{ question: "", operator: "exists", answerBoolean: true }],
    });
    change(select(row(0), "Condition 1 operator"), "!=");
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "",
      operator: "!=",
      answerBoolean: true,
    });
  });

  it("picks answers from the options of a choice question", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        {
          question: "color",
          operator: "=",
          answerCoding: { code: "blue", display: "Blue" },
        },
      ],
    });
    const answer = () => select(row(0), "Answer");
    expect(answer().value).toBe("1");
    expect(
      within(answer())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Red (red)", "Blue (blue)", "(option 3)"]);
    change(answer(), "0");
    expect(at(exported().enableWhen, 0).answerCoding).toEqual({
      code: "red",
      display: "Red",
    });
  });

  it("compares by equality after choosing an option without an order", () => {
    const { exported, row, select, change } = setup(
      {
        linkId: "t",
        type: "string",
        enableWhen: [{ question: "q", operator: ">", answerInteger: 1 }],
      },
      [
        {
          linkId: "q",
          type: "choice",
          text: "Amount",
          answerOption: [{ valueInteger: 1 }, { valueString: "Other" }],
        },
      ],
    );
    change(select(row(0), "Answer"), "1");
    expect(exported().enableWhen).toEqual([
      { question: "q", operator: "=", answerString: "Other" },
    ]);
  });

  it("marks an answer that is not an option", () => {
    const { exported, row, select, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        { question: "color", operator: "=", answerCoding: { code: "green" } },
        { question: "color", operator: "!=", answerCoding: { code: "" } },
      ],
      enableBehavior: "any",
    });
    expect(select(row(0), "Answer").value).toBe("");
    expect(
      within(select(row(0), "Answer")).getAllByRole("option")[0]?.textContent,
    ).toBe("green — not an option");
    expect(
      within(select(row(1), "Answer")).getAllByRole("option")[0]?.textContent,
    ).toBe("(choose) — not an option");
    // Choosing the empty entry changes nothing.
    change(select(row(0), "Answer"), "");
    expect(at(exported().enableWhen, 0).answerCoding).toEqual({
      code: "green",
    });
    change(select(row(0), "Answer"), "1");
    expect(at(exported().enableWhen, 0).answerCoding).toEqual({
      code: "blue",
      display: "Blue",
    });
  });

  it("edits a free answer value", () => {
    const { exported, row, change } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [{ question: "count", operator: ">", answerInteger: 2 }],
    });
    const input = within(row(0)).getByRole("spinbutton", { name: "Answer" });
    change(input, "7");
    expect(at(exported().enableWhen, 0).answerInteger).toBe(7);
  });

  it("sets a missing answer from the question type", () => {
    const { getByRole, exported, row } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        { question: "count", operator: "=" },
        { question: "", operator: "=" },
      ],
    });
    fireEvent.click(within(row(0)).getByRole("button", { name: "Set answer" }));
    expect(at(exported().enableWhen, 0)).toEqual({
      question: "count",
      operator: "=",
      answerInteger: 0,
    });
    expect(
      within(row(1)).getByRole<HTMLButtonElement>("button", {
        name: "Set answer",
      }).disabled,
    ).toBe(true);
    expect(getByRole("button", { name: "Add condition" })).toBeTruthy();
  });

  it("removes conditions and drops the combination below two", () => {
    const { exported, row } = setup({
      linkId: "t",
      type: "string",
      enableWhen: [
        { question: "smoke", operator: "=", answerBoolean: true },
        { question: "count", operator: ">", answerInteger: 1 },
      ],
      enableBehavior: "any",
    });
    fireEvent.click(
      within(row(0)).getByRole("button", { name: "Remove condition" }),
    );
    expect(exported().enableWhen).toEqual([
      { question: "count", operator: ">", answerInteger: 1 },
    ]);
    expect(exported().enableBehavior).toBeUndefined();
    fireEvent.click(
      within(row(0)).getByRole("button", { name: "Remove condition" }),
    );
    expect(exported().enableWhen).toBeUndefined();
  });
});
