//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defined } from "../src/assert";

/** Returns `items[index]` and fails the test when there is no such element. */
export const at = <T>(items: readonly T[] | undefined, index: number): T =>
  defined(items?.[index], `element ${String(index)}`);

/** Returns the first element matching `selector` and fails the test when there is none. */
export const query = (container: ParentNode, selector: string): Element =>
  defined(container.querySelector(selector), `an element matching ${selector}`);

/** Accepts any arguments and does nothing, for callbacks a test needs to silence. */
export const doNothing = (): undefined => undefined;

/** The editor's notices: the Grove toaster's list, which exists while a notice shows. */
export const noticeList = (): HTMLElement =>
  query(document.body, "[data-sonner-toaster]") as HTMLElement;

/** The text of the notices that show, without those leaving, or "" when none does. */
export const noticeText = (): string =>
  [
    ...document.body.querySelectorAll(
      '[data-sonner-toaster] [data-sonner-toast][data-removed="false"]',
    ),
  ]
    .map((toast) => toast.textContent)
    .join("");

/** Whether a Grove radio button or checkbox is checked. */
export const isChecked = (element: Element): boolean =>
  element.getAttribute("aria-checked") === "true";
