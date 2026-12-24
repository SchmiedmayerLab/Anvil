//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  createRegistry,
  toQuestionnaire,
  UNIT_OPTION_URL,
  UNIT_VALUE_SET_URL,
  type Questionnaire,
  type QuestionnaireItem,
  validateQuestionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  createGroveQuestionnairePlugin,
  defaultPlugins,
  type GroveQuestionnaireAuthoringData,
} from "../src";
import { at } from "./helpers";

afterEach(cleanup);

const profile = "https://example.org/authoring/Questionnaire";
const versionAlgorithm = "https://example.org/extension/version-algorithm";
const extract = "https://example.org/extension/extract";
const category = "https://example.org/extension/category";
const unrelated = { url: "urn:unrelated", valueString: "keep" };
const versionCoding = { system: "urn:version-algorithms", code: "semver" };
const categoryCoding = {
  system: "urn:observation-category",
  code: "vital-signs",
};
const pressureUnit = {
  system: "http://unitsofmeasure.org",
  code: "mm[Hg]",
  unit: "mmHg",
  authoringDisplay: "mm[Hg]",
};
const weightUnit = {
  system: pressureUnit.system,
  code: "kg",
  unit: "kg",
  authoringDisplay: "kg",
};
const loinc = (code: string) => ({ system: "urn:test:loinc", code });
const data = {
  revision: "test-revision",
  questionnaireSubjectType: "Patient",
  profiles: { questionnaire: profile },
  extensions: [
    {
      path: "Questionnaire.extension",
      name: "versionAlgorithm",
      url: versionAlgorithm,
      fixedValueCoding: versionCoding,
    },
    {
      path: "Questionnaire.item.extension",
      name: "observationExtract",
      url: extract,
    },
    {
      path: "Questionnaire.item.extension",
      name: "observationExtractCategory",
      url: category,
    },
    {
      path: "Questionnaire.item.extension",
      name: "unitOption",
      url: UNIT_OPTION_URL,
    },
  ],
  measurements: [
    {
      id: "body-weight",
      title: "Weight",
      valueKind: "quantity",
      code: loinc("29463-7"),
      category: categoryCoding,
      quantity: weightUnit,
      components: [],
    },
    {
      id: "blood-pressure",
      title: "Blood pressure",
      valueKind: "components",
      code: loinc("85354-9"),
      category: categoryCoding,
      components: [
        { id: "systolic", code: loinc("8480-6"), quantity: pressureUnit },
        { id: "diastolic", code: loinc("8462-4"), quantity: pressureUnit },
      ],
    },
  ],
} satisfies GroveQuestionnaireAuthoringData;

const questionnaire: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Author title",
  url: "https://example.org/study",
  version: "2.1.0",
  meta: { profile: ["urn:another-profile"], versionId: "9" },
  extension: [unrelated],
};
const setup = (
  input: Questionnaire | string = questionnaire,
  enabled = true,
  uiLocale = "en",
  authoring: GroveQuestionnaireAuthoringData = data,
) => {
  const store = createEditorStore(input);
  const plugin = createGroveQuestionnairePlugin(authoring);
  render(
    <AnvilEditor
      store={store}
      plugins={enabled ? [...defaultPlugins, plugin] : defaultPlugins}
      uiLocale={uiLocale}
    />,
  );
  const exported = () => toQuestionnaire(store.getState().document);
  const select = (index: number, child?: number) =>
    act(() => {
      const item = at(store.getState().document.items, index);
      store.select(
        child === undefined ? item.uid : at(item.children, child).uid,
      );
    });
  return { store, exported, select };
};
const applyProfile = () =>
  fireEvent.click(screen.getByRole("button", { name: "Apply Grove profile" }));
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name }), {
    target: { value },
  });

it("refuses guide data without a fixed version algorithm", () => {
  const incomplete = {
    ...data,
    extensions: data.extensions.map(
      ({ fixedValueCoding: _coding, ...extension }) => extension,
    ),
  };
  expect(() => createGroveQuestionnairePlugin(incomplete)).toThrow(
    /test-revision.*algorithm/i,
  );
});

