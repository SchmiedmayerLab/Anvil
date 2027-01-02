//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  walkItems,
  toQuestionnaire,
  type Coding,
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
import {
  AnvilEditor,
  defaultPlugins,
  CodingListEditor,
  ValueSetPicker,
  definePlugin,
  extensionField,
  questionnaireExtensionField,
  type Plugin,
} from "../src";
import { defined } from "../src/assert";
import { FOCUS_TEXT_EVENT } from "../src/plugins/core/generalFields";
import { at, doNothing, noticeText, query } from "./helpers";

afterEach(cleanup);

const findQuestionnaireItem = (
  items: readonly QuestionnaireItem[] | undefined,
  linkId: string,
): QuestionnaireItem | undefined => {
  for (const item of items ?? []) {
    if (item.linkId === linkId) return item;
    const nested = findQuestionnaireItem(item.item, linkId);
    if (nested) return nested;
  }
  return undefined;
};

const setup = (
  questionnaire: Questionnaire,
  plugins: readonly Plugin[] = [],
) => {
  const store = createEditorStore(questionnaire);
  const utils = render(
    <AnvilEditor store={store} plugins={[...defaultPlugins, ...plugins]} />,
  );
  const uid = (linkId: string) => {
    let found: string | undefined;
    walkItems(store.getState().document.items, (i) => {
      if (i.data.linkId === linkId) found ??= i.uid;
      return undefined;
    });
    return defined(found, `the uid of ${linkId}`);
  };
  const select = (linkId: string) => act(() => store.select(uid(linkId)));
  const inspector = () => utils.getByRole("main", { name: "Properties" });
  const exported = () => toQuestionnaire(store.getState().document);
  const item = (linkId: string) =>
    defined(
      findQuestionnaireItem(exported().item, linkId),
      `the item ${linkId}`,
    );
  const field = (id: string) =>
    defined(
      inspector().querySelector<HTMLElement>(`[data-field="${id}"]`),
      `the field ${id}`,
    );
  const notices = noticeText;
  return {
    ...utils,
    store,
    uid,
    select,
    inspector,
    exported,
    item,
    field,
    notices,
  };
};

const change = (element: Element, value: string) =>
  fireEvent.change(element, { target: { value } });

const options = (select: HTMLElement) =>
  [...(select as HTMLSelectElement).options].map((o) => o.text);

