// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared Vitest setup. Since M15.1 the workbench opens in more steps (the project's geometries
// and simulations, then the open simulation, its topology and its meshes), so a busy machine can
// take longer than Testing Library's default second to show the first rows; findBy* and waitFor
// wait up to five seconds. They still return as soon as the element appears.
import { configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 5000 });
