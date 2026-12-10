# Session prompts for workbench work

These are prompts the maintainer pastes into Claude Code sessions for work on the workbench in this repository. One prompt is one session, one branch and one pull request.

This file was written on 2026-10-31 as nine prompts for a documentation reset built on `docs/SAAS-LAUNCH-REPORT.md`. That report is superseded and removed (ADR-163), and the prompts that depended on it went with it on 2026-12-09: the ones for its decision records, its plan, its deployment and operations documents and its other non-workbench documents. What is kept below is the workbench work, rewritten against `docs/SPEC.md` version 3.0.

A prompt here is not permission to build. `docs/PLAN.md` says what may be built now (SPEC 0.8). W1 and W2 can be run at any time. W3 to W5 are run only once `docs/PLAN.md` names their work in a milestone; until then they are kept so the wording is ready.

## Shared context block

Paste this block at the top of every prompt below, then the prompt's own text.

```text
Context for this session (read before doing anything):

- Repository: ClearFEA, the open-source workbench. Follow CLAUDE.md, including its start-of-session and end-of-session steps.
- Which document says what (SPEC 0.8): docs/SPEC.md (version 3.0) is intent and is not changed in passing; docs/ARCHITECTURE.md is what is built; docs/SPEC-STATUS.md maps one to the other; docs/DECISIONS.md records decisions, and a decision dated after the specification wins over it; docs/PLAN.md says what may be built now.
- Maintainer: Shubham. He decides product questions. A decision that is not in docs/DECISIONS.md is proposed in the pull request description, never assumed.
- Build only what the prompt names. If the prompt and the specification disagree, stop and say so in the pull request.
- This repository is the whole workbench, complete for one organisation running its own server. Nothing about any hosted service goes into a file, a commit message, a branch name or a pull request (CLAUDE.md, hard rules). Where a server adds a rule of its own, say "a server's own rule" and name the seam interface.
- Mark "as built" and "planned" explicitly and never describe a planned thing as existing. Confirm a status against the code, not against docs/PROGRESS.md.
- Git: one branch from main, imperative summary line, body says why, no sign-off line. Open a draft pull request with: what changed, how it was checked, whether a physics-critical module, the usage ledger or the extension seam was touched, and any decision you are proposing. Do not merge.
- Before finishing, run make test, re-read every document you changed from top to bottom and remove anything that contradicts another document.
```

## W1. A task of the plan

```text
Task: build task M<N>.<n> of docs/PLAN.md, and nothing else.

Do:
1. Read the task, its milestone's goal and exit test in docs/PLAN.md, the sections of docs/SPEC.md the task cites, and their rows in docs/SPEC-STATUS.md. If a row says the item is already built, stop and say so.
2. Build the task with its tests. A task that touches a physics-critical module comes with the relevant verification cases run locally and their result table in the pull request (CLAUDE.md, "Testing rules").
3. A task that changes the web app's screens comes with a screenshot of each changed state in the pull request.
4. Update the task's rows in docs/SPEC-STATUS.md, the parts of docs/ARCHITECTURE.md the task changed, and docs/PROGRESS.md (tick, dated log entry, handoff note).

Do not: start the next task; build a specification item the task does not name; weaken a tolerance or delete a failing test to get green.

Done when: make test is green, the checks the task names are green, and the pull request says what was touched.
```

## W2. Status map check: docs/SPEC-STATUS.md

```text
Task: check docs/SPEC-STATUS.md against the code for SPEC section <N> (or for all of sections 2 to 19), and correct it. This file exists so that no session rebuilds something that exists or builds something the plan does not name.

Do:
1. For each Phase 0 row of the section, find the evidence in the repository: apps/web/src, apps/api/src, apps/api/migrations, worker/clearfea_worker, packages/spec/schemas, verification/cases. Read code, not only documents.
2. Correct the Status (Built, Partly, Not built), the Evidence (a file, a migration number or a verification case) and the Note. "Partly" must say what is missing. Keep the October feature number and the Plan column.
3. Add any new place where the code contradicts what the specification calls "as built" to the table at the end of the file, and list it in the pull request for the maintainer to decide.

Do not: change code; change docs/SPEC.md; guess a status. If the evidence is ambiguous, say so in the Note column.

Done when: every row of the section has evidence a reader can open, and the pull request lists every status that changed and why.
```

