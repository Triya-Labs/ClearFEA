// SPDX-License-Identifier: AGPL-3.0-or-later
// The software ClearFEA runs on and ships, with its licence and where its source is (SPEC 18.6,
// M24.5, ADR-370): what the About box lists. Three places: the solver host's image
// (`worker/Dockerfile`), the browser (the web app's dependencies) and the API server (the API's).
// `apps/web/test/about.test.tsx` holds every version written here to the file that pins it
// (`worker/uv.lock`, the packages' `package.json`, `worker/ccx/build.sh`) and fails on a runtime
// dependency of those files that is not listed, so a version bump or a new dependency changes this
// file in the same pull request.

import { REPOSITORY_URL } from "../landing/content";

/** Where a piece of software runs. */
export type LicencePlace = "solver" | "browser" | "server";

export interface LicenceEntry {
  name: string;
  /** As pinned; a system package of the image's Ubuntu release says so. */
  version: string;
  licence: string;
  /** Where its source is, an https address. */
  source: string;
  place: LicencePlace;
  /** One sentence where the row needs it. */
  note?: string;
  /** The name in `worker/uv.lock` whose version this row states. */
  python?: string;
  /** The name in a `package.json`'s dependencies whose version this row states. */
  npm?: string;
}

/** The headings of the three places, in the order the About box shows them. */
export const LICENCE_PLACES: readonly { place: LicencePlace; title: string; note: string }[] = [
  {
    place: "solver",
    title: "On the solver host",
    note: "The worker image that imports, prepares, meshes, solves and writes reports. Its base is Ubuntu 24.04, whose packages each carry their licence in /usr/share/doc in the image.",
  },
  { place: "browser", title: "In the browser", note: "The web app and what it bundles." },
  { place: "server", title: "On the API server", note: "The API and what it bundles." },
];

/** What the version column says for a package of the image's Ubuntu release. */
const UBUNTU = "Ubuntu 24.04";

const pypi = (name: string, version: string) => `https://pypi.org/project/${name}/${version}/`;

