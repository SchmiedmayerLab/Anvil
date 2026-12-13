//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createContext, use } from "react";
import { createTranslator } from "use-intl/core";

const en = {
  groveQuestionnaireProfile: "Grove Questionnaire profile",
  applyGroveProfile: "Apply Grove profile",
  groveProfileApplied: "Grove profile applied",
  groveGuideRevision: "Guide revision {revision}.",
  groveProfileSubjectType:
    "Applying the profile sets the only subject type to {subjectType}.",
  groveProfileSubjectTypeBlocked:
    "Resolve the shape and alignment of _subjectType in JSON before applying the profile. The questionnaire remains unchanged.",
  preview: "Preview",
  flow: "Flow",
  language: "Preview language",
  source: "Source language",
  hidden: "Show hidden by conditions",
  reset: "Reset answers",
  previewTimeFormat: "Use HH:mm:ss, with optional fractional seconds.",
  previewDateTimeFormat:
    "Enter a date, or a date and time with seconds and a time zone, for example 2026-07-01T01:00:00+01:00.",
  previewInvalidTemporal:
    "Complete or correct the value to use it in conditions.",
  addGroup: "Add another group",
  removeGroup: "Remove group {number}",
  groupInstance: "({number})",
  answerInstance: "Answer {number}",
  required: "required",
  expressionWarning:
    "Preview cannot evaluate enableWhenExpression. Items that depend on one may be hidden.",
  addItems: "Add items to see them here.",
  noItems: "No items yet.",
  option: "Option {number}",
  noOptions: "No answer options yet.",
  emptySet: "The value set {reference} has no codes yet.",
  externalSet: "Answers come from {reference} (not expanded in the preview).",
  typing: "Start typing…",
  matchingOptions: "Matching answer options",
  noCodingSystem: "no system",
  select: "Select…",
  other: "Other…",
  unit: "Unit",
  unitPlaceholder: "unit",
  selectUnit: "Select unit…",
  noPreviewUnits: "The declared units are unavailable in Preview.",
  noPreviewUnitSet: "Unit value set {reference} is unavailable in Preview.",
  clear: "Clear",
  yes: "Yes",
  no: "No",
  removeAnswer: "Remove answer",
  flowTree: "Questionnaire flow",
  flowHelp:
    "↑↓ move, ← to the item or group, → into it, Enter on a condition goes to its question",
  ambiguous: "Several items use this linkId",
  conditionUnresolved:
    "Preview cannot determine this item’s visibility from its conditions.",
  invalidCount:
    "{count, plural, one {# item with unresolved conditions.} other {# items with unresolved conditions.}}",
  missing: "No item has this linkId",
  unanswerable: "Refers to an item without an answer",
  self: "Refers to the item itself",
  later: "Refers to a later item",
  answered: "is answered",
  unanswered: "is not answered",
  noOperator: "(no operator)",
  noAnswer: "(no answer)",
  noQuestion: "(no question)",
  when: "when",
  or: "or",
  and: "and",
  item: "Item",
  cycle: "Cycle",
  dependencyCycle: "dependency cycle",
  expression: "Expression",
  unresolved: "Unevaluated",
  never: "Never shown",
  neverSpoken: "never shown",
  cycleDetail: "This item’s visibility depends on itself.",
  ancestorExpression: "An enclosing item uses enableWhenExpression.",
  expressionHelp: "Select the item to read its enableWhenExpression.",
  noExpressionText: "has no expression text.",
  counts:
    "{items, plural, one {# item} other {# items}}, {conditions, plural, one {# condition} other {# conditions}}.",
  neverCount:
    "{count, plural, one {# item can never be shown.} other {# items can never be shown.}}",
  cycleCount:
    "{count, plural, one {# item with a dependency cycle.} other {# items with a dependency cycle.}}",
  expressionCount:
    "{count, plural, one {# item with enableWhenExpression.} other {# items with enableWhenExpression.}}",
  unresolvedCount:
    "{count, plural, one {# item under an expression gate.} other {# items under an expression gate.}}",
  missingCount:
    "{count, plural, one {# condition refers to no item.} other {# conditions refer to no item.}}",
  laterCount:
    "{count, plural, one {# condition refers to a later item.} other {# conditions refer to a later item.}}",
  dependents:
    "{count, plural, one {# condition depends on it} other {# conditions depend on it}}",
  conditionType:
    "The comparison uses an answer type this question does not accept.",
  conditionOperator: "The operator cannot compare this answer type.",
};

