// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";

type Reply = { status: number; body?: unknown } | Error;
type Routes = Record<string, Reply | (() => Reply)>;

const healthy = { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } };
const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };
const signedIn = { status: 200, body: { user: alice } };
const signedOut = { status: 401, body: { error: "You are not signed in." } };
const noGeometries = { status: 200, body: { geometries: [] } };
const noUsage = { status: 200, body: { usedTodaySeconds: 0, since: "2026-10-17T00:00:00.000Z", quota: null } };
// The workbench opens a project, /app/p/p1 (M14.3); the home page has tests of its own.
const project = {
  id: "p1",
  name: "My first project",
  description: null,
  unitSystem: "metric-mm",
  folderId: null,
  deletedAt: null,
  lastOpenedAt: null,
  thumbnailAt: null,
  createdAt: "2026-10-14T12:00:00.000Z",
  updatedAt: "2026-10-14T12:00:00.000Z",
};

function job(status: string) {
  return {
    id: "j1",
    type: "noop",
    targetId: null,
    status,
    stage: null,
    failureCategory: null,
    failureCause: null,
    failureMessage: null,
    createdAt: "2026-10-14T12:00:00.000Z",
    claimedAt: null,
    finishedAt: null,
  };
}

/** What this server offers (SPEC 17.15), with the sign-in providers a test names; the local password form by default. */
function offered(providers: string[] = ["local"]) {
  return {
    status: 200,
    body: {
      signIn: { providers, challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    },
  };
}

/**
 * Answers fetch calls by "METHOD /path"; anything not listed is a test error. The sign-in screen
 * offers what the capabilities list; it is the password form unless a test says otherwise.
 */
function serve(listed: Routes) {
  const routes: Routes = {
    "GET /api/capabilities": offered(),
    "GET /api/projects/p1": { status: 200, body: { project } },
    "POST /api/projects/p1/opened": { status: 200, body: { project } },
    ...listed,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    // The title bar's meter (M18.4) asks from the browser's midnight, which depends on the time
    // zone: it is listed as "GET /api/usage", and answers nothing used by default.
    const meter = key.startsWith("GET /api/usage?since=") ? (routes["GET /api/usage"] ?? noUsage) : undefined;
    const route = meter ?? routes[key];
    if (route === undefined) throw new Error(`Unexpected request ${key}`);
    const reply = typeof route === "function" ? route() : route;
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/p/p1");
});

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The form shows while the sign-in options load, with its button disabled until they arrive.
/** Opens the title bar's user menu (SPEC 13.1, M19.2c) and finds one of its items. */
async function userMenuItem(name: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "User menu" }));
  return screen.findByRole("menuitem", { name });
}

async function enabledSignIn(): Promise<HTMLButtonElement> {
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Sign in" });
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  return button;
}

describe("sign-in", () => {
  it("shows the sign-in form when nobody is signed in", async () => {
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut });
    render(<App />);
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByLabelText("Login")).toBeTruthy();
  });

  it("opens the layout shell after a correct sign-in", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "POST /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Login"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "alice-local" } });
    fireEvent.click(await enabledSignIn());
    expect(await screen.findByRole("button", { name: "User menu" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "User menu" }));
    expect(await screen.findByText("Signed in as Alice (test user)")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ login: "alice", password: "alice-local" }),
      }),
    );
  });

  it("shows the API's message for a wrong password", async () => {
    const message = "The login or password is wrong. Check both and try again.";
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "POST /api/session": { status: 401, body: { error: message } },
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Login"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(await enabledSignIn());
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  it("returns to the sign-in form after signing out", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "DELETE /api/session": { status: 204 },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Sign out"));
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
  });
});

