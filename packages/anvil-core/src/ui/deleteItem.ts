//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { useCallback } from "react";
import { itemName } from "../document/diff";
import { findItem, walkItems } from "../document/tree";
import type { QuestionnaireEnableWhen } from "../fhir/types";
import { objectsOf } from "../json";
import { useEditor } from "../store/context";
import * as actions from "./actions";

/**
 * Delete an item once the author confirms. The question says what goes with it:
 * nested items, and conditions elsewhere that depend on it.
 */
export const useDeleteItem = (): ((uid: string) => Promise<void>) => {
  const { store, confirm } = useEditor();
  return useCallback(
    async (uid: string) => {
      const doc = store.getState().document;
      const loc = findItem(doc, uid);
      if (!loc) return;
      const inside = new Set<string>();
      const linkIds = new Set<string>();
      walkItems([loc.item], (it) => {
        inside.add(it.uid);
        if (it.data.linkId) linkIds.add(it.data.linkId);
      });
      let conditions = 0;
      walkItems(doc.items, (it) => {
        if (inside.has(it.uid)) return false;
        for (const ew of objectsOf<QuestionnaireEnableWhen>(
          it.data.enableWhen,
        )) {
          if (typeof ew.question === "string" && linkIds.has(ew.question))
            conditions += 1;
        }
        return true;
      });
      const nested = inside.size - 1;
      const parts: string[] = [];
      if (nested > 0)
        parts.push(
          nested === 1 ?
            "The item nested in it is deleted too."
          : `The ${nested} items nested in it are deleted too.`,
        );
      if (conditions > 0) {
        parts.push(
          conditions === 1 ?
            "A condition on another item depends on it and will stop working."
          : `${conditions} conditions on other items depend on it and will stop working.`,
        );
      }
      parts.push("Undo (⌘Z) brings it back.");
      const ok = await confirm({
        title: `Delete ${itemName(loc.item)}?`,
        message: parts.join(" "),
        confirmLabel: "Delete",
        danger: true,
      });
      if (ok) actions.deleteItem(store, uid);
    },
    [store, confirm],
  );
};
