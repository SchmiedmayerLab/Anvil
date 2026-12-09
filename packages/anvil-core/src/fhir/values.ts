//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Coding, ValueType } from './types';

/** All `value[x]` suffixes this editor knows, longest first so prefix matching is unambiguous. */
const KNOWN_SUFFIXES: readonly string[] = [
  'Base64Binary',
  'CodeableConcept',
  'ContactDetail',
  'Contributor',
  'DataRequirement',
  'ParameterDefinition',
  'RelatedArtifact',
  'TriggerDefinition',
  'UsageContext',
  'SampledData',
  'Attachment',
  'Canonical',
  'DateTime',
  'Expression',
  'HumanName',
  'Identifier',
  'Annotation',
  'Instant',
  'Markdown',
  'PositiveInt',
  'UnsignedInt',
  'Quantity',
  'Reference',
  'Signature',
  'Boolean',
  'Decimal',
  'Integer',
  'Address',
  'Duration',
  'Distance',
  'Dosage',
  'Period',
  'Timing',
  'String',
  'Coding',
  'Range',
  'Ratio',
  'Count',
  'Money',
  'Meta',
  'Code',
  'Date',
  'Time',
  'Uuid',
  'Oid',
  'Uri',
  'Url',
  'Age',
  'Id',
];

/**
 * Find every `prefix[x]` key on an object, e.g. `choiceKeys(answerOption, 'value')`
 * returns `['valueCoding']`. Keys like `valueSet` would also match `value`, so only
 * keys whose suffix starts with an upper-case letter count.
 */
export function choiceKeys(obj: object | undefined, prefix: string): string[] {
  if (!obj) return [];
  return Object.keys(obj).filter(
    (k) => k.startsWith(prefix) && k.length > prefix.length && /[A-Z]/.test(k[prefix.length] ?? ''),
  );
}

/** Read the single `prefix[x]` value of an object, e.g. `getChoice(option, 'value')`. */
export function getChoice(
  obj: object | undefined,
  prefix: string,
): { type: string; key: string; value: unknown } | undefined {
  const key = choiceKeys(obj, prefix)[0];
  if (!key || !obj) return undefined;
  return { type: key.slice(prefix.length), key, value: (obj as Record<string, unknown>)[key] };
}

/** Replace whatever `prefix[x]` value an object has with a new one (in place). */
export function setChoice(
  obj: Record<string, unknown>,
  prefix: string,
  type: string | undefined,
  value: unknown,
): void {
  for (const k of choiceKeys(obj, prefix)) delete obj[k];
  if (type !== undefined && value !== undefined) obj[`${prefix}${type}`] = value;
}

export function isKnownSuffix(suffix: string): boolean {
  return KNOWN_SUFFIXES.includes(suffix);
}

/** A reasonable empty value for a freshly created `value[x]` of the given type. */
export function defaultValueFor(type: ValueType | string): unknown {
  switch (type) {
    case 'Boolean':
      return true;
    case 'Decimal':
    case 'Integer':
      return 0;
    case 'Coding':
      return { code: '' };
    case 'Quantity':
      return { value: 0 };
    case 'Reference':
      return { reference: '' };
    case 'Attachment':
      return { contentType: 'text/plain' };
    default:
      return '';
  }
}

/** Human-readable summary of a choice value, used in outline rows and pickers. */
export function formatValue(type: string | undefined, value: unknown): string {
  if (value === undefined || value === null) return '';
  switch (type) {
    case 'Coding': {
      const c = value as Coding;
      return c.display ? `${c.display}${c.code ? ` (${c.code})` : ''}` : (c.code ?? '');
    }
    case 'Quantity': {
      const q = value as { value?: number; unit?: string; code?: string };
      return `${q.value ?? ''} ${q.unit ?? q.code ?? ''}`.trim();
    }
    case 'Reference': {
      const r = value as { reference?: string; display?: string };
      return r.display ?? r.reference ?? '';
    }
    case 'Attachment': {
      const a = value as { title?: string; url?: string; contentType?: string };
      return a.title ?? a.url ?? a.contentType ?? 'attachment';
    }
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

/** Structural equality for FHIR values (used by enableWhen evaluation and duplicate checks). */
export function valuesEqual(type: string, a: unknown, b: unknown): boolean {
  if (type === 'Coding') {
    const ca = a as Coding | undefined;
    const cb = b as Coding | undefined;
    if (!ca || !cb) return false;
    if (ca.system && cb.system && ca.system !== cb.system) return false;
    return ca.code === cb.code;
  }
  if (type === 'Quantity') {
    const qa = a as { value?: number; code?: string; unit?: string } | undefined;
    const qb = b as { value?: number; code?: string; unit?: string } | undefined;
    if (!qa || !qb) return false;
    return qa.value === qb.value && (qa.code ?? qa.unit) === (qb.code ?? qb.unit);
  }
  if (type === 'Reference') {
    return (a as { reference?: string })?.reference === (b as { reference?: string })?.reference;
  }
  return a === b;
}

// FHIR primitive formats (from the R4 specification's regular expressions).
export const FHIR_PATTERNS = {
  date: /^([0-9]([0-9]([0-9][1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2][0-9]|3[0-1]))?)?$/,
  dateTime:
    /^([0-9]([0-9]([0-9][1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2][0-9]|3[0-1])(T([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\.[0-9]+)?(Z|(\+|-)((0[0-9]|1[0-3]):[0-5][0-9]|14:00)))?)?)?$/,
  time: /^([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\.[0-9]+)?$/,
  code: /^[^\s]+(\s[^\s]+)*$/,
  id: /^[A-Za-z0-9\-.]{1,64}$/,
  uri: /^\S*$/,
} as const;
