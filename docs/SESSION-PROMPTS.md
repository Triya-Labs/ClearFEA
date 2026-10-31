# Session prompts for the documentation reset (week 1 of the launch plan)

These are the prompts the maintainer pastes into Claude Code sessions to rewrite the planning documents for the public alpha. One prompt is one session, one branch and one pull request. Run them in the order given; P1 and P2 can run side by side, everything after P2 waits for P2 (it cites the new ADR numbers), and P6, P7, P8 and P9 can run side by side once P5 is merged.

Before the first session: merge the branch `claude/clearfea-saas-strategy-uvoxpl` into `main` (it carries `docs/SAAS-LAUNCH-REPORT.md`, `docs/SPEC.md` and this file), or start every session from that branch.

## Shared context block

Paste this block at the top of every prompt below, then the prompt's own text.

```text
Context for this session (read before doing anything):

- Repository: shubhs650/ClearFEA. Follow CLAUDE.md. Read docs/PROGRESS.md ("Now", "Maintainer to-do", "After the plan", the last handoff note), then docs/SAAS-LAUNCH-REPORT.md in full. docs/SPEC.md is the product specification; it describes intent, not what exists.
- Maintainer: Shubham (shubhs650). He decides product questions; a decision not yet in docs/DECISIONS.md is proposed in the pull request description, never assumed.
- Launch target: public alpha on 1 January 2027, CalculiX only, with real wallet top-ups and a free tier. code_aster is not in the launch (post-launch spike, February 2027). Nine weekly milestones M18 to M26 run from 2 November to 31 December 2026 (dates and exit tests in the report's "nine-week plan").
- Decisions taken in the report (record as ADRs in P2, cite them afterwards): alpha scope and cut lines; no code_aster at launch; releases by tag (main deploys staging, tags deploy production behind a GitHub "production" environment approval); a staging environment with its own D1, R2, secrets and solver VPS; Dodo Payments as merchant of record with one-time wallet top-ups, Razorpay later only for Indian GST invoices; "ISO 27001-aligned controls, not certified"; organisations in the schema now (personal org id equals user id) with team UI later; two production solver hosts (free lane, paid lane) and no separate scheduler machine; the D1 queue and the VPS compute manager stay in place of the specification's Workflows and VM-per-job design.
- Domain: clearfea.com was bought on 2026-10-31. Production moves to https://clearfea.com in week 9; https://clearfea.triyalabs.com (the current closed beta, behind Cloudflare Access) keeps serving until then and redirects afterwards. Staging is https://staging.clearfea.com behind Cloudflare Access. /admin and /internal stay behind Access after launch. Reserved: docs.clearfea.com, status.clearfea.com.
- Infrastructure today: one Cloudflare Worker (site and API), D1, R2, Cloudflare Access; one Contabo VPS ("contabo-1", 8 vCPU, 24 GB) running the compute manager with a solve lane (6 cores, 17 GB) and a light lane; deploy.yml deploys every push to main; AWS is parked and deleted. Next free ADR number: 146. Next migration number: 0040.
- This session changes documentation only. No source code, no migrations, no workflow files unless the prompt names one. Every file keeps its existing voice and structure; mark "as built" and "planned" explicitly and never describe a planned thing as existing.
- Git: branch docs/<short-slug> from main, commits signed off (git commit -s, DCO), imperative summary line, body says why. Open the pull request with: what changed, how it was checked, "physics-critical module touched: no", and any decision you are proposing. Do not merge. End by updating docs/PROGRESS.md: a dated log entry and a handoff note.
- Before finishing, re-read every document you changed from top to bottom and remove anything that contradicts another document.
```

## P1. Feature status map: docs/SPEC-STATUS.md

