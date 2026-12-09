//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Contained resources (value sets defined inside the questionnaire) and the
 * `#id` references that point at them.
 */
import {
  findLocalReferences,
  objectsOf,
  VALUE_SET_STATUSES,
  valueSetCodings,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from '../fhir/valueSets';
import { FHIR_PATTERNS } from '../fhir/values';
import { itemIssue, type ItemVisit, type ValidationContext, type ValidationIssue } from './types';
import { isObject } from '../json';

const nonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export function checkContained(ctx: ValidationContext): ValidationIssue[] {
  const q = ctx.questionnaire;
  const issues: ValidationIssue[] = [];
  const contained = Array.isArray(q.contained) ? q.contained : [];

  // References from the questionnaire's own elements, its items and other contained resources
  // (a value set can include another one). `from` is the index of the resource making it.
  const refs: Array<{ ref: string; path: string; visit?: ItemVisit; from?: number }> = [
    ...findLocalReferences(q, 'Questionnaire', ['item', 'contained']),
    ...ctx.items.flatMap((visit) =>
      findLocalReferences(visit.item, visit.path, ['item']).map((r) => ({ ...r, visit })),
    ),
    ...contained.flatMap((resource, i) =>
      findLocalReferences(resource, `Questionnaire.contained[${i}]`).map((r) => ({ ...r, from: i })),
    ),
  ];

  const idCounts = new Map<string, number>();
  for (const r of contained) if (isObject(r) && nonEmptyString(r.id)) idCounts.set(r.id, (idCounts.get(r.id) ?? 0) + 1);

  contained.forEach((resource, i) => {
    if (!isObject(resource)) return; // the structure check reports it
    const path = `Questionnaire.contained[${i}]`;
    const root = (severity: ValidationIssue['severity'], code: string, message: string, sub = '') =>
      issues.push({ severity, code, message, path: sub ? `${path}.${sub}` : path });
    const isValueSet = resource.resourceType === 'ValueSet';
    const id = nonEmptyString(resource.id) ? resource.id : undefined;
    const name = isValueSet
      ? `Value set ${id ? `"${id}"` : `#${i + 1}`}`
      : `Contained ${String(resource.resourceType ?? 'resource')} ${id ? `"${id}"` : `#${i + 1}`}`;

    if (!nonEmptyString(resource.resourceType))
      root('error', 'anvil.contained.resourceType', 'A contained resource needs a resourceType', 'resourceType');
    if (!id) {
      root('error', 'anvil.contained.id', `${name} needs an id, so questions can refer to it`, 'id');
    } else {
      if (!FHIR_PATTERNS.id.test(id))
        root(
          'error',
          'anvil.contained.id-format',
          `"${id}" is not a valid id: use up to 64 letters, digits, "-" and "."`,
          'id',
        );
      if ((idCounts.get(id) ?? 0) > 1)
        root('error', 'anvil.contained.duplicate-id', `Id "${id}" is used by more than one contained resource`, 'id');
      // A reference from the resource itself does not count.
      if (!refs.some((r) => r.ref === `#${id}` && r.from !== i)) {
        root('error', 'dom-3', `${name} is not used: FHIR requires every contained resource to be referenced`);
      }
    }
    if (resource.contained !== undefined)
      root('error', 'dom-2', `${name} cannot contain resources itself`, 'contained');
    if (isObject(resource.meta) && (resource.meta.versionId !== undefined || resource.meta.lastUpdated !== undefined)) {
      root('error', 'dom-4', `${name} cannot have meta.versionId or meta.lastUpdated`, 'meta');
    }
    if (!isValueSet) return;

    if (!nonEmptyString(resource.status)) root('error', 'anvil.valueSet.status', `${name} needs a status`, 'status');
    else if (!(VALUE_SET_STATUSES as readonly string[]).includes(resource.status)) {
      root(
        'error',
        'anvil.valueSet.status',
        `"${resource.status}" is not a value set status (${VALUE_SET_STATUSES.join(', ')})`,
        'status',
      );
    }
    const compose = isObject(resource.compose) ? resource.compose : undefined;
    const includes = objectsOf<ValueSetInclude>(compose?.include);
    if (compose && includes.length === 0)
      root('error', 'anvil.valueSet.include', `${name} needs at least one code list in compose.include`, 'compose');
    let other = false; // includes that reference value sets or filters: codes the editor cannot list
    includes.forEach((include, j) => {
      const at = `compose.include[${j}]`;
      const hasValueSets = Array.isArray(include.valueSet) && include.valueSet.length > 0;
      if (hasValueSets || (Array.isArray(include.filter) && include.filter.length > 0)) other = true;
      if (!nonEmptyString(include.system) && !hasValueSets)
        root('error', 'vsd-1', `Codes in ${name.toLowerCase()} need a system`, `${at}.system`);
      const seen = new Set<string>();
      objectsOf<ValueSetConcept>(include.concept).forEach((concept, k) => {
        if (!nonEmptyString(concept.code)) {
          root(
            'error',
            'anvil.valueSet.code',
            `Code ${k + 1} in ${name.toLowerCase()} has no code`,
            `${at}.concept[${k}].code`,
          );
        } else if (seen.has(concept.code)) {
          root(
            'warning',
            'anvil.valueSet.duplicate',
            `Code "${concept.code}" is listed twice in ${name.toLowerCase()}`,
            `${at}.concept[${k}]`,
          );
        } else seen.add(concept.code);
      });
    });
    if (!other && valueSetCodings(resource as unknown as ValueSet).length === 0)
      root('warning', 'anvil.valueSet.empty', `${name} has no codes yet`);
  });

  for (const r of refs) {
    const id = r.ref.slice(1);
    const target = contained.find((x) => isObject(x) && x.id === id);
    const isAnswerValueSet = r.path.endsWith('.answerValueSet');
    let problem: { code: string; message: string } | undefined;
    if (!target) {
      problem = isAnswerValueSet
        ? { code: 'anvil.answerValueSet.unresolved', message: `There is no value set "${id}" in this questionnaire` }
        : { code: 'anvil.reference.unresolved', message: `"${r.ref}" does not match any contained resource` };
    } else if (isAnswerValueSet && isObject(target) && target.resourceType !== 'ValueSet') {
      problem = {
        code: 'anvil.answerValueSet.not-a-value-set',
        message: `"${id}" is a ${String(target.resourceType)}, not a value set`,
      };
    }
    if (!problem) continue;
    if (r.visit)
      issues.push(itemIssue(r.visit, 'error', problem.code, problem.message, r.path.slice(r.visit.path.length + 1)));
    else issues.push({ severity: 'error', code: problem.code, message: problem.message, path: r.path });
  }
  return issues;
}
