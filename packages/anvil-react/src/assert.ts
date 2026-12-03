//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Returns `value` when it is present and throws otherwise. Use it only where the
 * surrounding code guarantees the value exists, so a missing value is a defect.
 */
export const defined = <T>(value: T | null | undefined, what: string): T => {
  if (value === undefined || value === null)
    throw new Error(`Expected ${what} to be defined`);
  return value;
};