describe("general item fields", () => {
  it("renames a linkId and the conditions that refer to it", () => {
    const { select, inspector, item, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "a", type: "boolean", text: "A?" },
        {
          linkId: "b",
          type: "string",
          enableWhen: [{ question: "a", operator: "=", answerBoolean: true }],
        },
        {
          linkId: "c",
          type: "string",
          enableWhen: [
            { question: "a", operator: "exists", answerBoolean: true },
          ],
        },
        {
          linkId: "d",
          type: "string",
          enableWhen: [
            { question: "b", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    });
    select("a");
    expect(field("core.linkId").textContent).toContain(
      "2 conditions refer to this item; renaming updates them.",
    );
    const input = within(inspector()).getByLabelText("Link ID");
    change(input, "  first ");
    fireEvent.blur(input);
    expect(item("b").enableWhen?.[0]?.question).toBe("first");
    expect(item("c").enableWhen?.[0]?.question).toBe("first");
    expect((input as HTMLInputElement).value).toBe("first");

    select("b");
    expect(field("core.linkId").textContent).toContain(
      "1 condition refers to this item",
    );
    const b = within(inspector()).getByLabelText("Link ID");
    // Blurring without a change keeps the document as it is.
    fireEvent.blur(b);
    expect(item("b").linkId).toBe("b");
    // A cleared linkId is committed as an empty string and no reference is renamed.
    change(b, "");
    fireEvent.blur(b);
    expect(item("d").enableWhen?.[0]?.question).toBe("b");
  });

  it("keeps conditions when the old linkId is still used by a duplicate", () => {
    const { store, inspector, exported } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "dup", type: "boolean" },
        { linkId: "dup", type: "boolean" },
        {
          linkId: "x",
          type: "string",
          enableWhen: [
            { question: "dup", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    });
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const input = within(inspector()).getByLabelText("Link ID");
    change(input, "renamed");
    fireEvent.blur(input);
    const items = defined(exported().item, "the items");
    expect(items.map((i) => i.linkId)).toEqual(["renamed", "dup", "x"]);
    expect(at(items, 2).enableWhen?.[0]?.question).toBe("dup");
  });

  it("gives an imported item without a linkId one on blur", () => {
    const { store, inspector, field, exported } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ type: "string", text: "No id" } as QuestionnaireItem],
    });
    act(() => store.select(at(store.getState().document.items, 0).uid));
    expect(field("core.linkId").textContent).not.toContain("refer");
    const input = within(inspector()).getByLabelText("Link ID");
    fireEvent.blur(input);
    expect(at(exported().item, 0).linkId).toBe("");
    change(input, "fresh");
    fireEvent.blur(input);
    expect(at(exported().item, 0).linkId).toBe("fresh");
  });

  it("adopts a linkId changed by undo", () => {
    const { store, select, inspector } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "a", type: "string" }],
    });
    select("a");
    const input =
      within(inspector()).getByLabelText<HTMLInputElement>("Link ID");
    change(input, "b");
    fireEvent.blur(input);
    act(() => store.undo());
    expect(
      within(inspector()).getByLabelText<HTMLInputElement>("Link ID").value,
    ).toBe("a");
  });

  it("changes the type and removes elements the new type cannot have", () => {
    const { select, inspector, item, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "shown",
          type: "display",
          required: true,
          repeats: true,
          code: [{ code: "x" }],
          answerOption: [{ valueString: "a" }],
        },
        {
          linkId: "grp",
          type: "group",
          initial: [{ valueString: "x" }],
          item: [{ linkId: "child", type: "string" }],
        },
        {
          linkId: "flag",
          type: "boolean",
          answerValueSet: "https://example.org/vs",
          maxLength: 3,
        },
        { linkId: "date", type: "date", maxLength: 4 },
        { linkId: "plain", type: "string", maxLength: 10 },
        {
          linkId: "odd",
          type: "slider",
          maxLength: 2,
        } as unknown as QuestionnaireItem,
      ],
    });
    select("shown");
    expect(field("core.type").textContent).toContain(
      "Display items cannot have: required, repeats, code, answerOption.",
    );
    fireEvent.click(
      within(field("core.type")).getByRole("button", { name: "Remove" }),
    );
    expect(item("shown")).toEqual({ linkId: "shown", type: "display" });

    select("grp");
    expect(field("core.type").textContent).toContain(
      "Group items cannot have: initial.",
    );

    select("flag");
    expect(field("core.type").textContent).toContain(
      "cannot have: answerValueSet.",
    );

    select("date");
    expect(field("core.type").textContent).toContain("cannot have: maxLength.");

    select("plain");
    expect(field("core.type").textContent).not.toContain("cannot have");
    change(within(inspector()).getByLabelText("Type"), "integer");
    expect(item("plain").type).toBe("integer");
    // An empty choice is not a type, so it changes nothing.
    change(within(inspector()).getByLabelText("Type"), "");
    expect(item("plain").type).toBe("integer");

    select("odd");
    expect(field("core.type").textContent).toContain(
      "slider items cannot have:",
    );
  });

  it("labels and edits the text, prefix and flags", () => {
    const { store, select, inspector, item, uid, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "q", type: "string", text: "Question text" },
        {
          linkId: "g",
          type: "group",
          text: "Group",
          item: [{ linkId: "g1", type: "string" }],
        },
        { linkId: "d", type: "display", text: "Note" },
      ],
    });
    select("g");
    expect(within(inspector()).getByLabelText("Heading")).toBeTruthy();
    expect(field("core.flags").textContent).toContain(
      "Can be filled in several times",
    );
    expect(within(inspector()).queryByLabelText("Read-only")).toBeNull();
    select("d");
    expect(within(inspector()).getByLabelText("Text")).toBeTruthy();
    select("q");
    const text =
      within(inspector()).getByLabelText<HTMLTextAreaElement>("Question");
    change(text, "New text");
    expect(item("q").text).toBe("New text");
    change(text, "");
    expect(item("q").text).toBeUndefined();

    // The outline asks the selected item's text field to take the focus.
    act(() => {
      window.dispatchEvent(
        new CustomEvent(FOCUS_TEXT_EVENT, { detail: "another" }),
      );
    });
    expect(document.activeElement).not.toBe(text);
    act(() => {
      window.dispatchEvent(
        new CustomEvent(FOCUS_TEXT_EVENT, { detail: uid("q") }),
      );
    });
    expect(document.activeElement).toBe(text);

    const prefix = within(inspector()).getByLabelText("Prefix");
    change(prefix, "1.");
    expect(item("q").prefix).toBe("1.");
    change(prefix, "");
    expect(item("q").prefix).toBeUndefined();

    for (const flag of [/^Required/, /^Repeats/, /^Read-only/]) {
      fireEvent.click(within(inspector()).getByLabelText(flag));
    }
    expect(item("q")).toMatchObject({
      required: true,
      repeats: true,
      readOnly: true,
    });
    fireEvent.click(within(inspector()).getByLabelText(/^Required/));
    expect(item("q").required).toBeUndefined();
    expect(store.getState().document.items).toHaveLength(3);
  });

  it("lists flag issues under the flags", () => {
    const { select, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "string",
          required: "yes",
        } as unknown as QuestionnaireItem,
      ],
    });
    select("q");
    expect(
      field("core.flags").querySelectorAll(".anvil-issue-messages li").length,
    ).toBeGreaterThan(0);
  });

  it("edits the maximum length and the definition", () => {
    const { store, select, inspector, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "q", type: "string" }],
    });
    select("q");
    const max = within(inspector()).getByLabelText("Maximum length");
    change(max, "12");
    expect(item("q").maxLength).toBe(12);
    // Undo and redo show in the input.
    act(() => store.undo());
    expect((max as HTMLInputElement).value).toBe("");
    act(() => store.redo());
    expect((max as HTMLInputElement).value).toBe("12");
    change(max, "");
    expect(item("q").maxLength).toBeUndefined();

    const definition = within(inspector()).getByLabelText("Definition");
    change(definition, "has space");
    expect(
      within(inspector()).getByText("A URI cannot contain spaces"),
    ).toBeTruthy();
    expect(definition.getAttribute("aria-invalid")).toBe("true");
    change(definition, "https://example.org/def");
    expect(item("q").definition).toBe("https://example.org/def");
    change(definition, "");
    expect(item("q").definition).toBeUndefined();
  });

  it("adds, edits and removes item codes", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "q", type: "string" }],
    });
    select("q");
    const codes = () => field("core.code");
    fireEvent.click(within(codes()).getByRole("button", { name: "Add code" }));
    expect(item("q").code).toEqual([{ system: "", code: "" }]);
    fireEvent.click(within(codes()).getByRole("button", { name: "Add code" }));
    change(at(within(codes()).getAllByLabelText("Code"), 0), "c1");
    change(at(within(codes()).getAllByLabelText("Display"), 0), "One");
    change(at(within(codes()).getAllByLabelText("System"), 0), "https://s");
    expect(at(item("q").code, 0)).toEqual({
      system: "https://s",
      code: "c1",
      display: "One",
    });
    change(at(within(codes()).getAllByLabelText("Display"), 0), "");
    change(at(within(codes()).getAllByLabelText("System"), 0), "");
    change(at(within(codes()).getAllByLabelText("Code"), 0), "");
    expect(at(item("q").code, 0)).toEqual({});
    fireEvent.click(
      at(within(codes()).getAllByRole("button", { name: "Remove code" }), 0),
    );
    expect(item("q").code).toEqual([{ system: "", code: "" }]);
    fireEvent.click(
      within(codes()).getByRole("button", { name: "Remove code" }),
    );
    expect(item("q").code).toBeUndefined();
  });

  it("renders a coding list without a highlight path for plugin fields", () => {
    const seen: Array<Coding[] | undefined> = [];
    const plugin = definePlugin({
      id: "codes",
      itemFields: [
        {
          id: "codes.list",
          section: "general",
          component: () => (
            <CodingListEditor
              label="Plugin codes"
              value={[{ code: "a" }]}
              onChange={(v) => seen.push(v)}
            />
          ),
        },
      ],
    });
    const { select, field } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [{ linkId: "q", type: "string" }],
      },
      [plugin],
    );
    select("q");
    const row = query(field("codes.list"), ".anvil-row");
    expect(row.hasAttribute("data-flash-path")).toBe(false);
    const code = within(field("codes.list")).getByLabelText("Code");
    fireEvent.change(code, { target: { value: "b" } });
    fireEvent.change(code, { target: { value: "" } });
    fireEvent.click(
      within(field("codes.list")).getByRole("button", { name: "Remove code" }),
    );
    expect(seen).toEqual([[{ code: "b" }], [{}], undefined]);
  });
});

