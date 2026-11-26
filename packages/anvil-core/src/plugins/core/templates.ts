//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  AlignLeft,
  Calendar,
  CalendarClock,
  CircleDot,
  Clock,
  Folder,
  Hash,
  Link,
  ListChecks,
  MessageSquare,
  Paperclip,
  Ruler,
  Sigma,
  TextCursorInput,
  ToggleLeft,
  ExternalLink,
} from "lucide-react";
import type { ComponentType } from "react";
import { ITEM_TYPE_LABELS } from "../../fhir/constants";
import type { QuestionnaireItemType } from "../../fhir/types";
import type { ItemTemplate } from "../types";

export const ITEM_TYPE_ICONS: Record<
  QuestionnaireItemType,
  ComponentType<{ size?: number; className?: string }>
> = {
  group: Folder,
  display: MessageSquare,
  boolean: ToggleLeft,
  decimal: Sigma,
  integer: Hash,
  date: Calendar,
  dateTime: CalendarClock,
  time: Clock,
  string: TextCursorInput,
  text: AlignLeft,
  url: Link,
  choice: CircleDot,
  "open-choice": ListChecks,
  attachment: Paperclip,
  reference: ExternalLink,
  quantity: Ruler,
};

const DESCRIPTIONS: Record<QuestionnaireItemType, string> = {
  group: "A section that contains other items",
  display: "Text shown to the user, with no answer",
  boolean: "Yes / no",
  decimal: "A number with decimals",
  integer: "A whole number",
  date: "A date",
  dateTime: "A date and time",
  time: "A time of day",
  string: "A short line of text",
  text: "Multiple lines of text",
  url: "A web address",
  choice: "Pick from a list of options",
  "open-choice": "Pick from a list, or type another answer",
  attachment: "A file upload",
  reference: "A reference to another FHIR resource",
  quantity: "A number with a unit",
};

/** The heading each item type sits under, in the Add item menu and the Type dropdown. */
export const ITEM_TYPE_CATEGORIES: Record<QuestionnaireItemType, string> = {
  group: "Structure",
  display: "Structure",
  string: "Text",
  text: "Text",
  url: "Text",
  boolean: "Choice",
  choice: "Choice",
  "open-choice": "Choice",
  integer: "Numbers",
  decimal: "Numbers",
  quantity: "Numbers",
  date: "Date & time",
  dateTime: "Date & time",
  time: "Date & time",
  attachment: "Other",
  reference: "Other",
};

/** Item types in the order the Add item menu and the Type dropdown list them. */
export const ITEM_TYPE_ORDER: readonly QuestionnaireItemType[] = [
  "group",
  "display",
  "string",
  "text",
  "url",
  "boolean",
  "choice",
  "open-choice",
  "integer",
  "decimal",
  "quantity",
  "date",
  "dateTime",
  "time",
  "attachment",
  "reference",
];

export const coreItemTemplates: ItemTemplate[] = ITEM_TYPE_ORDER.map(
  (type, i) => ({
    id: `core.${type}`,
    label: ITEM_TYPE_LABELS[type],
    description: DESCRIPTIONS[type],
    icon: ITEM_TYPE_ICONS[type],
    category: ITEM_TYPE_CATEGORIES[type],
    order: i,
    create: ({ linkId }) => ({ linkId, type }),
  }),
);
