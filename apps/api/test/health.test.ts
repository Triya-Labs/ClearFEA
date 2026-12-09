// SPDX-License-Identifier: AGPL-3.0-or-later
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { app } from "../src/index";

describe("GET /api/health", () => {
  it("reports database and storage as reachable", async () => {
    const response = await exports.default.fetch("http://localhost/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      database: "ok",
      storage: "ok",
      commit: "development",
    });
  });

  it("adds a second commit only when the server's own build gives one (M18.5)", async () => {
    const plain = await app.request("/api/health", {}, { ...env, CLEARFEA_COMMIT: "abc1234" });
    expect(await plain.json()).not.toHaveProperty("serverCommit");
    const response = await app.request("/api/health", {}, { ...env, CLEARFEA_COMMIT: "abc1234", CLEARFEA_SERVER_COMMIT: "def5678" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      database: "ok",
      storage: "ok",
      commit: "abc1234",
      serverCommit: "def5678",
    });
  });

  it("tells the developer to migrate when tables are missing", async () => {
    await env.DB.exec("DROP TABLE projects");
    const response = await exports.default.fetch("http://localhost/api/health");
    expect(response.status).toBe(503);
    const body = await response.json<{ status: string; database: string }>();
    expect(body.status).toBe("degraded");
    expect(body.database).toContain("db:migrate");
  });
});