describe("questionnaire metadata fields", () => {
  const base: Questionnaire = {
    resourceType: "Questionnaire",
    name: "lowercase",
    item: [{ linkId: "q", type: "string" }],
  };

  it("edits text metadata, status, experimental and subject types", () => {
    const { inspector, exported, field } = setup(base);
    expect(field("core.q.name").textContent).toContain(
      "Name should be usable as an identifier",
    );
    const title = within(inspector()).getByLabelText("Title");
    change(title, "Intake");
    expect(exported().title).toBe("Intake");
    change(title, "");
    expect(exported().title).toBeUndefined();

    const status = within(inspector()).getByLabelText("Status");
    expect(options(status)[0]).toBe("—");
    change(status, "active");
    expect(exported().status).toBe("active");
    change(status, "");
    expect(exported().status).toBe("active");

    const experimental = within(inspector()).getByLabelText(/Experimental/);
    fireEvent.click(experimental);
    expect(exported().experimental).toBe(true);
    fireEvent.click(experimental);
    expect(exported().experimental).toBeUndefined();

    const subjects = within(inspector()).getByLabelText("Subject types");
    change(subjects, "Patient, , Group");
    expect(exported().subjectType).toEqual(["Patient", "Group"]);
    change(subjects, "");
    expect(exported().subjectType).toBeUndefined();
  });

  it("adds, edits and removes questionnaire codes", () => {
    const { field, exported } = setup(base);
    const codes = () => field("core.q.code");
    fireEvent.click(within(codes()).getByRole("button", { name: "Add code" }));
    expect(exported().code).toEqual([{ system: "", code: "" }]);
    change(within(codes()).getByLabelText("Code"), "panel");
    expect(exported().code).toEqual([{ system: "", code: "panel" }]);
    fireEvent.click(
      within(codes()).getByRole("button", { name: "Remove code" }),
    );
    expect(exported().code).toBeUndefined();
  });
});

