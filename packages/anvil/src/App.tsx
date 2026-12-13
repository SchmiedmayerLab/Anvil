//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  AnvilEditor,
  Button,
  defaultPlugins,
  useEditor,
} from "@schmiedmayerlab/anvil-react";
import { BookOpen } from "lucide-react";
import { useEffect, useState } from "react";
import example from "./examples/wellbeing-check-in.json";
import { FileActions } from "./FileActions";
import { appPlugins } from "./plugins";
import { persistStore, readStoredEditor } from "./storage";

const exampleQuestionnaire = example as unknown as Questionnaire;
const storageKey = "anvil:document";
const plugins = [...defaultPlugins, ...appPlugins];

const LoadExampleButton = () => {
  const { store, notify } = useEditor();
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={BookOpen}
      onClick={() => {
        store.load(exampleQuestionnaire, {
          label: "Loaded the example questionnaire",
        });
        notify("success", "Loaded the example questionnaire (undo to go back)");
      }}
    >
      Example
    </Button>
  );
};

export const App = ({ uiLocale }: { uiLocale?: string }) => {
  const [store] = useState(
    () =>
      readStoredEditor(storageKey) ?? createEditorStore(exampleQuestionnaire),
  );
  useEffect(() => persistStore(store, storageKey), [store]);
  return (
    <AnvilEditor
      uiLocale={uiLocale}
      store={store}
      plugins={plugins}
      toolbar={{
        start: (
          <span className="app-logo">
            <img src="./favicon.svg" alt="" />
            Anvil
          </span>
        ),
        end: (
          <>
            <FileActions />
            <LoadExampleButton />
          </>
        ),
      }}
    />
  );
};
