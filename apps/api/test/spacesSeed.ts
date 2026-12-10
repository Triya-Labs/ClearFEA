// SPDX-License-Identifier: AGPL-3.0-or-later
// The data the spaces migration is tried on (M19.4a, ADR-174). For each user it fills every table
// that names an owner as the workbench leaves them: folders (nested, one in the trash), projects
// (at the top, in a folder, in the trash, a duplicate), geometries in every import state, a mesh
// that two simulations use, runs whose jobs are in each of the seven job states, saved views,
// report options, figures and reports, a share link, materials, the company name and logo, and
// ledger entries of each kind. Every fourth user has signed in and made nothing.
//
// It is written as SQL with the column names of migration 0041, never through the data-access
// layer, so that it keeps describing a database from before the migration whatever the code
// becomes. No imports and no randomness: apps/api/test/spaces.test.ts loads it into the test
// database, and it can be printed as a file for `wrangler d1 execute` to try the migration on a
// local database of any size.

/** A file the seed expects in storage, with the record it belongs to. */
export type StoredFile =
  | { key: string; of: "user"; userId: string }
  | { key: string; of: "project"; id: string }
  | { key: string; of: "geometry"; id: string; file: "model.step" | "topology.json" | "display.bin" }
  | { key: string; of: "mesh"; id: string; file: "mesh.bin" | "display.bin" }
  | { key: string; of: "run"; id: string; file: string }
  | { key: string; of: "report"; id: string; runId: string; format: "docx" | "pdf" }
  | { key: string; of: "figure"; runId: string; kind: "support" | "load" | "view"; item: string }
  | { key: string; of: "logo"; ownerId: string };

export interface Seed {
  /** One SQL statement each, in an order that respects every foreign key and trigger. */
  statements: string[];
  files: StoredFile[];
  /** The ids of the users made. */
  users: string[];
}

type Value = string | number | null;

/** A value as an SQL literal. */
function q(value: Value): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

function insert(table: string, row: Record<string, Value>): string {
  const columns = Object.keys(row);
  return `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((c) => q(row[c] ?? null)).join(", ")})`;
}

const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"];
const RAW_FILES = ["results.frd", "results.dat"];