```text
Task: write docs/SPEC-STATUS.md, the map from the specification to what the repository actually contains. This file exists so that no future session rebuilds something that exists or builds something that is not in the alpha.

Do:
1. Read docs/SPEC.md section 20.1 (the 59-row feature matrix) and sections 2 to 19.
2. For each of the 59 features, find the evidence in the repository: apps/web/src, apps/api/src, worker/clearfea_worker, packages/spec/schemas, apps/api/migrations, verification/cases, docs/ARCHITECTURE.md and the ADRs. Read code, not only docs.
3. Write one table with columns: #, Feature (spec wording, short), Spec phase, Status, Evidence, Note. Status is exactly one of: built, partial, not built, alpha (planned in M18 to M26, cite the milestone from docs/SAAS-LAUNCH-REPORT.md), post-launch, non-goal. Evidence is a file path, a migration number, an ADR or a verification case id; "partial" must say what part is missing.
4. Add a second table for the per-section items that are not in the 59-row matrix but matter to users: every support, load, thermal condition, material property, analysis setting, result quantity and report section the spec lists, with the same status columns.
5. Add a short section "Where the specification and the built system disagree": the control plane (Workflows, Queues, Durable Objects versus the D1 queue and the compute manager), compute (fresh VM per job versus hosts with hardened containers), payments provider, authentication providers, the deck's unit system (the spec wants mm-tonne-s-MPa; CLAUDE.md requires SI internally; check what the deck generator writes and state it), and anything else you find. One line each, naming the document that currently wins.
6. Add a section "Unverified items in the specification" listing its [unverified] and [inferred] markers that touch an alpha feature, so they are checked before implementation.
7. Link the file from docs/SPEC.md's preamble and from CLAUDE.md's "Start of every session" list (one line; the full CLAUDE.md rewrite is a later session).

Do not: change code, change the spec's text, or guess a status. If evidence is ambiguous, say so in the Note column.

Done when: all 59 rows have evidence; the two disagreement and unverified sections exist; `make lint` still passes; PROGRESS.md has the log entry and handoff.
```

## P2. Decision records: docs/DECISIONS.md

```text
Task: record the launch decisions from docs/SAAS-LAUNCH-REPORT.md as ADRs in docs/DECISIONS.md and bring the surrounding sections up to date. Each ADR follows the format of ADR-145 (a heading "### ADR-NNN: title", a first line with the date and provenance, then the decision and its consequences in a few short paragraphs). Use this provenance line on every new ADR: "2026-10-31 · Decided from docs/SAAS-LAUNCH-REPORT.md; Shubham confirms by merging this pull request."

Write these ADRs, starting at ADR-146:
- Public alpha scope for 1 January 2027: what ships (the four analyses, polish, real top-ups, free tier), the cut lines, and what moves after launch (SCL linearisation, cylindrical support, report builder UI, Messages pane, fineness slider, participation factors, teams UI, public API, code_aster, per-job cloud machines).
- code_aster not in the launch; post-launch spike in February 2027 behind a flag, shells before solids as the first user-facing route; codeaster-en consumed as a pinned wheel; licence check (GPL-3.0 and AGPL-3.0 compatibility) before the spike.
- Release train: main deploys staging, tags v0.* deploy production through a GitHub "production" environment with required approval; hotfixes branch from the production tag; CHANGELOG.md at tag time; the first tag is v0.9.0-beta on the current production commit.
- Environments: local (make dev in the session), staging (staging.clearfea.com, own Worker, D1, R2, secrets, Google OAuth client, Access policy, staging VPS), production (clearfea.com). Environment-scoped GitHub secrets.
- Domain and hostnames: clearfea.com for production, clearfea.triyalabs.com redirecting after cutover, Access kept on /admin and /internal, reserved subdomains.
- Payments: Dodo Payments as merchant of record for every customer; one-time wallet top-ups; no subscriptions at alpha; Razorpay considered later for Indian GST invoices; credits posted only from verified, deduplicated webhooks; ledger kinds and the new tables (topups, provider_events); reconciliation daily; refunds and chargebacks policy.
- Security posture: "ISO 27001-aligned controls, not certified"; SOC 2 Type 1 only when a buyer demands it; the control list lives in docs/SECURITY.md (to be written in P7); what the security page may and may not claim.
- Organisations in the schema at alpha: orgs, org_members, org_id on every table, personal org id equals user id so R2 prefixes do not move, one can() policy function; team UI deferred. Note that this changes the data model and must be its own reviewed migration (0040 onwards) in milestone M20.
- Compute topology: two production solver hosts (free lane, paid lane) plus a staging host; tier-based claiming; no scheduler machine; per-job cloud VMs deferred; the AWS launcher stays parked under ADR-106.
- Specification precedence: docs/SPEC.md is intent; docs/ARCHITECTURE.md is reality; docs/SPEC-STATUS.md maps them; a session builds a spec item only when PLAN.md names it.
- Admin as a database role with step-up and audit, "share with support" grants instead of impersonation at alpha.
- Data residency: not offered at alpha; orgs.region reserved; subprocessor list published.

Then update the sections above the ADR list: "After the gate" (replace with the alpha plan summary and a pointer to PLAN.md), "Non-goals for Phase 0 and the beta" (retitle for the alpha; lift "no real payments" (item 11); keep teams UI, public API, nonlinear and shells as non-goals for the alpha but say the organisations schema is allowed), and "Open items" (lawyer review of terms before payments, chartered accountant before the first transaction, trademark check, Google OAuth verification, licence confirmation for the code_aster track).

Do not: renumber or edit existing ADRs; invent decisions the report does not make. If the report leaves a choice open (for example the money value of a credit, the free-tier shape), write it under "Open items" as a question for Shubham.

Done when: the new ADRs are numbered without gaps, every one is cross-referenced from the section it changes, PROGRESS.md "Handoff notes" says the next free ADR number, and the pull request description lists each ADR title with a one-line summary for Shubham to confirm.
```