describe("Google sign-in (M10.3)", () => {
  const google = offered(["google"]);

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("offers only Sign in with Google on the live site, and goes to Google", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, href: window.location.href, assign });
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "GET /api/capabilities": google,
      "POST /api/auth/sign-in/social": {
        status: 200,
        body: { url: "https://accounts.google.com/o/oauth2/v2/auth?state=s", redirect: true },
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    expect(screen.queryByLabelText("Password")).toBeNull();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s"));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/sign-in/social",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ provider: "google", callbackURL: "/app", errorCallbackURL: "/app?via=google" }),
      }),
    );
  });

  it("says what to try when the server refuses to start Google sign-in", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "GET /api/capabilities": google,
      "POST /api/auth/sign-in/social": { status: 403, body: { message: "Missing or null Origin", code: "MISSING_OR_NULL_ORIGIN" } },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    const alert = (await screen.findByRole("alert")).textContent ?? "";
    expect(alert).toContain("Your browser did not say that this sign-in came from");
    expect(alert).toContain("MISSING_OR_NULL_ORIGIN");
    expect(alert).not.toContain("did not answer");
  });

  it("shows what else refused the start of Google sign-in", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "GET /api/capabilities": google,
      "POST /api/auth/sign-in/social": { status: 403, body: "error code: 1010" },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    const alert = (await screen.findByRole("alert")).textContent ?? "";
    expect(alert).toContain("HTTP 403 (error code: 1010)");
    expect(alert).not.toContain("did not say");
  });

  it("says why Google sign-in was refused, and takes the code out of the address", async () => {
    window.history.replaceState(null, "", "/app?error=NOT_INVITED&error_description=x");
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": google });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "This Google account's address is not on this site's list of people who may sign in. Ask the site's administrator",
    );
    expect(window.location.search).toBe("");
  });

  it("does not repeat an unexpected error text from the address", async () => {
    window.history.replaceState(null, "", "/app?error=Call%20this%20number");
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": google });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Google sign-in did not finish.");
    expect(alert.textContent).not.toContain("number");
  });

  it("offers a button for each provider the capabilities list, and goes to GitHub (M19.8)", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, href: window.location.href, assign });
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "GET /api/capabilities": offered(["google", "github"]),
      "POST /api/auth/sign-in/social": {
        status: 200,
        body: { url: "https://github.com/login/oauth/authorize?client_id=c&state=s", redirect: true },
      },
    });
    render(<App />);
    const github = await screen.findByRole("button", { name: "Sign in with GitHub" });
    const buttons = within(screen.getByRole("main", { name: "Sign in" }))
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(buttons).toEqual(["Sign in with Google", "Sign in with GitHub"]);
    expect(screen.getByText("Sign in with the Google or GitHub account whose address is on this site's list.")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    fireEvent.click(github);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?client_id=c&state=s"));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/sign-in/social",
      expect.objectContaining({ body: JSON.stringify({ provider: "github", callbackURL: "/app", errorCallbackURL: "/app?via=github" }) }),
    );
  });

  it("offers GitHub alone when only GitHub is configured, and refuses an answer that is not GitHub's", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedOut,
      "GET /api/capabilities": offered(["github"]),
      "POST /api/auth/sign-in/social": { status: 200, body: { url: "https://accounts.google.com/o/oauth2/v2/auth", redirect: true } },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with GitHub" }));
    expect(screen.queryByRole("button", { name: "Sign in with Google" })).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toContain("The answer has no GitHub sign-in address.");
  });

  it("says why GitHub sign-in was refused, naming GitHub, and takes the code and the provider out of the address", async () => {
    window.history.replaceState(null, "", "/app?via=github&error=NOT_INVITED&error_description=x");
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": offered(["google", "github"]) });
    render(<App />);
    const alert = (await screen.findByRole("alert")).textContent ?? "";
    expect(alert).toContain("This GitHub account's address is not on this site's list of people who may sign in.");
    expect(alert).toContain("GitHub must have verified it");
    expect(window.location.search).toBe("");
  });

  it("explains an address that is already an account through the other provider", async () => {
    window.history.replaceState(null, "", "/app?error=account_not_linked&via=github");
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": offered(["google", "github"]) });
    render(<App />);
    const alert = (await screen.findByRole("alert")).textContent ?? "";
    expect(alert).toContain("already has a ClearFEA account through another sign-in provider");
    expect(alert).toContain("verify the address with GitHub");
  });

  it("says plainly that no provider is set up when the server lists none", async () => {
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": offered([]) });
    render(<App />);
    expect(await screen.findByText(/no sign-in provider is set up\. Tell the site's administrator\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });
});

/** The dashboard's Overview (M13.2): nothing running, nothing waiting. */
function overview(paused = false, alerts: unknown[] = []) {
  return {
    status: 200,
    body: {
      machines: "local",
      paused,
      pausedAt: paused ? "2026-10-22T18:00:00.000Z" : null,
      host: null,
      hosts: [],
      load: null,
      lanes: [
        { lane: "quick", running: [], queued: [] },
        { lane: "standard", running: [], queued: [] },
        { lane: "light", running: [], queued: [] },
      ],
      alerts,
      activeUsersToday: 0,
    },
  };
}

/** The Settings tab's answer: the free storage and the monthly hours cap (M13.3). */
function settings(hoursCap: number) {
  return {
    status: 200,
    body: {
      settings: [
        {
          name: "storage_free_bytes",
          group: "storage",
          label: "Storage per user",
          description: "Stored files above this are charged once a day.",
          unit: "GiB",
          scale: 2 ** 30,
          min: 0,
          max: 1024 * 2 ** 30,
          value: 5 * 2 ** 30,
        },
        {
          name: "machine_hours_cap",
          group: "machines",
          label: "Monthly limit of machine hours",
          description: "Cloud machines only.",
          unit: "h",
          scale: 1,
          min: 0,
          max: 744,
          value: hoursCap,
        },
      ],
    },
  };
}

describe("admin page (M10.3)", () => {
  const admin = { status: 200, body: { user: { ...alice, admin: true } } };
  const view = (allowed: string[], largeOn = false, hoursCap = 60) => ({
    status: 200,
    body: {
      adminEmail: "alice@clearfea.test",
      allowed: allowed.map((email) => ({ email, addedAt: "2026-10-19T06:00:00.000Z" })),
      users: [
        {
          id: "a",
          name: "Alice (test user)",
          email: "alice@clearfea.test",
          createdAt: "2026-10-19T05:00:00.000Z",
          lastSignIn: null,
          machineSecondsThisMonth: 3900,
          jobsThisMonth: 7,
          failedJobsThisMonth: 2,
          allowed: true,
          role: "admin",
          signIn: ["password"],
        },
      ],
      machines: "cloud",
      cloudSizes: [
        { name: "medium", cores: 4, memoryBytes: 17179869184, enabled: true, default: true },
        { name: "large", cores: 8, memoryBytes: 34359738368, enabled: largeOn, default: false },
      ],
      solverMachines: {
        launcher: "ready",
        problem: null,
        hoursThisMonth: 2.25,
        hoursCap,
        starts: [
          { size: "medium", requestedAt: "2026-10-19T07:00:00.000Z", state: "running", problem: null },
          {
            size: "medium",
            requestedAt: "2026-10-19T06:00:00.000Z",
            state: "failed",
            problem: "AWS refused RunTask: AccessDeniedException: not authorized",
          },
        ],
      },
      solverHost: null,
    },
  });

  it("is offered to the admin only", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
    });
    render(<App />);
    expect(await userMenuItem("Sign out")).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Admin" })).toBeNull();
  });

  it("adds and removes an allowed address", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": view([]),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/storage": storage,
      "POST /api/admin/allowed": view(["colleague@gmail.com"]),
      "DELETE /api/admin/allowed/colleague%40gmail.com": view([]),
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Users" }));
    const page = await screen.findByRole("region", { name: "Admin" });
    expect(await within(page).findByText("Nobody else is invited yet.")).toBeTruthy();
    expect(within(page).getByText("1 h 05 min")).toBeTruthy();
    const users = within(page).getByRole("table", { name: "Users" });
    expect(within(users).getByText("7")).toBeTruthy();
    expect(within(users).getByText("2")).toBeTruthy();
    // The role is shown (M19.9, ADR-186).
    expect(within(users).getByRole("columnheader", { name: "Role" })).toBeTruthy();
    expect(within(users).getByText("Admin")).toBeTruthy();
    fireEvent.change(within(page).getByLabelText("Email address"), { target: { value: "colleague@gmail.com" } });
    // Adding demands a reason (ADR-186 item 5): Add waits for one.
    const add = within(page).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(within(page).getByLabelText("Reason"), { target: { value: "   " } });
    expect(add.disabled).toBe(true);
    fireEvent.change(within(page).getByLabelText("Reason"), { target: { value: " Joins the pilot. " } });
    fireEvent.click(add);
    expect(await within(page).findByText("colleague@gmail.com")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/allowed",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "colleague@gmail.com", reason: "Joins the pilot." }) }),
    );
    expect((within(page).getByLabelText("Reason") as HTMLInputElement).value).toBe("");
    // Removing asks first, with a reason of its own.
    fireEvent.click(within(page).getByRole("button", { name: "Remove colleague@gmail.com" }));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/admin/allowed/"), expect.anything());
    const yes = within(page).getByRole("button", { name: "Yes, remove" }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(page).getByLabelText("Reason for removing colleague@gmail.com"), { target: { value: "Pilot ended." } });
    fireEvent.click(yes);
    expect(await within(page).findByText("Nobody else is invited yet.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/allowed/colleague%40gmail.com",
      expect.objectContaining({ method: "DELETE", body: JSON.stringify({ reason: "Pilot ended." }) }),
    );
    fireEvent.click(within(page).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Admin" })).toBeNull();
  });

  const storage = {
    status: 200,
    body: { measuredAt: "2026-12-10T20:00:00.000Z", complete: true, users: [{ userId: "a", bytes: 2_500_000_000, files: 40 }] },
  };

  it("shows how each user signs in and their storage, and grants time with a reason (M19.13b)", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": view([]),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/storage": storage,
      "POST /api/admin/users/a/grant": view([]),
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Users" }));
    const page = await screen.findByRole("region", { name: "Admin" });
    const users = await within(page).findByRole("table", { name: "Users" });
    expect(within(users).getByRole("columnheader", { name: "Signed in with" })).toBeTruthy();
    expect(within(users).getByText("Password")).toBeTruthy();
    expect(await within(users).findByText("2.5 GB")).toBeTruthy();
    expect(within(page).getByTestId("storage-note").textContent).toBe(
      "Storage was measured from each user's files at 2026-12-10 20:00 UTC.",
    );
    fireEvent.click(within(users).getByRole("button", { name: "Grant time to Alice (test user)" }));
    const form = within(page).getByRole("form", { name: "Grant time to Alice (test user)" });
    const yes = within(form).getByRole("button", { name: "Yes, grant" }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    // Whole minutes from 1 to 60 000, and a reason: Yes waits for both. A comma is read as in every
    // other field (M24.38), where the browser's own number box made 1,5 into 15.
    const time = within(form).getByLabelText("Solver time to give (min)") as HTMLInputElement;
    expect(time.type).toBe("text");
    for (const typed of ["2.5", "1,5", "0", "60001", "ninety"]) {
      fireEvent.change(time, { target: { value: typed } });
      expect(within(page).getByRole("alert").textContent).toBe("Give whole minutes, from 1 to 60000 (1000 h).");
      expect(yes.disabled).toBe(true);
    }
    fireEvent.change(time, { target: { value: "1,250" } });
    expect(within(page).getByRole("alert").textContent).toBe(
      "1,250 can be read two ways. Type 1250 if the comma marks thousands, or 1.250 if it marks decimals.",
    );
    fireEvent.change(time, { target: { value: "1.000" } });
    fireEvent.blur(time);
    expect(time.value).toBe("1");
    fireEvent.change(time, { target: { value: "90" } });
    expect(within(page).queryByRole("alert")).toBeNull();
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Reason for the grant to Alice (test user)"), { target: { value: " Pilot. " } });
    expect(yes.disabled).toBe(false);
    // A second click before the answer writes no second grant.
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(await within(page).findByRole("status")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/users/a/grant")).toHaveLength(1);
    expect(within(page).getByRole("status").textContent).toBe(
      "Gave alice@clearfea.test 1 h 30 min of solver time. The event log keeps the reason.",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/a/grant",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ seconds: 5400, reason: "Pilot." }) }),
    );
    expect(within(page).queryByRole("form", { name: "Grant time to Alice (test user)" })).toBeNull();
  });

  it("offers no grant to the server's own accounts, and says when storage is a lower bound (M19.13b)", async () => {
    const withToken = view([]);
    const [first] = withToken.body.users;
    if (first === undefined) throw new Error("no user");
    withToken.body.users.push({
      ...first,
      id: "v",
      name: "Verification account",
      email: null as unknown as string,
      role: "user",
      allowed: false,
      signIn: ["token"],
    });
    serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": withToken,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/storage": { status: 200, body: { ...storage.body, complete: false, users: [] } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Users" }));
    const page = await screen.findByRole("region", { name: "Admin" });
    const users = await within(page).findByRole("table", { name: "Users" });
    expect(within(users).getByText("Server token")).toBeTruthy();
    expect(within(users).getByText("none (the server's own account)")).toBeTruthy();
    expect(within(users).getAllByRole("button", { name: /^Grant time to / }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Grant time to Alice (test user)",
    ]);
    await waitFor(() => expect(within(page).getByTestId("storage-note").textContent).toContain("some figures are lower than they are"));
    expect(within(users).getAllByText("0 B")).toHaveLength(2);
  });

  it("sets another user's account to be deleted with the address and a reason, and cancels one an admin asked for (M24.13)", async () => {
    const withPeople = (bobDeletion?: Record<string, unknown>) => {
      const body = view([]);
      const [first] = body.body.users;
      if (first === undefined) throw new Error("no user");
      const person = { ...first, role: "user", allowed: true, signIn: ["google"] };
      // The view's users carry no deletion; these do, as the API's AdminUser may.
      (body.body.users as Array<Record<string, unknown>>).push(
        { ...person, id: "b", name: "Bob", email: "bob@example.test", ...(bobDeletion && { deletion: bobDeletion }) },
        {
          ...person,
          id: "c",
          name: "Cleo",
          email: "cleo@example.test",
          deletion: { requestedAt: "2026-12-10T08:00:00.000Z", deleteAfter: "2027-01-09T08:00:00.000Z", requestedBy: "user", deletedAt: null },
        },
        {
          ...person,
          id: "d",
          name: "Deleted account",
          email: null as unknown as string,
          signIn: [],
          deletion: {
            requestedAt: "2026-10-01T08:00:00.000Z",
            deleteAfter: "2026-10-31T08:00:00.000Z",
            requestedBy: "admin",
            deletedAt: "2026-11-01T03:00:00.000Z",
          },
        },
      );
      return body;
    };
    const asked = { requestedAt: "2026-12-17T03:00:00.000Z", deleteAfter: "2027-01-16T03:00:00.000Z", requestedBy: "admin", deletedAt: null };
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": withPeople(),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/storage": storage,
      "POST /api/admin/users/b/deletion": withPeople(asked),
      "DELETE /api/admin/users/b/deletion": withPeople(),
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Users" }));
    const page = await screen.findByRole("region", { name: "Admin" });
    const users = await within(page).findByRole("table", { name: "Users" });
    // Offered for Bob alone: not for the admin's own account, one set to be deleted or one deleted.
    expect(within(users).getAllByRole("button", { name: /^Delete .*account$/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Delete Bob's account",
    ]);
    expect(within(users).getByText("To be deleted after 2027-01-09 08:00 UTC, asked for by the user")).toBeTruthy();
    expect(within(users).getByText("Deleted 2026-11-01 03:00 UTC")).toBeTruthy();
    // A deletion the user asked for is theirs alone to cancel.
    expect(within(users).queryByRole("button", { name: /^Cancel the deletion of / })).toBeNull();

    fireEvent.click(within(users).getByRole("button", { name: "Delete Bob's account" }));
    const form = within(page).getByRole("form", { name: "Delete Bob's account" });
    const yes = within(form).getByRole("button", { name: "Yes, delete in 30 days" }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText(/To confirm, type bob@example.test/), { target: { value: "bob@example" } });
    fireEvent.change(within(form).getByLabelText("Reason for deleting Bob's account"), { target: { value: " Asked by letter. " } });
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText(/To confirm, type/), { target: { value: " Bob@Example.test " } });
    expect(yes.disabled).toBe(false);
    // A second click before the answer asks nothing more.
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(await within(page).findByRole("status")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/users/b/deletion")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/b/deletion",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ confirm: "Bob@Example.test", reason: "Asked by letter." }) }),
    );
    expect(within(page).getByRole("status").textContent).toContain("Set the account of bob@example.test to be deleted in 30 days");
    expect(within(users).getByText("To be deleted after 2027-01-16 03:00 UTC, asked for by an admin")).toBeTruthy();
    expect(within(users).queryByRole("button", { name: "Delete Bob's account" })).toBeNull();

    // An admin may take back what an admin asked for, with a reason.
    fireEvent.click(within(users).getByRole("button", { name: "Cancel the deletion of Bob's account" }));
    const cancel = within(page).getByRole("form", { name: "Cancel the deletion of Bob's account" });
    const sure = within(cancel).getByRole("button", { name: "Yes, cancel the deletion" }) as HTMLButtonElement;
    expect(sure.disabled).toBe(true);
    fireEvent.change(within(cancel).getByLabelText("Reason for cancelling the deletion of Bob's account"), { target: { value: "Wrong account." } });
    fireEvent.click(sure);
    await waitFor(() => expect(within(page).getByRole("status").textContent).toBe("Cancelled the deletion of the account of bob@example.test. The account stays as it was."));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/b/deletion",
      expect.objectContaining({ method: "DELETE", body: JSON.stringify({ reason: "Wrong account." }) }),
    );
    expect(within(users).getByRole("button", { name: "Delete Bob's account" })).toBeTruthy();
  });

  it("switches the large machine size on, and keeps the default size on (M10.6)", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": view([]),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/settings": settings(60),
      "PUT /api/admin/machine-sizes/large": view([], true),
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    const sizes = await screen.findByRole("region", { name: "Machine sizes" });
    const medium = within(sizes).getByRole("checkbox", { name: "medium" }) as HTMLInputElement;
    const large = within(sizes).getByRole("checkbox", { name: "large" }) as HTMLInputElement;
    expect(medium.checked && medium.disabled).toBe(true);
    expect(within(sizes).getByText("8 vCPU, 32 GB")).toBeTruthy();
    expect(large.checked).toBe(false);
    // A reason is taken, not demanded (ADR-186 item 5); the one typed goes with the next change.
    const reason = within(await screen.findByRole("region", { name: "Reason for a change" })).getByLabelText("Reason (optional)") as HTMLInputElement;
    fireEvent.change(reason, { target: { value: "Bigger models this week." } });
    fireEvent.click(large);
    await waitFor(() => expect(large.checked).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/machine-sizes/large",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ enabled: true, reason: "Bigger models this week." }) }),
    );
    await waitFor(() => expect(reason.value).toBe(""));
  });

  it("shows the solver machines and sets the monthly hours limit under Settings (M10.7, M13.3)", async () => {
    let cap = 60;
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries": noGeometries,
      "GET /api/admin": () => view([], false, cap),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/settings": () => settings(cap),
      "PUT /api/admin/settings/machine_hours_cap": () => {
        cap = 0;
        return settings(cap);
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    const machines = await screen.findByRole("region", { name: "Solver machines" });
    expect(within(machines).getByText(/of 60 h used this month/)).toBeTruthy();
    expect(within(machines).getByText("2.3 h")).toBeTruthy();
    expect(within(machines).getByText("Running")).toBeTruthy();
    expect(within(machines).getByText("Did not start: AWS refused RunTask: AccessDeniedException: not authorized")).toBeTruthy();
    const cloud = await screen.findByRole("region", { name: "Cloud machines" });
    const field = within(cloud).getByLabelText("Monthly limit of machine hours") as HTMLInputElement;
    expect(field.value).toBe("60");
    fireEvent.change(field, { target: { value: "0" } });
    fireEvent.click(within(cloud).getByRole("button", { name: "Save Monthly limit of machine hours" }));
    expect(await within(machines).findByText(/of 0 h used this month/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/settings/machine_hours_cap",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ value: 0 }) }),
    );
  });

  it("shows a setting in its unit and saves it in stored units, or says why it was refused (M13.3)", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": admin,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/admin": view([]),
      "GET /api/admin/overview": overview(),
      "GET /api/admin/settings": settings(60),
      "PUT /api/admin/settings/storage_free_bytes": {
        status: 400,
        body: { error: 'Give "Storage per user" a value from 0 GiB to 1024 GiB. Nothing was changed.' },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    const storage = await screen.findByRole("region", { name: "Storage" });
    const field = within(storage).getByLabelText("Storage per user") as HTMLInputElement;
    expect(field.value).toBe("5");
    expect(within(storage).getByText("GiB")).toBeTruthy();
    fireEvent.change(field, { target: { value: "2000.5" } });
    fireEvent.click(within(storage).getByRole("button", { name: "Save Storage per user" }));
    expect((await within(storage).findByRole("alert")).textContent).toContain("from 0 GiB to 1024 GiB");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/settings/storage_free_bytes",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ value: 2000.5 * 2 ** 30 }) }),
    );
  });
});

