import { STANDARD_ITEM_CONTROLS, type EditorPlugin } from 'anvil-core';

/** Register Anvil-specific controls, panels and validators here as they are defined. */
export const anvilPlugins: readonly EditorPlugin[] = [
  { id: 'standard-item-controls', itemControls: [...STANDARD_ITEM_CONTROLS] },
];
