// SPDX-License-Identifier: AGPL-3.0-or-later
// The version of ClearFEA this page was built from (M22.41, ADR-427): the number of the release
// being made, as `apps/web/package.json` states it, which `worker/tests/test_package.py` holds to
// every other file that states the version (M22.26, ADR-408). The page and the API are built from
// one commit, so this is the version of the server that serves it too. The status bar's running
// line and the About box show it; the commits stay in the About box and the line's tooltip.

import { version } from "../package.json";

/** ClearFEA's version, such as "0.11.0". */
export const VERSION: string = version;
