//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { toast } from "@schmiedmayerlab/grove-design-system/components/Toaster";

// Radix measures some controls, such as radio buttons, with ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

// The toaster keeps notices in a module-level store; dismiss them so none reaches the next test.
afterEach(() => {
  toast.dismiss();
});
