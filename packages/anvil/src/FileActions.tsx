//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEmptyQuestionnaire,
  parseQuestionnaireJson,
  type Questionnaire,
  suggestFileName,
} from "@schmiedmayerlab/anvil-core";
import {
  Button,
  Dialog,
  useEditor,
  useValidation,
} from "@schmiedmayerlab/anvil-react";
import { Textarea } from "@schmiedmayerlab/grove-design-system/components/Textarea";
import { ClipboardPaste, Copy, Download, FilePlus, FileUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const downloadFile = (name: string, text: string) => {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/fhir+json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

interface ImportChoice {
  questionnaire: Questionnaire;
  text: string;
}

const nameOf = (questionnaire: Questionnaire, fallback: string) =>
  questionnaire.title ?? questionnaire.name ?? questionnaire.id ?? fallback;

/** New, open, paste, download and copy, plus opening a file dropped on the window. */
export const FileActions = () => {
  const { store, notify } = useEditor();
  const { counts } = useValidation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [choices, setChoices] = useState<ImportChoice[] | null>(null);
  const [dropping, setDropping] = useState(false);

  const importText = useCallback(
    (text: string, source: string): string | undefined => {
      const result = parseQuestionnaireJson(text);
      if (!result.ok) {
        notify("error", `Could not import ${source}: ${result.error}`);
        return result.error;
      }
      const [first] = result.texts;
      if (first === undefined) return undefined;
      if (result.texts.length > 1) {
        setChoices(
          result.questionnaires.flatMap((questionnaire, index) => {
            const resourceText = result.texts[index];
            return resourceText === undefined ?
                []
              : [{ questionnaire, text: resourceText }];
          }),
        );
        return undefined;
      }
      try {
        store.load(first, {
          label: `Imported ${source}`,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        notify("error", `Could not import ${source}: ${message}`);
        return message;
      }
      notify("success", `Imported ${source}`);
      return undefined;
    },
    [store, notify],
  );

  const importFile = useCallback(
    async (file: File) => {
      importText(await file.text(), file.name);
    },
    [importText],
  );

  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDropping(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(false);
      const file = event.dataTransfer?.files[0];
      if (file) importFile(file).catch(() => undefined);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [importFile]);

  const confirmIfInvalid = (verb: string) =>
    counts.error === 0 ||
    window.confirm(
      `This questionnaire has ${counts.error} validation error${counts.error === 1 ? "" : "s"}. ${verb} anyway?`,
    );

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={FilePlus}
        onClick={() => {
          if (
            store.getState().document.items.length > 0 &&
            !window.confirm(
              "Start a new questionnaire? (Undo brings the current one back.)",
            )
          )
            return;
          store.load(createEmptyQuestionnaire(), {
            label: "Started a new questionnaire",
          });
        }}
      >
        New
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon={FileUp}
        onClick={() => fileInputRef.current?.click()}
      >
        Open
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json,application/fhir+json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) importFile(file).catch(() => undefined);
          event.target.value = "";
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        icon={ClipboardPaste}
        onClick={() => setPasteOpen(true)}
      >
        Paste
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon={Download}
        onClick={() => {
          if (!confirmIfInvalid("Download")) return;
          downloadFile(suggestFileName(store.questionnaire()), store.text());
        }}
      >
        Download
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon={Copy}
        onClick={() => {
          copyText(store.text())
            .then((ok) =>
              notify(
                ok ? "success" : "error",
                ok ?
                  "Copied the questionnaire JSON"
                : "Could not copy to the clipboard",
              ),
            )
            .catch(() => undefined);
        }}
      >
        Copy JSON
      </Button>
      {dropping ?
        <div className="anvil-drop-overlay">
          Drop a Questionnaire JSON file to open it
        </div>
      : null}
      {pasteOpen ?
        <PasteDialog
          onClose={() => setPasteOpen(false)}
          onImport={(text) => importText(text, "pasted JSON")}
        />
      : null}
      {choices ?
        <ChooseDialog
          choices={choices}
          onClose={() => setChoices(null)}
          onChoose={({ questionnaire, text }) => {
            store.load(text, {
              label: `Imported ${nameOf(questionnaire, "a questionnaire")} from a Bundle`,
            });
            setChoices(null);
            notify(
              "success",
              `Imported ${nameOf(questionnaire, "questionnaire")} from the Bundle`,
            );
          }}
        />
      : null}
    </>
  );
};

const PasteDialog = ({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (text: string) => string | undefined;
}) => {
  const [text, setText] = useState("");
  const [crlf, setCrlf] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Dialog
      title="Paste Questionnaire JSON"
      onClose={onClose}
      closeOnOutsideClick={false}
    >
      <p className="anvil-field-hint">
        Paste a FHIR R4 Questionnaire, or a Bundle that contains Questionnaires.
      </p>
      <Textarea
        className="anvil-mono min-h-64"
        autoFocus
        rows={16}
        value={text}
        spellCheck={false}
        aria-label="Questionnaire JSON"
        onPaste={(event) => {
          const input = event.currentTarget;
          if (
            input.selectionStart !== 0 ||
            input.selectionEnd !== input.value.length
          )
            return;
          const raw = event.clipboardData.getData("text/plain");
          if (!raw) return;
          event.preventDefault();
          setCrlf(raw.includes("\r\n") && !/(?<!\r)\n/.test(raw));
          setText(raw);
          setError(undefined);
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setText(crlf ? raw.replaceAll("\n", "\r\n") : raw);
          setError(undefined);
        }}
      />
      {error && <p className="anvil-sev-error text-sm">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!text.trim()}
          onClick={() => {
            const problem = onImport(text);
            if (problem) setError(problem);
            else onClose();
          }}
        >
          Import
        </Button>
      </div>
    </Dialog>
  );
};

const ChooseDialog = ({
  choices,
  onChoose,
  onClose,
}: {
  choices: ImportChoice[];
  onChoose: (choice: ImportChoice) => void;
  onClose: () => void;
}) => (
  <Dialog title="Choose a Questionnaire" onClose={onClose}>
    <p className="anvil-field-hint">
      The Bundle contains {choices.length} Questionnaires.
    </p>
    <ul className="anvil-choice-list">
      {choices.map((choice, i) => {
        const q = choice.questionnaire;
        return (
          <li key={i}>
            <button
              type="button"
              className="anvil-choice focus-ring"
              onClick={() => onChoose(choice)}
            >
              <strong>{q.title ?? q.name ?? `Questionnaire ${i + 1}`}</strong>
              <span className="anvil-muted">
                {[
                  q.url,
                  q.version && `version ${q.version}`,
                  `${q.item?.length ?? 0} item${q.item?.length === 1 ? "" : "s"}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  </Dialog>
);