describe("admin Month tab (M13.3, M18.4)", () => {
  it("shows the month's use beside hosting, per hour and per run", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": { status: 200, body: { user: { ...alice, admin: true } } },
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries": noGeometries,
      "GET /api/admin/overview": overview(),
      [`GET /api/admin/costs?month=${new Date().toISOString().slice(0, 7)}`]: {
        status: 200,
        body: {
          month: "2026-10",
          solverHostCents: 1700,
          platformCents: 500,
          totals: { jobs: 12, solveRuns: 4, machineSeconds: 7200, usedSeconds: 7100 },
          byUser: [
            {
              userId: "b",
              name: "Bob (test user)",
              email: "bob@clearfea.test",
              jobs: 12,
              solveRuns: 4,
              machineSeconds: 7200,
              usedSeconds: 7100,
            },
          ],
          byType: [{ type: "solve", jobs: 4, machineSeconds: 6000, usedSeconds: 5400 }],
        },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Month" }));
    const page = await screen.findByRole("region", { name: "Admin" });
    expect((await within(page).findByTestId("costs-fixed")).textContent).toBe("$22.00 a month");
    expect(within(page).getByText("$11.00")).toBeTruthy(); // per machine hour: $22 over 2 h
    expect(within(page).getByText("$5.50")).toBeTruthy(); // per run: $22 over 4 runs
    const byUser = within(page).getByRole("table", { name: "Month by user" });
    expect(within(byUser).getByText("bob@clearfea.test")).toBeTruthy();
    expect(within(byUser).getByText("100 %")).toBeTruthy();
    expect(within(page).getByRole("table", { name: "Month by job type" }).textContent).toContain("1 h 30 min");
  });
});