## P3. The launch plan: docs/PLAN.md and docs/PROGRESS.md

```text
Task: rewrite docs/PLAN.md so it carries the nine-week launch plan, and reset docs/PROGRESS.md "Now" to the first launch milestone. Cite the ADRs from P2 (read docs/DECISIONS.md first and use the real numbers).

PLAN.md:
1. Keep "Milestone summary" and the M0 to M17 sections as they are (they are history); add the alpha milestones to the summary table.
2. Replace "After Phase 0" with a section "Public alpha (M18 to M26)" containing one milestone per week with the dates, goal, tasks and exit test from the report's "nine-week plan" table, in the same format as M17 (a Goal line, "- [ ] M18.1 ..." tasks, a Verification line). Number tasks M18.1, M18.2 and so on. The exit test must be a user action on staging, written so a session can perform it. Add a "Cut line" line to each milestone from the report. Expected milestones: M18 Foundations and release train; M19 Staging and observability; M20 Accounts and organisations; M21 Security hardening and the second host; M22 Payments I (provider test mode, webhook, ledger); M23 Payments II and pricing; M24 Product polish and email; M25 Hardening, verification, public repository; M26 Freeze and cutover. Put the soft launch (1 January) and the public announcement (4 January) under M26.
3. Each task names the files or areas it touches, whether it needs a migration (number them from 0040), whether it touches a physics-critical module, and whether it needs a flag. Tasks that depend on an external party (payment provider approval, Google OAuth verification, lawyer, accountant, domain DNS) are marked "external" with the week they must be started.
4. Add "After the alpha" as ordered headings only: stress linearisation (ASME VIII-2 Annex 5-A and EN 13445-3 Annex C), cylindrical support, report builder and verification record UI, Messages pane with go-to-object, mesh fineness slider and quality gates, participation factors behind a flag, teams UI (invitations, spaces, org materials), public API and Python SDK, code_aster spike (February 2027), per-job cloud machines. One line each saying what the spec section is and what it waits for.
5. Update "Working method": tags deploy production; unfinished features ship behind flags; migrations are additive and two-step; a milestone closes on a green make verify and make e2e on the release tag, not only on main.

PROGRESS.md:
6. "Now": Phase becomes "public alpha build (M18 to M26)"; current milestone M18 with its first task; next task; blocked on. Keep the Milestones table and add rows M18 to M26 as "Planned" with their week.
7. Add a "Current milestone tasks" subsection for M18 with the unticked task list copied from PLAN.md.
8. Move the still-open "Maintainer to-do" items into M18 tasks where they belong (domain and trademark check: domain bought 2026-10-31, trademark still open; branch protection; public repository moves to M25) and leave "After the plan" hand checks as they are, with a note that they are part of M19's exit test on staging.
9. Keep "Parked ideas"; add any idea you had to cut while writing.

Do not: change code; promise dates the report does not; drop the M0 to M17 history.

Done when: PLAN.md and PROGRESS.md agree on milestone names, numbers and dates; every M18 to M26 task has an exit test; the log entry and handoff are written.
```

