// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { LIMITATIONS_PATH } from "../src/docs/address";
import { drawnByApp, pageOf, projectPagePath, projectPath } from "../src/pages";

describe("pageOf", () => {
  it("opens the projects home at /app and a project's workbench at /app/p/<id> (M14.3)", () => {
    expect(pageOf("/app")).toEqual({ kind: "home" });
    expect(pageOf("/app/")).toEqual({ kind: "home" });
    expect(pageOf("/app/p/0c6f")).toEqual({ kind: "project", id: "0c6f" });
    expect(pageOf("/app/p/0c6f/")).toEqual({ kind: "project", id: "0c6f" });
    expect(pageOf(projectPath("a b"))).toEqual({ kind: "project", id: "a b" });
    expect(pageOf("/app/p/")).toEqual({ kind: "missing" });
    expect(pageOf("/app/p/a/b")).toEqual({ kind: "missing" });
    expect(pageOf("/app/p/%E0%A4%A")).toEqual({ kind: "missing" });
  });

  it("opens a project's page at /app/p/<id>/page (M19.5b)", () => {
    expect(pageOf("/app/p/0c6f/page")).toEqual({ kind: "projectPage", id: "0c6f" });
    expect(pageOf("/app/p/0c6f/page/")).toEqual({ kind: "projectPage", id: "0c6f" });
    expect(pageOf(projectPagePath("a b"))).toEqual({ kind: "projectPage", id: "a b" });
    expect(pageOf("/app/p/0c6f/pages")).toEqual({ kind: "missing" });
    expect(pageOf("/app/p/%E0%A4%A/page")).toEqual({ kind: "missing" });
  });

  it("opens the documentation at /app/docs and each chapter under it (M24.29)", () => {
    expect(pageOf("/app/docs")).toEqual({ kind: "docs", chapter: "" });
    expect(pageOf("/app/docs/")).toEqual({ kind: "docs", chapter: "" });
    expect(pageOf("/app/docs/mesh")).toEqual({ kind: "docs", chapter: "mesh" });
    expect(pageOf(LIMITATIONS_PATH)).toEqual({ kind: "docs", chapter: "known-limitations" });
    expect(pageOf("/app/docs/mesh/local-sizes")).toEqual({ kind: "missing" });
    expect(drawnByApp(pageOf("/app/docs"))).toBe(false);
  });

  it("opens the Usage, Profile and Admin pages at addresses of their own (M22.25)", () => {
    expect(pageOf("/app/usage")).toEqual({ kind: "sheet", sheet: "usage" });
    expect(pageOf("/app/profile/")).toEqual({ kind: "sheet", sheet: "profile" });
    expect(pageOf("/app/admin")).toEqual({ kind: "sheet", sheet: "admin" });
    expect(drawnByApp(pageOf("/app/usage"))).toBe(true);
    expect(pageOf("/app/usage/today")).toEqual({ kind: "missing" });
  });

  it("opens a share link's run", () => {
    expect(pageOf("/share/abc123")).toEqual({ kind: "shared", token: "abc123" });
  });

  it("keeps / for the landing page", () => {
    expect(pageOf("/")).toEqual({ kind: "landing" });
  });

  it("finds no page at any other address", () => {
    expect(pageOf("/apps")).toEqual({ kind: "missing" });
    expect(pageOf("/share/abc/extra")).toEqual({ kind: "missing" });
    expect(pageOf("/api/health")).toEqual({ kind: "missing" });
  });
});