describe("answer fields", () => {
  it("converts text options to codes and says what changed", async () => {
    const condition = (question: string, answerString: string) => ({
      question,
      operator: "=" as const,
      answerString,
    });
    const { select, field, item, notices } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "one",
          type: "choice",
          answerOption: [{ valueString: "Yes" }],
        },
        {
          linkId: "two",
          type: "choice",
          repeats: true,
          answerOption: [{ valueString: "A" }, { valueString: "B" }],
          initial: [{ valueString: "A" }],
        },
        {
          linkId: "three",
          type: "open-choice",
          repeats: true,
          answerOption: [{ valueString: "X" }, { valueString: "Y" }],
          initial: [{ valueString: "X" }, { valueString: "Y" }],
        },
        {
          linkId: "w1",
          type: "string",
          enableWhen: [condition("two", "A"), condition("three", "X")],
        },
        { linkId: "w2", type: "string", enableWhen: [condition("two", "B")] },
      ],
    });
    select("one");
    expect(field("core.answerOption").textContent).toContain(
      "Text options have no code",
    );
    fireEvent.click(
      within(field("core.answerOption")).getByRole("button", {
        name: "Convert to codes",
      }),
    );
    expect(at(item("one").answerOption, 0).valueCoding).toMatchObject({
      code: "yes",
      display: "Yes",
    });
    await expect.poll(notices).toContain("Converted 1 option to codes");

    select("two");
    fireEvent.click(
      within(field("core.answerOption")).getByRole("button", {
        name: "Convert to codes",
      }),
    );
    await expect
      .poll(notices)
      .toContain(
        "Converted 2 options to codes, and updated 1 initial value and 2 conditions that used them",
      );

    select("three");
    fireEvent.click(
      within(field("core.answerOption")).getByRole("button", {
        name: "Convert to codes",
      }),
    );
    await expect
      .poll(notices)
      .toContain(
        "Converted 2 options to codes, and updated 2 initial values and 1 condition that used them",
      );
  });

  it("edits coded options, their system and their defaults", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [
            { valueCoding: { system: "https://s", code: "a", display: "A" } },
            { valueCoding: { system: "https://s", code: "b" } },
          ],
        },
      ],
    });
    select("c");
    const answers = () => within(field("core.answerOption"));
    const code = answers().getByLabelText("Option 1 code");
    change(code, "a2");
    expect(at(item("c").answerOption, 0).valueCoding?.code).toBe("a2");
    change(code, "");
    expect(at(item("c").answerOption, 0).valueCoding?.code).toBeUndefined();
    const display = answers().getByLabelText("Option 2 display");
    change(display, "Bee");
    expect(at(item("c").answerOption, 1).valueCoding?.display).toBe("Bee");
    change(display, "");
    expect(at(item("c").answerOption, 1).valueCoding).toEqual({
      system: "https://s",
      code: "b",
    });

    // New coded options use the system every option shares.
    fireEvent.click(answers().getByRole("button", { name: "Add option" }));
    expect(at(item("c").answerOption, 2).valueCoding?.system).toBe("https://s");

    const system = answers().getByLabelText("System");
    change(system, "https://t");
    expect(item("c").answerOption?.map((o) => o.valueCoding?.system)).toEqual([
      "https://t",
      "https://t",
      "https://t",
    ]);
    change(system, "");
    expect(
      item("c").answerOption?.every((o) => o.valueCoding?.system === undefined),
    ).toBe(true);

    const defaults = answers().getAllByRole("checkbox");
    fireEvent.click(at(defaults, 0));
    expect(at(item("c").answerOption, 0).initialSelected).toBe(true);
    fireEvent.click(at(answers().getAllByRole("checkbox"), 0));
    expect(at(item("c").answerOption, 0).initialSelected).toBeUndefined();

    for (let n = 3; n > 0; n -= 1)
      fireEvent.click(
        at(answers().getAllByRole("button", { name: "Remove option" }), 0),
      );
    expect(item("c").answerOption).toBeUndefined();
  });

  it("shows a system per option when the options disagree", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [
            { valueCoding: { system: "https://a", code: "a" } },
            { valueCoding: { system: "https://b", code: "b" } },
            { valueString: "text" },
            { initialSelected: true },
          ],
        },
      ],
    });
    select("c");
    const answers = within(field("core.answerOption"));
    expect(answers.getByLabelText<HTMLInputElement>("System").placeholder).toBe(
      "(differs between options)",
    );
    expect(
      answers.getByRole("button", { name: "Set the value of option 4" }),
    ).toBeTruthy();
    const own = answers.getByLabelText("Option 2 system");
    change(own, "https://c");
    expect(at(item("c").answerOption, 1).valueCoding?.system).toBe("https://c");
    change(own, "");
    expect(at(item("c").answerOption, 1).valueCoding?.system).toBeUndefined();
    change(answers.getByLabelText("Option 3"), "words");
    expect(at(item("c").answerOption, 2).valueString).toBe("words");
  });

  it("adds options of the picked, present or default type and edits their members", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "fresh", type: "choice" },
        {
          linkId: "texts",
          type: "choice",
          answerOption: [{ valueString: "a" }],
        },
        { linkId: "num", type: "integer", answerOption: [{ valueInteger: 1 }] },
        {
          linkId: "ref",
          type: "reference",
          answerOption: [
            { valueReference: { reference: "Patient/1", display: "One" } },
          ],
        },
      ],
    });
    select("fresh");
    const answers = () => within(field("core.answerOption"));
    fireEvent.click(answers().getByRole("button", { name: "Add option" }));
    expect(at(item("fresh").answerOption, 0)).toEqual({
      valueCoding: { code: "" },
    });
    change(answers().getByLabelText("Type of new options"), "Integer");
    fireEvent.click(answers().getByRole("button", { name: "Add option" }));
    expect(at(item("fresh").answerOption, 1)).toEqual({ valueInteger: 0 });
    // The empty choice is not a type: the picked one stays.
    change(answers().getByLabelText("Type of new options"), "");
    fireEvent.click(answers().getByRole("button", { name: "Add option" }));
    expect(at(item("fresh").answerOption, 2)).toEqual({ valueInteger: 0 });

    select("texts");
    fireEvent.click(answers().getByRole("button", { name: "Add option" }));
    expect(at(item("texts").answerOption, 1)).toEqual({ valueString: "" });

    select("num");
    expect(field("core.answerOption").textContent).toContain(
      "Restricts the integer answer to these values",
    );
    change(answers().getByLabelText("Option 1"), "5");
    expect(item("num").answerOption).toEqual([{ valueInteger: 5 }]);

    // A compound option keeps its other members when one member changes.
    select("ref");
    change(answers().getByLabelText("Display"), "Uno");
    change(answers().getByLabelText("Reference"), "");
    expect(item("ref").answerOption).toEqual([
      { valueReference: { display: "Uno" } },
    ]);
  });

  it("moves options into a shared value set", async () => {
    const { select, field, item, exported, notices } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "texts",
          type: "choice",
          answerOption: [{ valueString: "Red" }, { valueString: "Blue" }],
        },
        {
          linkId: "coded",
          type: "choice",
          answerOption: [{ valueCoding: { system: "https://s", code: "a" } }],
        },
      ],
    });
    select("texts");
    fireEvent.click(
      within(field("core.answerOption")).getByRole("button", {
        name: "Move to shared value set",
      }),
    );
    expect(item("texts").answerValueSet).toBe("#texts");
    await expect
      .poll(notices)
      .toContain(
        "Moved 2 options into the value set #texts (text options became codes). Other questions can pick it now.",
      );
    select("coded");
    fireEvent.click(
      within(field("core.answerOption")).getByRole("button", {
        name: "Move to shared value set",
      }),
    );
    await expect
      .poll(notices)
      .toContain("Moved 1 option into the value set #coded.");
    expect(exported().contained).toHaveLength(2);
  });

  it("picks, creates and clears an answer value set", () => {
    const { store, select, field, item, exported } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "c", type: "choice" },
        { type: "choice", text: "Unnamed" } as QuestionnaireItem,
      ],
    });
    select("c");
    const picker = () =>
      within(field("core.answerValueSet")).getByLabelText<HTMLSelectElement>(
        "Answer value set",
      );
    expect(field("core.answerValueSet").textContent).toContain(
      "The allowed answers, from a value set",
    );
    change(picker(), "__url");
    const url = within(field("core.answerValueSet")).getByLabelText(
      "Value set URL",
    );
    change(url, "https://example.org/vs");
    expect(item("c").answerValueSet).toBe("https://example.org/vs");
    change(picker(), "");
    expect(item("c").answerValueSet).toBeUndefined();

    change(picker(), "__new");
    expect(item("c").answerValueSet).toBe("#c");
    expect(
      within(field("core.answerValueSet")).getByRole("region", {
        name: "Value set c",
      }),
    ).toBeTruthy();
    // Switching to a URL clears the local reference.
    change(picker(), "__url");
    expect(item("c").answerValueSet).toBeUndefined();
    change(picker(), "#c");
    expect(item("c").answerValueSet).toBe("#c");

    act(() => store.select(at(store.getState().document.items, 1).uid));
    change(picker(), "__new");
    expect(at(exported().item, 1).answerValueSet).toBe("#answers");
  });

  it("sets, edits, adds and removes initial values", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "s", type: "string" },
        { linkId: "r", type: "string", repeats: true, initial: [{}] },
        { linkId: "c", type: "choice", answerOption: [{ valueString: "a" }] },
        { linkId: "o", type: "open-choice" },
      ],
    });
    select("s");
    const initial = () => within(field("core.initial"));
    fireEvent.click(
      initial().getByRole("button", { name: "Set initial value" }),
    );
    expect(item("s").initial).toEqual([{ valueString: "" }]);
    change(initial().getByLabelText("Initial value 1"), "hi");
    expect(item("s").initial).toEqual([{ valueString: "hi" }]);
    expect(
      initial().queryByRole("button", { name: /^(Set|Add) initial value/ }),
    ).toBeNull();
    fireEvent.click(
      initial().getByRole("button", { name: "Remove initial value" }),
    );
    expect(item("s").initial).toBeUndefined();

    select("r");
    expect(initial().getByText("No value")).toBeTruthy();
    fireEvent.click(
      initial().getByRole("button", { name: "Add initial value" }),
    );
    expect(item("r").initial).toEqual([{}, { valueString: "" }]);
    fireEvent.click(
      at(initial().getAllByRole("button", { name: "Remove initial value" }), 0),
    );
    expect(item("r").initial).toEqual([{ valueString: "" }]);

    select("c");
    expect(field("core.initial").textContent).toContain(
      'tick "default" on an option',
    );

    select("o");
    change(initial().getByLabelText("Type of initial value"), "Integer");
    change(initial().getByLabelText("Type of initial value"), "");
    fireEvent.click(
      initial().getByRole("button", { name: "Set initial value" }),
    );
    expect(item("o").initial).toEqual([{ valueInteger: 0 }]);
  });
});

