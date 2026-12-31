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
import { Button as GroveButton } from "@schmiedmayerlab/grove-design-system/components/Button";
import { DialogFooter } from "@schmiedmayerlab/grove-design-system/components/Dialog";
import { Error as FieldError } from "@schmiedmayerlab/grove-design-system/components/Error";
import { Textarea } from "@schmiedmayerlab/grove-design-system/components/Textarea";
import { downloadFile } from "@schmiedmayerlab/grove-design-system/utils/file";
import { ClipboardPaste, Copy, Download, FilePlus, FileUp } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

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

const nameOf = ({ title, name, id }: Questionnaire) =>
  title ?? name ?? id ?? "a questionnaire";

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)) || "unknown error";

/** Whether a dialog is open; it asks about the current questionnaire, so a file cannot replace it meanwhile. */
const isAsking = () => document.querySelector('[role="dialog"]') !== null;

/** New, open, paste, download and copy, plus opening a file dropped on the window. */
export const FileActions = () => {
  const { store, notify, confirm } = useEditor();
  const { counts } = useValidation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [choices, setChoices] = useState<ImportChoice[] | null>(null);
  const [dropping, setDropping] = useState(false);
  // Counts the file reads and pastes, so a read that finishes late does not replace a later import.
  const readsRef = useRef(0);

  /** Loads a questionnaire; returns the problem when the editor cannot open it. */
  const load = useCallback(
    (text: string, source: string): string | undefined => {
      try {
        store.load(text, { label: `Imported ${source}` });
      } catch (error) {
        return messageOf(error);
      }
      notify("success", `Imported ${source}`);
      return undefined;
    },
    [store, notify],
  );

  /** Like `load`, for text that can also be a Bundle, from which the author then chooses. */
  const importText = useCallback(
    (text: string, source: string): string | undefined => {
      const result = parseQuestionnaireJson(text);
      if (!result.ok) return result.error;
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
      return load(first, source);
    },
    [load],
  );

  const importFile = useCallback(
    async (file: File) => {
      const read = ++readsRef.current;
      // The read still applies while no other file, change or dialog came in between. An undo
      // restores the revision, so every change counts, also one that is undone again.
      let changed = false;
      const { revision } = store.getState();
      const unsubscribe = store.subscribe(() => {
        if (store.getState().revision !== revision) changed = true;
      });
      const applies = () =>
        read === readsRef.current && !changed && !isAsking();
      let text: string;
      try {
        text = await file.text();
      } catch (error) {
        if (applies())
          notify("error", `Could not read ${file.name}: ${messageOf(error)}`);
        return;
      } finally {
        unsubscribe();
      }
      if (!applies()) return;
      const problem = importText(text, file.name);
      if (problem !== undefined)
        notify("error", `Could not import ${file.name}: ${problem}`);
    },
    [store, importText, notify],
  );

  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(!isAsking());
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDropping(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(false);
      const file = event.dataTransfer?.files[0];
      if (file && !isAsking()) void importFile(file);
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

  /** Asks before `verb`ing a questionnaire with validation errors; resolves to whether to go ahead. */
  const confirmIfInvalid = (verb: string) =>
    counts.error === 0 ?
      Promise.resolve(true)
    : confirm({
        title: `${verb} anyway?`,
        message: `This questionnaire has ${counts.error} validation error${counts.error === 1 ? "" : "s"}.`,
        confirmLabel: verb,
      });

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={FilePlus}
        onClick={() => {
          const start = () =>
            store.load(createEmptyQuestionnaire(), {
              label: "Started a new questionnaire",
            });
          if (store.getState().document.items.length === 0) {
            start();
            return;
          }
          void confirm({
            title: "Start a new questionnaire?",
            message: "Undo brings the current one back.",
            confirmLabel: "New questionnaire",
          }).then((ok) => {
            if (ok) start();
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
          if (file) void importFile(file);
          event.target.value = "";
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        icon={ClipboardPaste}
        onClick={() => {
          // Pasting replaces a file that is still being read.
          readsRef.current++;
          setPasteOpen(true);
        }}
      >
        Paste
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon={Download}
        onClick={() => {
          void confirmIfInvalid("Download").then((ok) => {
            if (!ok) return;
            downloadFile(
              new Blob([store.text()], { type: "application/fhir+json" }),
              suggestFileName(store.questionnaire()),
            );
          });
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
        <div className="app-drop-overlay">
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
            const problem = load(
              text,
              `${nameOf(questionnaire)} from the Bundle`,
            );
            if (!problem) setChoices(null);
            return problem;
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
  const errorId = useId();
  return (
    <Dialog
      title="Paste Questionnaire JSON"
      description="Paste a FHIR R4 Questionnaire, or a Bundle that contains Questionnaires."
      onClose={onClose}
      closeOnOutsideClick={false}
    >
      <Textarea
        className="anvil-mono min-h-64"
        autoFocus
        rows={16}
        value={text}
        spellCheck={false}
        aria-label="Questionnaire JSON"
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : errorId}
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
      <FieldError id={errorId} checkEmpty>
        {error}
      </FieldError>
      <DialogFooter className="gap-2 sm:space-x-0">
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
      </DialogFooter>
    </Dialog>
  );
};

const ChooseDialog = ({
  choices,
  onChoose,
  onClose,
}: {
  choices: ImportChoice[];
  onChoose: (choice: ImportChoice) => string | undefined;
  onClose: () => void;
}) => {
  // The choice that the editor refused, with the reason.
  const [failed, setFailed] = useState<{ index: number; error: string }>();
  const errorId = useId();
  return (
    <Dialog
      title="Choose a Questionnaire"
      description={`The Bundle contains ${choices.length} Questionnaires.`}
      onClose={onClose}
    >
      <ul className="mt-2.5 flex flex-col gap-1.5">
        {choices.map((choice, i) => {
          const q = choice.questionnaire;
          const error = failed?.index === i ? failed.error : undefined;
          return (
            <li key={i}>
              <GroveButton
                variant="outlineBg"
                size={null}
                className="h-auto w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2.5 text-left [overflow-wrap:anywhere] whitespace-normal"
                aria-describedby={error === undefined ? undefined : errorId}
                onClick={() => {
                  const problem = onChoose(choice);
                  setFailed(
                    problem === undefined ? undefined : (
                      { index: i, error: problem }
                    ),
                  );
                }}
              >
                <strong>{q.title ?? q.name ?? `Questionnaire ${i + 1}`}</strong>
                <span className="anvil-muted">
                  {[
                    q.url,
                    typeof q.version === "string" && `version ${q.version}`,
                    `${q.item?.length ?? 0} item${q.item?.length === 1 ? "" : "s"}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </GroveButton>
              {error !== undefined && (
                <FieldError id={errorId}>{error}</FieldError>
              )}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
};
