//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createContext, use } from "react";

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
  undoHistory: "Undo history",
  redoHistory: "Redo history",
  flow: "Flow",
  language: "Preview language",
  source: "Source language",
  hidden: "Show hidden by conditions",
  reset: "Reset answers",
  previewDateFormat:
    "Enter a year, a year and month, or a full date, for example 2026, 2026-07 or 2026-07-01.",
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
    "Preview does not evaluate the expressions of this questionnaire. Items that depend on one may be hidden.",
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
  otherAnswer: "Other",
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
  groveExtractionRole: "Extraction role",
  groveNoRole: "None",
  grovePanelObservation: "Panel observation",
  groveStandaloneObservation: "Standalone observation",
  grovePanelComponent: "Panel component",
  groveUnrecognizedRole: "Unrecognized extraction role",
  groveCatalogMeasurement: "Apply catalog measurement",
  groveCatalogMeasurementHint:
    "Sets the first code used for extraction. The previous code stays on the item as an additional code.",
  groveChooseCatalogEntry: "Choose a catalog entry",
  groveComponent: "{label} component",
  groveUnitReplacement:
    "Extraction requires {unit} ({system}). Applying this measurement replaces the existing unit declarations. Initial values stay as entered.",
  groveReplaceUnits: "Replace units and apply measurement",
  groveReplacePrimaryCode: "Replace primary code",
  groveApplyMeasurement: "Apply measurement",
  grovePrimaryCode: "Primary observation code",
  grovePrimaryCodeHint: "Additional item codes are available in General.",
  groveFirstUnit: "First coded unit",
  groveFirstUnitHint: "Additional unit options are available in Answers.",
  view: "View",
  items: "Items",
  translations: "Translations",
  changes: "Changes",
  editedLanguage: "Translation language",
  addLanguage: "Add a language",
  addLanguageAction: "Add",
  sourceLanguage: "Source language",
  setSourceLanguage: "Set",
  languagePlaceholder: "for example de, zh-Hant, pt-BR",
  languageInvalid: "Use a language tag such as de, zh-Hant or pt-BR.",
  languageCanonical: "Write it as {tag}.",
  languageKnown: "The questionnaire already has this language.",
  removeLanguage: "Remove {language}",
  removeLanguageTitle: "Remove the {language} translation?",
  removeLanguageMessage:
    "This removes every {language} text from the questionnaire. You can undo it.",
  removeLanguageConfirm: "Remove",
  removeLanguageBlocked:
    "Some of its translations are in a JSON element of a wrong type. Repair them in the JSON to remove the language",
  noSourceLanguage:
    "Set the source language first. Translations are stored next to the source texts.",
  invalidSourceLanguage:
    "The source language is not a language tag. Set it again; the translations stay as they are.",
  noTranslations: "The questionnaire has no translations yet. Add a language.",
  chooseLanguage: "Choose a language to translate the {source} texts.",
  progress: "{translated} of {total} translated",
  complete: "complete",
  onlyMissing: "Only texts without a {language} translation",
  allTranslated: "Every text has a {language} translation.",
  noTexts: "The questionnaire has no texts yet.",
  textsIn: "Texts in {source} and {language}",
  element: "Element",
  sourceColumn: "Source ({language})",
  inLanguage: "{label} in {language}",
  noTranslation: "No {language} text",
  changedSince: "Changed since the saved version",
  translationBlocked:
    "The JSON element of this text has a wrong type. Repair it in the JSON to translate the text",
  noChanges: "No changes since the saved version.",
  wordingChanges: "Wording",
  structureChanges: "Structure and conditions",
  changeSource: "Changed the source text of {text}.",
  changeTextAdded: "Added the text {text}.",
  changeTextRemoved: "Removed the text {text}.",
  showItem: "Show item {item}",
  changeTranslation: "Changed the {language} text of {text}.",
  changeAdded: "Added {item}.",
  changeRemoved: "Removed {item}.",
  changeReordered: "Reordered {item}.",
  changeMovedInto: "Moved {item} into {parent}.",
  changeMovedTop: "Moved {item} to the top level.",
  changeElements: "Changed {elements} of {item}.",
  changeDetails: "Changed {elements} of the questionnaire.",
  kind_title: "Title",
  kind_description: "Description",
  kind_questionnaireConstraintMessage: "Message for invalid answers",
  kind_text: "Text",
  kind_markdownText: "Formatted text",
  kind_prefix: "Prefix",
  kind_shortText: "Short text",
  kind_entryFormat: "Entry format",
  kind_openLabel: "Label of the other answer",
  kind_unit: "Unit",
  kind_unitOption: "Unit option",
  kind_constraintMessage: "Message for an invalid answer",
  kind_mediaTitle: "Image title",
  kind_supportLinkLabel: "Support link label",
  kind_optionDisplay: "Answer option",
  kind_optionString: "Answer option",
  kind_optionPrefix: "Answer option prefix",
  kind_valueSetDisplay: "Value set answer",
  kind_valueSetExpansionDisplay: "Value set answer",
  kind_unitValueSetDisplay: "Unit from a value set",
  kind_unitValueSetExpansionDisplay: "Unit from a value set",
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
  undoHistory: "Rückgängig-Verlauf",
  redoHistory: "Wiederholen-Verlauf",
  flow: "Ablauf",
  language: "Sprache der Vorschau",
  source: "Originalsprache",
  hidden: "Durch Bedingungen ausgeblendete Elemente anzeigen",
  reset: "Antworten zurücksetzen",
  previewDateFormat:
    "Geben Sie ein Jahr, einen Monat oder ein ganzes Datum ein, zum Beispiel 2026, 2026-07 oder 2026-07-01.",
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
    "Die Vorschau wertet die Ausdrücke dieses Fragebogens nicht aus. Abhängige Elemente können ausgeblendet sein.",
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
  otherAnswer: "Andere",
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
  groveExtractionRole: "Extraktionsrolle",
  groveNoRole: "Keine",
  grovePanelObservation: "Panel-Beobachtung",
  groveStandaloneObservation: "Einzelne Beobachtung",
  grovePanelComponent: "Panel-Komponente",
  groveUnrecognizedRole: "Unbekannte Extraktionsrolle",
  groveCatalogMeasurement: "Katalogmessung anwenden",
  groveCatalogMeasurementHint:
    "Legt den ersten Code für die Extraktion fest. Der bisherige Code bleibt als zusätzlicher Code am Element.",
  groveChooseCatalogEntry: "Katalogeintrag auswählen",
  groveComponent: "Komponente {label}",
  groveUnitReplacement:
    "Die Extraktion erfordert {unit} ({system}). Beim Anwenden dieser Messung werden die vorhandenen Einheitenangaben ersetzt. Anfangswerte bleiben unverändert.",
  groveReplaceUnits: "Einheiten ersetzen und Messung anwenden",
  groveReplacePrimaryCode: "Primärcode ersetzen",
  groveApplyMeasurement: "Messung anwenden",
  grovePrimaryCode: "Primärer Beobachtungscode",
  grovePrimaryCodeHint:
    "Weitere Elementcodes stehen unter General zur Verfügung.",
  groveFirstUnit: "Erste codierte Einheit",
  groveFirstUnitHint:
    "Weitere Einheitenoptionen stehen unter Answers zur Verfügung.",

  view: "Ansicht",
  items: "Elemente",
  translations: "Übersetzungen",
  changes: "Änderungen",
  editedLanguage: "Übersetzungssprache",
  addLanguage: "Sprache hinzufügen",
  addLanguageAction: "Hinzufügen",
  sourceLanguage: "Originalsprache",
  setSourceLanguage: "Festlegen",
  languagePlaceholder: "zum Beispiel de, zh-Hant, pt-BR",
  languageInvalid: "Verwenden Sie ein Sprachkürzel wie de, zh-Hant oder pt-BR.",
  languageCanonical: "Schreiben Sie es als {tag}.",
  languageKnown: "Der Fragebogen hat diese Sprache bereits.",
  removeLanguage: "{language} entfernen",
  removeLanguageTitle: "Die Übersetzung in {language} entfernen?",
  removeLanguageMessage:
    "Damit werden alle Texte in {language} aus dem Fragebogen entfernt. Sie können das rückgängig machen.",
  removeLanguageConfirm: "Entfernen",
  removeLanguageBlocked:
    "Einige Übersetzungen stehen in einem JSON-Element mit falschem Typ. Korrigieren Sie sie im JSON, um die Sprache zu entfernen",
  noSourceLanguage:
    "Legen Sie zuerst die Originalsprache fest. Übersetzungen stehen neben den Originaltexten.",
  invalidSourceLanguage:
    "Die Originalsprache ist kein Sprach-Tag. Legen Sie sie neu fest; die Übersetzungen bleiben erhalten.",
  noTranslations:
    "Der Fragebogen hat noch keine Übersetzungen. Fügen Sie eine Sprache hinzu.",
  chooseLanguage:
    "Wählen Sie eine Sprache, um die Texte in {source} zu übersetzen.",
  progress: "{translated} von {total} übersetzt",
  complete: "vollständig",
  onlyMissing: "Nur Texte ohne Übersetzung in {language}",
  allTranslated: "Jeder Text hat eine Übersetzung in {language}.",
  noTexts: "Der Fragebogen hat noch keine Texte.",
  textsIn: "Texte in {source} und {language}",
  element: "Element",
  sourceColumn: "Original ({language})",
  inLanguage: "{label} in {language}",
  noTranslation: "Kein Text in {language}",
  changedSince: "Seit der gespeicherten Version geändert",
  translationBlocked:
    "Das JSON-Element dieses Textes hat einen falschen Typ. Korrigieren Sie es im JSON, um den Text zu übersetzen",
  noChanges: "Keine Änderungen seit der gespeicherten Version.",
  wordingChanges: "Wortlaut",
  structureChanges: "Struktur und Bedingungen",
  changeSource: "Originaltext von {text} geändert.",
  changeTextAdded: "Text {text} hinzugefügt.",
  changeTextRemoved: "Text {text} entfernt.",
  showItem: "Element {item} anzeigen",
  changeTranslation: "Text in {language} von {text} geändert.",
  changeAdded: "{item} hinzugefügt.",
  changeRemoved: "{item} entfernt.",
  changeReordered: "{item} umsortiert.",
  changeMovedInto: "{item} nach {parent} verschoben.",
  changeMovedTop: "{item} auf die oberste Ebene verschoben.",
  changeElements: "{elements} von {item} geändert.",
  changeDetails: "{elements} des Fragebogens geändert.",
  kind_title: "Titel",
  kind_description: "Beschreibung",
  kind_questionnaireConstraintMessage: "Hinweis bei ungültigen Antworten",
  kind_text: "Text",
  kind_markdownText: "Formatierter Text",
  kind_prefix: "Präfix",
  kind_shortText: "Kurztext",
  kind_entryFormat: "Eingabeformat",
  kind_openLabel: "Bezeichnung der anderen Antwort",
  kind_unit: "Einheit",
  kind_unitOption: "Einheitenoption",
  kind_constraintMessage: "Hinweis bei ungültiger Antwort",
  kind_mediaTitle: "Bildtitel",
  kind_supportLinkLabel: "Bezeichnung des Hilfelinks",
  kind_optionDisplay: "Antwortoption",
  kind_optionString: "Antwortoption",
  kind_optionPrefix: "Präfix der Antwortoption",
  kind_valueSetDisplay: "Antwort aus der Wertemenge",
  kind_valueSetExpansionDisplay: "Antwort aus der Wertemenge",
  kind_unitValueSetDisplay: "Einheit aus einer Wertemenge",
  kind_unitValueSetExpansionDisplay: "Einheit aus einer Wertemenge",
};

