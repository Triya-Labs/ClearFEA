// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared Vitest setup. Since M15.1 the workbench opens in more steps (the project's geometries
// and simulations, then the open simulation, its topology and its meshes), so a busy machine can
// take longer than Testing Library's default second to show the first rows; findBy* and waitFor
// wait up to five seconds. They still return as soon as the element appears.
import { configure } from "@testing-library/react";
import { afterEach } from "vitest";

configure({ asyncUtilTimeout: 5000 });

// A workbench taken away with changes that are not stored keeps them in the tab (M24.37), and the
// next test's would put them back. This runs after a file's own afterEach, which takes it away.
// So with the rows of the tree a test folded, which the browser remembers (M22.36).
afterEach(() => {
  if (typeof window === "undefined") return;
  window.sessionStorage.clear();
  window.localStorage.removeItem("clearfea.tree");
});
