// SPDX-License-Identifier: AGPL-3.0-or-later
// The data download with its files (M24.4, SPEC 14.5, ADR-278). The exit test's export half: the
// archive holds records.json and every file the user's records name, in a folder per project,
// a file stored in another space's folder included, and nothing of anyone else's. The archive is
// read back here by a reader written for the test from the format's description (APPNOTE 6.3.10),
// and the CRC-32 is checked against the runtime's own and a bit-by-bit one.
import { type DataExport, validateDataExport, validateGeometryResponse, validateProjectResponse } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { StoredNamedFile } from "../src/db/storedFiles";
import { archiveLayout, folderName } from "../src/export/archive";
import { crc32, type ZipEntry, zipStream } from "../src/export/zip";

function call(method: string, path: string, cookie: string, body?: unknown, raw?: string | Uint8Array): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

async function cookieOf(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", "", { login, password });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

/** A local test user of the test's own, who signs in with bob's password. */
async function newUser(login: string): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, login, name, email, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'",
  )
    .bind(id, login, `User ${login}`, `${login}@example.test`)
    .run();
  return { id, cookie: await cookieOf(login, "bob-local") };
}

async function newProject(cookie: string, name: string): Promise<string> {
  const response = await call("POST", "/api/projects", cookie, { name, folderId: null });
  expect(response.status).toBe(201);
  const body = validateProjectResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.project.id;
}

function step(marker: string): string {
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${marker}'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`;
}

async function upload(cookie: string, projectId: string, name: string, content: string): Promise<string> {
  const response = await call("POST", `/api/geometries?name=${encodeURIComponent(name)}&projectId=${projectId}`, cookie, undefined, content);
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateGeometryResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(body.value.geometry.id).run();
  return body.value.geometry.id;
}