export const uiMessages = { en, de };
export type UiKey = keyof typeof en;
type UiValues = Readonly<Record<string, string | number>>;

/** The index of the brace that closes the one at `open`. */
const closing = (message: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < message.length; i++) {
    if (message[i] === "{") depth++;
    else if (message[i] === "}" && --depth === 0) return i;
  }
  return message.length;
};

/** The bodies of `one {…} other {…}` by selector. */
const pluralForms = (branches: string): Map<string, string> => {
  const forms = new Map<string, string>();
  let from = 0;
  for (let at = branches.indexOf("{"); at >= 0;) {
    const end = closing(branches, at);
    forms.set(branches.slice(from, at).trim(), branches.slice(at + 1, end));
    from = end + 1;
    at = branches.indexOf("{", from);
  }
  return forms;
};

// Messages use two ICU forms: `{name}` and `{name, plural, =0 {…} one {# …} other {# …}}`.
const formatter = (locale: string, messages: typeof en) => {
  const plural = new Intl.PluralRules(locale);
  const number = new Intl.NumberFormat(locale);
  const format = (message: string, values: UiValues): string => {
    let text = "";
    let start = 0;
    for (let open = message.indexOf("{"); open >= 0;) {
      const close = closing(message, open);
      const [name = "", kind, ...rest] = message
        .slice(open + 1, close)
        .split(",");
      const value = values[name.trim()];
      text += message.slice(start, open);
      if (kind?.trim() === "plural") {
        const forms = pluralForms(rest.join(","));
        const count = Number(value);
        const body =
          forms.get(`=${count}`) ??
          forms.get(plural.select(count)) ??
          forms.get("other") ??
          "";
        text += format(body.replaceAll("#", number.format(count)), values);
      } else if (value === undefined) text += message.slice(open, close + 1);
      else text += typeof value === "number" ? number.format(value) : value;
      start = close + 1;
      open = message.indexOf("{", start);
    }
    return text + message.slice(start);
  };
  return (key: UiKey, values: UiValues = {}): string =>
    format(messages[key], values);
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
    t: formatter(locale, tag?.language === "de" ? de : en),
  };
};

export type UiText = ReturnType<typeof uiText>["t"];
export const UiLocaleContext = createContext(uiText("en"));
export const useUi = () => use(UiLocaleContext);
