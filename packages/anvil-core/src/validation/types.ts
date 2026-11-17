import type { Questionnaire, QuestionnaireItem } from '../fhir/types';

export type Severity = 'error' | 'warning' | 'info';

export interface ValidationIssue {
  severity: Severity;
  /** Stable identifier of the rule, e.g. `que-1` or `anvil.enableWhen.unknown-question`. */
  code: string;
  message: string;
  /** FHIRPath-style location, e.g. `Questionnaire.item[0].enableWhen[1].question`. */
  path: string;
  /** Index path of the item the issue belongs to (absent for questionnaire-level issues). */
  itemPath?: number[];
  /** linkId of that item, when it has one. */
  linkId?: string;
  /** Id of the plugin whose validator raised the issue. */
  source?: string;
}

export interface ItemVisit {
  item: QuestionnaireItem;
  /** Index path, e.g. `[0, 2]`. */
  itemPath: number[];
  /** FHIRPath-style location, e.g. `Questionnaire.item[0].item[2]`. */
  path: string;
  parent: QuestionnaireItem | undefined;
}

export interface ValidationContext {
  questionnaire: Questionnaire;
  /** Every item, depth-first, with its location. */
  items: ItemVisit[];
  /** linkId → items with that linkId (more than one means a duplicate). */
  itemsByLinkId: Map<string, ItemVisit[]>;
}

/** A validation rule. Plugins contribute these. */
export type Validator = (ctx: ValidationContext) => ValidationIssue[];

/** Shorthand for building an issue that belongs to an item. */
export function itemIssue(
  visit: ItemVisit,
  severity: Severity,
  code: string,
  message: string,
  subPath = '',
): ValidationIssue {
  return {
    severity,
    code,
    message,
    path: subPath ? `${visit.path}.${subPath}` : visit.path,
    itemPath: visit.itemPath,
    ...(typeof visit.item.linkId === 'string' && visit.item.linkId ? { linkId: visit.item.linkId } : {}),
  };
}