it("edits a panel component without rewriting the panel or unrelated child fields", () => {
  const panel: QuestionnaireItem = {
    linkId: "panel",
    type: "group",
    code: [loinc("85354-9")],
    extension: [{ url: extract, valueBoolean: true }],
    item: [
      {
        linkId: "systolic",
        type: "quantity",
        text: "Author's component",
        extension: [unrelated, { url: extract, valueBoolean: false }],
      },
    ],
  };
  const { exported, select } = setup({ ...questionnaire, item: [panel] });
  applyProfile();
  select(0, 0);
  const child = () => at(at(exported().item, 0).item, 0);
  expect(child().extension).toContainEqual({
    url: extract,
    valueBoolean: false,
  });
  const role = screen.getByRole<HTMLSelectElement>("combobox", {
    name: "Extraction role",
  });
  const component = within(role).getByRole<HTMLOptionElement>("option", {
    name: "Panel component",
  });
  fireEvent.change(role, { target: { value: component.value } });
  expect(child().extension).toContainEqual({
    url: extract,
    valueCode: "component",
  });

  const label = screen.getByText("Primary observation code");
  const field = label.closest<HTMLElement>(".anvil-field");
  if (!field) throw new Error("Missing observation coding field");
  const code = within(field).getByRole("textbox", { name: "Code" });
  fireEvent.change(code, { target: { value: "8480-6" } });
  expect(child().code).toEqual([{ code: "8480-6" }]);
  fireEvent.change(within(field).getByRole("textbox", { name: "System" }), {
    target: { value: loinc("8480-6").system },
  });
  expect(child().code).toEqual([loinc("8480-6")]);
  fireEvent.change(role, { target: { value: "" } });
  expect(at(exported().item, 0)).toEqual({
    ...panel,
    item: [
      {
        linkId: "systolic",
        type: "quantity",
        text: "Author's component",
        code: [loinc("8480-6")],
        extension: [unrelated],
      },
    ],
  });
});

it.each(["", undefined])(
  "refuses guide data with an absent fixed subject type (%s)",
  (questionnaireSubjectType) => {
    const malformed = {
      ...data,
      questionnaireSubjectType,
    } as unknown as GroveQuestionnaireAuthoringData;
    expect(() => createGroveQuestionnairePlugin(malformed)).toThrow(
      "Grove guide test-revision is missing the fixed subject type",
    );
  },
);

it("keeps the editor generic without the optional plugin", () => {
  const { exported } = setup(questionnaire, false);
  expect(
    screen.queryByRole("button", { name: "Apply Grove profile" }),
  ).toBeNull();
  expect(exported()).toEqual(questionnaire);
});

it("applies the supplied profile, subject type and mandatory algorithm through an explicit action", () => {
  const { exported, store } = setup();
  const inputBytes = store.text();
  expect(screen.getByText(/Guide revision test-revision/)).toBeTruthy();
  expect(screen.getByText(/sets the only subject type to/)).toBeTruthy();
  expect(store.text()).toBe(inputBytes);
  applyProfile();
  expect(exported()).toEqual({
    ...questionnaire,
    subjectType: ["Patient"],
    meta: { ...questionnaire.meta, profile: ["urn:another-profile", profile] },
    extension: [
      unrelated,
      { url: versionAlgorithm, valueCoding: versionCoding },
    ],
  });
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Grove profile applied",
    }).disabled,
  ).toBe(true);
});

it("keeps a versioned profile and replaces only the selected algorithm value", () => {
  const input: Questionnaire = {
    ...questionnaire,
    meta: { profile: [`${profile}|1.1.0`] },
    subjectType: ["Patient"],
    extension: [
      { url: versionAlgorithm, id: "keep-id", valueString: "prior" },
      unrelated,
    ],
  };
  const { exported } = setup(input);
  applyProfile();
  expect(exported()).toEqual({
    ...input,
    extension: [
      { url: versionAlgorithm, id: "keep-id", valueCoding: versionCoding },
      unrelated,
    ],
  });
  expect(() =>
    createGroveQuestionnairePlugin({
      ...data,
      extensions: data.extensions.slice(1),
    }),
  ).toThrow(/versionAlgorithm/);
});