/** A time on the given day of November 2026, so that rows sort and differ. */
const at = (day: number, hour = 10) => `2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;

/**
 * The statements and files for `count` users whose ids start with `prefix`. Two seeds with
 * different prefixes can be loaded into one database.
 */
export function seedUsers(count: number, prefix = "u"): Seed {
  const statements: string[] = [];
  const files: StoredFile[] = [];
  const users: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const u = `${prefix}${String(index + 1).padStart(2, "0")}`;
    users.push(u);
    const google = index % 2 === 0;
    statements.push(
      insert("users", {
        id: u,
        login: google ? `${u}@example.test` : u,
        name: `User ${u}`,
        created_at: at(1 + (index % 5)),
        password_hash: google ? null : "pbkdf2-sha256$100000$c2FsdA==$aGFzaA==",
        email: google ? `${u}@example.test` : null,
        email_verified: google ? 1 : 0,
        updated_at: google ? at(2) : null,
        default_unit_system: index % 3 === 0 ? "us-in" : null,
        picture_at: google ? at(3) : null,
        title_block: index % 3 === 1 ? JSON.stringify({ preparedBy: `User ${u}` }) : null,
      }),
    );
    if (google) {
      statements.push(
        insert("auth_accounts", {
          id: `${u}-account`,
          user_id: u,
          account_id: `google-${u}`,
          provider_id: "google",
          created_at: at(1),
          updated_at: at(1),
        }),
        insert("auth_sessions", {
          id: `${u}-session`,
          user_id: u,
          token: `${u}-session-token`,
          expires_at: "2027-01-01T00:00:00.000Z",
          created_at: at(20),
          updated_at: at(20),
        }),
        insert("events", { kind: "sign_in", level: "info", user_id: u, message: `${u} signed in with Google.` }),
      );
      files.push({ key: `owners/${u}/profile/picture`, of: "user", userId: u });
    }
    // Every fourth user has an account and nothing else.
    if (index % 4 === 3) continue;
    seedWork(u, index, statements, files);
  }
  return { statements, files, users };
}

function seedWork(u: string, index: number, statements: string[], files: StoredFile[]): void {
  const owner = `owners/${u}`;
  const id = (name: string) => `${u}-${name}`;
  const spec = (geometryId: string, name: string) =>
    JSON.stringify({ version: 1, analysis: "linear_static", geometryId, name, mesh: { id: "mesh-1" } });

  // Folders: one at the top with a child, and one in the trash.
  statements.push(
    insert("folders", { id: id("f1"), owner_id: u, parent_id: null, name: "Vessels" }),
    insert("folders", { id: id("f2"), owner_id: u, parent_id: id("f1"), name: "Nozzles" }),
    insert("folders", { id: id("f3"), owner_id: u, parent_id: null, name: "Old work", deleted_at: at(12) }),
  );

  // Projects: at the top with a thumbnail, in the nested folder, in the trash on its own, a
  // duplicate of the first, and one that went to the trash with its folder.
  const project = (name: string, title: string, extra: Record<string, Value> = {}) =>
    insert("projects", { id: id(name), owner_id: u, name: title, created_at: at(4), updated_at: at(4), ...extra });
  statements.push(
    project("p1", `Bracket of ${u}`, { default_unit_system: "si-mm", last_opened_at: at(21), thumbnail_at: at(6) }),
    project("p2", "Nozzle study", { folder_id: id("f2") }),
    project("p3", "Abandoned", { deleted_at: at(15) }),
    project("p4", `Bracket of ${u} (copy)`, { default_unit_system: "si-mm", folder_id: id("f1"), thumbnail_at: at(6) }),
    project("p5", "Older still", { folder_id: id("f3"), deleted_at: at(12) }),
  );
  for (const p of ["p1", "p4"]) files.push({ key: `${owner}/projects/${id(p)}/thumbnail.png`, of: "project", id: id(p) });

  // A job in the given state. Jobs come before the records that name them.
  const job = (name: string, type: string, target: string | null, status: string, extra: Record<string, Value> = {}) => {
    const active = status === "claimed" || status === "running";
    const ended = !active && status !== "queued";
    const metered = type === "mesh" || type === "solve";
    statements.push(
      insert("jobs", {
        id: id(name),
        owner_id: u,
        type,
        target_id: target === null ? null : id(target),
        status,
        stage: status === "running" ? "solving" : null,
        claimed_by: status === "queued" ? null : "worker-1",
        heartbeat_at: active ? at(22) : null,
        created_at: at(5),
        claimed_at: status === "queued" ? null : at(5, 11),
        finished_at: ended ? at(5, 12) : null,
        machine_size: metered ? "medium" : null,
        attempt: 1,
        ...extra,
      }),
    );
  };

  // Geometries: ready, failed, waiting for its unit, importing, in the trashed project, a copy.
  const geometry = (name: string, projectName: string, status: string, importJob: string, extra: Record<string, Value> = {}) => {
    statements.push(
      insert("geometries", {
        id: id(name),
        owner_id: u,
        project_id: id(projectName),
        name: `${name}.step`,
        size_bytes: 1000 + index,
        status,
        import_job_id: id(importJob),
        sha256: status === "ready" ? `${u}-${name}`.padEnd(64, "0") : null,
        ...(status === "ready"
          ? { declared_unit: "mm", detected_unit: "mm", reading_factor: 0.001, confirmed_unit: "mm", scaling: 1, body_count: 1, face_count: 6, size: 0.1, bbox: "[0,0,0,0.1,0.05,0.02]" }
          : {}),
        ...extra,
      }),
    );
    const stored = status === "ready" || status === "unconfirmed" ? (["model.step", "topology.json", "display.bin"] as const) : (["model.step"] as const);
    for (const file of stored) files.push({ key: `${owner}/geometries/${id(name)}/${file}`, of: "geometry", id: id(name), file });
  };
  job("j-g1", "import", "g1", "succeeded", { result: JSON.stringify({ bodies: 1, faces: 6 }) });
  job("j-g2", "import", "g2", "failed", { failure_category: "user_fault", failure_cause: "import_failed", failure_message: "The file holds no solid." });
  job("j-g3", "import", "g3", "succeeded");
  job("j-g4", "import", "g4", "succeeded");
  job("j-g6", "import", "g6", "running");
  geometry("g1", "p1", "ready", "j-g1");
  geometry("g2", "p1", "failed", "j-g2", { problem: "The file holds no solid." });
  geometry("g3", "p2", "unconfirmed", "j-g3", { declared_unit: null, detected_unit: null, unit_problem: "The file names no length unit.", reading_factor: 0.001 });
  geometry("g4", "p3", "ready", "j-g4");
  // The duplicate's geometry keeps its source's import job, as Duplicate copies the row.
  geometry("g5", "p4", "ready", "j-g1");
  geometry("g6", "p2", "importing", "j-g6");

  // Meshes: ready and used by two simulations, failed, still meshing, one in the trashed project.
  const mesh = (name: string, geometryName: string, status: string, meshJob: string, extra: Record<string, Value> = {}) => {
    statements.push(
      insert("meshes", {
        id: id(name),
        owner_id: u,
        geometry_id: id(geometryName),
        size: JSON.stringify({ value: 5, unit: "mm" }),
        element_order: 2,
        status,
        job_id: id(meshJob),
        local_sizes: "[]",
        settings_hash: `${u}-${name}-hash`,
        ...(status === "ready" ? { node_count: 1200, element_count: 600, edge_count: 90, quality: JSON.stringify({ worst: 0.4 }) } : {}),
        ...extra,
      }),
    );
    if (status === "ready") {
      for (const file of ["mesh.bin", "display.bin"] as const) {
        files.push({ key: `${owner}/meshes/${id(name)}/${file}`, of: "mesh", id: id(name), file });
      }
    }
  };
  const meshJob = (name: string, target: string, geometryName: string, status: string, seconds: number | null, extra: Record<string, Value> = {}) =>
    job(name, "mesh", target, status, {
      params: JSON.stringify({ geometryId: id(geometryName) }),
      billable_ms: seconds === null ? null : seconds * 1000 - 300,
      billed_seconds: seconds,
      ...extra,
    });
  meshJob("j-m1", "m1", "g1", "succeeded", 12);
  meshJob("j-m2", "m2", "g1", "failed", 3, { failure_category: "user_fault", failure_cause: "mesh_failed", failure_message: "The size is too coarse for the smallest face." });
  meshJob("j-m3", "m3", "g1", "queued", null);
  meshJob("j-m4", "m4", "g4", "succeeded", 7);
  mesh("m1", "g1", "ready", "j-m1");
  mesh("m2", "g1", "failed", "j-m2", { problem: "The size is too coarse for the smallest face." });
  mesh("m3", "g1", "meshing", "j-m3");
  mesh("m4", "g4", "ready", "j-m4");

  // Simulations: two on the first geometry that share its mesh, one in the trashed project, the
  // duplicate's (which starts without a mesh).
  const simulation = (name: string, projectName: string, geometryName: string, meshName: string | null) =>
    statements.push(
      insert("simulations", {
        id: id(name),
        owner_id: u,
        project_id: id(projectName),
        geometry_id: id(geometryName),
        name: `Study ${name}`,
        analysis_type: "linear_static",
        spec_version: 1,
        spec: spec(id(geometryName), `Study ${name}`),
        mesh_id: meshName === null ? null : id(meshName),
      }),
    );
  simulation("s1", "p1", "g1", "m1");
  simulation("s2", "p1", "g1", "m1");
  simulation("s3", "p3", "g4", "m4");
  simulation("s4", "p4", "g5", null);
  for (const [s, key, m] of [
    ["s1", "mesh-1", "m1"],
    ["s2", "mesh-1", "m1"],
    ["s1", "mesh-2", "m2"],
    ["s3", "mesh-1", "m4"],
  ] as const) {
    statements.push(insert("simulation_meshes", { simulation_id: id(s), owner_id: u, mesh_key: key, mesh_id: id(m) }));
  }

  // Runs: one for each of the seven states a job can be in, one whose raw output was removed,
  // a rerun, and one in the trashed project.
  const run = (
    name: string,
    simulationName: string,
    meshName: string,
    jobStatus: string,
    options: { seconds?: number; stored?: string[]; row?: Record<string, Value>; job?: Record<string, Value> } = {},
  ) => {
    const jobName = `j-${name}`;
    job(jobName, "solve", name, jobStatus, {
      params: JSON.stringify({ meshId: id(meshName) }),
      billable_ms: options.seconds === undefined ? null : options.seconds * 1000 - 500,
      billed_seconds: options.seconds ?? null,
      stop_multiplier: 3,
      stop_after_seconds: 600,
      ...options.job,
    });
    const status = jobStatus === "succeeded" ? "succeeded" : ["failed", "cancelled", "stopped_at_limit"].includes(jobStatus) ? "failed" : "solving";
    const stored = options.stored ?? [];
    statements.push(
      insert("runs", {
        id: id(name),
        owner_id: u,
        simulation_id: id(simulationName),
        mesh_id: id(meshName),
        spec: spec(id("g1"), `Study ${simulationName}`),
        status,
        job_id: id(jobName),
        created_at: at(8),
        finished_at: status === "solving" ? null : at(8, 12),
        software: JSON.stringify({ gmsh: "4.15.2", occt: "7.8.1", calculix: "2.21" }),
        files: JSON.stringify(stored),
        estimate: JSON.stringify({ seconds: 20 }),
        ...options.row,
      }),
    );
    for (const file of stored) files.push({ key: `${owner}/runs/${id(name)}/${file}`, of: "run", id: id(name), file });
  };
  const result = JSON.stringify({ nodes: 1200, software: { calculix: "2.21" } });
  run("r1", "s1", "m1", "succeeded", { seconds: 41, stored: RUN_FILES, row: { result, pinned: 1 }, job: { peak_memory_bytes: 400000000 } });
  run("r2", "s1", "m1", "failed", {
    seconds: 9,
    stored: ["deck.inp", "solver.log"],
    row: { problem: "The model is not held: it can move along X." },
    job: { failure_category: "user_fault", failure_cause: "singular_matrix", failure_message: "The model is not held: it can move along X." },
  });
  run("r3", "s1", "m1", "running");
  run("r4", "s2", "m1", "cancelled", { seconds: 5, row: { problem: "The run was cancelled." }, job: { stop_requested: "cancelled", stop_requested_at: at(8, 11) } });
  run("r5", "s2", "m1", "stopped_at_limit", {
    seconds: 600,
    stored: ["deck.inp", "solver.log"],
    row: { problem: "The run was stopped at its limit." },
    job: { stop_requested: "stopped_at_limit", stop_requested_at: at(8, 11) },
  });
  run("r6", "s2", "m1", "queued");
  run("r7", "s2", "m1", "claimed");
  run("r8", "s1", "m1", "succeeded", {
    seconds: 38,
    stored: RUN_FILES.filter((file) => !RAW_FILES.includes(file)),
    row: { result, raw_removed_at: at(25) },
  });
  run("r9", "s1", "m1", "failed", {
    row: { rerun_of: id("r1"), problem: "ClearFEA lost the worker." },
    job: { failure_category: "platform_fault", failure_cause: "worker_lost", billable_ms: 2500, billed_seconds: 3, attempt: 2 },
  });
  run("r10", "s3", "m4", "succeeded", { seconds: 17, stored: RUN_FILES, row: { result } });

  // Materials, saved views, report options, the company name and logo, figures, reports.
  for (const name of ["Steel S355", "Aluminium 6061"]) {
    const material = id(`mat-${name.split(" ")[0]?.toLowerCase()}`);
    statements.push(insert("materials", { id: material, owner_id: u, name, material: JSON.stringify({ id: material, name, source: "It's the user's own." }) }));
  }
  for (const [name, s] of [
    ["v1", "s1"],
    ["v2", "s1"],
    ["v3", "s3"],
  ] as const) {
    statements.push(insert("views", { id: id(name), owner_id: u, simulation_id: id(s), name: `View ${name}`, settings: JSON.stringify({ camera: [0, 0, 1] }) }));
  }
  for (const s of ["s1", "s3"]) {
    statements.push(insert("report_options", { simulation_id: id(s), owner_id: u, options: JSON.stringify({ views: [id("v1")] }) }));
  }
  const logo = index % 2 === 0;
  statements.push(
    insert("report_branding", {
      owner_id: u,
      company_name: `Works of ${u}`,
      ...(logo ? { logo_type: "image/png", logo_bytes: 33, logo_width: 120, logo_height: 40, logo_updated_at: at(7) } : {}),
    }),
  );
  if (logo) files.push({ key: `${owner}/report/logo`, of: "logo", ownerId: u });
  for (const [position, [kind, item]] of (
    [
      ["view", id("v1")],
      ["support", "support-1"],
      ["load", "load-1"],
    ] as const
  ).entries()) {
    statements.push(
      insert("report_figures", { run_id: id("r1"), owner_id: u, kind, item, caption: `Figure of ${item}`, position, width: 800, height: 600, size_bytes: 33 }),
    );
    files.push({ key: `${owner}/runs/${id("r1")}/figures/${kind}-${item}.png`, of: "figure", runId: id("r1"), kind, item });
  }
  job("j-rep1", "report", "r1", "succeeded", { params: JSON.stringify({ figures: [] }) });
  job("j-rep2", "report", "r1", "failed", { failure_category: "platform_fault", failure_cause: "internal", failure_message: "The report could not be written." });
  for (const format of ["docx", "pdf"] as const) {
    files.push({ key: `${owner}/runs/${id("r1")}/reports/${id("j-rep1")}.${format}`, of: "report", id: id("j-rep1"), runId: id("r1"), format });
  }
  job("j-noop", "noop", null, "succeeded");

  // Share links: on the pinned run and on the run in the trashed project.
  for (const r of ["r1", "r10"]) {
    statements.push(insert("share_links", { run_id: id(r), owner_id: u, token_hash: `${u}-${r}`.padEnd(64, "a") }));
  }

  // The ledger: a use for every counted job, the return of the reclassified failure, a grant.
  for (const [name, reason, seconds] of [
    ["j-m1", "mesh", 12],
    ["j-m2", "mesh", 3],
    ["j-m4", "mesh", 7],
    ["j-r1", "solve", 41],
    ["j-r2", "solve", 9],
    ["j-r4", "solve", 5],
    ["j-r5", "solve", 600],
    ["j-r8", "solve", 38],
    ["j-r10", "solve", 17],
  ] as const) {
    statements.push(insert("ledger_entries", { owner_id: u, kind: "use", reason, seconds, job_id: id(name), created_at: at(9) }));
  }
  statements.push(
    insert("ledger_entries", { owner_id: u, kind: "return", reason: "The failure was ClearFEA's.", seconds: 9, job_id: id("j-r2"), actor: "admin", created_at: at(10) }),
    insert("ledger_entries", { owner_id: u, kind: "grant", reason: "A trial of a larger model.", seconds: 3600, actor: "admin", created_at: at(11) }),
    insert("retired_storage_charges", {
      owner_id: u,
      day: "2026-11-20",
      used_bytes: 5866471936,
      free_bytes: 5368709120,
      rate_per_gib_day: 10000,
      amount: 4975,
      ledger_seq: 100000 + index,
      created_at: at(20, 3),
    }),
  );

  // What hangs off a job: its log, its tries, an event.
  statements.push(
    insert("job_logs", { job_id: id("j-r1"), seq: 0, text: "CalculiX started.\n" }),
    insert("job_logs", { job_id: id("j-r1"), seq: 1, text: "Job finished.\n" }),
    insert("job_stats", { job_id: id("j-r1"), attempt: 1, worker_id: "worker-1", queued_at: at(5), claimed_at: at(5, 11), stage_started_at: at(5, 11), ended_at: at(5, 12), status: "succeeded" }),
    insert("job_stats", { job_id: id("j-r9"), attempt: 2, worker_id: "worker-1", queued_at: at(5), claimed_at: at(5, 11), stage_started_at: at(5, 11), ended_at: at(5, 12), status: "failed", failure_category: "platform_fault", failure_cause: "worker_lost" }),
    insert("events", { kind: "job_failed", level: "error", user_id: u, job_id: id("j-r9"), host: "solver-1", message: "A solve job failed: the worker was lost." }),
  );
}
