//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { usePortalContainer } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import {
  createContext,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

/** The root element of the editor a component belongs to; a page can hold several editors. */
export const EditorRootContext = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);

/** The session of the editor a component belongs to; it ends when the editor shows another store or is gone. */
export const EditorSessionContext = createContext<
  { readonly ended: boolean } | undefined
>(undefined);

/** The element the editor places for its menus and dialogs, or the `<dialog>` element around the editor. */
export const PortalContext = createContext<HTMLElement | undefined>(undefined);

/**
 * The element the editor's menus and dialogs render into: the `root` of the surrounding
 * `GroveProvider` when there is one inside the nearest `<dialog>` element around the editor, else
 * that `<dialog>` element, which stays usable while a modal dialog leaves the rest of the page inert,
 * else the editor's own element.
 */
export const usePortal = (): HTMLElement | undefined => {
  const own = use(PortalContext);
  const root = usePortalContainer<HTMLElement>();
  // Outside a modal `<dialog>` around the editor, content is inert.
  if (own?.localName === "dialog" && root && !own.contains(root)) return own;
  return root ?? own;
};

/** Whether a `<dialog>` element is open as a modal, which makes the rest of the page inert. */
const isModal = (dialog: Element) => {
  try {
    return dialog.matches(":modal");
  } catch {
    // Without support for the selector, no dialog counts as modal.
    return false;
  }
};

/**
 * The modal dialog on top, which leaves everything outside it inert: the one that holds the focus,
 * since the focus cannot leave it, or else the last one in the document.
 */
const topModal = (document: Document) => {
  const modals = [...document.querySelectorAll("dialog[open]")].filter(isModal);
  const { activeElement } = document;
  return (
    modals.findLast(
      (dialog) => !!activeElement && dialog.contains(activeElement),
    ) ?? modals.at(-1)
  );
};

/** An element and its ancestors in the rendered tree, across slots and shadow root boundaries. */
const composedAncestors = (element: Element): Element[] => {
  const chain: Element[] = [];
  let at: Element | null = element;
  while (at) {
    chain.push(at);
    // An element assigned to a slot is rendered, and made inert, where its slot is.
    const parent: Node | null = at.assignedSlot ?? at.parentNode;
    if (parent instanceof Element) at = parent;
    else if (parent && "host" in parent) at = (parent as ShadowRoot).host;
    else at = null;
  }
  return chain;
};

/** Whether an element is displayed and visible, also where `checkVisibility` is missing. */
const isDisplayed = (root: HTMLElement) => {
  // Older browsers and test environments lack it.
  const { checkVisibility } = root as Partial<
    Pick<HTMLElement, "checkVisibility">
  >;
  const view = root.ownerDocument.defaultView;
  if (!view) return true;
  // `checkVisibility` leaves out the element's own `content-visibility`, and older versions
  // take the visibility option under another name.
  const { visibility, contentVisibility, display } =
    view.getComputedStyle(root);
  if (visibility === "hidden" || visibility === "collapse") return false;
  if (contentVisibility === "hidden") return false;
  // An element with `display: contents` has no box, so `checkVisibility` calls it hidden while
  // its content shows; the ancestors decide.
  if (checkVisibility && display !== "contents")
    return checkVisibility.call(root, {
      visibilityProperty: true,
      checkVisibilityCSS: true,
    });
  const chain = composedAncestors(root);
  return chain.every((at, index) => {
    const style = view.getComputedStyle(at);
    if (style.display === "none" || style.contentVisibility === "hidden")
      return false;
    const inner = chain[index - 1];
    // A shadow host renders only the children a slot takes, and a slot shows its own content
    // only while it takes nothing.
    if (
      inner &&
      at.shadowRoot &&
      inner.parentNode === at &&
      !inner.assignedSlot
    )
      return false;
    if (
      inner?.parentNode === at &&
      at instanceof HTMLSlotElement &&
      at.assignedNodes().length > 0
    )
      return false;
    // A closed `<details>` element shows only its summary.
    return (
      at.localName !== "details" ||
      at.hasAttribute("open") ||
      (!!inner && inner === at.querySelector(":scope > summary"))
    );
  });
};

/**
 * Whether an editor is shown and usable: in the document, rendered and visible, not inert, and
 * not behind the modal dialog on top.
 */
export const isAvailable = (root: HTMLElement): boolean => {
  if (!root.isConnected) return false;
  const chain = composedAncestors(root);
  // `aria-hidden` hides only from assistive technology, as a modal menu of the editor does
  // with the content beside it, so it does not count.
  if (chain.some((at) => at.matches("[hidden], [inert]"))) return false;
  // The CSS `interactivity` property, inherited, makes content inert like the attribute.
  const style = root.ownerDocument.defaultView?.getComputedStyle(root);
  if (style?.getPropertyValue("interactivity") === "inert") return false;
  if (!isDisplayed(root)) return false;
  const modal = topModal(root.ownerDocument);
  return !modal || chain.includes(modal);
};

/**
 * Whether the editor a component belongs to is available now, checked again before a menu entry
 * acts, since a change of style alone can hide the editor without a change the menu observes.
 */
export const useIsAvailable = (): (() => boolean) => {
  const rootRef = use(EditorRootContext);
  return () => {
    const root = rootRef?.current;
    return !root || isAvailable(root);
  };
};

/**
 * Closes a menu of the editor while it is open and the editor stops being available, for example
 * because the host hides it or opens a modal dialog over it.
 */
export const useCloseWhenHidden = (open: boolean, close: () => void) => {
  const rootRef = use(EditorRootContext);
  const closeRef = useRef(close);
  const openRef = useRef(open);
  useLayoutEffect(() => {
    closeRef.current = close;
    openRef.current = open;
  });
  useEffect(() => {
    const root = rootRef?.current;
    if (!open || !root) return undefined;
    const check = () => {
      if (!isAvailable(root)) closeRef.current();
    };
    // Hiding changes attributes around the editor, which style rules can depend on, or its size
    // to nothing. Entries check again before they act.
    const changes = new MutationObserver(check);
    // The document and every shadow root around the editor, whose changes the document's
    // observer does not see.
    const scopes = new Set<Node>([root.ownerDocument.documentElement]);
    for (const at of composedAncestors(root)) {
      const scope = at.getRootNode();
      if (scope !== root.ownerDocument) scopes.add(scope);
    }
    for (const scope of scopes)
      changes.observe(scope, {
        subtree: true,
        childList: true,
        attributes: true,
      });
    const sizes =
      typeof ResizeObserver === "undefined" ? undefined : (
        new ResizeObserver(check)
      );
    sizes?.observe(root);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
      // Still open at the last render: React disconnects the editor's effects while keeping its
      // state, as a hidden `<Activity>` does, so the menu must not open again when it returns.
      if (openRef.current) closeRef.current();
    };
  }, [open, rootRef]);
};