it.each([
  { subjectTypes: ["Patient"], applied: true },
  { subjectTypes: ["Group", "Patient"], applied: false },
])(
  "preserves unrelated exact bytes when the subject types are $subjectTypes",
  ({ subjectTypes, applied }) => {
    const precision =
      '{ "url" : "urn:fixture:decimal", "valueDecimal" : 0.123456789012345678901 }';
    const source = `{
  "resourceType": "Questionnaire",
  "status": "draft",
  "meta": {"profile": [${JSON.stringify(profile)}]},
  "subjectType": ${JSON.stringify(subjectTypes)},
  "extension": [${precision},${JSON.stringify({ url: versionAlgorithm, valueCoding: versionCoding })}]
}\n`;
    const { exported, store } = setup(source);
    expect(store.text()).toBe(source);
    if (applied) {
      const button = screen.getByRole<HTMLButtonElement>("button", {
        name: "Grove profile applied",
      });
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
      expect(store.text()).toBe(source);
    } else {
      applyProfile();
      expect(exported().subjectType).toEqual(["Patient"]);
      const restoreSubjectType = store
        .text()
        .replace(
          /"subjectType": \[[^\]]*\]/,
          `"subjectType": ${JSON.stringify(subjectTypes)}`,
        );
      expect(restoreSubjectType).toBe(source);
    }
  },
);

it("localizes the Grove profile action, effect, and applied state in German", () => {
  const { exported } = setup(questionnaire, true, "de");
  expect(screen.getByText("Grove-Fragebogenprofil")).toBeTruthy();
  const apply = screen.getByRole("button", {
    name: "Grove-Profil anwenden",
    description:
      "Leitfadenrevision test-revision. Beim Anwenden des Profils wird Patient als einziger Subjekttyp festgelegt.",
  });
  fireEvent.click(apply);
  expect(exported().subjectType).toEqual(["Patient"]);
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Grove-Profil angewendet",
    }).disabled,
  ).toBe(true);
});

