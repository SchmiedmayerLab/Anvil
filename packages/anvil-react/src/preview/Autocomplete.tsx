//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { isObject, type PreviewAnswer } from "@schmiedmayerlab/anvil-core";
import { Input } from "@schmiedmayerlab/grove-design-system/components/Input";
import { type KeyboardEvent, use, useEffect, useState } from "react";
import { EditorUseContext } from "../ui/editorRoot";
import { useUi, type UiText } from "../ui/locale";

export interface OptionEntry {
  key: string;
  label: string;
  answer: PreviewAnswer;
  /** Whether selecting the option clears all others. */
  exclusive?: boolean;
}

// The visible text and its accessible name collapse whitespace.
const labelKey = (label: string): string =>
  label.trim().replaceAll(/\s+/g, " ");

const countsOf = (values: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = labelKey(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};

const qualifier = (entry: OptionEntry, index: number, t: UiText): string => {
  const { type, value } = entry.answer;
  if (type === "Coding" && isObject(value) && typeof value.code === "string") {
    const system =
      typeof value.system === "string" ? value.system : t("noCodingSystem");
    return `${value.code}, ${system}`;
  }
  return t("option", { number: index + 1 });
};

export const suggestionsFor = (entries: readonly OptionEntry[], t: UiText) => {
  const authoredLabels = entries.map(({ label }) => label);
  const labels = countsOf(authoredLabels);
  const labelsWithQualifiers = entries.map((entry, index) =>
    labels.get(labelKey(entry.label)) === 1 ?
      entry.label
    : `${entry.label} (${qualifier(entry, index, t)})`,
  );
  const counts = countsOf(labelsWithQualifiers);
  const used = new Set(
    [...authoredLabels, ...labelsWithQualifiers].map(labelKey),
  );
  return entries.map((entry, index) => {
    const label = labelsWithQualifiers[index] ?? entry.label;
    if (counts.get(labelKey(label)) === 1) return { entry, text: label };

    let number = index + 1;
    let text = `${label} (${t("option", { number })})`;
    while (used.has(labelKey(text))) {
      number += 1;
      text = `${label} (${t("option", { number })})`;
    }
    used.add(labelKey(text));
    return { entry, text };
  });
};

export const Autocomplete = ({
  inputId,
  required,
  disabled,
  selected,
  entries,
  onSelect,
}: {
  inputId: string;
  required?: boolean;
  disabled: boolean;
  selected?: OptionEntry;
  entries: readonly OptionEntry[];
  onSelect: (entry: OptionEntry) => void;
}) => {
  const { t } = useUi();
  const markUsed = use(EditorUseContext);
  const suggestions = suggestionsFor(entries, t);
  const selection = suggestions.find(
    ({ entry }) => entry.key === selected?.key,
  );
  const selectionText = selection?.text ?? "";
  const [search, setSearch] = useState<{
    selectionText: string;
    text: string;
  }>();
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();

  if (search && search.selectionText !== selectionText) setSearch(undefined);
  const query =
    search?.selectionText === selectionText ? search.text : undefined;
  const filter = query?.trim().toLowerCase() ?? "";
  const matching = suggestions.filter(({ text }) =>
    text.toLowerCase().includes(filter),
  );
  const expanded = open && !disabled && matching.length > 0;
  const activeIndex = matching.findIndex(
    ({ entry }) => entry.key === activeKey,
  );
  const listId = `${inputId}-list`;
  const optionId = (entry: OptionEntry) => `${listId}-${entry.key}`;
  const active = expanded && matching[activeIndex];
  const activeId = active ? optionId(active.entry) : undefined;

  useEffect(() => {
    const option = activeId ? document.getElementById(activeId) : null;
    if (option && "scrollIntoView" in option)
      option.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const close = () => {
    setOpen(false);
    setSearch(undefined);
    setActiveKey(undefined);
  };

  const select = (entry: OptionEntry) => {
    close();
    onSelect(entry);
  };

  const change = (text: string) => {
    const exact = suggestions.filter((suggestion) => suggestion.text === text);
    if (
      exact.length === 1 &&
      exact[0] &&
      entries.filter(({ label }) => label === text).length <= 1
    ) {
      select(exact[0].entry);
      return;
    }
    setSearch({ selectionText, text });
    setOpen(true);
    setActiveKey(undefined);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      // The key does not reach the editor, which would count it as use.
      markUsed?.();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      select(active.entry);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const last = matching.length - 1;
      const previous = activeIndex < 0 ? last : Math.max(activeIndex - 1, 0);
      const next =
        event.key === "ArrowDown" ? Math.min(activeIndex + 1, last) : previous;
      setActiveKey(matching[next]?.entry.key);
    }
  };

  return (
    <div className="relative">
      <Input
        id={inputId}
        role="combobox"
        aria-required={required}
        aria-autocomplete="list"
        aria-controls={expanded ? listId : undefined}
        aria-expanded={expanded}
        aria-activedescendant={activeId}
        disabled={disabled}
        value={query ?? selectionText}
        placeholder={t("typing")}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t("matchingOptions")}
          className="bg-popover text-popover-foreground absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto rounded-md border p-1 text-sm shadow-md"
        >
          {matching.map(({ entry, text }) => (
            <li
              id={optionId(entry)}
              key={entry.key}
              role="option"
              aria-selected={entry.key === activeKey}
              className="aria-selected:bg-accent hover:bg-accent cursor-pointer rounded-xs px-2 py-1.5 [overflow-wrap:anywhere]"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(entry)}
            >
              <bdi>{text}</bdi>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
