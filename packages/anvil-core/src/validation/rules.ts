//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Questionnaire rules: the FHIR R4 invariants (que-0 … que-13) plus checks
 * that catch mistakes FHIR allows but that break forms in practice.
 */
import {
  allowedEnableWhenAnswerTypes,
  allowedInitialTypes,
  ANSWER_LIST_ITEM_TYPES,
  isItemType,
  isQuestionType,
  MAX_LENGTH_ITEM_TYPES,
  operatorsForAnswerType,
} from '../fhir/constants';
import type { QuestionnaireAnswerOption, QuestionnaireItemType, ValueType } from '../fhir/types';
import { resolveValueSet, valueSetCodings } from '../fhir/valueSets';
import { choiceKeys, valuesEqual } from '../fhir/values';
import { checkContained } from './contained';
import { itemIssue, type ValidationContext, type ValidationIssue } from './types';
import { objectsOf } from '../json';

const has = (v: unknown) => v !== undefined && v !== null;
const nonEmpty = (v: unknown) => Array.isArray(v) && v.length > 0;

/** que-0: `name` should be usable as a machine identifier. */
function checkName(ctx: ValidationContext): ValidationIssue[] {
  const name = ctx.questionnaire.name;
  if (typeof name === 'string' && !/^[A-Z]([A-Za-z0-9_]){0,254}$/.test(name)) {
    return [
      {
        severity: 'warning',
        code: 'que-0',
        path: 'Questionnaire.name',
        message: 'Name should be usable as an identifier: start with a capital letter, then letters, digits or "_"',
      },
    ];
  }
  return [];
}

/** que-2: linkIds must be unique. */
function checkLinkIds(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const [linkId, visits] of ctx.itemsByLinkId) {
    if (visits.length < 2) continue;
    for (const v of visits) {
      issues.push(
        itemIssue(
          v,
          'error',
          'que-2',
          `linkId "${linkId}" is used by ${visits.length} items; linkIds must be unique`,
          'linkId',
        ),
      );
    }
  }
  for (const v of ctx.items) {
    if (typeof v.item.linkId === 'string' && v.item.linkId.length > 255) {
      issues.push(itemIssue(v, 'warning', 'anvil.linkId.length', 'linkId should be at most 255 characters', 'linkId'));
    }
  }
  return issues;
}

/** que-1, que-3, que-4, que-5, que-6, que-8, que-9, que-10, que-11, que-13. */
function checkItemInvariants(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const { item } = v;
    const type = item.type;
    if (!isItemType(type)) continue; // reported by the structure check
    const add = (code: string, message: string, sub = '') => issues.push(itemIssue(v, 'error', code, message, sub));

    if (type === 'group' && !nonEmpty(item.item)) add('que-1', 'A group must contain at least one item');
    if (type === 'display' && nonEmpty(item.item)) add('que-1', 'A display item cannot contain nested items', 'item');
    if (type === 'display' && nonEmpty(item.code)) add('que-3', 'A display item cannot have a code', 'code');
    if (nonEmpty(item.answerOption) && has(item.answerValueSet)) {
      add('que-4', 'Use either answer options or an answer value set, not both', 'answerOption');
    }
    if ((nonEmpty(item.answerOption) || has(item.answerValueSet)) && !ANSWER_LIST_ITEM_TYPES.includes(type)) {
      add('que-5', `A ${type} item cannot have answer options or an answer value set`, 'answerOption');
    }
    if (type === 'display' && (has(item.required) || has(item.repeats))) {
      add('que-6', 'A display item cannot be required or repeating', has(item.required) ? 'required' : 'repeats');
    }
    if ((type === 'group' || type === 'display') && nonEmpty(item.initial)) {
      add('que-8', `A ${type} item cannot have an initial value`, 'initial');
    }
    if (type === 'display' && has(item.readOnly)) add('que-9', 'A display item cannot be read-only', 'readOnly');
    if (has(item.maxLength) && !MAX_LENGTH_ITEM_TYPES.includes(type)) {
      add('que-10', `Maximum length cannot be set on a ${type} item`, 'maxLength');
    }
    if (nonEmpty(item.answerOption) && nonEmpty(item.initial)) {
      add(
        'que-11',
        'An item with answer options marks defaults with "initially selected", not initial values',
        'initial',
      );
    }
    if (item.repeats !== true && Array.isArray(item.initial) && item.initial.length > 1) {
      add('que-13', 'Only repeating items can have more than one initial value', 'initial');
    }
  }
  return issues;
}

