//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { AnvilEditor, Button, useEditor } from 'anvil-core';
import { BookOpen } from 'lucide-react';
import example from './examples/wellbeing-check-in.json';
import { appPlugins } from './plugins';
import type { Questionnaire } from 'anvil-core';

const exampleQuestionnaire = example as unknown as Questionnaire;

function LoadExampleButton() {
  const { store, notify } = useEditor();
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={BookOpen}
      onClick={() => {
        store.load(exampleQuestionnaire, 'Loaded the example questionnaire');
        notify('success', 'Loaded the example questionnaire (undo to go back)');
      }}
    >
      Example
    </Button>
  );
}

export function App() {
  return (
    <AnvilEditor
      plugins={appPlugins}
      persistKey="anvil:document"
      initialQuestionnaire={exampleQuestionnaire}
      brand={
        <span className="app-logo">
          <img src="./favicon.svg" alt="" />
          Anvil
        </span>
      }
      toolbarActions={<LoadExampleButton />}
    />
  );
}