describe("value set fields", () => {
  const withValueSets = (): Questionnaire => ({
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "colors",
        title: "Colors",
        compose: {
          include: [
            {
              system: "https://c",
              concept: [
                { code: "r", display: "Red" },
                "bad" as unknown as { code: string },
                { display: "No code" },
              ],
            },
          ],
        },
      },
      { resourceType: "ValueSet", id: "empty" },
      {
        resourceType: "ValueSet",
        compose: {
          include: [
            "odd" as unknown as { system: string },
            {
              system: "https://f",
              valueSet: [],
              filter: [{ property: "a", op: "=", value: "b" }],
            },
          ],
        },
      },
      { resourceType: "Patient", id: "p" },
      { resourceType: "ValueSet", id: "exp", expansion: { contains: [] } },
      { resourceType: "ValueSet", id: "single" },
    ],
    item: [
      { linkId: "q1", type: "choice", answerValueSet: "#colors" },
      { linkId: "q2", type: "choice", answerValueSet: "#colors" },
      { linkId: "q3", type: "choice", answerValueSet: "#single" },
    ],
  });

  const contained = (q: Questionnaire, index: number) =>
    defined(q.contained?.[index], `contained ${String(index)}`) as Record<
      string,
      unknown
    > & {
      compose?: {
        include?: Array<{ system?: string; concept?: unknown[] }>;
      };
    };

  it("counts a question that names a value set by its canonical URL without its id", () => {
    const { field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "answers",
          url: "urn:answers",
          version: "2",
          status: "active",
          compose: { include: [{ system: "urn:s", concept: [{ code: "a" }] }] },
        },
      ],
      item: [{ linkId: "q", type: "choice", answerValueSet: "urn:answers|2" }],
    });
    expect(
      within(field("core.q.valueSets")).getByRole("region", {
        name: "Value set answers",
      }).textContent,
    ).toContain("Used by 1 question.");
  });

  it("summarises each value set and its use", () => {
    const { field, getAllByRole } = setup(withValueSets());
    const sets = within(field("core.q.valueSets"));
    expect(
      sets.getByRole("region", { name: "Value set colors" }).textContent,
    ).toContain("Used by 2 questions as #colors.");
    expect(
      sets.getByRole("region", { name: "Value set single" }).textContent,
    ).toContain("Used by 1 question as #single.");
    expect(
      sets.getByRole("region", { name: "Value set empty" }).textContent,
    ).toContain("Not used by any question yet.");
    const anonymous = sets.getByRole("region", { name: "Value set 3" });
    expect(anonymous.textContent).toContain(
      "also uses filters, other value sets or a precomputed expansion",
    );
    expect(
      sets.getByRole("region", { name: "Value set exp" }).textContent,
    ).toContain("precomputed expansion");
    const listed = withValueSets();
    (listed.contained as unknown[])[0] = {
      ...(listed.contained?.[0] as object),
      expansion: { contains: [{ code: "red" }] },
    };
    cleanup();
    expect(setup(listed).field("core.q.valueSets").textContent).toContain(
      "offers its precomputed expansion",
    );
    expect(field("core.q.valueSets").textContent).toContain(
      "1 other contained resource (edit in the questionnaire JSON).",
    );
    expect(getAllByRole("region").length).toBeGreaterThan(4);
  });

  it("edits titles, systems and codes", () => {
    const { field, exported } = setup(withValueSets());
    const colors = () =>
      within(
        within(field("core.q.valueSets")).getByRole("region", {
          name: "Value set colors",
        }),
      );
    change(colors().getByLabelText("Value set title"), "Hues");
    expect(contained(exported(), 0).title).toBe("Hues");
    change(colors().getByLabelText("Value set title"), "");
    expect(contained(exported(), 0).title).toBeUndefined();

    change(colors().getByLabelText("System of code list 1"), "https://d");
    expect(contained(exported(), 0).compose?.include?.[0]?.system).toBe(
      "https://d",
    );
    change(colors().getByLabelText("System of code list 1"), "");
    expect(
      contained(exported(), 0).compose?.include?.[0]?.system,
    ).toBeUndefined();

    change(colors().getByLabelText("Code 1"), "red");
    change(colors().getByLabelText("Code 1 display"), "");
    // A malformed concept becomes an object when it is edited.
    change(colors().getByLabelText("Code 2"), "fixed");
    change(colors().getByLabelText("Code 3 display"), "Other");
    expect(contained(exported(), 0).compose?.include?.[0]?.concept).toEqual([
      { code: "red" },
      { code: "fixed" },
      { display: "Other" },
    ]);
    change(colors().getByLabelText("Code 1"), "");
    expect(
      contained(exported(), 0).compose?.include?.[0]?.concept?.[0],
    ).toEqual({});

    fireEvent.click(colors().getByRole("button", { name: "Add code" }));
    expect(
      contained(exported(), 0).compose?.include?.[0]?.concept,
    ).toHaveLength(4);
    const remove = () =>
      colors().getAllByRole("button", { name: "Remove code" });
    fireEvent.click(at(remove(), 1));
    fireEvent.click(at(remove(), 0));
    expect(contained(exported(), 0).compose?.include?.[0]?.concept).toEqual([
      { display: "Other" },
      { code: "" },
    ]);
  });

  it("builds the compose structure of an empty value set when it is edited", () => {
    const { field, exported } = setup(withValueSets());
    const empty = () =>
      within(
        within(field("core.q.valueSets")).getByRole("region", {
          name: "Value set empty",
        }),
      );
    change(empty().getByLabelText("System of code list 1"), "https://e");
    expect(contained(exported(), 1).compose).toEqual({
      include: [{ system: "https://e" }],
    });
    fireEvent.click(empty().getByRole("button", { name: "Add code" }));
    expect(contained(exported(), 1).compose).toEqual({
      include: [{ system: "https://e", concept: [{ code: "" }] }],
    });
  });

  it("renames a value set and the questions that use it", async () => {
    const { field, item, notices } = setup(withValueSets());
    const id = () =>
      within(
        within(field("core.q.valueSets")).getByRole("region", {
          name: /Value set (colors|hues)$/,
        }),
      ).getByLabelText<HTMLInputElement>("Value set id");
    fireEvent.blur(id());
    expect(item("q1").answerValueSet).toBe("#colors");

    change(id(), "");
    fireEvent.blur(id());
    await expect.poll(notices).toContain("A value set needs an id");
    expect(id().value).toBe("colors");

    change(id(), "empty");
    fireEvent.blur(id());
    await expect
      .poll(notices)
      .toContain("Another contained resource already has the id “empty”.");

    change(id(), " hues ");
    fireEvent.blur(id());
    expect(item("q1").answerValueSet).toBe("#hues");
    expect(item("q2").answerValueSet).toBe("#hues");
  });

  it("gives an id to a value set without one and keeps references to a shared id", () => {
    const { field, exported, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        { resourceType: "ValueSet" },
        { resourceType: "ValueSet", id: "dup" },
        { resourceType: "ValueSet", id: "dup" },
        { resourceType: "Patient" },
        { resourceType: "Patient" },
      ],
      item: [{ linkId: "q", type: "choice", answerValueSet: "#dup" }],
    });
    const sets = within(field("core.q.valueSets"));
    expect(field("core.q.valueSets").textContent).toContain(
      "2 other contained resources",
    );
    const first = within(sets.getByRole("region", { name: "Value set 1" }));
    change(first.getByLabelText("Value set id"), "named");
    fireEvent.blur(first.getByLabelText("Value set id"));
    expect(contained(exported(), 0).id).toBe("named");

    const dup = within(
      at(sets.getAllByRole("region", { name: "Value set dup" }), 0),
    );
    change(dup.getByLabelText("Value set id"), "other");
    fireEvent.blur(dup.getByLabelText("Value set id"));
    expect(contained(exported(), 1).id).toBe("other");
    expect(item("q").answerValueSet).toBe("#dup");
  });

  it("adds and removes value sets", () => {
    const { field, exported } = setup(withValueSets());
    const sets = () => within(field("core.q.valueSets"));
    fireEvent.click(sets().getByRole("button", { name: "Add value set" }));
    expect(exported().contained).toHaveLength(7);
    fireEvent.click(
      within(sets().getByRole("region", { name: "Value set 3" })).getByRole(
        "button",
        { name: "Remove value set" },
      ),
    );
    fireEvent.click(
      within(sets().getByRole("region", { name: "Value set empty" })).getByRole(
        "button",
        { name: "Remove value set" },
      ),
    );
    expect(exported().contained?.map((r) => r.id)).toEqual([
      "colors",
      "p",
      "exp",
      "single",
      "value-set",
    ]);
  });

  it("offers a plugin picker without the option to create a value set", () => {
    const picked: Array<string | undefined> = [];
    const plugin = definePlugin({
      id: "picker",
      questionnaireFields: [
        {
          id: "picker.field",
          section: "q.identity",
          component: () => (
            <ValueSetPicker
              aria-label="Plugin value set"
              value={undefined}
              onChange={(v) => picked.push(v)}
            />
          ),
        },
      ],
    });
    const { field } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        contained: [
          { resourceType: "ValueSet", id: "" },
          { resourceType: "ValueSet", id: "named", name: "Named" },
        ],
      },
      [plugin],
    );
    const picker = within(field("picker.field")).getByLabelText(
      "Plugin value set",
    );
    expect(options(picker)).toEqual([
      "None",
      "Named (#named)",
      "External value set (URL)…",
    ]);
    change(picker, "#named");
    expect(picked).toEqual(["#named"]);
  });
});

