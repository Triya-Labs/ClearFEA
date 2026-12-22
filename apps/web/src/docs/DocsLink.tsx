// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's link to the docs page (M24.29, ADR-391), for a person signed in and for a
// visitor: words, since a person who has no project yet looks for them before they know the icons.
// It opens a tab of its own, as every link to the documentation does.
import { BookOpen } from "lucide-react";
import { DOCS_PATH } from "./address";

export function DocsLink() {
  return (
    <a className="header-link" href={DOCS_PATH} target="_blank" rel="noreferrer" title="The documentation: every command and setting, with pictures, in a new tab">
      <BookOpen size={16} aria-hidden="true" />
      Docs
    </a>
  );
}
