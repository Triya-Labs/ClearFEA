// SPDX-License-Identifier: AGPL-3.0-or-later
// E-05 (docs/VERIFICATION.md): a report made and downloaded through the UI (M7.3, M7.4). A block is
// set up and solved as in E-01 and a result view is saved. The Report panel opens on the Summary
// (M25.9), which is made first, with its plots drawn without a saved view, and held to six pages;
// then the Full record is chosen, the title block is filled in, and "Make the
// report" draws the figures, has the worker make the report and offers its Word file and PDF for
// download. Since M21.12 the author's revision row, scope, code and conclusion are entered and a
// section moved. The DOCX is opened as the zip of WordprocessingML it is and checked for its cover,
// its sections in order, its tables and figures, its run files' hashes, the content hash in its
// footer, and the absence of any verdict; the PDF, printed from
// it by the worker's LibreOffice, is checked for its pages, its title and the same sections in its
// bookmarks. The test signs in as the second seeded user, so other tests' geometries are not in its
// lists.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, saveWithEnter, unfold as unfoldGroup } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Face = { tag: number; bbox: number[] };

/** The tag of the one face of the newest geometry whose box is the given one, in metres. */
async function faceWithBox(page: Page, lo: number[], hi: number[]): Promise<number> {
  const list = await page.request.get("/api/geometries");
  expect(list.ok()).toBe(true);
  const { geometries } = (await list.json()) as { geometries: { id: string }[] };
  const newest = geometries[0];
  if (!newest) throw new Error("The API lists no geometry.");
  const reply = await page.request.get(`/api/geometries/${newest.id}/topology`);
  expect(reply.ok()).toBe(true);
  const { faces } = (await reply.json()) as { faces: Face[] };
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter(
    (face) => lo.every((v, i) => close(face.bbox[i], v)) && hi.every((v, i) => close(face.bbox[3 + i], v)),
  );
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Face).tag;
}

/** Clicks the face in the viewer the way a user does: moves the pointer until the viewer names it. */
async function clickFace(page: Page, tag: number): Promise<void> {
  const canvas = page.locator(".viewer-canvas canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = box.x + (box.width * i) / steps;
      const y = box.y + (box.height * j) / steps;
      await page.mouse.move(x, y);
      if (((await hover.textContent()) ?? "").startsWith(`Face ${tag},`)) {
        await page.mouse.click(x, y);
        return;
      }
    }
  }
  throw new Error(`Face ${tag} was not found under the pointer anywhere on the viewer.`);
}

/** Opens a row of the simulation tree by its label. */
function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** Enter saves the panel's changes (M19.12b); the header then says they are stored. */
async function saved(page: Page): Promise<void> {
  await saveWithEnter(page);
}

