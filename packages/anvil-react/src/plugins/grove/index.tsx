//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
  type CodeableConcept,
  type EditorDocument,
  type Element,
  type Extension,
  type ItemData,
  type QuestionnaireItem,
  type RootData,
  translationExtensionUrl,
  UCUM_SYSTEM,
  UNIT_URL,
  UNIT_VALUE_SET_URL,
  unitChoiceIndex,
  unitChoices,
  unitLabel,
  unitOptions,
  findItem,
  getExtension,
  getExtensionValue,
  getExtensions,
  hasUnits,
  isObject,
  removeExtension,
  setExtensionValue,
  validateGroveQuestionnaire,
  valuesEqual,
} from "@schmiedmayerlab/anvil-core";
import { useId, useState } from "react";
import { Button, CodingInput, Field, Select } from "../../ui/controls";
import { useUi } from "../../ui/locale";
import { editCodingMember } from "../core/generalFields";
import {
  definePlugin,
  type ItemFieldProps,
  type QuestionnaireFieldProps,
} from "../types";

type CatalogCoding = Readonly<{
  system: string;
  code: string;
  display?: string;
}>;
type CatalogEntry = Readonly<{
  id: string;
  code: CatalogCoding;
  quantity?: CatalogCoding &
    Readonly<{ unit?: string; authoringDisplay?: string }>;
}>;
type Measurement = CatalogEntry &
  Readonly<{
    title: string;
    valueKind: "quantity" | "components" | "codeableConcept";
    category?: CatalogCoding;
    requiredCodings?: readonly CatalogCoding[];
    components: readonly CatalogEntry[];
  }>;

/** The subset of Grove FHIR QuestionnaireAuthoringData used by the editor. */
export interface GroveQuestionnaireAuthoringData {
  readonly revision: string;
  readonly questionnaireSubjectType: string;
  readonly profiles: { readonly questionnaire: string };
  readonly extensions: ReadonlyArray<
    Readonly<{
      path: string;
      name: string;
      url: string;
      fixedValueCoding?: CatalogCoding;
    }>
  >;
  readonly measurements: readonly Measurement[];
}

const sameCoding = (a: unknown, b: unknown) => valuesEqual("Coding", a, b);
const quantityCoding = (
  quantity: NonNullable<CatalogEntry["quantity"]>,
): Coding => {
  // The guide's authoring display wins. A UCUM Coding otherwise displays its code, the one
  // display UCUM publishes; another system's Coding takes the Observation unit.
  const display =
    quantity.authoringDisplay ??
    (quantity.system === UCUM_SYSTEM ? quantity.code : quantity.unit);
  return {
    system: quantity.system,
    code: quantity.code,
    ...(display === undefined ? {} : { display }),
  };
};
/** Gives a UCUM unit the measurement's display. A display that is the UCUM code has no translations. */
const correctDisplay = (coding: Coding, { display }: Coding) => {
  if (coding.system !== UCUM_SYSTEM) return;
  coding.display = display;
  if (display !== coding.code || !isObject<Element>(coding._display)) return;
  removeExtension(coding._display, translationExtensionUrl);
  if (Object.keys(coding._display).length === 0) delete coding._display;
};
const labelFor = (entry: CatalogEntry) => {
  const words = entry.id.replaceAll("-", " ");
  return entry.code.display ?? words.charAt(0).toUpperCase() + words.slice(1);
};

const extractionRole = (
  extension: Extension | undefined,
  unrecognized: string,
): string | undefined => {
  if (!extension) return undefined;
  if (extension.valueBoolean === true) return "observation";
  if (typeof extension.valueCode === "string") return extension.valueCode;
  return extension.valueBoolean === false ? "false" : unrecognized;
};

