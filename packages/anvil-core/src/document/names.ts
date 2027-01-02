//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

// Entries of a list, such as items, are named by what they are or by their position. The two
// never meet, also when a linkId or code is a number.

/** A position, such as `#0` or `#1.2`. */
export const positionName = (position: number | string): string =>
  `#${String(position)}`;

/** A name, with a leading `#` doubled, so no name reads as a position. */
export const identityName = (name: string): string =>
  name.startsWith("#") ? `#${name}` : name;