describe("admin page on the solver host (M12.4)", () => {
  const admin = { status: 200, body: { user: { ...alice, admin: true } } };
  const view = (online: boolean | null) => ({
    status: 200,
    body: {
      adminEmail: "alice@clearfea.test",
      allowed: [],
      users: [],
      machines: "vps",
      cloudSizes: [{ name: "medium", cores: 4, memoryBytes: 17179869184, enabled: true, default: true }],
      solverMachines: { launcher: "local", problem: null, hoursThisMonth: 0, hoursCap: 60, starts: [] },
      solverHost:
        online === null
          ? null
          : {
              host: "vps-1",
              online,
              lastSeenAt: "2026-10-22T16:00:30.000Z",
              firstSeenAt: "2026-10-22T08:00:00.000Z",
              secondsSinceCheckIn: online ? 12 : 600,
              managerVersion: "0.1.0",
              slots: null,
              imageTag: null,
            },
    },
  });

  for (const [online, text] of [
    [true, "vps-1 is online: last check-in 2026-10-22 16:00 UTC, up since 2026-10-22 08:00 UTC, manager 0.1.0."],
    [false, "vps-1 is offline: no check-in since 2026-10-22 16:00 UTC"],
    [null, "No solver host has checked in yet"],
  ] as const) {
    it(`shows the host ${online === null ? "never seen" : online ? "online" : "offline"} instead of the AWS machines`, async () => {
      serve({
        "GET /api/health": healthy,
        "GET /api/session": admin,
        "GET /api/jobs": { status: 200, body: { jobs: [] } },
        "GET /api/geometries?projectId=p1": noGeometries,
        "GET /api/admin": view(online),
        "GET /api/admin/overview": overview(),
        "GET /api/admin/settings": { status: 200, body: { settings: [] } },
      });
      render(<App />);
      fireEvent.click(await userMenuItem("Admin"));
      fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
      const card = await screen.findByRole("region", { name: "Solver host" });
      expect(card.textContent).toContain(text);
      expect(screen.queryByRole("region", { name: "Solver machines" })).toBeNull();
    });
  }
});