/** Add Grove FHIR authoring to an editor with the pinned data supplied by its host. */
export const createGroveQuestionnairePlugin = (
  data: GroveQuestionnaireAuthoringData,
) => {
  const subjectType = data.questionnaireSubjectType;
  if (typeof subjectType !== "string" || !subjectType)
    throw new Error(
      `Grove guide ${data.revision} is missing the fixed subject type`,
    );

  const extension = (path: string, name: string) => {
    const entry = data.extensions.find(
      (candidate) => candidate.path === path && candidate.name === name,
    );
    if (!entry)
      throw new Error(
        `Grove guide ${data.revision} is missing ${path}:${name}`,
      );
    return entry;
  };
  const algorithm = extension("Questionnaire.extension", "versionAlgorithm");
  const algorithmCoding = algorithm.fixedValueCoding;
  if (!algorithmCoding)
    throw new Error(
      `Grove guide ${data.revision} is missing the fixed version algorithm Coding`,
    );
  const extract = extension(
    "Questionnaire.item.extension",
    "observationExtract",
  ).url;
  const category = extension(
    "Questionnaire.item.extension",
    "observationExtractCategory",
  ).url;
  const unit = extension("Questionnaire.item.extension", "unitOption").url;
  const profile = data.profiles.questionnaire;
  const hasProfile = (root: RootData) =>
    Array.isArray(root.meta?.profile) &&
    root.meta.profile.some(
      (value) => typeof value === "string" && value.split("|")[0] === profile,
    );
  const hasSubjectType = (root: RootData) =>
    root.subjectType?.length === 1 && root.subjectType[0] === subjectType;
  const blocksProfileApplication = (root: RootData) => {
    // Raw FHIR primitive arrays can have null alignment slots.
    const metadata: unknown = root._subjectType;
    if (metadata === undefined) return false;
    if (!Array.isArray(metadata)) return true;
    if (!hasSubjectType(root))
      return metadata.some((element: unknown) => element !== null);
    return (
      metadata.length > 1 ||
      metadata.some(
        (element: unknown) => element !== null && !isObject(element),
      )
    );
  };
  const addCoding = (
    codes: Coding[] | undefined,
    coding: CatalogCoding,
  ): Coding[] =>
    codes?.some((value) => sameCoding(value, coding)) ?
      codes
    : [...(codes ?? []), { ...coding }];
  const appendCategory = (item: ItemData, coding: CatalogCoding) => {
    if (
      getExtensions(item, category).some((ext) => {
        const concept = ext.valueCodeableConcept as CodeableConcept | undefined;
        return (
          Array.isArray(concept?.coding) &&
          concept.coding.some((value) => sameCoding(value, coding))
        );
      })
    )
      return;
    item.extension ??= [];
    item.extension.push({
      url: category,
      valueCodeableConcept: { coding: [{ ...coding }] },
    });
  };
  const needsUnitReplacement = (
    item: ItemData,
    document: EditorDocument,
    expected: Coding,
  ) => {
    if (!hasUnits(item)) return false;
    const resolved = unitChoices(item, document);
    return (
      getExtension(item, UNIT_URL) !== undefined ||
      resolved.length !== 1 ||
      unitChoiceIndex(resolved, expected) !== 0 ||
      unitOptions(item).length > resolved.length
    );
  };
  const addCatalogValues = (
    item: ItemData,
    entry: CatalogEntry &
      Partial<Pick<Measurement, "category" | "requiredCodings">>,
    role: "observation" | "component",
    replaceUnits = false,
  ) => {
    item.code ??= [];
    const existing = item.code.findIndex((coding) =>
      sameCoding(coding, entry.code),
    );
    if (existing !== 0) {
      const primary =
        existing < 0 ? { ...entry.code } : item.code.splice(existing, 1)[0];
      if (primary) item.code.unshift(primary);
    }
    for (const coding of entry.requiredCodings ?? [])
      item.code = addCoding(item.code, coding);
    if (!getExtension(item, extract))
      setExtensionValue(
        item,
        extract,
        role === "component" ? "Code" : "Boolean",
        role === "component" ? "component" : true,
      );
    if (entry.category) appendCategory(item, entry.category);
    if (!entry.quantity || item.type !== "quantity") return;
    if (replaceUnits) {
      removeExtension(item, UNIT_URL);
      removeExtension(item, UNIT_VALUE_SET_URL);
      removeExtension(item, unit);
    }
    const expected = quantityCoding(entry.quantity);
    if (!hasUnits(item)) setExtensionValue(item, unit, "Coding", expected);
    // Units compare by system and code, so an existing option can carry another display, such as mmHg.
    for (const { ext } of unitOptions(item))
      if (ext.valueCoding && sameCoding(ext.valueCoding, expected))
        correctDisplay(ext.valueCoding, expected);
  };
  const createComponent = (entry: CatalogEntry): QuestionnaireItem => {
    const item: QuestionnaireItem = {
      linkId: "",
      type: "quantity",
      text: labelFor(entry),
    };
    addCatalogValues(item, entry, "component");
    return item;
  };

  const ProfileField = ({ data: root, update }: QuestionnaireFieldProps) => {
    const { t } = useUi();
    const hintId = useId();
    const blocked = blocksProfileApplication(root);
    const applied =
      !blocked &&
      hasProfile(root) &&
      hasSubjectType(root) &&
      sameCoding(
        getExtensionValue(root, algorithm.url, "Coding"),
        algorithmCoding,
      );
    return (
      <Field
        label={t("groveQuestionnaireProfile")}
        hint={
          <span id={hintId}>
            {t("groveGuideRevision", { revision: data.revision })}{" "}
            {blocked ?
              t("groveProfileSubjectTypeBlocked")
            : t("groveProfileSubjectType", { subjectType })}
          </span>
        }
      >
        <Button
          size="sm"
          disabled={applied}
          aria-disabled={blocked || undefined}
          aria-describedby={hintId}
          onClick={() => {
            if (blocked) return;
            update((draft) => {
              if (blocksProfileApplication(draft)) return;
              if (!hasProfile(draft)) {
                draft.meta ??= {};
                draft.meta.profile ??= [];
                draft.meta.profile.push(profile);
              }
              if (!hasSubjectType(draft)) {
                // The SDK derives this fixed resource type from the signed profile.
                draft.subjectType = [
                  subjectType as NonNullable<RootData["subjectType"]>[number],
                ];
                delete draft._subjectType;
              }
              if (
                !sameCoding(
                  getExtensionValue(draft, algorithm.url, "Coding"),
                  algorithmCoding,
                )
              ) {
                setExtensionValue(draft, algorithm.url, "Coding", {
                  ...algorithmCoding,
                });
              }
            });
          }}
        >
          {t(applied ? "groveProfileApplied" : "applyGroveProfile")}
        </Button>
      </Field>
    );
  };

  const ExtractionFields = ({
    item,
    uid,
    document,
    update,
  }: ItemFieldProps) => {
    const { t } = useUi();
    const roleId = useId();
    const catalogId = useId();
    const [selection, setSelection] = useState<{
      uid: string;
      value: string;
    }>();
    const role = extractionRole(
      getExtension(item, extract),
      t("groveUnrecognizedRole"),
    );
    const parent = findItem(document, uid)?.parent?.data;
    const panel =
      parent?.type === "group" ?
        data.measurements.find(
          (entry) =>
            entry.valueKind === "components" &&
            sameCoding(parent.code?.[0], entry.code),
        )
      : undefined;
    const canBeComponent = item.type === "quantity" && parent?.type === "group";
    const components =
      canBeComponent && role !== "observation" ?
        (panel?.components ?? []).filter((entry) => entry.quantity)
      : [];
    const kind = item.type === "group" ? "components" : "quantity";
    const componentOnly =
      role === "component" || (role === undefined && components.length > 0);
    const measurements =
      componentOnly ?
        []
      : data.measurements.filter(({ valueKind }) => valueKind === kind);
    const candidates = [
      ...measurements.map((entry) => ({
        entry,
        value: `observation:${entry.id}`,
        label: entry.title,
        role: "observation" as const,
      })),
      ...components.map((entry) => ({
        entry,
        value: `component:${entry.id}`,
        label: t("groveComponent", { label: labelFor(entry) }),
        role: "component" as const,
      })),
    ];
    const choice =
      selection?.uid === uid ?
        candidates.find(({ value }) => value === selection.value)
      : undefined;
    const primary = item.code?.[0];
    const replacesPrimary =
      choice && primary && !sameCoding(primary, choice.entry.code);
    const expectedUnit =
      choice?.entry.quantity && quantityCoding(choice.entry.quantity);
    const replacesUnits =
      expectedUnit !== undefined &&
      needsUnitReplacement(item, document, expectedUnit);
    const applyLabel = t(
      replacesPrimary ? "groveReplacePrimaryCode" : "groveApplyMeasurement",
    );
    const unitExtension =
      item.type === "quantity" ? getExtension(item, unit) : undefined;
    return (
      <>
        <Field label={t("groveExtractionRole")} htmlFor={roleId}>
          <Select
            id={roleId}
            value={role}
            emptyLabel={t("groveNoRole")}
            options={[
              {
                value: "observation",
                label: t(
                  item.type === "group" ?
                    "grovePanelObservation"
                  : "groveStandaloneObservation",
                ),
              },
              ...(canBeComponent ?
                [{ value: "component", label: t("grovePanelComponent") }]
              : []),
            ]}
            onChange={(value) =>
              update((draft) => {
                if (value === undefined) removeExtension(draft, extract);
                else if (value === "observation")
                  setExtensionValue(draft, extract, "Boolean", true);
                else if (value === "component" && canBeComponent)
                  setExtensionValue(draft, extract, "Code", "component");
              })
            }
          />
        </Field>
        {candidates.length > 0 && (
          <Field
            label={t("groveCatalogMeasurement")}
            htmlFor={catalogId}
            hint={t("groveCatalogMeasurementHint")}
          >
            <Select
              id={catalogId}
              value={choice?.value}
              options={candidates}
              emptyLabel={t("groveChooseCatalogEntry")}
              onChange={(value) =>
                setSelection(value === undefined ? undefined : { uid, value })
              }
            />
            {replacesUnits && (
              <p className="anvil-field-hint">
                {t("groveUnitReplacement", {
                  unit: unitLabel(expectedUnit),
                  system: expectedUnit.system ?? "",
                })}
              </p>
            )}
            {choice && (
              <Button
                size="sm"
                onClick={() => {
                  update((draft) =>
                    addCatalogValues(
                      draft,
                      choice.entry,
                      choice.role,
                      replacesUnits,
                    ),
                  );
                  setSelection(undefined);
                }}
              >
                {replacesUnits ? t("groveReplaceUnits") : applyLabel}
              </Button>
            )}
          </Field>
        )}
        <Field label={t("grovePrimaryCode")} hint={t("grovePrimaryCodeHint")}>
          <CodingInput
            value={item.code?.[0]}
            onChange={(value, member) =>
              update(
                (draft) => {
                  const coding = draft.code?.[0];
                  if (coding) editCodingMember(coding, value, member);
                  else if (value) {
                    draft.code ??= [];
                    draft.code.push(value);
                  }
                },
                { coalesce: `${uid}:grove-code` },
              )
            }
          />
        </Field>
        {unitExtension && (
          <Field label={t("groveFirstUnit")} hint={t("groveFirstUnitHint")}>
            <CodingInput
              value={
                isObject<Coding>(unitExtension.valueCoding) ?
                  unitExtension.valueCoding
                : undefined
              }
              onChange={(value, member) =>
                update(
                  (draft) => {
                    const coding = getExtensionValue(draft, unit, "Coding");
                    if (isObject<Coding>(coding))
                      editCodingMember(coding, value, member);
                    else setExtensionValue(draft, unit, "Coding", value);
                  },
                  { coalesce: `${uid}:grove-unit` },
                )
              }
            />
          </Field>
        )}
      </>
    );
  };

  return definePlugin({
    id: "grove-questionnaire",
    name: "Grove FHIR authoring",
    sections: [
      { id: "grove-profile", label: "Grove FHIR", target: "questionnaire" },
      {
        id: "grove-extraction",
        label: "Grove extraction",
        target: "item",
        order: 48,
      },
    ],
    questionnaireFields: [
      {
        id: "grove.profile",
        section: "grove-profile",
        component: ProfileField,
      },
    ],
    itemFields: [
      {
        id: "grove.extraction",
        section: "grove-extraction",
        appliesTo: (item, document) =>
          (item.type === "quantity" || item.type === "group") &&
          (hasProfile(document.root) ||
            getExtension(item, extract) !== undefined),
        component: ExtractionFields,
      },
    ],
    validators: [
      (context) =>
        hasProfile(context.questionnaire) ?
          validateGroveQuestionnaire(context)
        : [],
    ],
    // qg-reference-1: Grove does not accept Reference questions or answer options.
    refusesItemType: (type, root) => type === "reference" && hasProfile(root),
    refusesValueType: (type, root) => type === "Reference" && hasProfile(root),

    // One template per measurement that the extraction inspector can author.
    itemTemplates: data.measurements.flatMap((entry) => {
      const components = entry.components.filter(
        (component) => component.quantity,
      );
      if (
        entry.valueKind === "codeableConcept" ||
        (entry.valueKind === "components" && components.length === 0)
      )
        return [];
      const panel = entry.valueKind === "components";
      return [
        {
          id: `grove.${entry.id}`,
          label: entry.title,
          category: "Measurements",
          create: ({ linkId }: { linkId: string }): QuestionnaireItem => {
            const item: QuestionnaireItem = {
              linkId,
              type: panel ? "group" : "quantity",
              text: entry.title,
            };
            addCatalogValues(item, entry, "observation");
            if (panel) item.item = components.map(createComponent);
            return item;
          },
        },
      ];
    }),
  });
};