## P4. Architecture and deployment: docs/ARCHITECTURE.md and docs/DEPLOYMENT.md

```text
Task: extend docs/ARCHITECTURE.md and docs/DEPLOYMENT.md for the alpha without describing anything planned as built. Read both files fully first, then docs/DECISIONS.md (the new ADRs) and the report's sections Q3, Q4, Q6, Q8, Q9, Q10 and Q11.

ARCHITECTURE.md:
1. Section 1 "Overview": one paragraph on the hosted alpha (clearfea.com, staging, the hosts) replacing the localhost-prototype framing; keep the component list.
2. New section "Environments and release train" (as built today, then planned): local, staging, production; what deploys where and on what trigger; environment-scoped secrets; the cutover from clearfea.triyalabs.com.
3. Section 4 "Data model": add a "Planned for M20: organisations" subsection with the tables and columns from the report's Q9 (orgs, org_members, project_shares, invitations, org_id on existing tables, materials owner tiers, wallet per org), the personal-org-id-equals-user-id rule, the can() policy, and the visibility semantics. Mark every line "planned".
4. Section 6 "Jobs": add host tiers (free, paid, staging), tier-based claiming, and the free-lane limits as planned; keep the as-built manager description in section 7 and add the planned changes (per-host tokens, tokens out of containers, egress allowlist) as a list.
5. New section "Payments and ledger" (planned, M22 to M23): the money path from the report's Q8 (topups, provider_events, webhook verification and idempotency, ledger kinds, reconciliation, refunds and chargebacks), and what the provider does versus what ClearFEA does.
6. Section 10 "Security and privacy": split into "controls as built" (owner-scoped data layer and isolation tests, presigned URLs, hashed share tokens, hardened containers, Access, allowlist, rate and queue limits, events audit table, CSV escaping, dashboard privacy limits) and "controls planned for the alpha" (security headers, admin role and step-up, per-host tokens, dependency and secret scanning, account deletion, nightly D1 export, incident response, share-with-support). Point to docs/SECURITY.md (written in P7) as the canonical list once it exists.
7. Section 12 "Later": prune what the alpha now covers; keep per-job cloud machines, code_aster, teams UI, API.
8. Section 13 "Known risks": add the single-host risk until the second host exists, the D1 10 GB cap with the telemetry retention rule, estimator error until the refit, and the payment-approval lead time.

DEPLOYMENT.md:
9. Add a "Staging" section after section 1: the second Worker, D1, R2 bucket, secrets, Google OAuth client, Access application, and the staging VPS (same bootstrap.sh and service with its own manager.env and worker token). Write it as the procedure Shubham will follow, with the exact names (clearfea-staging, clearfea-staging-files, staging.clearfea.com) and the GitHub environment and secret names.
10. Add a "Production cutover to clearfea.com" section: custom domain on the Worker, BETTER_AUTH_URL, Google OAuth redirect URIs, Access changes (remove from public routes, keep on /admin and /internal), the 301 from the old host, live checks after.
11. Add a "Second solver host" section reusing section 4 with the differences (tier, lane sizes, token).
12. Update section 5 (GitHub secrets) for environment-scoped secrets and section 7 (day to day) for tag-based releases. Mark every step that depends on a workflow change that has not been merged yet with "(after M18.x)".

Do not: change wrangler.jsonc, deploy.yml or any code; describe the organisations schema or payments as existing.

Done when: every paragraph is labelled as built or planned where that is not obvious; file names, hostnames and secret names match DECISIONS.md and the report; `make lint` passes; log entry and handoff written.
```

## P5. Working rules: CLAUDE.md, pull request template, CHANGELOG.md