it("keeps repeated subject types and their primitive metadata unchanged when applying would be ambiguous", () => {
  const source = `{
  "resourceType": "Questionnaire",
  "status": "draft",
  "subjectType": ["Patient", "Patient"],
  "_subjectType": [null, { "id": "annotated-second" }],
  "extension": [{"url":"urn:fixture:decimal","valueDecimal":0.123456789012345678901}]
}\n`;
  const { store } = setup(source, true, "de");
  const revision = store.getState().revision;
  const apply = screen.getByRole("button", {
    name: "Grove-Profil anwenden",
    description:
      /Korrigieren Sie das Format und die Zuordnung der _subjectType-Metadaten im JSON.*Der Fragebogen bleibt unverändert/,
  });
  expect(apply.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(apply);
  expect(store.text()).toBe(source);
  expect(store.getState().revision).toBe(revision);
});

it.each([
  { label: "an object", metadata: '{"id":"not-an-array"}' },
  { label: "an orphan second slot", metadata: '[null,{"id":"orphan"}]' },
])(
  "blocks a sole Patient with $label before reporting applied or editing",
  ({ metadata }) => {
    const matchingProfile = `,"meta":{"profile":[${JSON.stringify(profile)}]},"extension":[${JSON.stringify(
      {
        url: versionAlgorithm,
        valueCoding: versionCoding,
      },
    )}]`;
    for (const profileFields of ["", matchingProfile]) {
      const source = `{"resourceType":"Questionnaire","status":"draft","subjectType":["Patient"],"_subjectType":${metadata}${profileFields}}\n`;
      const { store } = setup(source);
      const revision = store.getState().revision;
      expect(
        screen.queryByRole("button", { name: "Grove profile applied" }),
      ).toBeNull();
      const apply = screen.getByRole("button", {
        name: "Apply Grove profile",
        description: /Resolve the shape and alignment of _subjectType in JSON/,
      });
      expect(apply.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(apply);
      expect(store.text()).toBe(source);
      expect(store.getState().revision).toBe(revision);
      cleanup();
    }
  },
);

it("corrects repeated subjects with no primitive metadata and removes empty alignment slots", () => {
  const { exported } = setup(
    '{"resourceType":"Questionnaire","status":"draft","subjectType":["Patient","Patient"],"_subjectType":[null,null]}',
  );
  applyProfile();
  expect(exported().subjectType).toEqual(["Patient"]);
  expect(exported()).not.toHaveProperty("_subjectType");
});

it("keeps metadata aligned to an already-correct subject when applying the other profile fields", () => {
  const subject = '[ "Patient" ]';
  const metadata = '[{ "id" : "patient-metadata" }]';
  const source = `{"resourceType":"Questionnaire","status":"draft","subjectType":${subject},"_subjectType":${metadata}}\n`;
  const { exported, store } = setup(source);
  expect(store.text()).toBe(source);
  applyProfile();
  expect(exported().subjectType).toEqual(["Patient"]);
  expect(exported()._subjectType).toEqual([{ id: "patient-metadata" }]);
  expect(store.text()).toContain(`"subjectType":${subject}`);
  expect(store.text()).toContain(`"_subjectType":${metadata}`);
  const appliedBytes = store.text();
  const applied = screen.getByRole<HTMLButtonElement>("button", {
    name: "Grove profile applied",
  });
  expect(applied.disabled).toBe(true);
  fireEvent.click(applied);
  expect(store.text()).toBe(appliedBytes);
});

it("instantiates standalone weight and a panel with coded components and unique linkIds", () => {
  const { store, exported } = setup();
  for (const name of ["Weight", "Blood pressure", "Blood pressure"]) {
    act(() => store.select(null));
    fireEvent.pointerDown(
      within(
        screen.getByRole("navigation", { name: "Questionnaire outline" }),
      ).getByRole("button", { name: "Add item" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name }),
    );
  }
  const items = exported().item;
  expect(at(items, 0)).toMatchObject({
    type: "quantity",
    code: [loinc("29463-7")],
    extension: [
      { url: extract, valueBoolean: true },
      { url: category, valueCodeableConcept: { coding: [categoryCoding] } },
      {
        url: UNIT_OPTION_URL,
        valueCoding: { system: weightUnit.system, code: "kg", display: "kg" },
      },
    ],
  });
  const pressure = at(items, 1);
  expect(pressure).toMatchObject({
    type: "group",
    code: [loinc("85354-9")],
    extension: [
      { url: extract, valueBoolean: true },
      { url: category, valueCodeableConcept: { coding: [categoryCoding] } },
    ],
  });
  expect(
    pressure.item?.map(({ code, type, extension }) => ({
      code,
      type,
      extension,
    })),
  ).toEqual(
    ["8480-6", "8462-4"].map((code) => ({
      code: [loinc(code)],
      type: "quantity",
      extension: [
        { url: extract, valueCode: "component" },
        {
          url: UNIT_OPTION_URL,
          valueCoding: {
            system: pressureUnit.system,
            code: "mm[Hg]",
            display: "mm[Hg]",
          },
        },
      ],
    })),
  );
  const all = (items ?? []).flatMap((item) => [
    item.linkId,
    ...(item.item ?? []).map((child) => child.linkId),
  ]);
  expect(all.every(Boolean)).toBe(true);
  expect(new Set(all).size).toBe(all.length);
  expect(exported().meta).toEqual(questionnaire.meta);
});

it("derives one template per authorable measurement from its title and value kind", () => {
  const heartRate = {
    id: "heart-rate",
    title: "Heart rate",
    valueKind: "quantity",
    code: loinc("8867-4"),
    quantity: {
      system: weightUnit.system,
      code: "/min",
      unit: "beats/minute",
    },
    components: [],
  } as const;
  const flow = {
    id: "menstruation-flow",
    title: "Menstruation flow",
    valueKind: "codeableConcept",
    code: loinc("49033-4"),
    components: [],
  } as const;
  const store = createEditorStore(questionnaire);
  render(
    <AnvilEditor
      store={store}
      plugins={[
        ...defaultPlugins,
        createGroveQuestionnairePlugin({
          ...data,
          measurements: [...data.measurements, heartRate, flow],
        }),
      ]}
    />,
  );
  fireEvent.pointerDown(
    within(
      screen.getByRole("navigation", { name: "Questionnaire outline" }),
    ).getByRole("button", { name: "Add item" }),
    { button: 0, ctrlKey: false },
  );
  const menu = within(screen.getByRole("menu"));
  expect(menu.getByText("Measurements")).toBeTruthy();
  for (const name of ["Weight", "Blood pressure", "Heart rate"])
    expect(menu.getByRole("menuitem", { name })).toBeTruthy();
  expect(menu.queryByRole("menuitem", { name: "Menstruation flow" })).toBe(
    null,
  );
  fireEvent.click(menu.getByRole("menuitem", { name: "Heart rate" }));
  expect(at(toQuestionnaire(store.getState().document).item, 0)).toMatchObject({
    type: "quantity",
    text: "Heart rate",
    code: [loinc("8867-4")],
    extension: [
      { url: extract, valueBoolean: true },
      {
        url: UNIT_OPTION_URL,
        valueCoding: {
          system: weightUnit.system,
          code: "/min",
          // A UCUM Coding without an authoring display displays its code.
          display: "/min",
        },
      },
    ],
  });
});

it("labels the extraction controls in the UI language", () => {
  const store = createEditorStore({
    ...questionnaire,
    item: [
      {
        linkId: "weight",
        type: "quantity",
        extension: [{ url: extract, valueBoolean: true }],
      },
    ],
  });
  render(
    <AnvilEditor
      store={store}
      uiLocale="de"
      plugins={[...defaultPlugins, createGroveQuestionnairePlugin(data)]}
    />,
  );
  act(() => store.select(at(store.getState().document.items, 0).uid));
  const role = screen.getByRole("combobox", { name: "Extraktionsrolle" });
  expect(
    within(role).getByRole("option", { name: "Einzelne Beobachtung" }),
  ).toBeTruthy();
  const catalog = screen.getByRole("combobox", {
    name: "Katalogmessung anwenden",
  });
  expect(
    within(catalog).getByRole("option", { name: "Katalogeintrag auswählen" }),
  ).toBeTruthy();
  fireEvent.change(catalog, { target: { value: "observation:body-weight" } });
  expect(screen.getByRole("button", { name: "Messung anwenden" })).toBeTruthy();
  expect(screen.getByText("Primärer Beobachtungscode")).toBeTruthy();
});

it("scopes controls to compatible items and preserves authored content when applying catalog values", () => {
  const priorCode = {
    system: "urn:local",
    code: "local-weight",
    display: "Local label",
  };
  const localUnit = {
    url: UNIT_VALUE_SET_URL,
    valueCanonical: "urn:local-units",
  };
  const priorRole = { url: extract, id: "extract-id", valueCode: "derived" };
  const weight: QuestionnaireItem = {
    linkId: "weight",
    type: "quantity",
    text: "Author question",
    code: [priorCode],
    extension: [unrelated, localUnit, priorRole],
  };
  const rawChild: QuestionnaireItem = {
    linkId: "sys",
    type: "quantity",
    text: "Author systolic question",
  };
  const { exported, select } = setup({
    ...questionnaire,
    item: [
      weight,
      { linkId: "comments", type: "string" },
      {
        linkId: "panel",
        type: "group",
        code: [loinc("85354-9")],
        item: [rawChild],
      },
    ],
  });
  applyProfile();
  select(1);
  expect(
    screen.queryByRole("combobox", { name: "Extraction role" }),
  ).toBeNull();
  select(0);
  expect(
    within(
      screen.getByRole("combobox", { name: "Extraction role" }),
    ).queryByRole("option", { name: "Panel component" }),
  ).toBeNull();
  choose("Apply catalog measurement", "observation:body-weight");
  expect(at(exported().item, 0)).toEqual(weight);
  fireEvent.click(
    screen.getByRole("button", { name: "Replace units and apply measurement" }),
  );
  choose("Apply catalog measurement", "observation:body-weight");
  fireEvent.click(screen.getByRole("button", { name: "Apply measurement" }));
  expect(at(exported().item, 0)).toEqual({
    ...weight,
    code: [loinc("29463-7"), priorCode],
    extension: [
      unrelated,
      priorRole,
      {
        url: category,
        valueCodeableConcept: { coding: [categoryCoding] },
      },
      {
        url: UNIT_OPTION_URL,
        valueCoding: { system: weightUnit.system, code: "kg", display: "kg" },
      },
    ],
  });
  choose("Extraction role", "observation");
  expect(
    at(exported().item, 0).extension?.find(({ url }) => url === extract),
  ).toEqual({
    url: extract,
    id: "extract-id",
    valueBoolean: true,
  });
  select(2, 0);
  expect(
    within(
      screen.getByRole("combobox", { name: "Apply catalog measurement" }),
    ).queryByRole("option", { name: "Weight" }),
  ).toBeNull();
  choose("Apply catalog measurement", "component:systolic");
  fireEvent.click(screen.getByRole("button", { name: "Apply measurement" }));
  expect(at(at(exported().item, 2).item, 0)).toMatchObject({
    ...rawChild,
    code: [loinc("8480-6")],
    extension: [
      { url: extract, valueCode: "component" },
      {
        url: UNIT_OPTION_URL,
        valueCoding: {
          system: pressureUnit.system,
          code: "mm[Hg]",
          display: "mm[Hg]",
        },
      },
    ],
  });
  const unitField = screen.getByText("First coded unit").parentElement;
  if (!unitField) throw new Error("Expected the Grove unit editor");
  fireEvent.change(
    within(unitField).getByRole("textbox", { name: "Display" }),
    { target: { value: "Authored display" } },
  );
  expect(
    at(at(exported().item, 2).item, 0).extension?.[1]?.valueCoding,
  ).toEqual({
    system: pressureUnit.system,
    code: "mm[Hg]",
    display: "Authored display",
  });
});

it("promotes the matching authored Coding without editing it or trusting a nonprimary panel code", () => {
  const local = {
    system: "urn:local",
    code: "legacy",
    display: "Keep this Coding",
  };
  const panel = {
    ...loinc("85354-9"),
    display: "Keep the authored LOINC display",
    version: "2.82",
  };
  const { exported, select } = setup({
    ...questionnaire,
    item: [
      {
        linkId: "p",
        type: "group",
        text: "Keep panel wording",
        code: [local, panel],
        item: [{ linkId: "q", type: "quantity" }],
      },
    ],
  });
  applyProfile();
  select(0, 0);
  expect(
    within(
      screen.getByRole("combobox", { name: "Apply catalog measurement" }),
    ).queryByRole("option", { name: "Systolic component" }),
  ).toBeNull();
  select(0);
  choose("Apply catalog measurement", "observation:blood-pressure");
  expect(at(exported().item, 0).code).toEqual([local, panel]);
  fireEvent.click(screen.getByRole("button", { name: "Replace primary code" }));
  expect(at(exported().item, 0)).toMatchObject({
    code: [panel, local],
    text: "Keep panel wording",
  });
  select(0, 0);
  expect(
    within(
      screen.getByRole("combobox", { name: "Apply catalog measurement" }),
    ).getByRole("option", { name: "Systolic component" }),
  ).toBeTruthy();
});

describe("units of an applied measurement", () => {
  const translated = (content: string) => ({
    url: "http://hl7.org/fhir/StructureDefinition/translation",
    extension: [
      { url: "lang", valueCode: "de" },
      { url: "content", valueString: content },
    ],
  });
  const option = (valueCoding: object) => ({
    id: "unit",
    url: UNIT_OPTION_URL,
    valueCoding,
  });
  const applySystolic = (
    unit: ReturnType<typeof option> | undefined,
    quantity: {
      system: string;
      code: string;
      authoringDisplay?: string;
    } = pressureUnit,
  ) => {
    const [weight, pressure] = data.measurements;
    if (!weight || !pressure) throw new Error("Expected both measurements");
    const { store, exported, select } = setup(
      {
        ...questionnaire,
        item: [
          {
            linkId: "panel",
            type: "group",
            code: [loinc("85354-9")],
            item: [
              {
                linkId: "q",
                type: "quantity",
                text: "Systolic",
                extension: [unrelated, ...(unit ? [unit] : [])],
              },
            ],
          },
        ],
      },
      true,
      "en",
      {
        ...data,
        measurements: [
          weight,
          {
            ...pressure,
            components: pressure.components.map((component) => ({
              ...component,
              quantity,
            })),
          },
        ],
      },
    );
    applyProfile();
    select(0, 0);
    choose("Apply catalog measurement", "component:systolic");
    const units = () =>
      at(at(exported().item, 0).item, 0).extension?.filter(
        ({ url }) => url === UNIT_OPTION_URL,
      );
    const before = units();
    fireEvent.click(screen.getByRole("button", { name: "Apply measurement" }));
    return { store, before, units };
  };

  it("displays the UCUM code and removes translations of the display in one undo step", () => {
    const other = { url: "urn:other", valueString: "kept" };
    const coding = {
      system: pressureUnit.system,
      code: "mm[Hg]",
      version: "2.1",
    };
    const wrong = option({
      ...coding,
      display: "mmHg",
      _display: { extension: [translated("mmHg"), other] },
    });
    const { store, before, units } = applySystolic(wrong);
    expect(before).toEqual([wrong]);
    expect(units()).toEqual([
      option({
        ...coding,
        display: "mm[Hg]",
        _display: { extension: [other] },
      }),
    ]);
    act(() => {
      store.undo();
    });
    expect(units()).toEqual([wrong]);
    cleanup();

    const onlyTranslated = option({
      ...coding,
      display: "mm[Hg]",
      _display: { extension: [translated("mmHg")] },
    });
    expect(applySystolic(onlyTranslated).units()).toEqual([
      option({ ...coding, display: "mm[Hg]" }),
    ]);
  });

  it("gives a UCUM unit the authoring display and keeps its translations", () => {
    const { system, code } = pressureUnit;
    const display = "mmHg (sitting)";
    const quantity = { ...pressureUnit, authoringDisplay: display };
    const _display = { extension: [translated("mmHg (im Sitzen)")] };
    const applied = (current: string) =>
      applySystolic(
        option({ system, code, display: current, _display }),
        quantity,
      ).units();
    const expected = [option({ system, code, display, _display })];
    expect(applied("mmHg")).toEqual(expected);
    cleanup();
    expect(applied(display)).toEqual(expected);
  });

  it("keeps the display and its translations of a unit outside UCUM", () => {
    const quantity = { system: "urn:units", code: "bpm" };
    const unit = option({
      ...quantity,
      display: "beats per minute",
      _display: { extension: [translated("Schläge pro Minute")] },
    });
    expect(applySystolic(unit, quantity).units()).toEqual([unit]);
    cleanup();
    expect(applySystolic(undefined, quantity).units()).toEqual([
      { url: UNIT_OPTION_URL, valueCoding: quantity },
    ]);
  });
});

it.each([
  {
    label: "weight in grams",
    component: false,
    coding: { system: weightUnit.system, code: "g" },
  },
  {
    label: "weight with kg from the wrong system",
    component: false,
    coding: { system: "urn:other", code: "kg" },
  },
  {
    label: "pressure with mm[Hg] and no system",
    component: true,
    coding: { code: "mm[Hg]" },
  },
  {
    label: "pressure with mm[Hg] from the wrong system",
    component: true,
    coding: { system: "urn:other", code: "mm[Hg]" },
  },
])(
  "requires confirmation for $label and keeps the incompatible initial value out of branching",
  ({ component, coding }) => {
    const oldValue = { ...coding, value: 5 };
    const question: QuestionnaireItem = {
      linkId: "q",
      type: "quantity",
      text: "Authored measurement",
      initial: [{ valueQuantity: oldValue }],
      extension: [unrelated, { url: UNIT_OPTION_URL, valueCoding: coding }],
    };
    const branch: QuestionnaireItem = {
      linkId: "branch",
      type: "display",
      text: "Branch uses a quantity",
      enableWhen: [{ question: "q", operator: "exists", answerBoolean: true }],
    };
    const { store, exported, select } = setup({
      ...questionnaire,
      item: [
        component ?
          {
            linkId: "panel",
            type: "group",
            code: [loinc("85354-9")],
            item: [question],
          }
        : question,
        branch,
      ],
    });
    applyProfile();
    select(0, component ? 0 : undefined);
    const before = store.text();
    choose(
      "Apply catalog measurement",
      component ? "component:systolic" : "observation:body-weight",
    );
    expect(store.text()).toBe(before);
    const confirm = screen.getByRole("button", {
      name: "Replace units and apply measurement",
    });
    expect(
      screen.queryByRole("button", { name: "Apply measurement" }),
    ).toBeNull();
    fireEvent.click(confirm);
    const top = at(exported().item, 0);
    const item = component ? at(top.item, 0) : top;
    expect(item).toMatchObject({
      text: question.text,
      initial: [{ valueQuantity: oldValue }],
    });
    const wanted = component ? pressureUnit : weightUnit;
    expect(
      item.extension?.filter(({ url }) => url === UNIT_OPTION_URL),
    ).toEqual([
      {
        url: UNIT_OPTION_URL,
        valueCoding: {
          system: wanted.system,
          code: wanted.code,
          display: wanted.authoringDisplay,
        },
      },
    ]);
    expect(item.extension).toContainEqual(unrelated);

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const input = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Authored measurement",
    });
    const preview = input.closest<HTMLElement>(".anvil-preview");
    if (!preview) throw new Error("Expected a visible Preview");
    expect(within(preview).queryByText("Branch uses a quantity")).toBeNull();
    expect(input.disabled).toBe(true);
    const edited = store.text();
    choose("Unit", "0");
    expect(within(preview).getByText("Branch uses a quantity")).toBeTruthy();
    expect(store.text()).toBe(edited);
  },
);

