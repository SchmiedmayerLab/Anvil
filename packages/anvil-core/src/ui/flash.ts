/**
 * Briefly highlights what an undo or redo changed: the inspector fields that
 * show the changed elements and the outline rows of the changed items.
 */
import { createContext, useContext } from 'react';

export interface Flash {
  /** Changes with every undo / redo, so the same field can flash again. */
  id: number;
  /** Item whose fields flash: a uid, `null` for the questionnaire, undefined for none. */
  uid: string | null | undefined;
  elements: string[];
  extensionUrls: string[];
  /** Outline rows to flash. */
  rows: string[];
}

export const FlashContext = createContext<Flash | null>(null);

export function useFlash(): Flash | null {
  return useContext(FlashContext);
}

export const FLASH_MS = 1600;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** (Re)start the highlight animation on an element. */
export function flashElement(el: HTMLElement, options: { scroll?: boolean } = {}): void {
  clearTimeout(timers.get(el));
  el.classList.remove('anvil-flash');
  void el.offsetWidth; // so the animation starts over when the class comes back
  el.classList.add('anvil-flash');
  if (options.scroll) el.scrollIntoView?.({ block: 'nearest' });
  timers.set(
    el,
    setTimeout(() => el.classList.remove('anvil-flash'), FLASH_MS),
  );
}

/**
 * Whether a field shows something the flash is about: one of its `elements`, or
 * one of its `extensionUrls`. The generic extension list (which declares the
 * `extension` element) only counts for extensions no other field claims.
 */
export function fieldMatchesFlash(
  field: { elements?: readonly string[]; extensionUrls?: readonly string[] },
  flash: Flash,
  claimedUrls: ReadonlySet<string>,
): boolean {
  if (field.extensionUrls?.some((u) => flash.extensionUrls.includes(u))) return true;
  return (field.elements ?? []).some((e) => {
    if (!flash.elements.includes(e)) return false;
    if (e !== 'extension') return true;
    return flash.extensionUrls.length === 0 || flash.extensionUrls.some((u) => !claimedUrls.has(u));
  });
}