```text
Task: bring CLAUDE.md up to date for the alpha build, add a pull request template, and seed CHANGELOG.md. Keep CLAUDE.md short; it is read at the start of every session.

CLAUDE.md:
1. "What this project is": replace the Phase 0 localhost sentence with the alpha positioning (hosted at clearfea.com from 1 January 2027, closed beta at clearfea.triyalabs.com until then, CalculiX only, codeaster-en as a later solver track).
2. "Start of every session": add docs/SPEC-STATUS.md ("before building anything the spec describes") and docs/SAAS-LAUNCH-REPORT.md ("once, for the launch decisions"); keep the rest.
3. "Hard rules": add, in the same voice: unfinished features ship behind a flag; migrations are additive and two-step (never drop a column in the release that stops using it); no change to auth, billing, admin, sharing or the worker token without an ADR in the same pull request; credits are posted only from verified, deduplicated webhooks, never from a browser redirect; no secret in any file, log, chat or job container; stay inside the alpha milestone and move ideas to "Parked ideas".
4. "Physics-critical modules": unchanged, plus the billing and ledger path if the planned tables change where it lives.
5. "Git workflow": production deploys only from a v0.* tag with approval; main deploys staging; branch protection on main; sign-off unchanged.
6. "Commands": add the tag-release and staging-deploy commands once they exist (write the planned command and mark "(after M18.x)"); leave the existing lines as they are.
7. Add a short "Environments" list: local, staging, production with hostnames and what each is for.

Pull request template (.github/PULL_REQUEST_TEMPLATE.md): sections "What changed", "How it was tested", "Physics-critical module touched (yes/no, which)", "Migration (yes/no, number, additive?)", "Feature flag (yes/no, name)", "ADR (number or none)", "Screenshots (UI changes)". Keep it under 20 lines; it is a layout, not instructions.

CHANGELOG.md: "Keep a Changelog" format with an Unreleased section and a v0.9.0-beta entry dated to the current production commit (find it in docs/PROGRESS.md: the close of M17, 2026-10-27) summarising M11 to M17 in a few lines.

Do not: lengthen CLAUDE.md beyond about 20 percent of its current size; change code or workflows.

Done when: CLAUDE.md still reads as one page of rules; every rule cites a document where the detail lives; the template renders on GitHub; log entry and handoff written.
```

## P6. Operations: docs/RUNBOOK.md

```text
Task: write docs/RUNBOOK.md, the procedures Shubham will follow under stress. Every procedure is numbered steps with exact commands, file names, dashboard locations and the expected result, derived from docs/DEPLOYMENT.md (sections 4, 7 and 8), infra/vps/*.sh, apps/api/scripts/*.mjs, .github/workflows/deploy.yml, the admin routes in apps/api/src/routes/admin.ts and the Makefile. Where a procedure needs something that does not exist yet (maintenance mode, failure reclassification, tag-based deploys, the backups bucket), write the procedure as it will work and mark the step "(available after M<N>.<n>)", citing PLAN.md.

Procedures:
1. Deploy a release: tag, approve, watch the workflow, check /api/health reports the commit, run the live checks.
2. Roll back: run deploy.yml from the previous tag; what data cannot be rolled back (forward-only migrations) and what to do instead.
3. Hotfix: branch from the production tag, cherry-pick, tag a patch, deploy.
4. Restore the database: D1 Time Travel to a timestamp (wrangler command), and restore from the nightly export into staging; how to verify a restore.
5. Rotate every secret: one subsection per secret from DEPLOYMENT.md section 5 (Cloudflare token, R2 keys, Access service token, Google OAuth secret, Better Auth secret, worker token, verify token), where it is set (GitHub environment, Worker, manager.env), what must be restarted, and how to confirm nothing broke.
6. Add a solver host: bootstrap.sh, the service unit, manager.env, the worker token, the hosts row and tier, the image updater, the first check-in.
7. Remove or replace a host; what happens to running jobs.
8. A stuck or runaway job: find it on the Jobs tab, cancel, re-queue, reclassify the failure and the charge.
9. Refund credits and grant credits with a reason; where it lands in the ledger.
10. Suspend, ban and unban a user; delete an account on request (grace period, R2 purge).
11. Maintenance mode and the announcement banner; pause and resume the queue.
12. Incident response: detect (Sentry, uptime, user report), contain (rotate, pause queue, maintenance banner), assess (what data, which users), notify (the DPDP Board and affected users within the required time, GDPR supervisory authority where applicable; the legal page gives the exact rules), post-mortem template.
13. Solver host down: symptoms (503 solver offline, missing check-in), restart from the Contabo panel, what the manager does after restart.
14. Domain, DNS and Access changes; Google OAuth redirect URI changes.
15. Routine: daily (Sentry, queue wait, reconciliation result), weekly (host disk, D1 size, cost tab), monthly (secret rotation check, restore drill, dependency updates, reboot window).

Do not: invent commands; every command must exist in the repository, in wrangler, in docker or in the Cloudflare and GitHub products as documented. If unsure, write "confirm:" before the step.

Done when: every procedure has an expected-result line; the restore and rotate procedures were cross-checked against the actual scripts and workflow; log entry and handoff written.
```