## W3. Architecture as built: docs/ARCHITECTURE.md

```text
Task: bring docs/ARCHITECTURE.md into line with the code for the sections that milestone M<N> changed. The file describes what is built; it does not describe plans.

Do:
1. Read the file in full, then the milestone's merged pull requests and the code they changed.
2. Correct each section the milestone changed (data model, jobs, the compute manager's settings, the extension seam, security and privacy). Name files, tables, settings and routes as they are in the code.
3. Where the specification asks for more than is built, say so in one line with the task of docs/PLAN.md that delivers it, and nothing more.
4. Check that the user guide, the admin guide and the self-hosting guide do not contradict the corrected sections; list what you find in the pull request rather than rewriting those guides.

Do not: change code or workflows; describe a planned thing as existing.

Done when: no paragraph of the changed sections contradicts the code, docs/SPEC-STATUS.md or docs/DECISIONS.md.
```

## W4. Repository files (SPEC 18.5 item 6)

Task M24.7 of `docs/PLAN.md` once ADR-172 is merged (proposed 2026-12-10); it may run early. These files live under `.github/` and at the repository root, which are sensitive paths: the task names them, and the maintainer gives the security address.

```text
Task: add the repository files of SPEC 18.5 item 6.

Do:
1. SECURITY.md at the repository root: a short vulnerability disclosure policy. How to report privately (the repository's private vulnerability reporting and the security address the maintainer gives you), what to include, when to expect an acknowledgement, what is in scope (this repository's code) and what is not (denial of service, social engineering), and a safe-harbour sentence for good-faith research. Link it from README.md in one line.
2. .github/CODEOWNERS: the maintainer for everything, with the sensitive paths of CLAUDE.md listed explicitly.
3. .github/PULL_REQUEST_TEMPLATE.md, under 20 lines: what changed; how it was tested; physics-critical module, usage ledger or extension seam touched (yes or no, which); migration (yes or no, number); decision record (number or none); screenshots for changes to screens; the contributor agreement line of CONTRIBUTING.md. It is a layout, not instructions.
4. A labeler for the sensitive paths, and an explicit minimal permissions block in every workflow. Change nothing else in a workflow.
5. Issue templates for a bug report and a feature request (short, with a field for the run id and the solver version), CODE_OF_CONDUCT.md (Contributor Covenant 2.1, with the contact address the maintainer gives you) and CITATION.cff (project name, AGPL licence, repository URL, a version placeholder).

Do not: invent an address; claim a response time the maintainer has not given; add badges.

Done when: the templates render on GitHub, CODEOWNERS matches CLAUDE.md's list of sensitive paths, and the fast tier is green with the new permissions blocks.
```

## W5. Changelog: CHANGELOG.md

Task M24.11 of `docs/PLAN.md` once ADR-172 is merged (proposed 2026-12-10). SPEC 20.5 asks for a changelog entry written for users with every release; the first one belongs with the launch gate's release tag (M24.6).

```text
Task: start CHANGELOG.md in the "Keep a Changelog" format, with an Unreleased section and one entry per release tag that exists on main.

Do:
1. For each existing release tag, write a few lines for users, taken from docs/PROGRESS.md's log between that tag and the one before: what a user can now do, what changed in behaviour, what was fixed. No file names, no task numbers.
2. Under Unreleased, list what has merged since the last tag in the same voice.
3. Add one line to CLAUDE.md's "End of every session" list: a change a user would notice gets a line under Unreleased.

Do not: list internal refactoring; describe a planned thing as released.

Done when: every tag on main has an entry and README.md links the file in its documentation table.
```