/** A simulation named "Static 1" on the geometry with a finished run and its mesh, files stored. */
async function runOf(userId: string, projectId: string, geometryId: string): Promise<{ simulationId: string; meshId: string; runId: string }> {
  const [simulationId, meshId, runId, jobId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const spec = JSON.stringify({ ...fixture, geometryId });
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
       VALUES (?, ?, ?, ?, ?, 'Static 1', 'linear_static', 1, ?)`,
    ).bind(simulationId, userId, userId, geometryId, projectId, spec),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, node_count, element_count)
       VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40)`,
    ).bind(meshId, userId, userId, geometryId),
    env.DB.prepare("INSERT INTO jobs (id, owner_id, space_id, type, target_id, status) VALUES (?, ?, ?, 'solve', ?, 'succeeded')").bind(jobId, userId, userId, runId),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result)
       VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, '["deck.inp","solver.log","fields.bin"]', '{"nodes":100}')`,
    ).bind(runId, userId, userId, simulationId, meshId, spec, jobId),
  ]);
  for (const name of ["deck.inp", "solver.log", "fields.bin"]) await env.FILES.put(`owners/${userId}/runs/${runId}/${name}`, `${name} of run ${runId}`);
  await env.FILES.put(`owners/${userId}/meshes/${meshId}/mesh.bin`, `mesh.bin of ${meshId}`);
  return { simulationId, meshId, runId };
}

/** A PNG header that is enough for the image check. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** The CRC-32 of ISO 3309, a bit at a time: the reference the writer's eight-table one is held to. */
function slowCrc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ReadEntry {
  name: string;
  bytes: Uint8Array;
  flags: number;
  method: number;
  zip64: boolean;
}

/**
 * Reads a ZIP archive from its end, as an unzip tool does: the end record (and the ZIP64 one when
 * it points there), each central header, the local header it points at, the entry's bytes and the
 * data descriptor after them; every CRC and size is checked where it is given.
 */
function readZip(zip: Uint8Array): ReadEntry[] {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let end = zip.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  expect(end, "no end of central directory record").toBe(zip.length - 22);
  let count = v.getUint16(end + 10, true);
  let directorySize = v.getUint32(end + 12, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff || directorySize === 0xffffffff) {
    const locator = end - 20;
    expect(v.getUint32(locator, true)).toBe(0x07064b50);
    const record = Number(v.getBigUint64(locator + 8, true));
    expect(v.getUint32(record, true)).toBe(0x06064b50);
    count = Number(v.getBigUint64(record + 32, true));
    directorySize = Number(v.getBigUint64(record + 40, true));
    at = Number(v.getBigUint64(record + 48, true));
    expect(record).toBe(at + directorySize);
  } else {
    expect(end).toBe(at + directorySize);
  }
  const entries: ReadEntry[] = [];
  let p = at;
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    let size = v.getUint32(p + 24, true);
    expect(v.getUint32(p + 20, true)).toBe(size);
    const nameLength = v.getUint16(p + 28, true);
    const extraLength = v.getUint16(p + 30, true);
    const commentLength = v.getUint16(p + 32, true);
    let offset = v.getUint32(p + 42, true);
    const name = decoder.decode(zip.subarray(p + 46, p + 46 + nameLength));
    const zip64 = extraLength > 0;
    if (zip64) {
      const extra = p + 46 + nameLength;
      expect(v.getUint16(extra, true)).toBe(0x0001);
      size = Number(v.getBigUint64(extra + 4, true));
      offset = Number(v.getBigUint64(extra + 20, true));
    }
    expect(v.getUint32(offset, true)).toBe(0x04034b50);
    expect(v.getUint16(offset + 6, true)).toBe(flags);
    const localName = v.getUint16(offset + 26, true);
    const localExtra = v.getUint16(offset + 28, true);
    expect(decoder.decode(zip.subarray(offset + 30, offset + 30 + localName))).toBe(name);
    const start = offset + 30 + localName + localExtra;
    const bytes = zip.subarray(start, start + size);
    const descriptor = start + size;
    expect(v.getUint32(descriptor, true)).toBe(0x08074b50);
    expect(v.getUint32(descriptor + 4, true)).toBe(crc);
    expect(zip64 ? Number(v.getBigUint64(descriptor + 8, true)) : v.getUint32(descriptor + 8, true)).toBe(size);
    expect(slowCrc(bytes), name).toBe(crc);
    entries.push({ name, bytes, flags, method, zip64 });
    p += 46 + nameLength + extraLength + commentLength;
  }
  expect(p).toBe(at + directorySize);
  return entries;
}

async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function* listed(entries: ZipEntry[]): AsyncGenerator<ZipEntry> {
  for (const entry of entries) yield entry;
}

function streamOf(bytes: Uint8Array, piece: number): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + piece));
      at += piece;
    },
  });
}

describe("the archive's ZIP writer", () => {
  it("works out the CRC-32 of the format, a piece at a time as the runtime's own does", async () => {
    expect(crc32(0, new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(0, new Uint8Array(0))).toBe(0);
    for (const length of [1, 7, 8, 9, 63, 4096, 100_003]) {
      const bytes = new Uint8Array(length);
      crypto.getRandomValues(bytes.subarray(0, Math.min(length, 65_536)));
      const split = Math.floor(length / 3);
      const pieces = crc32(crc32(0, bytes.subarray(0, split)), bytes.subarray(split));
      expect(pieces, String(length)).toBe(slowCrc(bytes));
      // The runtime's digest of the same name (not a documented one; the test only compares with it).
      const digest = new crypto.DigestStream("CRC32" as "SHA-256");
      const writer = digest.getWriter();
      await writer.write(bytes);
      await writer.close();
      const own = new DataView(await digest.digest).getUint32(0);
      expect(pieces, String(length)).toBe(own);
    }
  });

  it("writes stored entries with UTF-8 names that a reader takes back byte for byte", async () => {
    const at = new Date("2026-12-16T10:20:31.000Z");
    const big = new Uint8Array(200_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    const zip = await bytesOf(
      zipStream(
        listed([
          { path: "top/README.txt", modified: at, content: new TextEncoder().encode("read me\n") },
          { path: "top/projects/Bügel (1234abcd)/model.step", modified: at, content: { stream: streamOf(big, 7_000), size: big.length } },
          { path: "top/empty", modified: at, content: new Uint8Array(0) },
        ]),
      ),
    );
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["top/README.txt", "top/projects/Bügel (1234abcd)/model.step", "top/empty"]);
    for (const entry of entries) {
      expect(entry.method).toBe(0);
      expect(entry.flags).toBe(0x0808);
      expect(entry.zip64).toBe(false);
    }
    expect(entries[1]?.bytes).toEqual(big);
    expect(new TextDecoder().decode(entries[0]?.bytes)).toBe("read me\n");
  });

  it("fails the archive when a file gives other than its size, rather than send a wrong one", async () => {
    const stream = zipStream(
      listed([{ path: "short", modified: new Date(), content: { stream: streamOf(new Uint8Array(10), 4), size: 11 } }]),
    );
    await expect(bytesOf(stream)).rejects.toThrow(/short/);
  });

  it("takes the ZIP64 end records past 65,534 entries", async () => {
    const at = new Date("2026-12-16T00:00:00.000Z");
    async function* many(): AsyncGenerator<ZipEntry> {
      for (let i = 0; i < 65_536; i++) yield { path: `f/${i}`, modified: at, content: new Uint8Array([i & 0xff]) };
    }
    const entries = readZip(await bytesOf(zipStream(many())));
    expect(entries).toHaveLength(65_536);
    expect(entries[65_535]?.name).toBe("f/65535");
    expect(entries[65_535]?.bytes).toEqual(new Uint8Array([0xff]));
  }, 60_000);
});

describe("the archive's layout", () => {
  it("names folders as every common system takes them", () => {
    expect(folderName('Pump: housing/cover <v2>?*"|\\')).toBe("Pump_ housing_cover _v2______");
    expect(folderName("  many   spaces\tand\nlines  ")).toBe("many spaces and lines");
    expect(folderName("ends in dots...")).toBe("ends in dots");
    expect(folderName("")).toBe("Untitled");
    expect(folderName(null)).toBe("Untitled");
    expect(folderName("x".repeat(80))).toHaveLength(60);
  });

  it("gives a record whose folder another took the key it is stored under", () => {
    const records = {
      format: 2,
      exportedAt: "2026-12-16T00:00:00.000Z",
      projects: [
        { id: "aaaaaaaa-0001", name: "Same" },
        { id: "aaaaaaaa-0002", name: "Same" },
      ],
      geometries: [],
      preparations: [],
      meshes: [],
      simulations: [],
      runs: [],
    } as unknown as DataExport;
    const file = (key: string): StoredNamedFile => ({ key, bytes: 1, stored: `owners/u/${key}` });
    const layout = archiveLayout(records, [file("projects/aaaaaaaa-0001/thumbnail.png"), file("projects/aaaaaaaa-0002/thumbnail.png"), file("odd")]);
    expect(layout.map((entry) => entry.path)).toEqual([
      "README.txt",
      "records.json",
      "other/odd",
      "projects/Same (aaaaaaaa)/thumbnail.png",
      "other/projects/aaaaaaaa-0002/thumbnail.png",
    ]);
  });
});

describe("GET /api/profile/export/archive", () => {
  let gail = { id: "", cookie: "" };
  let hank = { id: "", cookie: "" };

  beforeAll(async () => {
    const statements = env.TEST_SEED.flatMap((file) => file.queries);
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
    gail = await newUser("gail");
    hank = await newUser("hank");
  });

  it("holds the records and every file they name, by project, and nothing of anyone else's", async () => {
    const projectId = await newProject(gail.cookie, "Pump: housing");
    const content = step("gail's housing");
    const geometryId = await upload(gail.cookie, projectId, "housing.step", content);
    const { simulationId, meshId, runId } = await runOf(gail.id, projectId, geometryId);
    expect((await call("PUT", "/api/profile/picture", gail.cookie, undefined, png(16, 16))).status).toBe(200);
    // Hank's work, one file of which is the same as gail's: his record names her stored copy.
    const hanksProject = await newProject(hank.cookie, "Hank's own");
    const hanksGeometry = await upload(hank.cookie, hanksProject, "copy.step", content);
    await upload(hank.cookie, hanksProject, "secret.step", step("hank's secret part"));

    const response = await call("GET", "/api/profile/export/archive", gail.cookie);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    const day = new Date().toISOString().slice(0, 10);
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="clearfea-data-${day}.zip"`);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const zip = new Uint8Array(await response.arrayBuffer());
    const entries = readZip(zip);
    const top = `clearfea-data-${day}/`;
    const byName = new Map(entries.map((e) => [e.name.slice(top.length), new TextDecoder().decode(e.bytes)]));
    for (const entry of entries) expect(entry.name.startsWith(top)).toBe(true);

    const project = `projects/Pump_ housing (${projectId.slice(0, 8)})`;
    const geometry = `${project}/geometries/housing.step (${geometryId.slice(0, 8)})`;
    const simulation = `${project}/simulations/Static 1 (${simulationId.slice(0, 8)})`;
    const run = `${simulation}/runs/Run 1 (${runId.slice(0, 8)})`;
    expect([...byName.keys()].sort()).toEqual(
      [
        "README.txt",
        "records.json",
        "account/picture.png",
        `${geometry}/model.step`,
        `${geometry}/meshes/Mesh (${meshId.slice(0, 8)})/mesh.bin`,
        `${simulation}/setup.json`,
        `${run}/setup.json`,
        `${run}/deck.inp`,
        `${run}/solver.log`,
        `${run}/fields.bin`,
      ].sort(),
    );
    expect(byName.get(`${geometry}/model.step`)).toBe(content);
    expect(byName.get(`${run}/deck.inp`)).toBe(`deck.inp of run ${runId}`);
    expect(JSON.parse(byName.get(`${run}/setup.json`) ?? "")).toMatchObject({ geometryId, analysis: fixture.analysis });
    expect(byName.get("README.txt")).toMatch(/^Your data from ClearFEA, downloaded /);

    const records = validateDataExport(JSON.parse(byName.get("records.json") ?? ""));
    if (!records.ok) throw new Error(records.errors.join(" "));
    expect(records.value.format).toBe(2);
    expect(records.value.projects.map((p) => (p as { id: string }).id)).toEqual([projectId]);
    expect(records.value.runs.map((r) => (r as { id: string }).id)).toEqual([runId]);
    expect(records.value.files.map((f) => f.key).sort()).toEqual(
      [
        "profile/picture",
        `geometries/${geometryId}/model.step`,
        `meshes/${meshId}/mesh.bin`,
        `runs/${runId}/deck.inp`,
        `runs/${runId}/solver.log`,
        `runs/${runId}/fields.bin`,
      ].sort(),
    );
    // The records are those of the JSON download.
    const json = (await (await call("GET", "/api/profile/export", gail.cookie)).json()) as DataExport;
    expect({ ...records.value, exportedAt: "" }).toEqual({ ...json, exportedAt: "" });

    // Nothing of hank's: not his ids, not his secret file, not his names.
    const all = new TextDecoder().decode(zip);
    for (const secret of [hank.id, hanksProject, hanksGeometry, "hank's secret part", "Hank's own", "hank@example.test"]) {
      expect(all.includes(secret), secret).toBe(false);
    }

    // Hank's archive holds the file his record names in gail's folder, as his own.
    const his = readZip(new Uint8Array(await (await call("GET", "/api/profile/export/archive", hank.cookie)).arrayBuffer()));
    const copy = his.find((e) => e.name.endsWith(`/geometries/copy.step (${hanksGeometry.slice(0, 8)})/model.step`));
    expect(new TextDecoder().decode(copy?.bytes)).toBe(content);
    expect(new TextDecoder().decode(his.find((e) => e.name.endsWith("records.json"))?.bytes)).not.toContain(gail.id);
  });

  it("needs a sign-in", async () => {
    expect((await call("GET", "/api/profile/export/archive", "")).status).toBe(401);
  });
});