export const LICENCES: readonly LicenceEntry[] = [
  // The solver and its libraries (worker/ccx/build.sh).
  {
    name: "CalculiX CrunchiX",
    version: "2.21",
    licence: "GPL-2.0-only",
    source: "https://launchpad.net/ubuntu/+source/calculix-ccx/2.21-1",
    place: "solver",
    note: "Built from Ubuntu's source package with PaStiX added, by worker/ccx/build.sh of this repository.",
  },
  {
    name: "PaStiX4CalculiX",
    version: "commit d6b493b",
    licence: "CeCILL-2.0",
    source: "https://github.com/Dhondtguido/PaStiX4CalculiX",
    place: "solver",
    note: "With this repository's patch, worker/ccx/pastix4calculix.patch.",
  },
  { name: "PaRSEC", version: "commit b580d20", licence: "BSD-3-Clause-Open-MPI", source: "https://bitbucket.org/mfaverge/parsec", place: "solver" },
  { name: "SPOOLES", version: UBUNTU, licence: "Public domain", source: "https://launchpad.net/ubuntu/+source/spooles", place: "solver" },
  { name: "ARPACK-NG", version: UBUNTU, licence: "BSD-3-Clause", source: "https://github.com/opencollab/arpack-ng", place: "solver" },
  { name: "SCOTCH", version: UBUNTU, licence: "CeCILL-C", source: "https://gitlab.inria.fr/scotch/scotch", place: "solver" },
  { name: "OpenBLAS", version: UBUNTU, licence: "BSD-3-Clause", source: "https://github.com/OpenMathLib/OpenBLAS", place: "solver" },
  { name: "LAPACK and LAPACKE", version: UBUNTU, licence: "BSD-3-Clause", source: "https://github.com/Reference-LAPACK/lapack", place: "solver" },
  { name: "hwloc", version: UBUNTU, licence: "BSD-3-Clause", source: "https://github.com/open-mpi/hwloc", place: "solver" },
  {
    name: "GCC runtime libraries (libgfortran, libgomp)",
    version: UBUNTU,
    licence: "GPL-3.0-or-later with the GCC Runtime Library Exception 3.1",
    source: "https://gcc.gnu.org/git.html",
    place: "solver",
  },
  {
    name: "NVIDIA CUDA runtime and cuBLAS",
    version: UBUNTU,
    licence: "NVIDIA CUDA Toolkit End User License Agreement",
    source: "https://docs.nvidia.com/cuda/eula/",
    place: "solver",
    note: "Not free software, and its source is not published. PaStiX4CalculiX links it even without a GPU; no GPU is used.",
  },
  // The meshing and geometry software (worker/pyproject.toml, uv.lock).
  {
    name: "Gmsh",
    version: "4.15.2",
    licence: "GPL-2.0-or-later, with Gmsh's linking exceptions",
    source: "https://gmsh.info/#Download",
    place: "solver",
    python: "gmsh",
    note: "Its build carries OpenCASCADE 7.8.1, MMG and other libraries, each under its own licence, listed with its source.",
  },
  {
    name: "Open CASCADE Technology",
    version: "8.0.1",
    licence: "LGPL-2.1-only with the Open CASCADE Exception 1.0",
    source: "https://github.com/Open-Cascade-SAS/OCCT",
    place: "solver",
    note: "The meshing engine's geometry kernel, carried by the OCP bindings below.",
  },
  {
    name: "OCP (cadquery-ocp-novtk)",
    version: "8.0.1.1.0",
    licence: "Apache-2.0",
    source: "https://github.com/CadQuery/OCP",
    place: "solver",
    python: "cadquery-ocp-novtk",
  },
  {
    name: "cadquery-ocp-proxy",
    version: "8.0.1.1.0",
    licence: "Apache-2.0",
    source: pypi("cadquery-ocp-proxy", "8.0.1.1.0"),
    place: "solver",
    python: "cadquery-ocp-proxy",
  },
  {
    name: "MMG",
    version: "as built into mmgpy 0.18.0",
    licence: "LGPL-3.0-or-later",
    source: "https://github.com/MmgTools/mmg",
    place: "solver",
  },
  { name: "mmgpy", version: "0.18.0", licence: "MIT", source: pypi("mmgpy", "0.18.0"), place: "solver", python: "mmgpy" },
  {
    name: "The mesh0 meshing engine",
    version: "commit f8023aa",
    licence: "AGPL-3.0-or-later",
    source: `${REPOSITORY_URL}/tree/main/worker/mesh0_mesher`,
    place: "solver",
    note: "Part of this repository, with its licence header added.",
  },
  // The Python packages the image runs (uv.lock, without the development group).
  { name: "Python", version: "3.12", licence: "PSF-2.0", source: "https://www.python.org/downloads/source/", place: "solver" },
  {
    name: "NumPy",
    version: "2.5.5",
    licence: "BSD-3-Clause, with parts under 0BSD, MIT, Zlib and CC0-1.0",
    source: "https://github.com/numpy/numpy",
    place: "solver",
    python: "numpy",
  },
  { name: "SciPy", version: "1.18.1", licence: "BSD-3-Clause", source: "https://github.com/scipy/scipy", place: "solver", python: "scipy" },
  { name: "Pydantic", version: "2.14.1", licence: "MIT", source: "https://github.com/pydantic/pydantic", place: "solver", python: "pydantic" },
  { name: "pydantic-core", version: "2.50.1", licence: "MIT", source: "https://github.com/pydantic/pydantic", place: "solver", python: "pydantic-core" },
  {
    name: "typing-inspection",
    version: "0.4.4",
    licence: "MIT",
    source: "https://github.com/pydantic/typing-inspection",
    place: "solver",
    python: "typing-inspection",
  },
  {
    name: "annotated-types",
    version: "0.8.0",
    licence: "MIT",
    source: "https://github.com/annotated-types/annotated-types",
    place: "solver",
    python: "annotated-types",
  },
  {
    name: "typing-extensions",
    version: "4.16.0",
    licence: "PSF-2.0",
    source: "https://github.com/python/typing_extensions",
    place: "solver",
    python: "typing-extensions",
  },
  {
    name: "python-docx",
    version: "1.2.0",
    licence: "MIT",
    source: "https://github.com/python-openxml/python-docx",
    place: "solver",
    python: "python-docx",
  },
  { name: "lxml", version: "6.1.3", licence: "BSD-3-Clause", source: "https://github.com/lxml/lxml", place: "solver", python: "lxml" },
  { name: "Rich", version: "15.0.0", licence: "MIT", source: "https://github.com/Textualize/rich", place: "solver", python: "rich" },
  { name: "Pygments", version: "2.21.0", licence: "BSD-2-Clause", source: "https://github.com/pygments/pygments", place: "solver", python: "pygments" },
  {
    name: "markdown-it-py",
    version: "4.3.0",
    licence: "MIT",
    source: "https://github.com/executablebooks/markdown-it-py",
    place: "solver",
    python: "markdown-it-py",
  },
  { name: "mdurl", version: "0.1.2", licence: "MIT", source: "https://github.com/executablebooks/mdurl", place: "solver", python: "mdurl" },
  { name: "patchelf", version: "0.19.3.0", licence: "GPL-3.0-or-later", source: "https://github.com/NixOS/patchelf", place: "solver", python: "patchelf" },
  // The report's conversion to PDF (M7.4) and its fonts.
  {
    name: "LibreOffice Writer",
    version: UBUNTU,
    licence: "MPL-2.0",
    source: "https://www.libreoffice.org/about-us/source-code/",
    place: "solver",
    note: "Turns the Word report into its PDF.",
  },
  { name: "Liberation fonts", version: UBUNTU, licence: "OFL-1.1", source: "https://github.com/liberationfonts/liberation-fonts", place: "solver" },
  { name: "DejaVu fonts", version: UBUNTU, licence: "Bitstream Vera Fonts licence", source: "https://github.com/dejavu-fonts/dejavu-fonts", place: "solver" },
  // The browser (apps/web/package.json, packages/spec/package.json).
  { name: "React and React DOM", version: "19.3.0", licence: "MIT", source: "https://github.com/facebook/react", place: "browser", npm: "react" },
  { name: "three.js", version: "0.186.1", licence: "MIT", source: "https://github.com/mrdoob/three.js", place: "browser", npm: "three" },
  { name: "Lucide icons (lucide-react)", version: "0.576.0", licence: "ISC", source: "https://github.com/lucide-icons/lucide", place: "browser", npm: "lucide-react" },
  {
    name: "occt-import-js",
    version: "0.0.23",
    licence: "LGPL-2.1",
    source: "https://github.com/kovacsv/occt-import-js",
    place: "browser",
    npm: "occt-import-js",
    note: "Open CASCADE Technology compiled to WebAssembly, which reads a STEP file's size in the browser before it is uploaded.",
  },
  {
    name: "@cfworker/json-schema",
    version: "4.1.1",
    licence: "MIT",
    source: "https://github.com/cfworker/cfworker",
    place: "browser",
    npm: "@cfworker/json-schema",
    note: "Also on the API server.",
  },
  // The API server (apps/api/package.json).
  { name: "Hono", version: "4.13.13", licence: "MIT", source: "https://github.com/honojs/hono", place: "server", npm: "hono" },
  { name: "Better Auth", version: "1.7.10", licence: "MIT", source: "https://github.com/better-auth/better-auth", place: "server", npm: "better-auth" },
  { name: "fflate", version: "0.8.3", licence: "MIT", source: "https://github.com/101arrowz/fflate", place: "server", npm: "fflate" },
];

/** This repository's own licence, as the About box states it. */
export const OWN_LICENCE = "GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later)";