## P7. Launch checklist and security documents

```text
Task: write docs/LAUNCH-CHECKLIST.md, docs/SECURITY.md (the control list) and SECURITY.md at the repository root (the disclosure policy).

docs/LAUNCH-CHECKLIST.md: the go-live checklist from docs/SAAS-LAUNCH-REPORT.md ("Go-live checklist"), as "- [ ]" items grouped by area (release, domain and access, legal, payments, compute, observability, backups, security, accounts, communications), each with the milestone that delivers it (from PLAN.md), who does it (Shubham or a session) and how it is verified. Add a "Launch day" sequence for 1 January and a "First three days" watch list (Sentry, queue wait, reconciliation, sign-ups, support inbox). Add a "Stop-ship" list: conditions under which the launch is postponed (verification not green on the tag, reconciliation mismatch, backup restore failed, payment provider not live, legal pages not reviewed).

docs/SECURITY.md: the canonical list of security controls in two tables, "as built" and "planned for the alpha" (with the milestone), each with: control, what it protects against, where it is implemented (file, setting, provider feature), how it is tested (test file, CI job, manual check). Source: the report's Q6 and Q7, docs/ARCHITECTURE.md section 10, the isolation tests, the admin routes, infra/vps. Then sections: data classification table (from the report's Q6), subprocessor list (Cloudflare, Contabo, Google, the payment provider, email and error-tracking providers once chosen; mark unknowns), retention periods (raw outputs, trash, audit events, logs, backups), what the public security page may claim (verbatim sentences that are true today) and what it must not claim. Keep it factual; it is the source for the public security page and for customer questionnaires.

SECURITY.md (root): a short vulnerability disclosure policy: email security@clearfea.com, what to include, acknowledgement within 3 working days, no bug bounty at alpha, scope (clearfea.com, staging, the repository), safe-harbour sentence for good-faith research, and what is out of scope (denial of service, social engineering). Link it from README.md in one line (the README rewrite is P8).

Do not: claim a control that is planned as if it existed; name providers that have not been chosen as if they were.

Done when: every checklist item has a milestone and a verification; every control row has a test or a "manual check" entry; the three files cross-link; log entry and handoff written.
```

## P8. README.md and public-facing repository files

```text
Task: rewrite README.md for the public alpha and add the public-facing repository files. Read the current README.md, CONTRIBUTING.md, LICENSE, docs/SELF_HOSTING.md, docs/USER_GUIDE.md and docs/SAAS-LAUNCH-REPORT.md ("Q3", "Q12").

README.md:
1. Positioning in two sentences (open AGPL cloud FEA on CalculiX with published per-second pricing; for engineers without a commercial licence), then "Status: public alpha from 1 January 2027 at https://clearfea.com; closed beta until then" with an honest "what works, what does not yet" list taken from docs/SPEC-STATUS.md (built versus post-launch), not from the old "what it will do at the Phase 0 gate" list.
2. Sections: What it does today; What it does not do yet; Pricing in one paragraph with a link to the pricing page (planned) and the failed-run policy; Verification (30 cases, acceptance cases, where the results are published); Self-hosting (link); Security and privacy (link to docs/SECURITY.md and SECURITY.md); Contributing and licence (AGPL-3.0, CalculiX GPL-2.0 and Gmsh as separate programs, codeaster-en as a separate GPL project); Documentation map (one line per file in docs/, including the new ones).
3. Replace every "pre-alpha", "Phase 0" and "localhost prototype" sentence; keep the Principles section if it is still true.

Also add: .github/ISSUE_TEMPLATE/bug_report.md and feature_request.md (short, with a field for the run id and the solver version), CODE_OF_CONDUCT.md (Contributor Covenant 2.1, contact security@clearfea.com or a conduct address Shubham chooses; mark the address "confirm"), and CITATION.cff with the project name, the AGPL licence, the repository URL and a version placeholder.

Do not: describe staging or the alpha as live before their dates; change code; add badges for workflows that are not public yet.

Done when: README.md has no sentence that contradicts docs/SPEC-STATUS.md or docs/PLAN.md; the templates render on GitHub; log entry and handoff written.
```