it("checks the guide's rules and stops offering Reference items once the profile applies", () => {
  const { exported, select, store } = setup({
    ...questionnaire,
    item: [{ linkId: "who", type: "reference", text: "Who" }],
  });
  const registry = createRegistry([
    ...defaultPlugins,
    createGroveQuestionnairePlugin(data),
  ]);
  const rules = () =>
    validateQuestionnaire(exported(), {
      validators: registry.validators,
    }).filter(({ source }) => source === "grove-questionnaire");
  const addMenu = () => {
    act(() => store.select(null));
    fireEvent.pointerDown(
      within(
        screen.getByRole("navigation", { name: "Questionnaire outline" }),
      ).getByRole("button", { name: "Add item" }),
      { button: 0, ctrlKey: false },
    );
    const menu = within(screen.getByRole("menu"));
    const offered = menu.queryByRole("menuitem", { name: "Reference" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    return offered;
  };
  expect(rules()).toEqual([]);
  expect(addMenu()).toBeTruthy();

  applyProfile();
  expect(rules().map(({ code }) => code)).toContain("qg-reference-1");
  expect(addMenu()).toBeNull();
  select(0);
  const types = within(screen.getByRole("combobox", { name: "Type" }))
    .getAllByRole("option")
    .map(({ textContent }) => textContent);
  // The item keeps its own type, so the author can see and change it.
  expect(types).toContain("Reference");
  act(() =>
    store.updateItem(at(store.getState().document.items, 0).uid, (item) => {
      item.type = "string";
    }),
  );
  expect(
    within(screen.getByRole("combobox", { name: "Type" }))
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).not.toContain("Reference");
  expect(rules().map(({ code }) => code)).not.toContain("qg-reference-1");
});

it("stops offering Reference answer options once the profile applies", () => {
  const { select, store } = setup({
    ...questionnaire,
    item: [
      {
        linkId: "c",
        type: "choice",
        text: "Choice",
        answerOption: [{ valueCoding: { code: "a" } }],
      },
    ],
  });
  select(0);
  const optionTypes = () =>
    within(screen.getByRole("combobox", { name: "Type of new options" }))
      .getAllByRole("option")
      .map(({ textContent }) => textContent);
  expect(optionTypes()).toContain("Reference");
  act(() => store.select(null));
  applyProfile();
  select(0);
  expect(optionTypes()).not.toContain("Reference");
  expect(optionTypes()).toContain("Coding");
});