describe("admin dashboard (M13.2)", () => {
  const admin = { status: 200, body: { user: { ...alice, admin: true } } };
  const base = {
    "GET /api/health": healthy,
    "GET /api/session": admin,
    "GET /api/jobs": { status: 200, body: { jobs: [] } },
    "GET /api/geometries": noGeometries,
    "GET /api/admin": {
      status: 200,
      body: {
        adminEmail: "alice@clearfea.test",
        allowed: [],
        users: [
          {
            id: "b",
            name: "Bob (test user)",
            email: "bob@clearfea.test",
            createdAt: "2026-10-19T05:00:00.000Z",
            lastSignIn: null,
            machineSecondsThisMonth: 0,
            jobsThisMonth: 0,
            failedJobsThisMonth: 0,
            allowed: true,
            role: "user",
            signIn: ["google"],
          },
        ],
        machines: "vps",
        cloudSizes: [],
        solverMachines: { launcher: "ready", problem: null, hoursThisMonth: 0, hoursCap: 0, starts: [] },
        solverHost: null,
      },
    },
  };
  const adminJob = (status: string) => ({
    id: "11111111-2222-4333-8444-555555555555",
    type: "solve",
    lane: "standard",
    status,
    stage: status === "running" ? "solving" : null,
    ownerId: "b",
    ownerEmail: "bob@clearfea.test",
    targetId: "run-1",
    attempt: 1,
    machineSize: "medium",
    claimedBy: status === "queued" ? null : "vps-1-solve",
    stopRequested: null,
    createdAt: "2026-10-22T18:00:00.000Z",
    claimedAt: status === "queued" ? null : "2026-10-22T18:00:05.000Z",
    heartbeatAt: null,
    finishedAt: status === "failed" ? "2026-10-22T18:01:00.000Z" : null,
    failureCategory: status === "failed" ? "platform_fault" : null,
    failureCause: status === "failed" ? "cancelled_by_admin" : null,
    failureMessage: status === "failed" ? "The run was stopped by the ClearFEA administrator (cancelled_by_admin)." : null,
    peakMemoryBytes: null,
    billedSeconds: null,
    queuePosition: null,
    reclassified: null,
  });

  it("shows the alerts and lanes, and pauses the queue", async () => {
    const running = overview(false);
    running.body.lanes[1] = { lane: "standard", running: [adminJob("running")] as never[], queued: [] };
    running.body.activeUsersToday = 3;
    const fetchMock = serve({
      ...base,
      "GET /api/admin/overview": running,
      "PUT /api/admin/queue-paused": overview(true, [
        { kind: "queue_paused", level: "warning", message: "The queue is paused, so no job starts; 0 jobs wait." },
      ]),
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    const lane = await screen.findByRole("region", { name: "Standard lane" });
    expect(await within(lane).findByText("Running: solving")).toBeTruthy();
    expect(within(lane).getByText("bob@clearfea.test")).toBeTruthy();
    expect(within(lane).getByText("vps-1-solve")).toBeTruthy();
    // Active users today (M19.13b, SPEC 16.2 Overview).
    expect(within(screen.getByRole("region", { name: "People" })).getByTestId("active-today").textContent).toBe("3 active users today");
    const queue = screen.getByRole("region", { name: "Queue" });
    fireEvent.click(within(queue).getByRole("button", { name: "Pause the queue" }));
    expect(await within(queue).findByRole("button", { name: "Resume the queue" })).toBeTruthy();
    expect(within(queue).getByTestId("queue-state").textContent).toContain("Paused since 2026-10-22 18:00 UTC");
    const alerts = within(screen.getByRole("list", { name: "Alerts" })).getAllByRole("alert");
    expect(alerts.map((a) => a.textContent)).toEqual(["The queue is paused, so no job starts; 0 jobs wait."]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/queue-paused",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ paused: true }) }),
    );
  });

  it("lists jobs, shows one's tries and log, and cancels it after asking", async () => {
    const fetchMock = serve({
      ...base,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/jobs?limit=50": { status: 200, body: { jobs: [adminJob("running")] } },
      "GET /api/admin/stats/jobs?job=11111111-2222-4333-8444-555555555555": { status: 200, body: { tries: [] } },
      "GET /api/admin/jobs/11111111-2222-4333-8444-555555555555/log?after=0": {
        status: 200,
        body: { text: "CalculiX started\n", next: 1, more: false },
      },
      "POST /api/admin/jobs/11111111-2222-4333-8444-555555555555/cancel": {
        status: 200,
        body: { job: adminJob("failed") },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Jobs and runs" }));
    fireEvent.click(await screen.findByRole("button", { name: "Details of job 11111111-2222-4333-8444-555555555555" }));
    const details = await screen.findByRole("region", { name: "Job details" });
    expect((await within(details).findByRole("log", { name: "Job log" })).textContent).toBe("CalculiX started\n");
    expect(within(details).getByText("No worker has taken it yet.")).toBeTruthy();
    fireEvent.click(within(details).getByRole("button", { name: "Cancel job" }));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/cancel"), expect.anything());
    // Cancel demands a reason (M19.9, ADR-186 item 5).
    const yes = within(details).getByRole("button", { name: "Yes, cancel it" }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(details).getByLabelText("Reason"), { target: { value: "The user asked by mail." } });
    fireEvent.click(yes);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/jobs/11111111-2222-4333-8444-555555555555/cancel",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "The user asked by mail." }) }),
      ),
    );
    await waitFor(() => expect(within(details).getByTestId("job-status").textContent).toBe("Failed"));
    expect(within(details).getByText(/The user was told: The run was stopped by the ClearFEA administrator/)).toBeTruthy();
    expect(within(details).queryByRole("button", { name: "Cancel job" })).toBeNull();
  });

  it("reclassifies a failure of the user's setup after asking for a reason, once (M19.13a, ADR-189)", async () => {
    const failed = {
      ...adminJob("failed"),
      failureCategory: "user_fault",
      failureCause: "singular_matrix",
      failureMessage: "The model is not held: add a support.",
      billedSeconds: 42,
    };
    const reclassified = {
      ...failed,
      reclassified: {
        at: "2026-10-22T19:00:00.000Z",
        reason: "The solver host lost its disk during the solve.",
        seconds: 42,
        byId: "a",
        byEmail: "alice@clearfea.test",
      },
    };
    const fetchMock = serve({
      ...base,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/jobs?limit=50": { status: 200, body: { jobs: [failed] } },
      "GET /api/admin/stats/jobs?job=11111111-2222-4333-8444-555555555555": { status: 200, body: { tries: [] } },
      "GET /api/admin/jobs/11111111-2222-4333-8444-555555555555/log?after=0": {
        status: 200,
        body: { text: "", next: 0, more: false },
      },
      "POST /api/admin/jobs/11111111-2222-4333-8444-555555555555/reclassify": { status: 200, body: { job: reclassified } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Jobs and runs" }));
    const table = await screen.findByRole("table", { name: "Jobs" });
    expect(within(table).getByText("singular_matrix (the user's setup)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Details of job 11111111-2222-4333-8444-555555555555" }));
    const details = await screen.findByRole("region", { name: "Job details" });
    // A failed job has nothing to cancel or queue again.
    expect(within(details).queryByRole("button", { name: "Cancel job" })).toBeNull();
    expect(within(details).queryByRole("button", { name: "Queue again" })).toBeNull();
    fireEvent.click(within(details).getByRole("button", { name: "Reclassify as a fault in ClearFEA" }));
    expect(within(details).getByText(/The user reads your reason on the run/)).toBeTruthy();
    const yes = within(details).getByRole("button", { name: "Yes, reclassify it" }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    fireEvent.change(within(details).getByLabelText("Reason"), { target: { value: "  The solver host lost its disk during the solve. " } });
    fireEvent.click(yes);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/jobs/11111111-2222-4333-8444-555555555555/reclassify",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "The solver host lost its disk during the solve." }) }),
      ),
    );
    const note = await within(details).findByTestId("job-reclassified");
    expect(note.textContent).toBe(
      "Reclassified as a fault in ClearFEA at 2026-10-22 19:00 UTC by alice@clearfea.test; 42 s of solver time returned. Reason: The solver host lost its disk during the solve.",
    );
    expect(within(table).getByText("singular_matrix (ClearFEA, reclassified)")).toBeTruthy();
    // Once: the control is gone.
    expect(within(details).queryByRole("button", { name: "Reclassify as a fault in ClearFEA" })).toBeNull();
  });

  it("offers no reclassify for a fault in ClearFEA, a running job or an import (ADR-189)", async () => {
    const ids = ["11111111-2222-4333-8444-555555555551", "11111111-2222-4333-8444-555555555552", "11111111-2222-4333-8444-555555555553"];
    const jobs = [
      { ...adminJob("failed"), id: ids[0] },
      { ...adminJob("running"), id: ids[1] },
      { ...adminJob("failed"), id: ids[2], type: "import", failureCategory: "user_fault", failureCause: "step_invalid" },
    ];
    const routes: Record<string, unknown> = {
      ...base,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/jobs?limit=50": { status: 200, body: { jobs } },
    };
    for (const id of ids) {
      routes[`GET /api/admin/stats/jobs?job=${id}`] = { status: 200, body: { tries: [] } };
      routes[`GET /api/admin/jobs/${id}/log?after=0`] = { status: 200, body: { text: "", next: 0, more: false } };
    }
    serve(routes as never);
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Jobs and runs" }));
    await screen.findByRole("table", { name: "Jobs" });
    for (const id of ids) {
      fireEvent.click(screen.getByRole("button", { name: `Details of job ${id}` }));
      const details = await screen.findByRole("region", { name: "Job details" });
      expect(within(details).getByText(id)).toBeTruthy();
      expect(within(details).queryByRole("button", { name: "Reclassify as a fault in ClearFEA" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: `Details of job ${id}` }));
    }
  });

  it("filters the jobs by user and by days in UTC", async () => {
    const fetchMock = serve({
      ...base,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/jobs?limit=50": { status: 200, body: { jobs: [adminJob("running")] } },
      "GET /api/admin/jobs?user=b&limit=50": { status: 200, body: { jobs: [adminJob("running")] } },
      "GET /api/admin/jobs?user=b&since=2026-10-21T00%3A00%3A00.000Z&limit=50": { status: 200, body: { jobs: [] } },
      "GET /api/admin/jobs?user=b&since=2026-10-21T00%3A00%3A00.000Z&before=2026-10-23T00%3A00%3A00.000Z&limit=50": {
        status: 200,
        body: { jobs: [adminJob("running")] },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Jobs and runs" }));
    await screen.findByRole("table", { name: "Jobs" });
    const user = screen.getByLabelText("User");
    await within(user).findByRole("option", { name: "bob@clearfea.test" });
    fireEvent.change(user, { target: { value: "b" } });
    fireEvent.change(screen.getByLabelText("From (UTC)"), { target: { value: "2026-10-21" } });
    expect(await screen.findByText("No jobs match.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("To (UTC)"), { target: { value: "2026-10-22" } });
    expect(await screen.findByRole("table", { name: "Jobs" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/jobs?user=b&since=2026-10-21T00%3A00%3A00.000Z&before=2026-10-23T00%3A00%3A00.000Z&limit=50",
      expect.anything(),
    );
  });

  it("lists each solver host with its slot table, image tag and the time since its check-in (M23.1a)", async () => {
    const GB = 1e9;
    const host = (name: string, extra: Record<string, unknown>) => ({
      host: name,
      online: true,
      lastSeenAt: "2026-10-22T16:00:30.000Z",
      firstSeenAt: "2026-10-22T08:00:00.000Z",
      secondsSinceCheckIn: 12,
      managerVersion: "0.2.0",
      slots: null,
      imageTag: null,
      ...extra,
    });
    const slotted = host("vps-2", {
      slots: [
        { slotClass: "light", count: 1, cpus: 1, cpuSets: ["3"], memoryBytes: 2 * GB, threads: 1 },
        { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 9 * GB, threads: 2 },
        { slotClass: "quick", count: 1, cpus: 1, cpuSets: ["2"], memoryBytes: 3 * GB, threads: 1 },
      ],
      imageTag: "v0.23.0",
    });
    const older = host("vps-1", { online: false, secondsSinceCheckIn: 330, managerVersion: "0.1.0" });
    const answer = overview();
    serve({
      ...base,
      "GET /api/admin/overview": {
        ...answer,
        body: {
          ...answer.body,
          machines: "vps",
          host: slotted,
          hosts: [slotted, older],
          load: {
            host: "vps-2",
            at: "2026-10-22T16:00:30.000Z",
            cpu: 0.25,
            steal: null,
            load1: 1,
            load5: 0.5,
            load15: 0.25,
            memoryTotalBytes: 16 * GB,
            memoryAvailableBytes: 12 * GB,
            diskTotalBytes: 100 * GB,
            diskFreeBytes: 60 * GB,
            containers: 1,
          },
        },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    const card = await screen.findByRole("region", { name: "Solver hosts" });
    const first = within(card).getByRole("article", { name: "Host vps-2" });
    expect(within(first).getByTestId("solver-host-state").textContent).toBe(
      "vps-2 is online: last check-in 12 s ago (2026-10-22 16:00 UTC), up since 2026-10-22 08:00 UTC, manager 0.2.0.",
    );
    expect(within(first).getByTestId("solver-host-image").textContent).toBe("Worker image: v0.23.0.");
    const slots = within(first).getByRole("table", { name: "Slots of vps-2" });
    // Standard, Quick, Light, whatever order the host sent them in.
    expect(within(slots).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "ClassSlotsCPUs eachPinned toMemory eachThreads",
      "Standard120-19.0 GB2",
      "Quick1123.0 GB1",
      "Light1132.0 GB1",
    ]);
    expect(within(first).getByText("Quick slots stay idle for now: no job is sent to them yet.")).toBeTruthy();
    // The load is shown under the host it came from.
    expect(within(first).getByLabelText("Host load")).toBeTruthy();
    const second = within(card).getByRole("article", { name: "Host vps-1" });
    expect(within(second).getByTestId("solver-host-state").textContent).toContain("vps-1 is offline: last check-in 5 min 30 s ago");
    expect(within(second).getByTestId("solver-host-image").textContent).toBe("Worker image: not reported.");
    expect(within(second).getByTestId("solver-host-slots").textContent).toContain("No slot table reported");
    expect(within(second).queryByLabelText("Host load")).toBeNull();
  });

  it("reads the event log and filters it by kind", async () => {
    const event = (id: number, kind: string, message: string) => ({
      id,
      at: "2026-10-22T18:00:00.000Z",
      kind,
      level: kind === "host_offline" ? "error" : "info",
      userId: null,
      jobId: null,
      host: null,
      message,
      detail: null,
    });
    serve({
      ...base,
      "GET /api/admin/overview": overview(),
      "GET /api/admin/events?limit=100": {
        status: 200,
        body: {
          events: [
            event(2, "host_offline", "The solver host vps-1 has not checked in."),
            // A refused sign-in keeps a code word under the same name; only an admin action shows a reason.
            { ...event(3, "sign_in_refused", "A sign-in was refused."), detail: { method: "google", reason: "not_invited" } },
            event(1, "admin_action", "Resumed the queue."),
          ],
        },
      },
      "GET /api/admin/events?kind=admin_action&limit=100": {
        status: 200,
        // An admin action shows the reason stated with it (M19.9, ADR-186).
        body: { events: [{ ...event(1, "admin_action", "Resumed the queue."), detail: { action: "queue_resume", reason: "Host back." } }] },
      },
      "GET /api/admin/events?kind=admin_action&before=2026-10-22T00%3A00%3A00.000Z&limit=100": {
        status: 200,
        body: { events: [] },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Admin"));
    fireEvent.click(await screen.findByRole("tab", { name: "Events" }));
    const table = await screen.findByRole("table", { name: "Events" });
    expect(within(table).getByText("The solver host vps-1 has not checked in.")).toBeTruthy();
    expect(within(table).getByText("Host offline")).toBeTruthy();
    expect(within(table).getByText("A sign-in was refused.")).toBeTruthy();
    expect(within(table).queryByText(/Reason:/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "admin_action" } });
    await waitFor(() => expect(screen.queryByText("The solver host vps-1 has not checked in.")).toBeNull());
    expect(screen.getByText("Resumed the queue.")).toBeTruthy();
    expect(screen.getByText("Reason: Host back.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("To (UTC)"), { target: { value: "2026-10-21" } });
    await waitFor(() => expect(screen.queryByText("Resumed the queue.")).toBeNull());
    expect(screen.getByText("No events match.")).toBeTruthy();
  });
});

describe("layout shell", () => {
  it("shows the tree, viewer, settings panel and status bar", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
    });
    render(<App />);
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    expect(screen.getByRole("main", { name: "3D viewer" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toBeTruthy();
  });
});

// The Worker check is for developers only since M25.8 (ADR-348 item 12, ADR-357): it is drawn when
// the page's address carries ?developer, and for nobody else.
describe("worker check", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/p/p1?developer");
  });
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("is not drawn for a person using a site, and stays once the tab was opened with ?developer", async () => {
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/app/p/p1");
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": () => ({ status: 200, body: { jobs: [] } }),
      "GET /api/geometries?projectId=p1": noGeometries,
    });
    const first = render(<App />);
    expect(await screen.findByRole("heading", { name: "Geometry" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Worker check" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Queue a no-op job" })).toBeNull();
    first.unmount();
    // Asked for once, the tab keeps it while the app moves between its pages.
    window.history.replaceState(null, "", "/app/p/p1?developer");
    const second = render(<App />);
    expect(await screen.findByRole("button", { name: "Queue a no-op job" })).toBeTruthy();
    second.unmount();
    window.history.replaceState(null, "", "/app/p/p1");
    render(<App />);
    expect(await screen.findByRole("button", { name: "Queue a no-op job" })).toBeTruthy();
  });

  it("queues a no-op job and follows it to succeeded", async () => {
    let jobs: unknown[] = [];
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": () => ({ status: 200, body: { jobs } }),
      "GET /api/geometries?projectId=p1": noGeometries,
      "POST /api/jobs": () => {
        jobs = [job("queued")];
        return { status: 201, body: { job: job("queued") } };
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Queue a no-op job" }));
    expect(await screen.findByText("Queued")).toBeTruthy();
    // The worker finishes the job; the next poll shows it.
    jobs = [job("succeeded")];
    expect(await screen.findByText("Succeeded", {}, { timeout: 4000 })).toBeTruthy();
  });

  it("goes back to sign-in when the session has expired", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 401, body: { error: "Your sign-in has expired. Sign in again." } },
      "GET /api/geometries?projectId=p1": noGeometries,
    });
    render(<App />);
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Your sign-in has expired. Sign in again.");
  });
});

describe("status bar", () => {
  it("reports a healthy API", async () => {
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut });
    render(<App />);
    expect(await screen.findByText("API connected")).toBeTruthy();
  });

  it("shows the API's own fix when it is degraded", async () => {
    const problem = "The database has no tables yet. Run the migration and restart the API.";
    serve({
      "GET /api/health": { status: 503, body: { status: "degraded", database: problem, storage: "ok", commit: "development" } },
      "GET /api/session": signedOut,
    });
    render(<App />);
    expect(await screen.findByText("API running with problems")).toBeTruthy();
    expect(screen.getByText(problem)).toBeTruthy();
  });

  it("tells the user how to start the API when nothing answers", async () => {
    serve({ "GET /api/health": { status: 500 }, "GET /api/session": { status: 500 } });
    render(<App />);
    expect(await screen.findByText("API not reachable")).toBeTruthy();
    expect(screen.getAllByText(/pnpm --filter @clearfea\/api dev/).length).toBeGreaterThan(0);
  });

  it("treats a network error as unreachable", async () => {
    const down = new TypeError("Failed to fetch");
    serve({ "GET /api/health": down, "GET /api/session": down });
    render(<App />);
    expect(await screen.findByText("API not reachable")).toBeTruthy();
  });
});

const storageBody = {
  storage: {
    usedBytes: 6_442_450_944,
    trashBytes: 0,
    freeBytes: 5_368_709_120,
    retentionDays: 30,
    noticeDays: 3,
    parts: [
      { kind: "geometry", bytes: 2048, files: 3 },
      { kind: "mesh", bytes: 1_048_576, files: 2 },
      { kind: "results", bytes: 3_145_728, files: 5 },
      { kind: "rawOutput", bytes: 6_438_256_640, files: 2 },
      { kind: "report", bytes: 0, files: 0 },
    ],
    runs: [
      {
        id: "r1",
        simulationId: "s1",
        simulationName: "Static structural",
        startedAt: "2026-10-17T06:00:00.000Z",
        bytes: 6_438_256_640,
        pinned: false,
        keptUntil: "2026-11-16T06:00:05.000Z",
      },
    ],
  },
};

/** The Usage page's answer: a counted run, a mesh stopped by a fault, a cancelled run. */
const usageBody = {
  usage: {
    usedSeconds: 3,
    jobs: [
      {
        id: "j3",
        type: "solve",
        lane: "standard",
        status: "cancelled",
        queuedAt: "2026-10-17T07:00:00.000Z",
        finishedAt: "2026-10-17T07:00:01.000Z",
        measuredSeconds: 0,
        seconds: 0,
        notCounted: "cancelled_before_start",
        run: { id: "r2", simulationId: "s1", simulationName: "Static, \"fine\"" },
        mesh: null,
      },
      {
        id: "j2",
        type: "solve",
        lane: "quick",
        status: "succeeded",
        queuedAt: "2026-10-17T06:00:00.000Z",
        finishedAt: "2026-10-17T06:00:03.000Z",
        measuredSeconds: 3,
        seconds: 3,
        notCounted: null,
        run: { id: "r1", simulationId: "s1", simulationName: "Static structural" },
        mesh: null,
      },
      {
        id: "j1",
        type: "mesh",
        lane: "light",
        status: "failed",
        queuedAt: "2026-10-17T05:59:00.000Z",
        finishedAt: "2026-10-17T05:59:02.000Z",
        measuredSeconds: 2,
        seconds: 0,
        notCounted: "platform_fault",
        run: null,
        mesh: { id: "m1", geometryName: "bracket.step", elements: null, nodes: null },
      },
    ],
  },
};

describe("Usage page (M18.4)", () => {
  it("opens from the status bar with the time used and every run and mesh, downloads CSV, and closes", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: usageBody },
    });
    const saved: Blob[] = [];
    const createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return "blob:usage";
    };
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: () => {} });
    render(<App />);
    fireEvent.click(await userMenuItem("Usage"));
    expect((await screen.findByTestId("usage-used")).textContent).toBe("3 s");
    expect(screen.getByTestId("usage-note").textContent).toContain("ClearFEA itself never refuses work for the time it has used.");
    const table = within(screen.getByRole("table", { name: "Runs and meshes" }));
    const rows = table
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Oct 17, 2026, 7:00 AM", "Run of “Static, \"fine\"” (cancelled)", "Standard", "0 s", "cancelled before the solver started"],
      ["Oct 17, 2026, 6:00 AM", "Run of “Static structural” (done)", "Quick", "3 s", ""],
      ["Oct 17, 2026, 5:59 AM", "Mesh of bracket.step (failed)", "Light", "0 s", "a fault in ClearFEA stopped it"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(saved).toHaveLength(1);
    expect((await saved[0]?.text())?.split("\r\n")).toEqual([
      "queued_at,finished_at,type,lane,status,what,measured_seconds,counted_seconds,not_counted",
      '2026-10-17T07:00:00.000Z,2026-10-17T07:00:01.000Z,solve,standard,cancelled,"Static, ""fine""",0,0,cancelled_before_start',
      "2026-10-17T06:00:00.000Z,2026-10-17T06:00:03.000Z,solve,quick,succeeded,Static structural,3,3,",
      "2026-10-17T05:59:00.000Z,2026-10-17T05:59:02.000Z,mesh,light,failed,bracket.step,2,0,platform_fault",
      "",
    ]);
    // Storage (M8.6): what is kept by kind, and the runs holding raw output.
    expect((await screen.findByTestId("storage-used")).textContent).toBe("6 GiB");
    expect(screen.getByText(/removed 30 days after its run ends unless the run is pinned/)).toBeTruthy();
    const kinds = within(screen.getByRole("table", { name: "Storage by kind" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(kinds[0]).toEqual(["Geometry (STEP files, topology, display meshes)", "3", "2 KiB"]);
    expect(kinds[3]).toEqual(["Raw solver output (.frd, .dat)", "2", "6 GiB"]);
    const raw = within(screen.getByRole("table", { name: "Raw solver output" })).getAllByRole("row")[1];
    expect(raw?.textContent).toContain("Until Nov 16, 2026");
    // Over the limit (M23.5): what is refused and how to free space; and the run whose raw output
    // the sweep removes next (its date long past here, so within any notice), marked in the list.
    expect(screen.getByTestId("storage-over-limit").textContent).toBe(
      "Over the storage limit by 1 GiB: new uploads and runs are refused until you free space. Move projects you no longer need to the trash: what is in the trash does not count, and it is removed for good at the end of its time there.",
    );
    expect(screen.getByTestId("storage-raw-going").textContent).toBe(
      "The raw solver output (.frd, .dat) of 1 run is removed after Nov 16, 2026, unless you pin the run. Everything else of a run is kept.",
    );
    expect(raw?.textContent).toContain("removed soon");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Usage" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
  });

  it("says so when there is nothing yet, with no CSV to download", async () => {
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Usage"));
    expect(await screen.findByText("No runs or meshes yet.")).toBeTruthy();
    expect(screen.getByTestId("usage-used").textContent).toBe("0 s");
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
  });
});

describe("usage meter (M18.4, SPEC 17.15)", () => {
  const OPEN = {
    signIn: { providers: ["local"], challenge: null },
    access: "allowlist",
    quota: false,
    load: false,
    visitorExamples: true,
    publish: false,
    feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
    links: {},
    commits: { workbench: "development" },
  };
  const quota = { allowanceSeconds: 3600, usedSeconds: 2700, nextReturnAt: null };

  async function meter(routes: Routes) {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      ...routes,
    });
    render(<App />);
    const shown = await screen.findByTestId("usage-meter");
    return { shown, fetchMock };
  }

  it("shows the solver time used today, counted from the browser's midnight", async () => {
    const { shown, fetchMock } = await meter({
      "GET /api/usage": { status: 200, body: { usedTodaySeconds: 75, since: "2026-10-17T00:00:00.000Z", quota: null } },
      "GET /api/capabilities": { status: 200, body: OPEN },
    });
    expect(shown.textContent).toBe("Today 1:15");
    expect(shown.closest("button")?.getAttribute("title")).toBe("Solver time used today");
    const asked = fetchMock.mock.calls.map(([path]) => String(path)).find((path) => path.startsWith("/api/usage?since="));
    const since = new Date(decodeURIComponent(asked?.slice("/api/usage?since=".length) ?? ""));
    expect([since.getHours(), since.getMinutes(), since.getSeconds()]).toEqual([0, 0, 0]);
  });

  it("shows the time left of a quota when the capability is on", async () => {
    const { shown } = await meter({
      "GET /api/usage": { status: 200, body: { usedTodaySeconds: 75, since: "2026-10-17T00:00:00.000Z", quota } },
      "GET /api/capabilities": { status: 200, body: { ...OPEN, quota: true } },
    });
    await waitFor(() => expect(shown.textContent).toBe("15:00 left"));
    expect(shown.closest("button")?.getAttribute("title")).toBe("Solver time left: 15:00 of 1:00:00");
  });

  it("shows time used today when the capability is off, whatever the answer holds", async () => {
    const { shown } = await meter({
      "GET /api/usage": { status: 200, body: { usedTodaySeconds: 3725, since: "2026-10-17T00:00:00.000Z", quota } },
      "GET /api/capabilities": { status: 200, body: OPEN },
    });
    expect(shown.textContent).toBe("Today 1:02:05");
  });

  it("opens the Usage page", async () => {
    const { shown } = await meter({
      "GET /api/capabilities": { status: 200, body: OPEN },
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: usageBody },
    });
    fireEvent.click(shown);
    expect(await screen.findByRole("region", { name: "Usage" })).toBeTruthy();
  });

  // The load indicator beside the meter (SPEC 13.1, 17.15 `load`; M22.3, ADR-330): the rest of
  // its states and the line beside Run are in loadIndicator.test.tsx.
  it("has the load indicator beside it when the server offers one", async () => {
    const { shown, fetchMock } = await meter({
      "GET /api/capabilities": { status: 200, body: { ...OPEN, load: true } },
      "GET /api/load": { status: 200, body: { state: "full", waitSeconds: { standard: 600 } } },
    });
    const mark = await screen.findByTestId("load-indicator");
    expect(mark.nextElementSibling).toBe(shown.closest("button"));
    expect(mark.getAttribute("title")).toBe(
      "Queue full. The queue holds as many waiting jobs as it takes: a new job is refused until some of them have started. Wait to start: about 10 minutes for standard runs.",
    );
    expect(fetchMock.mock.calls.filter(([path]) => String(path) === "/api/load")).toHaveLength(1);
  });

  it("asks nothing of the load and draws no indicator with the open default", async () => {
    const { fetchMock } = await meter({ "GET /api/capabilities": { status: 200, body: OPEN } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path) === "/api/capabilities")).toBe(true));
    await new Promise((done) => setTimeout(done, 50));
    expect(fetchMock.mock.calls.some(([path]) => String(path) === "/api/load")).toBe(false);
    expect(screen.queryByTestId("load-indicator")).toBeNull();
  });
});

