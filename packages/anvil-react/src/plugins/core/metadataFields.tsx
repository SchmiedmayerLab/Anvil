//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  FHIR_PATTERNS,
  PUBLICATION_STATUSES,
  type RootData,
} from "@schmiedmayerlab/anvil-core";
import { Error as FieldError } from "@schmiedmayerlab/grove-design-system/components/Error";
import { useId, useState } from "react";
import { useItemIssues } from "../../store/context";
import { Checkbox, Field, Select, TextInput } from "../../ui/controls";
import { flashPath } from "../../ui/flash";
import {
  type QuestionnaireField,
  type QuestionnaireFieldProps,
} from "../types";
import { CodingListEditor, editCodingMember } from "./generalFields";

type StringKey =
  | "id"
  | "url"
  | "version"
  | "name"
  | "title"
  | "publisher"
  | "description"
  | "purpose"
  | "copyright"
  | "language"
  | "date"
  | "approvalDate"
  | "lastReviewDate";

interface TextFieldSpec {
  key: StringKey;
  label: string;
  section: string;
  order: number;
  hint?: string;
  multiline?: boolean;
  monospace?: boolean;
  placeholder?: string;
  pattern?: RegExp;
  patternMessage?: string;
}

const textField = (spec: TextFieldSpec): QuestionnaireField => {
  const Component = ({ data, update }: QuestionnaireFieldProps) => {
    const id = useId();
    const issues = useItemIssues(null).filter(
      (i) => i.path === `Questionnaire.${spec.key}`,
    );
    return (
      <Field label={spec.label} hint={spec.hint} htmlFor={id} issues={issues}>
        <TextInput
          id={id}
          value={data[spec.key]}
          multiline={spec.multiline}
          monospace={spec.monospace}
          placeholder={spec.placeholder}
          pattern={spec.pattern}
          patternMessage={spec.patternMessage}
          onChange={(v) =>
            update(
              (d) => {
                if (v === undefined) Reflect.deleteProperty(d, spec.key);
                else (d as Record<string, unknown>)[spec.key] = v;
              },
              {
                coalesce: `root:${spec.key}`,
              },
            )
          }
        />
      </Field>
    );
  };
  Component.displayName = `MetadataField(${spec.key})`;
  return {
    id: `core.q.${spec.key}`,
    section: spec.section,
    order: spec.order,
    elements: [spec.key],
    component: Component,
  };
};

const DATE = {
  pattern: FHIR_PATTERNS.date,
  patternMessage: "Use YYYY, YYYY-MM or YYYY-MM-DD",
  placeholder: "YYYY-MM-DD",
};

const StatusField = ({ data, update }: QuestionnaireFieldProps) => {
  const id = useId();
  const issues = useItemIssues(null).filter(
    (i) => i.path === "Questionnaire.status",
  );
  return (
    <Field label="Status" htmlFor={id} issues={issues}>
      <Select
        id={id}
        value={data.status}
        options={PUBLICATION_STATUSES.map((s) => ({ value: s, label: s }))}
        onChange={(v) => {
          if (v)
            update((d) => {
              d.status = v;
            });
        }}
      />
    </Field>
  );
};

const ExperimentalField = ({ data, update }: QuestionnaireFieldProps) => (
  <Checkbox
    label="Experimental"
    hint="For testing, not for real use"
    checked={data.experimental}
    onChange={(v) =>
      update((d) => {
        if (v === undefined) delete d.experimental;
        else d.experimental = v;
      })
    }
  />
);

