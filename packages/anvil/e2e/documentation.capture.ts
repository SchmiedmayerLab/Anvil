//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = `${root}docs/images`;
const viewport = { width: 1440, height: 960 };
// The frame adds 72 px of transparent padding on every side, a 50 px toolbar and a 36 px tab bar.
const framed = { width: viewport.width + 144, height: viewport.height + 230 };

const pngSize = async (path: string) => {
  const png = await readFile(path);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
};

test("capture the documentation screenshots", async ({
  page,
  browserName,
}, testInfo) => {
  // Every image uses the same browser, viewport, pixel density and AppKit frame.
  if (process.platform !== "darwin")
    throw new Error("Capture the screenshots on macOS");
  if (browserName !== "chromium")
    throw new Error(`Capture the screenshots in Chromium, not ${browserName}`);
  expect(page.viewportSize()).toEqual(viewport);

  const fixture = await readFile(
    new URL("sleep-check-in.json", import.meta.url),
    "utf8",
  );
  const diary = JSON.stringify({
    resourceType: "Questionnaire",
    url: "http://example.org/fhir/Questionnaire/symptom-diary",
    version: "1.0.0",
    name: "SymptomDiary",
    title: "Daily symptom diary",
    status: "draft",
    item: [
      {
        linkId: "symptoms",
        text: "Which symptoms did you notice today?",
        type: "string",
      },
      {
        linkId: "severity",
        text: "How severe were they overall?",
        type: "integer",
      },
    ],
  });
  // The editor keeps the exact source of the chosen entry, so the fixture text stays unindented.
  const bundle = `{"resourceType": "Bundle", "type": "collection", "entry": [{"resource": ${fixture.trim()}}, {"resource": ${diary}}]}\n`;

  const captured: string[] = [];
  const capture = async (name: string, title: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
    await page.mouse.move(0, 0);
    // Notices leave the screenshots; the toaster removes them after a short animation. A notice
    // that is already leaving cannot take a pointer click, so all close in one step.
    await page
      .getByRole("button", { name: "Close toast" })
      .evaluateAll((buttons) => {
        for (const button of buttons)
          if (button instanceof HTMLElement) button.click();
      });
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
    for (const appearance of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: appearance });
      await expect
        .poll(() =>
          page.evaluate(
            () => window.matchMedia("(prefers-color-scheme: dark)").matches,
          ),
        )
        .toBe(appearance === "dark");
      const file = `${name}${appearance === "dark" ? "~dark" : ""}.png`;
      const raw = testInfo.outputPath(`raw-${file}`);
      const result = testInfo.outputPath(file);
      await page.screenshot({ path: raw, animations: "disabled" });
      expect(await pngSize(raw)).toEqual(viewport);
      execFileSync("/usr/bin/swift", [
        `${root}scripts/frame-screenshot.swift`,
        raw,
        result,
        title,
        appearance,
      ]);
      expect(await pngSize(result)).toEqual(framed);
      captured.push(file);
    }
    await page.emulateMedia({ colorScheme: "light" });
  };

  // Only document views that render without console errors or uncaught exceptions.
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({
    name: "check-ins.json",
    mimeType: "application/fhir+json",
    buffer: Buffer.from(bundle),
  });
  await expect(
    page.getByRole("heading", { name: "Choose a Questionnaire" }),
  ).toBeVisible();
  await capture("import", "Import");
  await page
    .getByRole("button", { name: /^Sleep and wellbeing check-in/ })
    .click();

  const outline = page.getByRole("navigation", {
    name: "Questionnaire outline",
  });
  const inspector = page.getByRole("main", { name: "Properties" });
  const sidePanel = page.getByRole("complementary", { name: "Side panel" });
  await outline
    .getByRole("treeitem", { name: "1. How did you sleep last night?" })
    .click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await sidePanel.getByRole("radio", { name: "Poorly" }).check();
  await expect(sidePanel.getByText("What kept you awake?")).toBeVisible();
  await capture("editor", "Questionnaire Editor");

  await outline
    .getByRole("treeitem", { name: "1a. What kept you awake?" })
    .click();
  await inspector
    .getByRole("button", { name: "Answers", exact: true })
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await expect(
    inspector.getByRole("combobox", { name: "Condition 1 question" }),
  ).toBeInViewport();
  await capture("conditions", "Answer Options and Conditions");

  await outline
    .getByRole("treeitem", {
      name: "Sleep and wellbeing check-in",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const json = sidePanel.getByRole("textbox", { name: "Questionnaire JSON" });
  // Start the visible source at the title, the line above its German translation.
  await json.evaluate((editor: HTMLTextAreaElement) => {
    const line =
      editor.value.slice(0, editor.value.indexOf('"_title"')).split("\n")
        .length - 2;
    const style = getComputedStyle(editor);
    editor.scrollTop =
      parseFloat(style.paddingTop) + line * parseFloat(style.lineHeight);
  });
  await capture("json", "JSON Source");

  await outline
    .getByRole("treeitem", { name: "1a. What kept you awake?" })
    .click();
  await inspector.getByRole("textbox", { name: "Question" }).fill("");
  await outline
    .getByRole("treeitem", { name: "2. About how many hours did you sleep?" })
    .click();
  const minimum = inspector.getByRole("spinbutton", { name: "Minimum value" });
  await minimum.fill("30");
  await page.getByRole("button", { name: "1 error, 1 warning" }).click();
  await expect(sidePanel.getByText("Question has no text")).toBeVisible();
  await inspector
    .getByRole("button", { name: "Constraints", exact: true })
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await expect(
    inspector.getByText("Minimum value is greater than the maximum value"),
  ).toBeInViewport();
  await capture("validation", "Validation");
  expect(errors).toEqual([]);

  // Replace the documentation images only after every view passed.
  await mkdir(output, { recursive: true });
  for (const file of captured)
    await copyFile(testInfo.outputPath(file), `${output}/${file}`);
});