describe("extension fields from plugins", () => {
  const url = (name: string) =>
    `https://example.org/fhir/StructureDefinition/${name}`;
  const plugin = definePlugin({
    id: "acme",
    sections: [{ id: "acme", label: "Acme", order: 45, target: "item" }],
    itemFields: [
      extensionField({
        id: "acme.coding",
        section: "acme",
        url: url("coding"),
        label: "Coding choice",
        valueType: "Coding",
        options: [
          { system: "https://s", code: "a", display: "Alpha" },
          { code: "b" },
          { system: "https://s", display: "Display only" },
          { system: "https://s" },
          { system: "https://s", code: "l", label: "Labelled" },
        ],
      }),
      extensionField({
        id: "acme.concept",
        section: "acme",
        url: url("concept"),
        label: "Concept choice",
        valueType: "CodeableConcept",
        options: [{ system: "https://s", code: "x", display: "Ex" }],
      }),
      extensionField({
        id: "acme.level",
        section: "acme",
        url: url("level"),
        label: "Level",
        valueType: "Integer",
        options: [
          { value: 1, label: "One" },
          { value: 2, label: "Two" },
        ],
      }),
      extensionField({
        id: "acme.tone",
        section: "acme",
        url: url("tone"),
        label: "Tone",
        valueType: "Code",
        options: [{ value: "lo", label: "Low" }],
      }),
      extensionField({
        id: "acme.flag",
        section: "acme",
        url: url("flag"),
        label: "Flag",
        hint: "A checkbox",
        valueType: "Boolean",
      }),
      extensionField({
        id: "acme.tristate",
        section: "acme",
        url: url("tristate"),
        label: "Tristate",
        valueType: "Boolean",
        booleanStyle: "select",
      }),
      extensionField({
        id: "acme.minimum",
        section: "acme",
        url: url("minimum"),
        label: "Minimum",
        valueType: (item) => (item.type === "integer" ? "Integer" : undefined),
      }),
      extensionField({
        id: "acme.weight",
        section: "acme",
        url: url("weight"),
        label: "Weight",
        valueType: "Decimal",
        appliesTo: (item) => item.type !== "display",
      }),
      extensionField({
        id: "acme.notes",
        section: "acme",
        url: url("notes"),
        label: "Notes",
        valueType: "Markdown",
        appliesTo: ["integer"],
      }),
      extensionField({
        id: "acme.expression",
        section: "acme",
        url: url("expression"),
        label: "Expression",
        valueType: "Expression",
        appliesTo: ["integer"],
      }),
    ],
    questionnaireFields: [
      questionnaireExtensionField({
        id: "acme.owner",
        section: "q.identity",
        url: url("owner"),
        label: "Owner",
        valueType: "String",
      }),
    ],
  });

  const extension = (q: QuestionnaireItem, name: string) =>
    q.extension?.find((entry) => entry.url === url(name));

  it("edits coded extensions through a list of codings", () => {
    const { select, field, item } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [{ linkId: "q", type: "integer" }],
      },
      [plugin],
    );
    select("q");
    const coding = within(field("acme.coding")).getByLabelText("Coding choice");
    expect(options(coding)).toEqual([
      "(none)",
      "Alpha",
      "b",
      "Display only",
      "",
      "Labelled",
    ]);
    change(coding, "0");
    expect(extension(item("q"), "coding")?.valueCoding).toEqual({
      system: "https://s",
      code: "a",
      display: "Alpha",
    });
    expect((coding as HTMLSelectElement).value).toBe("0");
    change(coding, "2");
    expect(extension(item("q"), "coding")?.valueCoding).toEqual({
      system: "https://s",
      display: "Display only",
    });
    expect((coding as HTMLSelectElement).value).toBe("2");
    change(coding, "1");
    expect(extension(item("q"), "coding")?.valueCoding).toEqual({ code: "b" });
    change(coding, "");
    expect(extension(item("q"), "coding")).toBeUndefined();

    const concept = within(field("acme.concept")).getByLabelText(
      "Concept choice",
    );
    change(concept, "0");
    expect(extension(item("q"), "concept")?.valueCodeableConcept).toEqual({
      coding: [{ system: "https://s", code: "x", display: "Ex" }],
    });
    expect((concept as HTMLSelectElement).value).toBe("0");
  });

  it.each([
    { stored: { code: "unlisted" }, expected: "|unlisted" },
    { stored: { system: "urn:unlisted" }, expected: "urn:unlisted|" },
  ])(
    "preserves the unlisted coding $expected until edited",
    ({ stored, expected }) => {
      const { select, field, item } = setup(
        {
          resourceType: "Questionnaire",
          status: "draft",
          item: [
            {
              linkId: "q",
              type: "integer",
              extension: [{ url: url("coding"), valueCoding: stored }],
            },
          ],
        },
        [plugin],
      );
      select("q");
      const choice = within(
        field("acme.coding"),
      ).getByLabelText<HTMLSelectElement>("Coding choice");
      expect(choice.value).toBe(expected);
      expect(extension(item("q"), "coding")?.valueCoding).toEqual(stored);
      change(choice, "0");
      expect(extension(item("q"), "coding")?.valueCoding).toEqual({
        system: "https://s",
        code: "a",
        display: "Alpha",
      });
    },
  );

  it("keeps codings that share a system and an empty code apart", () => {
    const error = vi.spyOn(console, "error").mockImplementation(doNothing);
    try {
      const { select, field, item, store } = setup(
        {
          resourceType: "Questionnaire",
          status: "draft",
          item: [
            {
              linkId: "q",
              type: "integer",
              extension: [
                { url: url("coding"), valueCoding: { system: "https://s" } },
                {
                  url: url("concept"),
                  valueCodeableConcept: {
                    coding: [
                      { system: "https://s", code: "x", display: "Other" },
                    ],
                  },
                },
              ],
            },
          ],
        },
        [plugin],
      );
      select("q");
      const coding = () =>
        within(field("acme.coding")).getByLabelText<HTMLSelectElement>(
          "Coding choice",
        );
      // The stored coding without a display selects the option without one.
      expect(coding().value).toBe("3");

      change(coding(), "2");
      expect(extension(item("q"), "coding")?.valueCoding).toEqual({
        system: "https://s",
        display: "Display only",
      });
      expect(coding().value).toBe("2");
      change(coding(), "3");
      expect(extension(item("q"), "coding")?.valueCoding).toEqual({
        system: "https://s",
      });
      expect(coding().value).toBe("3");
      act(() => store.undo());
      expect(coding().value).toBe("2");
      expect(options(coding())).toEqual([
        "(none)",
        "Alpha",
        "b",
        "Display only",
        "",
        "Labelled",
      ]);

      // A display that no option has still selects the option with the same code.
      expect(
        within(field("acme.concept")).getByLabelText<HTMLSelectElement>(
          "Concept choice",
        ).value,
      ).toBe("0");

      expect(
        error.mock.calls.filter((call) => String(call[0]).includes("same key")),
      ).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  it("edits plain values, booleans and computed value types", () => {
    const { select, field, item, store, uid } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          { linkId: "q", type: "integer" },
          { linkId: "s", type: "string" },
        ],
      },
      [plugin],
    );
    select("q");
    const level = within(field("acme.level")).getByLabelText("Level");
    change(level, "2");
    expect(extension(item("q"), "level")?.valueInteger).toBe(2);
    expect((level as HTMLSelectElement).value).toBe("2");
    change(level, "");
    expect(extension(item("q"), "level")).toBeUndefined();

    change(within(field("acme.tone")).getByLabelText("Tone"), "lo");
    expect(extension(item("q"), "tone")?.valueCode).toBe("lo");

    fireEvent.click(within(field("acme.flag")).getByLabelText(/^Flag/));
    expect(extension(item("q"), "flag")?.valueBoolean).toBe(true);
    fireEvent.click(within(field("acme.flag")).getByLabelText(/^Flag/));
    expect(extension(item("q"), "flag")).toBeUndefined();

    const tristate = within(field("acme.tristate")).getByLabelText("Tristate");
    change(tristate, "false");
    expect(extension(item("q"), "tristate")?.valueBoolean).toBe(false);
    change(tristate, "");
    expect(extension(item("q"), "tristate")).toBeUndefined();

    change(within(field("acme.minimum")).getByLabelText("Minimum"), "3");
    expect(extension(item("q"), "minimum")?.valueInteger).toBe(3);
    change(within(field("acme.weight")).getByLabelText("Weight"), "1.5");
    expect(extension(item("q"), "weight")?.valueDecimal).toBe(1.5);

    act(() => store.select(uid("s")));
    expect(store.getState().selection).toBe(uid("s"));
    expect(field("acme.weight").querySelector("input")).not.toBeNull();
    expect(
      defined(
        document.querySelector('[data-section="acme"]'),
        "the Acme section",
      ).querySelector('[data-field="acme.minimum"]'),
    ).toBeNull();
  });

  it("warns about values stored with another type and shows extension issues", () => {
    const { select, field } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          {
            linkId: "q",
            type: "integer",
            extension: [
              { url: url("level"), valueString: "high" },
              { url: url("tone"), valueCoding: { code: "lo" } },
              { url: url("minimum"), valueInteger: "x" as unknown as number },
            ],
          },
        ],
      },
      [plugin],
    );
    select("q");
    expect(field("acme.level").textContent).toContain(
      "Stored as valueString; editing replaces it with valueInteger",
    );
    expect(field("acme.tone").textContent).toContain(
      "Stored as valueCoding; editing replaces it with valueCode",
    );
    expect(
      within(field("acme.tone")).getByLabelText<HTMLSelectElement>("Tone")
        .value,
    ).toBe(JSON.stringify({ code: "lo" }));
    expect(
      field("acme.minimum").querySelectorAll(".anvil-sev-error").length,
    ).toBeGreaterThan(0);
    expect(field("acme.weight").querySelector(".anvil-sev-error")).toBeNull();
  });

  it("edits a questionnaire extension", () => {
    const { field, exported } = setup(
      { resourceType: "Questionnaire", status: "draft" },
      [plugin],
    );
    change(within(field("acme.owner")).getByLabelText("Owner"), "Team");
    expect(
      exported().extension?.find((entry) => entry.url === url("owner"))
        ?.valueString,
    ).toBe("Team");
  });

  it("edits markdown and structured extension values", () => {
    const { select, field, item } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          {
            linkId: "q",
            type: "integer",
            extension: [
              {
                url: url("expression"),
                valueExpression: { language: "text/fhirpath", expression: "1" },
              },
            ],
          },
        ],
      },
      [plugin],
    );
    select("q");
    const notes = within(field("acme.notes")).getByLabelText("Notes");
    expect(notes.tagName).toBe("TEXTAREA");
    change(notes, "**bold**");
    expect(extension(item("q"), "notes")?.valueMarkdown).toBe("**bold**");

    const json = query(field("acme.expression"), "textarea");
    expect(json.getAttribute("rows")).toBe("4");
    change(json, "{ not json");
    expect(json.getAttribute("aria-invalid")).toBe("true");
    expect(
      field("acme.expression").querySelector(".anvil-sev-error"),
    ).not.toBeNull();
    change(json, '{"language":"text/fhirpath","expression":"2"}');
    expect(extension(item("q"), "expression")?.valueExpression).toEqual({
      language: "text/fhirpath",
      expression: "2",
    });
    expect(json.hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("value inputs", () => {
  it("edits quantity, reference and attachment values part by part", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "qty",
          type: "quantity",
          initial: [{ valueQuantity: { value: 2 } }],
        },
        {
          linkId: "ref",
          type: "reference",
          initial: [{ valueReference: { reference: "Patient/1" } }],
        },
        {
          linkId: "att",
          type: "attachment",
          initial: [{ valueAttachment: { contentType: "text/plain" } }],
        },
      ],
    });
    const initial = () => within(field("core.initial"));
    select("qty");
    change(initial().getByLabelText("Unit"), "kg");
    change(initial().getByLabelText("Unit code"), "kg");
    expect(item("qty").initial).toEqual([
      { valueQuantity: { value: 2, unit: "kg", code: "kg" } },
    ]);
    change(initial().getByLabelText("Value"), "");
    change(initial().getByLabelText("Unit"), "");
    change(initial().getByLabelText("Unit code"), "");
    expect(item("qty").initial).toEqual([{}]);

    select("ref");
    change(initial().getByLabelText("Display"), "Pat");
    change(initial().getByLabelText("Reference"), "");
    expect(item("ref").initial).toEqual([
      { valueReference: { display: "Pat" } },
    ]);
    change(initial().getByLabelText("Reference"), "Patient/2");
    change(initial().getByLabelText("Display"), "");
    expect(item("ref").initial).toEqual([
      { valueReference: { reference: "Patient/2" } },
    ]);
    change(initial().getByLabelText("Reference"), "");
    expect(item("ref").initial).toEqual([{}]);

    select("att");
    change(initial().getByLabelText("URL"), "https://example.org/a.txt");
    change(initial().getByLabelText("Title"), "A");
    change(initial().getByLabelText("Content type"), "");
    expect(item("att").initial).toEqual([
      { valueAttachment: { url: "https://example.org/a.txt", title: "A" } },
    ]);
    change(initial().getByLabelText("Content type"), "text/csv");
    change(initial().getByLabelText("URL"), "");
    change(initial().getByLabelText("Title"), "");
    expect(item("att").initial).toEqual([
      { valueAttachment: { contentType: "text/csv" } },
    ]);
    change(initial().getByLabelText("Content type"), "");
    expect(item("att").initial).toEqual([{}]);
  });

  it("keeps half-typed numbers and flags invalid ones", () => {
    const { select, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "dec", type: "decimal", initial: [{ valueDecimal: 1 }] },
        { linkId: "int", type: "integer", initial: [{ valueInteger: 1 }] },
      ],
    });
    select("dec");
    const decimal = within(
      field("core.initial"),
    ).getByLabelText<HTMLInputElement>("Initial value 1");
    expect(decimal.inputMode).toBe("decimal");
    change(decimal, "1.50");
    expect(item("dec").initial).toEqual([{ valueDecimal: 1.5 }]);
    expect(decimal.value).toBe("1.50");

    select("int");
    const integer = within(
      field("core.initial"),
    ).getByLabelText<HTMLInputElement>("Initial value 1");
    change(integer, "2.5");
    expect(integer.getAttribute("aria-invalid")).toBe("true");
    expect(field("core.initial").textContent).toContain("Enter a whole number");
    expect(item("int").initial).toEqual([{ valueInteger: 1 }]);
  });
});