const SubjectTypeField = ({ data, update }: QuestionnaireFieldProps) => {
  const id = useId();
  const [error, setError] = useState<string>();
  const issues = useItemIssues(null).filter((i) =>
    i.path.startsWith("Questionnaire.subjectType"),
  );
  return (
    <Field
      label="Subject types"
      htmlFor={id}
      hint="FHIR resource types the answers can be about, separated by commas, e.g. Patient"
      issues={issues}
    >
      <TextInput
        id={id}
        value={data.subjectType?.join(", ")}
        placeholder="Patient"
        onChange={(v) => {
          try {
            update(
              (d: RootData) => {
                const list = (v ?? "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                // Validation reports entries that are not resource types.
                const next = list as NonNullable<RootData["subjectType"]>;
                const previous = d.subjectType;
                if (!next.length) delete d.subjectType;
                else if (!previous) d.subjectType = next;
                else {
                  let prefix = 0;
                  while (
                    prefix < previous.length &&
                    previous[prefix] === next[prefix]
                  )
                    prefix++;
                  if (prefix < previous.length || prefix < next.length) {
                    previous.splice(
                      prefix,
                      previous.length - prefix,
                      ...next.slice(prefix),
                    );
                  }
                }
              },
              { coalesce: "root:subjectType" },
            );
            setError(undefined);
          } catch (error) {
            setError(error instanceof Error ? error.message : String(error));
          }
        }}
      />
      <FieldError checkEmpty>{error}</FieldError>
    </Field>
  );
};

const QuestionnaireCodeField = ({ data, update }: QuestionnaireFieldProps) => (
  <CodingListEditor
    label="Codes"
    hint="Concepts that describe the whole questionnaire, e.g. a LOINC panel code"
    flashBase={flashPath(null, "code")}
    value={data.code}
    onMemberChange={(index, next, member) =>
      update((draft) => editCodingMember(draft.code?.[index], next, member), {
        coalesce: "root:code",
      })
    }
    onChange={(v, coalesce) =>
      update(
        (d) => {
          if (v === undefined) delete d.code;
          else d.code = v;
        },
        coalesce ? { coalesce: "root:code" } : undefined,
      )
    }
  />
);

export const metadataFields: QuestionnaireField[] = [
  textField({ key: "title", label: "Title", section: "q.identity", order: 10 }),
  textField({
    key: "name",
    label: "Name",
    section: "q.identity",
    order: 20,
    hint: "Machine-friendly name, e.g. PatientIntake",
    monospace: true,
  }),
  textField({
    key: "url",
    label: "Canonical URL",
    section: "q.identity",
    order: 30,
    monospace: true,
    placeholder: "http://example.org/fhir/Questionnaire/…",
    pattern: FHIR_PATTERNS.uri,
    patternMessage: "A URL cannot contain spaces",
  }),
  textField({
    key: "version",
    label: "Version",
    section: "q.identity",
    order: 40,
    monospace: true,
  }),
  textField({
    key: "id",
    label: "Resource id",
    section: "q.identity",
    order: 50,
    monospace: true,
    pattern: FHIR_PATTERNS.id,
    patternMessage: 'Up to 64 letters, digits, "-" and "."',
  }),
  {
    id: "core.q.status",
    section: "q.publication",
    order: 10,
    elements: ["status"],
    component: StatusField,
  },
  {
    id: "core.q.experimental",
    section: "q.publication",
    order: 20,
    elements: ["experimental"],
    component: ExperimentalField,
  },
  textField({
    key: "date",
    label: "Date",
    section: "q.publication",
    order: 30,
    hint: "When this version was last changed",
    pattern: FHIR_PATTERNS.dateTime,
    patternMessage: "Use YYYY-MM-DD or YYYY-MM-DDThh:mm:ss+zz:zz",
    placeholder: "YYYY-MM-DD",
  }),
  textField({
    key: "publisher",
    label: "Publisher",
    section: "q.publication",
    order: 40,
  }),
  textField({
    key: "approvalDate",
    label: "Approval date",
    section: "q.publication",
    order: 50,
    ...DATE,
  }),
  textField({
    key: "lastReviewDate",
    label: "Last review date",
    section: "q.publication",
    order: 60,
    ...DATE,
  }),
  textField({
    key: "description",
    label: "Description",
    section: "q.content",
    order: 10,
    multiline: true,
    hint: "Markdown",
  }),
  textField({
    key: "purpose",
    label: "Purpose",
    section: "q.content",
    order: 20,
    multiline: true,
    hint: "Markdown",
  }),
  textField({
    key: "copyright",
    label: "Copyright",
    section: "q.content",
    order: 30,
    multiline: true,
    hint: "Markdown",
  }),
  {
    id: "core.q.subjectType",
    section: "q.content",
    order: 40,
    elements: ["subjectType"],
    component: SubjectTypeField,
  },
  textField({
    key: "language",
    label: "Language",
    section: "q.content",
    order: 50,
    placeholder: "en-US",
    monospace: true,
  }),
  {
    id: "core.q.code",
    section: "q.content",
    order: 60,
    elements: ["code"],
    component: QuestionnaireCodeField,
  },
];