describe("profile page (M15.4)", () => {
  const profileBody = {
    id: "u1",
    login: "alice",
    name: "Alice",
    email: null,
    picture: null,
    defaultUnitSystem: "metric-mm",
    titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
    interfaceMode: "advanced",
    // Shown the first-run overlay already (M19.14a), so the start page opens as before.
    firstRunSeenAt: "2026-10-14T12:00:00.000Z",
    signIn: "password",
    createdAt: "2026-10-14T12:00:00.000Z",
  };
  const branding = { companyName: "", logo: null };

  it("saves the name, the unit system of new projects and the report names, and the status bar follows", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/profile": { status: 200, body: { profile: profileBody } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
      "PATCH /api/profile": {
        status: 200,
        body: {
          profile: {
            ...profileBody,
            name: "Alice Analyst",
            defaultUnitSystem: "us-in",
            titleBlock: { preparedBy: "A. Analyst", checkedBy: "", approvedBy: "" },
          },
        },
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Profile"));
    const page = within(await screen.findByRole("region", { name: "Profile" }));
    const name = await page.findByLabelText("Name");
    expect(page.getByRole("button", { name: "Save profile" })).toHaveProperty("disabled", true);
    fireEvent.change(name, { target: { value: "Alice Analyst" } });
    fireEvent.change(page.getByLabelText("Default unit system"), { target: { value: "us-in" } });
    fireEvent.change(page.getByLabelText("Prepared by"), { target: { value: "A. Analyst" } });
    fireEvent.click(page.getByRole("button", { name: "Save profile" }));
    expect((await page.findByRole("status")).textContent).toBe("Profile saved.");
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
      name: "Alice Analyst",
      defaultUnitSystem: "us-in",
      titleBlock: { preparedBy: "A. Analyst", checkedBy: "", approvedBy: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "User menu" }));
    expect(screen.getByRole("menu", { name: "User menu" }).textContent).toContain("Signed in as Alice Analyst");
    fireEvent.click(screen.getByRole("button", { name: "User menu" }));
    // The test sign-in keeps no list of browsers; usage and storage are on the page too.
    expect(page.getByText(/does not keep a list of browsers/)).toBeTruthy();
    expect(await page.findByTestId("usage-used")).toBeTruthy();
    // The archive of everything is a link the browser saves as it arrives (M24.4); the records alone stay a button.
    expect(page.getByRole("link", { name: "Download everything (ZIP)" }).getAttribute("href")).toBe("/api/profile/export/archive");
    expect(page.getByRole("button", { name: "Download the records only (JSON)" })).toBeTruthy();
  });

  it("saves the interface mode the user's simulations open in (M19.2d)", async () => {
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/profile": { status: 200, body: { profile: profileBody } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
      "PATCH /api/profile": { status: 200, body: { profile: { ...profileBody, interfaceMode: "simple" } } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Profile"));
    const page = within(await screen.findByRole("region", { name: "Profile" }));
    const modes = within(await page.findByRole("group", { name: "Interface mode" }));
    expect((modes.getByRole("radio", { name: "Advanced" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(modes.getByRole("radio", { name: "Simple" }));
    fireEvent.click(page.getByRole("button", { name: "Save profile" }));
    expect((await page.findByRole("status")).textContent).toBe("Profile saved.");
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ interfaceMode: "simple" });
    expect((modes.getByRole("radio", { name: "Simple" }) as HTMLInputElement).checked).toBe(true);
  });

  it("lists the Google sign-in browsers and signs the others out", async () => {
    const browsers = [
      { id: "s1", createdAt: "2026-10-26T08:00:00.000Z", lastActiveAt: "2026-10-27T08:00:00.000Z", expiresAt: "2026-11-02T08:00:00.000Z", browser: "Firefox", current: true },
      { id: "s2", createdAt: "2026-10-20T08:00:00.000Z", lastActiveAt: "2026-10-21T08:00:00.000Z", expiresAt: "2026-10-28T08:00:00.000Z", browser: "Chrome", current: false },
    ];
    let listed = browsers;
    serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/profile": { status: 200, body: { profile: { ...profileBody, signIn: "google", email: "alice@gmail.com" } } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": () => ({ status: 200, body: { listed: true, sessions: listed } }),
      "POST /api/profile/sessions/sign-out-others": () => {
        listed = browsers.slice(0, 1);
        return { status: 200, body: { ended: 1 } };
      },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Profile"));
    const page = within(await screen.findByRole("region", { name: "Profile" }));
    const table = await page.findByRole("table", { name: "Signed-in browsers" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("Firefox (this browser)");
    fireEvent.click(page.getByRole("button", { name: "Sign out the other browsers" }));
    expect(await page.findByText("Signed out 1 other browser.")).toBeTruthy();
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(2));
    expect(page.getByText("alice@gmail.com")).toBeTruthy();
  });

  it("sets the account to be deleted once the address is typed again, and cancels it (M24.4)", async () => {
    const deletion = { requestedAt: "2026-12-16T10:00:00.000Z", deleteAfter: "2027-01-15T10:00:00.000Z" };
    const google = { ...profileBody, signIn: "google", email: "alice@gmail.com" };
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/profile": { status: 200, body: { profile: google } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
      "POST /api/profile/deletion": { status: 200, body: { profile: { ...google, deletion } } },
      "DELETE /api/profile/deletion": { status: 200, body: { profile: google } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Profile"));
    const page = within(await screen.findByRole("region", { name: "Profile" }));
    const section = within(await page.findByRole("region", { name: "Delete your account" }));
    fireEvent.click(section.getByRole("button", { name: "Delete your account…" }));
    const confirm = section.getByLabelText(/To confirm, type alice@gmail.com, the address you sign in with/);
    const go = section.getByRole("button", { name: "Delete my account in 30 days" });
    expect(go).toHaveProperty("disabled", true);
    fireEvent.change(confirm, { target: { value: "alice@gmail" } });
    expect(go).toHaveProperty("disabled", true);
    // Keep my account closes the form and asks nothing.
    fireEvent.click(section.getByRole("button", { name: "Keep my account" }));
    expect(section.queryByRole("button", { name: "Delete my account in 30 days" })).toBeNull();
    fireEvent.click(section.getByRole("button", { name: "Delete your account…" }));
    fireEvent.change(section.getByLabelText(/To confirm, type/), { target: { value: " Alice@Gmail.com " } });
    fireEvent.click(section.getByRole("button", { name: "Delete my account in 30 days" }));
    expect(await section.findByText(/^Your account will be deleted after 2027-01-15 10:00 UTC$/)).toBeTruthy();
    const asked = fetchMock.mock.calls.find(([url, init]) => init?.method === "POST" && String(url).endsWith("/api/profile/deletion"));
    expect(JSON.parse(String(asked?.[1]?.body))).toEqual({ confirm: " Alice@Gmail.com " });
    expect(page.getByText(/^Your account is set to be deleted after 2027-01-15 10:00 UTC\./)).toBeTruthy();

    fireEvent.click(section.getByRole("button", { name: "Cancel the deletion" }));
    expect(await section.findByText("Deletion cancelled. Your account stays.")).toBeTruthy();
    expect(page.queryByText(/set to be deleted/)).toBeNull();
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "DELETE" && String(url).endsWith("/api/profile/deletion"))).toBe(true);
  });

  it("says when an admin asked for the account's deletion in the user's place, and lets the user cancel it (M24.13)", async () => {
    const deletion = { requestedAt: "2026-12-16T10:00:00.000Z", deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "admin" };
    const google = { ...profileBody, signIn: "google", email: "alice@gmail.com" };
    const fetchMock = serve({
      "GET /api/health": healthy,
      "GET /api/session": signedIn,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/profile": { status: 200, body: { profile: { ...google, deletion } } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
      "DELETE /api/profile/deletion": { status: 200, body: { profile: google } },
    });
    render(<App />);
    fireEvent.click(await userMenuItem("Profile"));
    const page = within(await screen.findByRole("region", { name: "Profile" }));
    expect(await page.findByText(/^The site's administrator set your account to be deleted after 2027-01-15 10:00 UTC\. Until then/)).toBeTruthy();
    const section = within(await page.findByRole("region", { name: "Delete your account" }));
    expect(section.getByText(/the site's administrator asked, in your place, on 2026-12-16 10:00 UTC/)).toBeTruthy();
    expect(section.queryByText(/you asked on/)).toBeNull();
    fireEvent.click(section.getByRole("button", { name: "Cancel the deletion" }));
    expect(await section.findByText("Deletion cancelled. Your account stays.")).toBeTruthy();
    expect(page.queryByText(/set your account to be deleted/)).toBeNull();
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "DELETE" && String(url).endsWith("/api/profile/deletion"))).toBe(true);
  });

  describe("the line under the title bar of an account set to be deleted (M24.14)", () => {
    const google = { ...profileBody, signIn: "google", email: "alice@gmail.com" };
    const profileRoutes = {
      "GET /api/health": healthy,
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
      "GET /api/geometries?projectId=p1": noGeometries,
      "GET /api/storage": { status: 200, body: storageBody },
      "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
      "GET /api/report-branding": { status: 200, body: { branding } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
    };
    const notice = () => screen.queryByRole("status", { name: "Account set to be deleted" });

    it("says an admin asked, under the workbench's title bar, and the user's cancel takes it away", async () => {
      const deletion = { requestedAt: "2026-12-16T10:00:00.000Z", deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "admin" };
      serve({
        ...profileRoutes,
        "GET /api/session": { status: 200, body: { user: { ...alice, deletion: { deleteAfter: deletion.deleteAfter, requestedBy: "admin" } } } },
        "GET /api/profile": { status: 200, body: { profile: { ...google, deletion } } },
        "DELETE /api/profile/deletion": { status: 200, body: { profile: google } },
      });
      render(<App />);
      const line = await screen.findByRole("status", { name: "Account set to be deleted" });
      expect(line.textContent).toBe(
        "The site's administrator set your account to be deleted after 2027-01-15 10:00 UTC. You can read your work but not change it. To keep your account, cancel the deletion on your Profile page.",
      );
      // Under the title bar, before the ribbon.
      expect(line.previousElementSibling?.matches("header.app-header")).toBe(true);
      fireEvent.click(within(line).getByRole("button", { name: "Profile page" }));
      const page = within(await screen.findByRole("region", { name: "Profile" }));
      const section = within(await page.findByRole("region", { name: "Delete your account" }));
      fireEvent.click(section.getByRole("button", { name: "Cancel the deletion" }));
      expect(await section.findByText("Deletion cancelled. Your account stays.")).toBeTruthy();
      expect(notice()).toBeNull();
    });

    it("is not there until the user asks on the Profile page, then says they asked", async () => {
      const deletion = { requestedAt: "2026-12-16T10:00:00.000Z", deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "user" };
      serve({
        ...profileRoutes,
        "GET /api/session": signedIn,
        "GET /api/profile": { status: 200, body: { profile: google } },
        "POST /api/profile/deletion": { status: 200, body: { profile: { ...google, deletion } } },
      });
      render(<App />);
      fireEvent.click(await userMenuItem("Profile"));
      const page = within(await screen.findByRole("region", { name: "Profile" }));
      expect(notice()).toBeNull();
      const section = within(await page.findByRole("region", { name: "Delete your account" }));
      fireEvent.click(section.getByRole("button", { name: "Delete your account…" }));
      fireEvent.change(section.getByLabelText(/To confirm, type/), { target: { value: "alice@gmail.com" } });
      fireEvent.click(section.getByRole("button", { name: "Delete my account in 30 days" }));
      expect(await section.findByText(/^Your account will be deleted after 2027-01-15 10:00 UTC$/)).toBeTruthy();
      expect(notice()?.textContent).toMatch(/^Your account is set to be deleted after 2027-01-15 10:00 UTC, as you asked\. You can read your work but not change it\./);
    });

    it("follows, when the Profile page opens, a deletion asked for or cancelled since the session was read", async () => {
      const deletion = { requestedAt: "2026-12-16T10:00:00.000Z", deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "admin" };
      // Asked for by an admin after sign-in: the session says nothing, the profile says it.
      serve({ ...profileRoutes, "GET /api/session": signedIn, "GET /api/profile": { status: 200, body: { profile: { ...google, deletion } } } });
      const first = render(<App />);
      fireEvent.click(await userMenuItem("Profile"));
      await screen.findByRole("region", { name: "Delete your account" });
      expect((await screen.findByRole("status", { name: "Account set to be deleted" })).textContent).toMatch(/^The site's administrator set your account/);
      first.unmount();

      // Cancelled in another browser: the session still says it, the profile does not.
      serve({
        ...profileRoutes,
        "GET /api/session": { status: 200, body: { user: { ...alice, deletion: { deleteAfter: deletion.deleteAfter, requestedBy: "admin" } } } },
        "GET /api/profile": { status: 200, body: { profile: google } },
      });
      render(<App />);
      expect(await screen.findByRole("status", { name: "Account set to be deleted" })).toBeTruthy();
      fireEvent.click(await userMenuItem("Profile"));
      await screen.findByRole("region", { name: "Delete your account" });
      await waitFor(() => expect(notice()).toBeNull());
    });
  });
});
