// SPDX-License-Identifier: AGPL-3.0-or-later
// The About box (SPEC 18.6, 13.1; M24.5, ADR-370), opened from the Help menu: ClearFEA's own
// licence, the version and the commit that are running (M22.41, ADR-427), the solver's and mesher's versions as the project's runs
// recorded them (the status bar's until M25.8, ADR-348 item 12), and every piece of software it
// runs on or ships with its licence and where its source is (`licences.ts`). It sends nothing:
// the commit is the capabilities' that the footer reads, and the versions are the runs' own.

import type { Capabilities } from "@clearfea/spec";
import { Info } from "lucide-react";
import { useEffect, useState } from "react";
import { capabilities } from "../api/capabilities";
import { REPOSITORY_URL } from "../landing/content";
import { Button, Dialog, Group, ReadRow, ValueTable } from "../ui";
import { LICENCE_PLACES, LICENCES, OWN_LICENCE } from "./licences";
import { VERSION } from "../version";
import { commitText, isHash } from "./StatusBar";
import "./about.css";

/** This repository's licence file, which the About box links. */
export const LICENSE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`;

/** What the About box says of the engines when no run of the project has recorded them. */
export const NO_ENGINES = "No run of this project has recorded them yet. Each run records the versions it was solved and meshed with in its record.";

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** The version, and the running commit linked to its source where it is a commit of this repository. */
function Running({ commits }: { commits: Capabilities["commits"] | null }) {
  if (commits === null) return <>{`ClearFEA ${VERSION}. The commit is not known: this site did not answer.`}</>;
  const { workbench, server } = commits;
  return (
    <>
      {`ClearFEA ${VERSION}, `}
      {isHash(workbench) ? <Link href={`${REPOSITORY_URL}/tree/${workbench}`}>{`commit ${commitText(workbench)}`}</Link> : `from a working copy (${workbench})`}
      {server !== undefined && server.trim() !== "" && `, and this site's own code ${commitText(server.trim())}`}
    </>
  );
}

export function About({ engines, onClose }: { engines: string | null; onClose: () => void }) {
  const [commits, setCommits] = useState<Capabilities["commits"] | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void capabilities().then((result) => {
      if (current) setCommits(result.kind === "ok" ? result.value.commits : null);
    });
    return () => {
      current = false;
    };
  }, []);

  return (
    <Dialog
      title="About ClearFEA"
      icon={<Info size={18} />}
      size="wide"
      note="A finite element workbench on CalculiX and Gmsh. It is free software, and the software it runs on is listed below with its licence and where its source is."
      onClose={onClose}
      foot={
        <Button kind="main" data-autofocus onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="about-rows">
        <ReadRow name="Licence">
          <Link href={LICENSE_URL}>{OWN_LICENCE}</Link>
        </ReadRow>
        <ReadRow name="Running">{commits === undefined ? "Reading…" : <Running commits={commits} />}</ReadRow>
        <ReadRow name="Source">
          <Link href={REPOSITORY_URL}>{REPOSITORY_URL.replace("https://", "")}</Link>
        </ReadRow>
        <ReadRow name="Solver and mesher" muted={engines === null}>
          {engines ?? NO_ENGINES}
        </ReadRow>
      </div>
      {LICENCE_PLACES.map(({ place, title, note }) => {
        const rows = LICENCES.filter((entry) => entry.place === place);
        return (
          <Group key={place} title={title} count={rows.length} hint={note}>
            <ValueTable
              caption={`Software ${title.toLowerCase()}, with its licence and its source`}
              captionHidden
              corner="Software"
              columns={[
                { name: "Version", text: true, wrap: true },
                { name: "Licence", text: true, wrap: true },
                { name: "Source", text: true },
              ]}
              rows={rows.map((entry) => ({
                name: entry.name,
                head: (
                  <span className="about-name">
                    {entry.name}
                    {entry.note !== undefined && <span className="about-note">{entry.note}</span>}
                  </span>
                ),
                values: [entry.version, entry.licence, <Link key="source" href={entry.source}>{new URL(entry.source).host}</Link>],
              }))}
            />
          </Group>
        );
      })}
    </Dialog>
  );
}