## P9. Legal page drafts for lawyer review (optional, but the payment provider needs them in week 1)

```text
Task: draft the legal pages the site and the payment-provider application need, as Markdown in docs/legal/, clearly marked "DRAFT, not reviewed by a lawyer" at the top of each file. They will be reviewed by a lawyer before publication and are not product code.

Files: terms.md (terms of service: alpha status and no-warranty wording; the "analysis tool, no compliance verdict" clause from CLAUDE.md's hard rules; account rules; acceptable use incorporated by reference; wallet credits, their 12-month validity, the failed-run policy (platform faults never charged), refunds only for unused top-ups within 14 days, chargebacks; data ownership (the user owns uploads and results; the service is granted only the rights needed to run jobs); AGPL notice for the software; termination; governing law India, with a placeholder for the city; contact), privacy.md (DPDP Act 2023 and Rules 2025 notice: what personal data, purposes, retention, rights, grievance officer placeholder, breach handling; GDPR section for EU users: lawful bases, international transfers, data processing agreement on request, rights, supervisory authority), refund.md (the same refund and failed-run rules in plain words, which payment providers require as a separate page), acceptable-use.md (no export-controlled data, no user executables or decks with user subroutines, no abuse of the free tier, no attempts to access others' data), subprocessors.md (table: provider, purpose, location, link to their privacy terms; Cloudflare, Contabo, Google, Dodo Payments, email and error-tracking providers marked "to be confirmed"), dpa.md (a short data processing agreement template for business customers, with annexes for subject matter, duration, subprocessors and security measures pointing to docs/SECURITY.md).

Rules: plain engineering English, short sections, no promises the product does not keep (check docs/SPEC-STATUS.md and docs/SECURITY.md); every number (retention days, grace periods, response times) must match docs/ARCHITECTURE.md and docs/RUNBOOK.md; mark every item needing a lawyer's or accountant's input with "[LAWYER]" or "[CA]".

Done when: the six files exist with the DRAFT banner; a docs/legal/README.md lists what each is for and where it will be published; log entry and handoff written.
```

## Order, parallelism and what Shubham does himself

| Step | Session | Depends on | Shubham's own task in the same week |
| --- | --- | --- | --- |
| 1 | P1 Spec status | merged strategy branch | Decide the company entity; start the payment-provider application |
| 1 | P2 Decisions | merged strategy branch | Read the ADR list in the PR and merge it; that is the confirmation |
| 2 | P3 Plan and progress | P2 merged | Point clearfea.com's DNS at Cloudflare (zone only; no cutover yet) |
| 3 | P4 Architecture and deployment | P2 merged | Create the staging Cloudflare resources and the staging VPS when P4 tells you the names |
| 4 | P5 CLAUDE.md, PR template, changelog | P3 and P4 merged | Tag v0.9.0-beta; enable branch protection |
| 5 | P6 Runbook | P5 merged | Walk one procedure (restore into staging) when staging exists |
| 5 | P7 Checklist and security | P5 merged | Trademark search |
| 5 | P8 README and repository files | P5 merged | |
| 5 | P9 Legal drafts | P7 merged | Send the drafts to the lawyer and the accountant |

After P5 is merged the first code milestone (M18's workflow split) can start in its own session, using PLAN.md's M18.1 task as the prompt.
