//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/** The word with "a" or "an" in front, for FHIR resource and item type names in messages. */
export const withArticle = (word: string): string =>
  `${/^[aeio]/i.test(word) ? "an" : "a"} ${word}`;