/** The text of a DOCX's body, one line per paragraph, read with unzip as Word's own XML. */
function docxText(path: string): string {
  const xml = execFileSync("unzip", ["-p", path, "word/document.xml"], { encoding: "utf-8" });
  return xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** A PDF's bookmark and document titles, which LibreOffice writes as UTF-16 in hex strings. */
function pdfTitles(pdf: Buffer): string[] {
  const titles = pdf.toString("latin1").match(/\/Title<FEFF[0-9A-F]*>/g) ?? [];
  return titles.map((t) => Buffer.from(t.slice(11, -1), "hex").swap16().toString("utf16le"));
}

test("E-05: make the report of a solved run and download its Word file and PDF", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-05 report block");
  });

  await test.step("upload the block and start the setup", async () => {
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
  });

  const settings = page.getByRole("complementary", { name: "Settings" });
  await test.step("material, support, pressure and mesh", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Name", { exact: true }).fill("Steel");
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await saved(page);

    const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
    const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);
    const selection = page.getByRole("region", { name: "Selected faces", exact: true });
    await clickFace(page, end);
    await expect(selection).toContainText(`1 face selected: ${end}`);
    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await saved(page);
    await selection.getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    await expect(selection).toContainText(`1 face selected: ${top}`);
    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a pressure", exact: true }).click();
    const pressure = page.getByRole("region", { name: "Pressure", exact: true });
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await pressure.getByLabel("Magnitude unit").selectOption("MPa");
    await saved(page);

    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfoldGroup(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saved(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
  });

  await test.step("run and save a view of the stress", async () => {
    await treeRow(page, "Solver").click();
    const run = settings.getByRole("region", { name: "Run", exact: true });
    await expect(page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run", exact: true })).toBeEnabled({ timeout: 10_000 });
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run", exact: true }).click();
    await expect(run.getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 180_000 });
    // A finished run offers Results and moves nowhere by itself (SPEC 13.2 rule 4): take the offer.
    await page.getByRole("button", { name: "Go to Results", exact: true }).click();
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await page.getByRole("button", { name: "Views", exact: true }).click();
    const views = page.getByRole("region", { name: "Saved views", exact: true });
    await views.getByLabel("View name").fill("Overall");
    await views.getByRole("button", { name: "Save view" }).click();
    await expect(views).toContainText('Saved the view "Overall".');
  });

  const report = settings.getByRole("region", { name: "Report", exact: true });
  /** A group of the Report panel, by its heading (the shared controls' Group, M25.2). */
  const group = (title: string) => report.locator(".ui-group").filter({ has: page.getByRole("button", { name: new RegExp(`^${title}`) }) });
  const unfold = (title: string) => report.getByRole("button", { name: new RegExp(`^${title}`), expanded: false }).click();

  // The report of a new simulation is the Summary (M25.9, ADR-348 item 7): the key results, the
  // model in brief, reactions, the result plots drawn without a saved view, the extremes and
  // the warnings, in at most six pages.
  await test.step("make the Summary as the panel opens it and download both files", async () => {
    await treeRow(page, "Report").click();
    await expect(report.getByLabel("Preset", { exact: true })).toHaveValue("summary");
    await expect(report.getByText("Automatic: Von Mises stress, Displacement magnitude")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e05-report-panel-summary.png` });
    await report.getByRole("button", { name: "Make the report" }).click();
    // The support, the pressure, and a plot of the stress and of the displacement.
    await unfold("Figures");
    await expect(group("Figures").getByText("Drew 4 figures.")).toBeVisible({ timeout: 60_000 });
    const link = report.getByRole("link", { name: "Download the Word report" });
    await expect(link).toBeVisible({ timeout: 120_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const path = `${OUT}/e05-summary.docx`;
    await download.saveAs(path);
    const text = docxText(path);
    const lines = text.split("\n");
    expect(lines.filter((line) => /^\d+ {2}\S/.test(line))).toEqual([
      "1  Key results",
      "2  Model",
      "3  Reaction and balance check",
      "4  Result plots",
      "5  Minimum and maximum tables",
      "6  Run warnings",
      "7  Software and verification",
    ]);
    // The opening statement as one unnumbered line of small type, word for word (M25.9 follow-up).
    expect(lines.some((line) => line.startsWith("About this report. "))).toBe(true);
    expect(lines).toContain("Finite element analysis report · Linear static");
    expect(lines).toContain("Von Mises stress, largest");
    expect(lines).toContain("Displacement, largest");
    expect(text).toContain("Figure 1. Fixed support 1");
    expect(text).toContain("Figure 2. Pressure 1");
    expect(text).toContain("Figure 3. Von Mises stress");
    expect(text).toContain("Figure 4. Displacement magnitude");
    // ADR-348 item 14: the Summary keeps what the mesh's quality limits found.
    expect(lines[lines.indexOf("Mesh quality limits") + 1]).toBe("No element outside the mesh quality limits");
    expect(text).not.toMatch(/\b(PASS|FAIL)\b|compliant/i);
    expect(execFileSync("unzip", ["-p", path, "word/footer*.xml"], { encoding: "utf-8" })).toMatch(/Content hash [0-9a-f]{16}/);
    const pdfLink = report.getByRole("link", { name: "Download the PDF report" });
    const [pdfDownload] = await Promise.all([page.waitForEvent("download"), pdfLink.click()]);
    await pdfDownload.saveAs(`${OUT}/e05-summary.pdf`);
    const pdf = readFileSync(`${OUT}/e05-summary.pdf`);
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages.length).toBeLessThanOrEqual(6);
  });

  await test.step("choose the Full record, fill in the title block and pick the view", async () => {
    await report.getByLabel("Preset", { exact: true }).selectOption("full");
    await report.getByLabel("Report title", { exact: true }).fill("Block under pressure");
    await report.getByLabel("Document number", { exact: true }).fill("CF-E05-001");
    await report.getByLabel("Revision", { exact: true }).fill("B");
    await report.getByLabel("Prepared by", { exact: true }).fill("Bob");
    await report.getByRole("checkbox", { name: "Overall" }).check();
    // The author's own text and a section moved (M21.12): a revision row, the scope, a code and
    // the conclusion; the run warnings printed after the balance check.
    await unfold("Revisions");
    await report.getByRole("button", { name: "Add a revision" }).click();
    const row = report.getByRole("group", { name: "Row 1", exact: true });
    await row.getByLabel("Revision", { exact: true }).fill("B");
    await row.getByLabel("Date", { exact: true }).fill("2026-12-17");
    await row.getByLabel("Description", { exact: true }).fill("Issued for review");
    await unfold("Report text");
    await report.getByRole("textbox", { name: "Scope and objective" }).fill("Stress in the block under a 1 MPa pressure on its top face.");
    await report.getByRole("button", { name: "Add a code or standard" }).click();
    await report.getByLabel("Code 1", { exact: true }).fill("EN 13445-3");
    await report.getByRole("textbox", { name: "Conclusion" }).fill("The largest stress is at the fixed end.");
    await unfold("Sections");
    await report.getByRole("button", { name: "Move Run warnings down" }).click();
    await group("Sections").screenshot({ path: `${OUT}/e05-report-sections.png` });
    await group("Revisions").screenshot({ path: `${OUT}/e05-report-revisions.png` });
    await group("Report text").screenshot({ path: `${OUT}/e05-report-text.png` });
    await report.getByRole("button", { name: "Save report options" }).click();
    await expect(report.getByText("Report options saved.")).toBeVisible();
  });

  // The Full record: the key results, then every section of SPEC 12.2 in its order but for the
  // run warnings moved; the linearisation tables are left out of a setup with no classification
  // lines. The opening statement is its unnumbered line after the key results.
  const headings = [
    "1  Key results",
    "2  Project and revision",
    "3  Revisions and sign-off",
    "4  Scope and objective",
    "5  Assumptions",
    "6  Codes and standards referenced",
    "7  Geometry and units",
    "8  Materials",
    "9  Mesh statistics",
    "10  Connections",
    "11  Loads and supports",
    "12  Analysis settings",
    "13  Solver settings and versions",
    "14  Reaction and balance check",
    "15  Run warnings",
    "16  Minimum and maximum tables",
    "17  Result plots",
    "18  Conclusion",
    "19  Appendix",
    "20  Software and verification",
  ];
  const word = report;

  await test.step("make the report and download the Word file", async () => {
    // The Summary's files are offered until the new report is asked for, under the time it was
    // made. The new report's line names another time; "Making the report…" may last less than a
    // second, too short to wait for.
    const made = word.getByText(/^Made .+:$/);
    const summaryMade = await made.textContent();
    await word.getByRole("button", { name: "Make the report" }).click();
    // The figures are drawn first: the support, the pressure and the view.
    await expect(group("Figures").getByText("Drew 3 figures.")).toBeVisible({ timeout: 60_000 });
    const link = word.getByRole("link", { name: "Download the Word report" });
    await expect(made).not.toHaveText(summaryMade ?? "", { timeout: 180_000 });
    await expect(link).toBeVisible({ timeout: 120_000 });
    await page.screenshot({ path: `${OUT}/e05-report-panel.png` });
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(download.suggestedFilename()).toBe("CF-E05-001 Block under pressure rev B.docx");
    const path = `${OUT}/e05-report.docx`;
    await download.saveAs(path);

    const text = docxText(path);
    const lines = text.split("\n");
    expect(lines).toContain("Block under pressure");
    expect(lines).toContain("Finite element analysis report · Linear static");
    expect(lines.filter((line) => /^\d+ {2}\S/.test(line))).toEqual(headings);
    expect(text).toContain("Figure 1. Fixed support 1");
    expect(text).toContain("Figure 2. Pressure 1");
    expect(text).toContain('Figure 3. Von Mises stress, view "Overall"');
    expect(text).toContain("CF-E05-001");
    expect(lines).toContain("1 MPa");
    // The mesh's quality limits are said of the mesh, without a verdict word (M20.9a, ADR-232).
    expect(lines[lines.indexOf("Mesh quality limits") + 1]).toBe("No element outside the mesh quality limits");
    expect(text).not.toMatch(/\b(PASS|FAIL)\b|compliant/i);
    // The author's text, the solver input's units beside the report's and the run's files, each
    // with its SHA-256, and the content hash in every page's footer (M21.12).
    expect(lines).toContain("Stress in the block under a 1 MPa pressure on its top face.");
    expect(lines).toContain("EN 13445-3");
    expect(lines).toContain("Issued for review");
    expect(lines).toContain("In the solver input");
    expect(text).toMatch(/deck\.inp[\s\S]*[0-9a-f]{64}/);
    const footers = execFileSync("unzip", ["-p", path, "word/footer*.xml"], { encoding: "utf-8" });
    expect(footers).toMatch(/Content hash [0-9a-f]{16}/);
    const media = execFileSync("unzip", ["-l", path], { encoding: "utf-8" });
    expect(media.match(/word\/media\/\S+\.png/g) ?? []).toHaveLength(3);
  });

  await test.step("download the PDF printed from it", async () => {
    const link = word.getByRole("link", { name: "Download the PDF report" });
    await expect(link).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(download.suggestedFilename()).toBe("CF-E05-001 Block under pressure rev B.pdf");
    const path = `${OUT}/e05-report.pdf`;
    await download.saveAs(path);
    const pdf = readFileSync(path);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(5);
    const titles = pdfTitles(pdf);
    expect(titles).toContain("Block under pressure");
    // The bookmarks follow the Word headings, with their two spaces written as one.
    const sections = titles.filter((t) => /^\d+ \S/.test(t));
    expect(sections).toEqual(headings.map((h) => h.replace("  ", " ")));
  });
});
