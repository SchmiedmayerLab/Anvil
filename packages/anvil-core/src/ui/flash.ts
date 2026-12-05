//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Briefly highlights what an undo or redo changed: the inspector fields that
 * show the changed elements and the outline rows of the changed items.
 */
import { createContext, use } from "react";

export interface Flash {
  /** Changes with every undo / redo, so the same field can flash again. */
  id: number;
  /** Item whose fields flash: a uid, `null` for the questionnaire, undefined for none. */
  uid: string | null | undefined;
  elements: string[];
  extensionUrls: string[];
  /** The most specific changed places, scoped like `<uid>/answerOption[2]` or `root/contained[0]…`. */
  paths: string[];
  /** Outline rows to flash. */
  rows: string[];
}

/** The `data-flash-path` for something a view shows: `scope` is an item uid, or null for the questionnaire. */
export const flashPath = (scope: string | null, path: string): string =>
  `${scope ?? "root"}/${path}`;

/**
 * The elements in `container` (marked with `data-flash-path`) that show the
 * changed `paths`: for each path the most specific element that contains it,
 * e.g. the row of a value set code that came back. Also the paths nothing shows.
 */
export const matchFlashPaths = (
  container: ParentNode,
  paths: readonly string[],
): { targets: HTMLElement[]; unmatched: string[] } => {
  const marked = [
    ...container.querySelectorAll<HTMLElement>("[data-flash-path]"),
  ];
  const targets = new Set<HTMLElement>();
  const unmatched: string[] = [];
  for (const path of paths) {
    let best: HTMLElement | undefined;
    let bestLength = -1;
    for (const el of marked) {
      const at = el.dataset.flashPath ?? "";
      const covers =
        path === at || path.startsWith(`${at}.`) || path.startsWith(`${at}[`);
      if (covers && at.length > bestLength) {
        best = el;
        bestLength = at.length;
      }
    }
    if (best) targets.add(best);
    else unmatched.push(path);
  }
  return { targets: [...targets], unmatched };
};

export const FlashContext = createContext<Flash | null>(null);

export const useFlash = (): Flash | null => use(FlashContext);

const FLASH_MS = 1600;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** Stop every highlight inside `container`, so a new undo or redo replaces the last one's. */
export const clearFlashes = (container: ParentNode): void => {
  for (const el of container.querySelectorAll<HTMLElement>(".anvil-flash")) {
    clearTimeout(timers.get(el));
    el.classList.remove("anvil-flash");
  }
};

/** (Re)start the highlight animation on an element. */
export const flashElement = (
  el: HTMLElement,
  options: { scroll?: boolean } = {},
): void => {
  clearTimeout(timers.get(el));
  el.classList.remove("anvil-flash");
  el.getBoundingClientRect(); // forces a reflow, so the animation starts over when the class comes back
  el.classList.add("anvil-flash");
  // Some environments, such as jsdom, do not implement scrollIntoView.
  if (options.scroll && "scrollIntoView" in el)
    el.scrollIntoView({ block: "nearest" });
  timers.set(
    el,
    setTimeout(() => el.classList.remove("anvil-flash"), FLASH_MS),
  );
};

/**
 * Whether a field shows something the flash is about: one of its `elements`, or
 * one of its `extensionUrls`. The generic extension list (which declares the
 * `extension` element) only counts for extensions no other field claims.
 */
export const fieldMatchesFlash = (
  field: { elements?: readonly string[]; extensionUrls?: readonly string[] },
  flash: Flash,
  claimedUrls: ReadonlySet<string>,
): boolean => {
  if (field.extensionUrls?.some((u) => flash.extensionUrls.includes(u)))
    return true;
  return (field.elements ?? []).some((element) => {
    if (!flash.elements.includes(element)) return false;
    if (element !== "extension") return true;
    return (
      flash.extensionUrls.length === 0 ||
      flash.extensionUrls.some((u) => !claimedUrls.has(u))
    );
  });
};
