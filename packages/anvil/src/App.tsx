import { useState } from 'react';
import {
  parseQuestionnaire,
  QuestionnaireEditor,
  serializeQuestionnaire,
  type Questionnaire,
} from 'anvil-core';
import { anvilPlugins } from './plugins';
import { exampleQuestionnaire } from './example';

const STORAGE_KEY = 'anvil.questionnaire.r4.v1';
function loadDraft(): { questionnaire: Questionnaire; message: string; failed: boolean } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved
      ? {
          questionnaire: parseQuestionnaire(saved),
          message: 'Draft restored from this browser',
          failed: false,
        }
      : {
          questionnaire: exampleQuestionnaire,
          message: 'Example questionnaire · edits save in this browser',
          failed: false,
        };
  } catch {
    return {
      questionnaire: exampleQuestionnaire,
      message:
        'The saved draft could not be loaded. Export important edits before closing. The existing saved data has not been replaced.',
      failed: true,
    };
  }
}
export function App() {
  const [initial] = useState(loadDraft);
  const [questionnaire, setQuestionnaire] = useState(initial.questionnaire);
  const [message, setMessage] = useState(initial.message);
  const [storageBlocked, setStorageBlocked] = useState(initial.failed);
  const change = (next: Questionnaire) => {
    setQuestionnaire(next);
    if (storageBlocked) return;
    try {
      localStorage.setItem(STORAGE_KEY, serializeQuestionnaire(next));
      setMessage('All changes saved in this browser');
    } catch {
      setStorageBlocked(true);
      setMessage('Browser storage is unavailable or full. Export JSON to keep changes.');
    }
  };
  return (
    <>
      <QuestionnaireEditor
        value={questionnaire}
        onChange={change}
        plugins={anvilPlugins}
        applicationName="anvil"
      />
      <footer
        className={`app-footer ${storageBlocked ? 'storage-warning' : ''}`}
        role="status"
        aria-label="Draft storage"
      >
        <span>
          {storageBlocked ? '⚠' : '●'} {message}
        </span>
        <span>No account. No server. Just the questionnaire.</span>
      </footer>
    </>
  );
}