const de: typeof en = {
  groveQuestionnaireProfile: "Grove-Fragebogenprofil",
  applyGroveProfile: "Grove-Profil anwenden",
  groveProfileApplied: "Grove-Profil angewendet",
  groveGuideRevision: "Leitfadenrevision {revision}.",
  groveProfileSubjectType:
    "Beim Anwenden des Profils wird {subjectType} als einziger Subjekttyp festgelegt.",
  groveProfileSubjectTypeBlocked:
    "Korrigieren Sie das Format und die Zuordnung der _subjectType-Metadaten im JSON, bevor Sie das Profil anwenden. Der Fragebogen bleibt unverändert.",
  preview: "Vorschau",
  flow: "Ablauf",
  language: "Sprache der Vorschau",
  source: "Originalsprache",
  hidden: "Durch Bedingungen ausgeblendete Elemente anzeigen",
  reset: "Antworten zurücksetzen",
  previewTimeFormat:
    "Verwenden Sie HH:mm:ss mit optionalen Sekundenbruchteilen.",
  previewDateTimeFormat:
    "Geben Sie ein Datum ein. Ergänzen Sie eine Uhrzeit mit Sekunden und Zeitzone, zum Beispiel 2026-07-01T01:00:00+01:00.",
  previewInvalidTemporal:
    "Vervollständigen oder korrigieren Sie den Wert, damit er in Bedingungen verwendet wird.",
  addGroup: "Weitere Gruppe hinzufügen",
  removeGroup: "Gruppe {number} entfernen",
  groupInstance: "({number})",
  answerInstance: "Antwort {number}",
  required: "Pflichtfeld",
  expressionWarning:
    "Die Vorschau kann enableWhenExpression nicht auswerten. Abhängige Elemente können ausgeblendet sein.",
  addItems: "Fügen Sie Elemente für die Vorschau hinzu.",
  noItems: "Noch keine Elemente.",
  option: "Option {number}",
  noOptions: "Noch keine Antwortoptionen.",
  emptySet: "Die Wertemenge {reference} enthält keine Codes.",
  externalSet:
    "Die Antworten stammen aus {reference}. Die Vorschau zeigt diese Wertemenge nicht an.",
  typing: "Eingabe beginnen…",
  matchingOptions: "Passende Antwortoptionen",
  noCodingSystem: "ohne System",
  select: "Auswählen…",
  other: "Andere…",
  unit: "Einheit",
  unitPlaceholder: "Einheit",
  selectUnit: "Einheit auswählen…",
  noPreviewUnits:
    "Die angegebenen Einheiten sind in der Vorschau nicht verfügbar.",
  noPreviewUnitSet:
    "Die Wertemenge {reference} ist in der Vorschau nicht verfügbar.",
  clear: "Auswahl aufheben",
  yes: "Ja",
  no: "Nein",
  removeAnswer: "Antwort entfernen",
  flowTree: "Ablauf des Fragebogens",
  flowHelp:
    "↑↓ bewegen, ← zum Element oder zur Gruppe, → hinein, Eingabetaste auf einer Bedingung führt zur Frage",
  ambiguous: "Mehrere Elemente verwenden diese linkId",
  conditionUnresolved:
    "Die Vorschau kann die Sichtbarkeit dieses Elements anhand seiner Bedingungen nicht bestimmen.",
  invalidCount:
    "{count, plural, one {# Element mit unausgewerteten Bedingungen.} other {# Elemente mit unausgewerteten Bedingungen.}}",
  missing: "Kein Element hat diese linkId",
  unanswerable: "Verweist auf ein Element ohne Antwort",
  self: "Verweist auf sich selbst",
  later: "Verweist auf ein späteres Element",
  answered: "ist beantwortet",
  unanswered: "ist unbeantwortet",
  noOperator: "(kein Operator)",
  noAnswer: "(keine Antwort)",
  noQuestion: "(keine Frage)",
  when: "wenn",
  or: "oder",
  and: "und",
  item: "Element",
  cycle: "Zyklus",
  dependencyCycle: "Abhängigkeitszyklus",
  expression: "Ausdruck",
  unresolved: "Unausgewertet",
  never: "Wird nie angezeigt",
  neverSpoken: "wird nie angezeigt",
  cycleDetail: "Die Sichtbarkeit dieses Elements hängt von ihm selbst ab.",
  ancestorExpression:
    "Ein übergeordnetes Element verwendet enableWhenExpression.",
  expressionHelp:
    "Wählen Sie das Element aus, um enableWhenExpression zu lesen.",
  noExpressionText: "enthält keinen Ausdruckstext.",
  counts:
    "{items, plural, one {# Element} other {# Elemente}}, {conditions, plural, one {# Bedingung} other {# Bedingungen}}.",
  neverCount:
    "{count, plural, one {# Element kann nie angezeigt werden.} other {# Elemente können nie angezeigt werden.}}",
  cycleCount:
    "{count, plural, one {# Element mit einem Abhängigkeitszyklus.} other {# Elemente mit einem Abhängigkeitszyklus.}}",
  expressionCount:
    "{count, plural, one {# Element mit enableWhenExpression.} other {# Elemente mit enableWhenExpression.}}",
  unresolvedCount:
    "{count, plural, one {# Element unter einem bedingten Ausdruck.} other {# Elemente unter einem bedingten Ausdruck.}}",
  missingCount:
    "{count, plural, one {# Bedingung verweist auf kein Element.} other {# Bedingungen verweisen auf kein Element.}}",
  laterCount:
    "{count, plural, one {# Bedingung verweist auf ein späteres Element.} other {# Bedingungen verweisen auf ein späteres Element.}}",
  dependents:
    "{count, plural, one {# Bedingung hängt davon ab} other {# Bedingungen hängen davon ab}}",
  conditionType: "Der Antworttyp des Vergleichs passt nicht zu dieser Frage.",
  conditionOperator: "Der Operator kann diesen Antworttyp nicht vergleichen.",
};

export const uiText = (requested: string) => {
  let tag: Intl.Locale | undefined;
  try {
    tag = new Intl.Locale(requested);
  } catch {
    /* use the default locale */
  }
  const locale =
    tag && (tag.language === "de" || tag.language === "en") ?
      tag.baseName
    : "en";
  return {
    locale,
    t: createTranslator({ locale, messages: tag?.language === "de" ? de : en }),
  };
};

export type UiText = ReturnType<typeof uiText>["t"];
export const UiLocaleContext = createContext(uiText("en"));
export const useUi = () => use(UiLocaleContext);
