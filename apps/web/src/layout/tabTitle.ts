// SPDX-License-Identifier: AGPL-3.0-or-later
// What the browser's tab says (M22.25): the open project, example or verification case, first, since
// a narrow tab cuts the end off; the Usage, Profile or Admin page while one lies over it; and the
// title of index.html while nothing is open or its name is not read yet.

import { useEffect } from "react";

/** The page itself, or the Usage, Profile or Admin page over it, whichever is mounted first. */
type Layer = "page" | "sheet";

const names: Record<Layer, string | null> = { page: null, sheet: null };
/** The title of index.html, read before the first name takes its place. */
let own: string | null = null;

function show(): void {
  own ??= document.title;
  const name = names.sheet ?? names.page;
  document.title = name === null ? own : `${name} - ClearFEA`;
}

/** Names the browser's tab while the component is mounted; null while there is no name to give. */
export function useTabTitle(name: string | null, layer: Layer = "page"): void {
  useEffect(() => {
    names[layer] = name;
    show();
    return () => {
      names[layer] = null;
      show();
    };
  }, [name, layer]);
}