/** Type checks for initial values and answer options. */
function checkValues(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const { item } = v;
    if (!isItemType(item.type) || !isQuestionType(item.type)) continue;
    const allowed = allowedInitialTypes(item.type);
    (Array.isArray(item.initial) ? item.initial : []).forEach((init, i) => {
      if (typeof init !== 'object' || init === null) return;
      for (const key of choiceKeys(init, 'value')) {
        const t = key.slice(5) as ValueType;
        if (!allowed.includes(t)) {
          issues.push(
            itemIssue(
              v,
              'error',
              'anvil.initial.type',
              `A ${item.type} item cannot have a value${t} initial value`,
              `initial[${i}].${key}`,
            ),
          );
        }
      }
    });

    const options = Array.isArray(item.answerOption) ? item.answerOption : [];
    const seen: Array<{ type: string; value: unknown }> = [];
    options.forEach((opt, i) => {
      if (typeof opt !== 'object' || opt === null) return;
      const key = choiceKeys(opt, 'value')[0];
      if (!key) return;
      const t = key.slice(5);
      const value = opt[key];
      if (item.type !== 'choice' && item.type !== 'open-choice') {
        const expected = allowedInitialTypes(item.type);
        if (!expected.includes(t as ValueType)) {
          issues.push(
            itemIssue(
              v,
              'error',
              'anvil.answerOption.type',
              `Answer options of a ${item.type} item cannot be value${t}`,
              `answerOption[${i}].${key}`,
            ),
          );
        }
      }
      if (t === 'Coding' && !(value as { code?: string })?.code) {
        issues.push(
          itemIssue(
            v,
            'warning',
            'anvil.answerOption.code',
            'Answer option has no code',
            `answerOption[${i}].valueCoding`,
          ),
        );
      }
      if (seen.some((s) => s.type === t && valuesEqual(t, s.value, value))) {
        issues.push(
          itemIssue(v, 'warning', 'anvil.answerOption.duplicate', 'Duplicate answer option', `answerOption[${i}]`),
        );
      }
      seen.push({ type: t, value });
    });

    if (options.length > 1 && item.repeats !== true) {
      const selected = objectsOf<{ initialSelected?: unknown }>(options).filter(
        (o) => o.initialSelected === true,
      ).length;
      if (selected > 1) {
        issues.push(
          itemIssue(
            v,
            'error',
            'anvil.answerOption.initialSelected',
            'Only repeating items can have more than one initially selected option',
            'answerOption',
          ),
        );
      }
    }
  }
  return issues;
}

