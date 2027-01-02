//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  describeShapeProblem,
  fromQuestionnaire,
  layoutFlow,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { type ReactNode, useId, useMemo } from "react";
import {
  languageName,
  previewLocale,
  readerText,
  untranslatedTexts,
} from "../preview/language";
import {
  flowGeometry,
  type FlowRowView,
  flowRowViews,
  summaryOf,
  untranslatedNote,
} from "./FlowRows";
import { type UiKey, uiText } from "./locale";
import { OverviewOptions } from "./OverviewOptions";

export interface QuestionnaireOverviewProps {
  questionnaire: Questionnaire;
  /** The digest of the reviewed content, from the host. It is shown and not checked. */
  digest?: string;
  /** Language of the questionnaire's texts; the source language by default. */
  language?: string;
  /** Interface language: English or German. */
  uiLocale?: string;
  className?: string;
}

const STATUS_TEXT = new Map<string | undefined, UiKey>([
  ["draft", "statusDraft"],
  ["active", "statusActive"],
  ["retired", "statusRetired"],
  ["unknown", "statusUnknown"],
]);

interface Entry {
  view: FlowRowView;
  children: Entry[];
}

/** The rows as a nested list: conditions and enclosed items under their item. */
const nest = (views: readonly FlowRowView[]): Entry[] => {
  const roots: Entry[] = [];
  const open: Entry[] = [];
  for (const view of views) {
    const entry = { view, children: [] };
    open.length = view.row.depth;
    (open.at(-1)?.children ?? roots).push(entry);
    open.push(entry);
  }
  return roots;
};

const Rows = ({
  entries,
  optionsOf,
}: {
  entries: readonly Entry[];
  optionsOf: (view: FlowRowView) => ReactNode;
}) => (
  <ol role="list">
    {entries.map(({ view, children }) => (
      <li key={view.key}>
        <div className={view.className} style={view.style}>
          {view.content}
          {optionsOf(view)}
        </div>
        {children.length > 0 && (
          <Rows entries={children} optionsOf={optionsOf} />
        )}
      </li>
    ))}
  </ol>
);

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/**
 * A read-only view of a questionnaire's items, answer options and conditions for reviewers and for print.
 * It needs no editor and shows only the questionnaire, never answers.
 */
export const QuestionnaireOverview = (props: QuestionnaireOverviewProps) => {
  const { questionnaire, className, uiLocale = "en" } = props;
  const problem = useMemo(
    () => describeShapeProblem(questionnaire),
    [questionnaire],
  );
  const { locale, t } = useMemo(() => uiText(uiLocale), [uiLocale]);
  // The finding itself is English.
  return problem ?
      <p className={cn("anvil-overview", className)} role="alert" lang={locale}>
        {t("overviewUnreadable")} <span lang="en">{problem}</span>
      </p>
    : <Overview {...props} />;
};

const Overview = ({
  questionnaire,
  digest,
  language,
  uiLocale = "en",
  className,
}: QuestionnaireOverviewProps) => {
  const { locale, t } = useMemo(() => uiText(uiLocale), [uiLocale]);
  const titleId = useId();
  const doc = useMemo(() => fromQuestionnaire(questionnaire), [questionnaire]);
  const flow = useMemo(() => layoutFlow(doc), [doc]);
  const { root } = doc;
  const source = previewLocale(root.language);
  const reader = { language: previewLocale(language), source };
  const title = readerText(root.title, root._title, reader);
  const shown = reader.language ?? source;
  const status = textOf(root.status);
  const statusText = STATUS_TEXT.get(status);
  const [counts, ...findings] = summaryOf(flow, t);
  const entries = nest(
    flowRowViews({
      flow,
      geometry: flowGeometry(flow, true),
      t,
      locale,
      reader,
      document: doc,
      untranslated: untranslatedTexts(doc, reader),
      itemWarnings: true,
      expressions: true,
    }),
  );
  const facts = [
    [t("version"), textOf(root.version)],
    [t("status"), statusText ? t(statusText) : status],
    [t("contentLanguage"), shown && languageName(shown.baseName, locale)],
    [t("canonicalUrl"), textOf(root.url)],
    [t("digest"), digest],
  ] as const;
  return (
    <section
      className={cn("anvil-overview", className)}
      lang={locale}
      aria-labelledby={titleId}
    >
      <h2 id={titleId} lang={title.lang} dir="auto">
        {title.text ?? <span lang={locale}>{t("untitled")}</span>}
      </h2>
      {!title.translated && <p>{untranslatedNote(0, reader, t, locale)}</p>}
      <dl className="anvil-overview-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? t("notStated")}</dd>
          </div>
        ))}
      </dl>
      {!flow.complete && (
        <div className="anvil-overview-notice" role="note">
          <strong>{t("overviewIncomplete")}</strong>
          <p>
            {t("overviewIncompleteText")}
            {flow.rootExpression && ` ${t("rootExpression")}`}
          </p>
        </div>
      )}
      <p>{[counts, ...findings].join(" ")}</p>
      <p>{t("overviewLegend")}</p>
      {entries.length > 0 ?
        <Rows
          entries={entries}
          optionsOf={({ row }) =>
            row.kind === "item" && (
              <OverviewOptions
                item={row.item.data}
                document={doc}
                reader={reader}
                t={t}
                locale={locale}
              />
            )
          }
        />
      : <p>{t("noItems")}</p>}
    </section>
  );
};