/** que-7, que-12, and enableWhen references. */
function checkEnableWhen(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const conditions = Array.isArray(v.item.enableWhen) ? v.item.enableWhen : [];
    if (conditions.length > 1 && !has(v.item.enableBehavior)) {
      issues.push(
        itemIssue(
          v,
          'error',
          'que-12',
          'With more than one condition, choose whether all or any must hold',
          'enableBehavior',
        ),
      );
    }
    conditions.forEach((ew, i) => {
      if (typeof ew !== 'object' || ew === null) return;
      const sub = `enableWhen[${i}]`;
      const answerKey = choiceKeys(ew, 'answer')[0];
      const answerType = answerKey?.slice('answer'.length) as ValueType | undefined;
      if (ew.operator === 'exists' && answerKey && answerKey !== 'answerBoolean') {
        issues.push(
          itemIssue(v, 'error', 'que-7', 'The "exists" operator needs a true/false answer', `${sub}.${answerKey}`),
        );
      }
      if (typeof ew.question !== 'string' || !ew.question) return; // reported by the structure check
      const targets = ctx.itemsByLinkId.get(ew.question);
      if (!targets) {
        issues.push(
          itemIssue(
            v,
            'error',
            'anvil.enableWhen.unknown-question',
            `Condition refers to "${ew.question}", which is not a linkId in this questionnaire`,
            `${sub}.question`,
          ),
        );
        return;
      }
      const target = targets[0]!.item;
      if (target === v.item) {
        issues.push(
          itemIssue(v, 'warning', 'anvil.enableWhen.self', 'Condition refers to the item itself', `${sub}.question`),
        );
      }
      if (!isQuestionType(target.type)) {
        issues.push(
          itemIssue(
            v,
            'error',
            'anvil.enableWhen.not-a-question',
            `Condition refers to "${ew.question}", a ${target.type} item that has no answer`,
            `${sub}.question`,
          ),
        );
        return;
      }
      if (!answerType || ew.operator === 'exists') return;
      const allowed = allowedEnableWhenAnswerTypes(target.type as QuestionnaireItemType);
      if (!allowed.includes(answerType)) {
        issues.push(
          itemIssue(
            v,
            'warning',
            'anvil.enableWhen.answer-type',
            `"${ew.question}" is a ${target.type} question; comparing it with a ${answerType} never matches`,
            `${sub}.${answerKey}`,
          ),
        );
        return;
      }
      if (!operatorsForAnswerType(answerType).includes(ew.operator)) {
        issues.push(
          itemIssue(
            v,
            'warning',
            'anvil.enableWhen.operator',
            `Operator "${ew.operator}" cannot compare ${answerType} values`,
            `${sub}.operator`,
          ),
        );
      }
      const options = objectsOf<QuestionnaireAnswerOption>(target.answerOption);
      if (options.length > 0 && target.type === 'choice' && (ew.operator === '=' || ew.operator === '!=')) {
        const match = options.some((o) => {
          const k = choiceKeys(o, 'value')[0];
          return k?.slice(5) === answerType && valuesEqual(answerType, o[k], ew[answerKey!]);
        });
        if (!match) {
          issues.push(
            itemIssue(
              v,
              'warning',
              'anvil.enableWhen.no-such-option',
              `The answer is not one of "${ew.question}"'s answer options`,
              `${sub}.${answerKey}`,
            ),
          );
        }
      }
      const valueSet =
        target.type === 'choice' && options.length === 0
          ? resolveValueSet(ctx.questionnaire, target.answerValueSet)
          : undefined;
      const codes = valueSet ? valueSetCodings(valueSet) : [];
      if (codes.length > 0 && (ew.operator === '=' || ew.operator === '!=')) {
        const match = answerType === 'Coding' && codes.some((c) => valuesEqual('Coding', c, ew.answerCoding));
        if (!match) {
          issues.push(
            itemIssue(
              v,
              'warning',
              'anvil.enableWhen.no-such-option',
              `The answer is not in "${ew.question}"'s value set ${String(target.answerValueSet)}`,
              `${sub}.${answerKey}`,
            ),
          );
        }
      }
    });
  }
  return issues;
}

/** Things that are valid FHIR but almost certainly mistakes. */
function checkAuthoring(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (ctx.items.length === 0) {
    issues.push({
      severity: 'info',
      code: 'anvil.empty',
      path: 'Questionnaire.item',
      message: 'The questionnaire has no items yet',
    });
  }
  for (const v of ctx.items) {
    const { item } = v;
    if (isQuestionType(item.type) && !item.text) {
      issues.push(itemIssue(v, 'warning', 'anvil.item.no-text', 'Question has no text', 'text'));
    }
    if (item.type === 'display' && !item.text) {
      issues.push(itemIssue(v, 'warning', 'anvil.item.no-text', 'Display item has no text', 'text'));
    }
    if (
      (item.type === 'choice' || item.type === 'open-choice') &&
      !nonEmpty(item.answerOption) &&
      !has(item.answerValueSet)
    ) {
      issues.push(
        itemIssue(
          v,
          'warning',
          'anvil.choice.no-options',
          'Choice question has no answer options or answer value set',
          'answerOption',
        ),
      );
    }
  }
  return issues;
}

export const CORE_RULES = [
  checkName,
  checkLinkIds,
  checkItemInvariants,
  checkValues,
  checkEnableWhen,
  checkContained,
  checkAuthoring,
];
