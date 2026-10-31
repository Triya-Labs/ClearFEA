<!-- Exported from the living report at https://claude.ai/artifact/1vRqeRxFHt2CLfFkBCUKvQ on 2026-10-31.
     Edit and comment there; this copy exists so Claude Code sessions can read it from the repository. -->

# ClearFEA: Road to Public Launch

31 October 2026 · prepared for the maintainer · living copy: https://claude.ai/artifact/1vRqeRxFHt2CLfFkBCUKvQ

## Executive summary

A public alpha of ClearFEA on CalculiX by 1 January 2027 is achievable; a public release of the full Phase 0 specification is not, and code_aster should not be in the launch. Nine working weeks remain (2 November to 31 December), you are one person, and the gap between the prototype and a product people pay for is mostly SaaS plumbing (payments, legal, accounts, staging, observability), not FEA features. The prototype is further along than the specification assumes: four analysis types, 30 verification cases, a wallet ledger, an admin dashboard, hardened solver containers and a live deployment already exist.

### The five decisions that matter

| Decision | Recommendation | Why |
| --- | --- | --- |
| Launch scope | Public alpha on CalculiX only: today's four analyses, polished, with real top-ups and a free tier. Label it alpha in the product, the terms and the pricing page | Everything in the specification is a multi-month programme; the alpha is the first paid, public step of it, not the end of it |
| code_aster (Q1) | Not in the launch. Start a post-launch spike in February 2027, linear static solids first, shells second | codeaster-en is ready to code against for linear static, but all the ClearFEA-side work (MED export, second deck generator, second result reader, verification cases, image) is new physics-critical code. Shipping two solvers in nine weeks guarantees neither is trustworthy |
| Repository (Q3) | Same repository, no fork. Tag the current beta, deploy production only from tags, deploy `main` to a new staging environment | A fork doubles every fix; a tag-based release train keeps the beta alive at zero extra cost |
| Payments (Q8) | Dodo Payments as merchant of record for all customers at launch; wallet top-ups as one-time payments; Razorpay later for Indian B2B invoices if margin requires it | A merchant of record removes GST, VAT, sales tax, foreign invoicing and chargeback handling from a solo founder. That is the single largest blunder class you can avoid |
| Compliance (Q6) | "ISO 27001-aligned controls, not certified" at launch; SOC 2 Type 1 when the first enterprise buyer asks (2027 H2 at the earliest) | Certification is an audited management system costing $15,000 to $40,000 and months; nobody buying an alpha expects it. The controls themselves cost you days and are worth doing now |

### What the nine weeks buy

- Weeks 1 to 2: foundations. Entity and payment onboarding started (they have lead times), domain, staging environment, tag-based deploys, branch protection, docs reset, error tracking.
- Weeks 3 to 4: accounts and security. Open Google sign-in (out of Testing mode), GitHub sign-in, account deletion and export, admin hardening, audit log, security headers, backups.
- Weeks 5 to 6: money. Dodo integration, wallet top-ups, credit pricing, invoices, failed-run refunds, usage export, pricing page, free tier quotas and abuse controls.
- Week 7: product polish on the existing flow: onboarding, empty states, error messages, email notifications, tutorial project.
- Week 8: hardening. Full verification and end-to-end runs, security review, load test, backup restore drill, legal pages, status page, marketing site.
- Week 9: freeze, testers on production, launch checklist, 1 January soft launch.

### This week

1. Decide the company entity and start payment-provider onboarding (KYC takes one to three weeks).
2. Buy the domain and check the trademark registers (an open item in your own to-do list since M17).
3. Tag the current production as `v0.9.0-beta` and change the deploy workflow so `main` no longer deploys production.
4. Commit the specification into the repository and rewrite `docs/PLAN.md` as the nine-week launch plan (Section Q5 explains what to write).
5. Enable branch protection on `main`.

## Where ClearFEA stands today

The prototype is a working, deployed, metered FEA platform built in about two weeks (first log entry 13 October 2026, last close-out 27 October 2026, 17 milestones all closed on green phase-end runs). The facts below come from `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` and the migrations folder; the "gap for the alpha" column is my judgment against the specification.

| Area | Built today | Specification (Phase 0) asks for | Gap that matters for a public alpha |
| --- | --- | --- | --- |
| Analyses | Linear static, steady thermal, thermal stress, modal (SPOOLES, up to 100 modes); C3D10 default, C3D4 optional | Same four | None for alpha. Participation factors and shells stay out, as the spec says |
| Loads and supports | Fixed, displacement, frictionless/symmetry, elastic; pressure, force, gravity, centrifugal, remote force/moment, hydrostatic, uniform temperature; five thermal conditions; Cartesian coordinate systems | Adds cylindrical support, bearing load, `*TIE` review list wording, Messages pane with go-to-object | Small. Cylindrical support is a one-week item if testers ask |
| Assemblies | Auto-detected bonds tied with `*EQUATION`, user reviews the list | Auto-detected bonded `*TIE` with review list | Equivalent in function; keep |
| Meshing | Gmsh tet, global plus local sizes, named reusable meshes by settings hash, quality summary | Fineness slider, curvature and proximity capture, quality gates with FAIL/WARN, failure diagnostics, estimate card | Quality gates and a size slider are the visible polish items; the rest is post-launch |
| Results | Contours, principal stresses, cylindrical components, reactions with balance check, probes, cut planes, iso-surfaces, saved views, animation, PNG/WebM, CSV/VTK | Adds SCL stress linearisation, safety-factor tool (exists, capped at 15), ERR map | SCL linearisation is the spec's headline feature for pressure-vessel users; it is a two to three week item and is not needed for alpha |
| Report | DOCX and PDF with title block, logo, figures, standing statements, no verdict | Report builder with verification record, revision table, hash in footer | Add the verification record block (solver versions, reaction balance, mesh gate) because it is the trust feature; the builder UI can wait |
| Accounts | Google sign-in (Better Auth) with an email allowlist and Google OAuth in Testing mode; admin from an environment variable; profile with JSON export; sign out other sessions | Email+password, Google, GitHub, API keys page, data export and deletion, Turnstile | Google app verification, GitHub sign-in, account deletion, admin as a database role: all launch blockers |
| Billing | Integer micro-credit ledger, per-second metering, estimator fitted on the VPS, stop limit, pay-by-cause, storage charges, 100-credit sign-up grant, 1 credit/hour; no real money | Prepaid wallet, top-ups, published rates, invoices, budgets | Payment provider, credit price, invoices, refunds, pricing page: launch blockers |
| Compute | One Contabo VPS (8 vCPU, 24 GB, about $17/month) running a compute manager with two lanes (solve 6 cores/17 GB, light 1 core/4 GB), hardened per-job containers, fairness, lost-job re-queue, host check-in, queue limits; AWS launcher parked | Fresh VM per paid job on Hetzner/AWS, Community box with four slots, Cloudflare Containers for pre/post | Keep the VPS model for alpha; add a second host so free and paid lanes are separate (Q10) |
| Admin | Dashboard with Overview, Jobs, Users, Events, Settings, Costs, Export; audit `events` table; queue pause; cancel/re-queue | Users, credits, job monitor, fleet, abuse flags, flags, announcements, audit log, impersonation | Manual credit grant and refund, ban, feature flags, announcements: needed for alpha support |
| Deployment | One Worker on `clearfea.triyalabs.com` behind Cloudflare Access; deploy on every push to `main`; worker image archive in R2; D1 Time Travel; no staging | Status page, backups, DR, observability | Staging, tag-based production, R2 backup, error tracking, uptime monitor: launch blockers |
| Security | Owner-scoped data layer with isolation tests, presigned URLs, hashed share tokens, hardened containers, SSH-key-only VPS, rate and queue limits, CSV escaping | Security page, subprocessor list, DPA, multi-tenant tests, STEP bomb defence | Security headers (CSP), per-host worker tokens, tokens out of job containers, legal pages |
| Verification | 30 cases (358/358 checks), 2 acceptance cases, 10 limit models, 12 browser tests, live checks green on the VPS | Nightly dossier site, advisory page | Publish the existing results as a static dossier page; nightly can wait |
| Open items from your own to-do | Public repository, domain and trademark check, branch protection, hand checks on the VPS, relaunch to colleagues |  | All still unticked; three of them are in this week's list |

Two things the specification does not yet know: the estimator over-predicts by up to 8× live (your parked idea), which will matter the moment estimates become prices; and the code still treats the admin as an email in an environment variable rather than a role in the database.

## Q1. Can code_aster be integrated for structural analysis by 1 January 2027?

No, not for the launch, and you should not try. The codeaster-en overlay is in better shape than its eight-day age suggests, but the integration work is almost entirely on the ClearFEA side, it is all physics-critical, and it competes for the same nine weeks as payments, accounts and legal. Launch on CalculiX, then start code_aster as a post-launch track.

### What codeaster-en has (facts from the repository)

- 51 commits since 23 October 2026; phases 0 to 7 of its plan are done except owner reviews. 16,900 lines of Python, 392 tests, CI green.
- A `.comm` builder with an English API for linear static solids and shells: mesh, groups, model, isotropic elastic material, fix, restrain, pressure, hydrostatic, gravity, rotation, remote load (RBE3), rigid link, `MECA_STATIQUE`, `CALC_CHAMP`, modal, `write_med`. Four good fixtures run byte-identical to builder output on the pinned image `simvia/code_aster:17.4.22`.
- A `.mess` log parser and English renderer (24 of 24 fixture diagnostics render), a failure classifier with billing classes, a native MED reader (extrema with location, reactions, modal table) and an English report generator.
- 268 command catalogs extracted, 34 command references and 6,890 messages in English, 500 glossary terms. All of it is machine or agent-assisted; nothing has had an engineer's review yet.
- `docs/CLEARFEA-INTEGRATION.md` is a complete design: ClearFEA imports the wheel, owns the container, meshing to MED, queue, metering and viewer; codeaster-en owns everything French.

### What is still missing, and who owns it

| Missing piece | Owner | Size (solo, with Claude Code) |
| --- | --- | --- |
| STEP to MED mesh export with physical groups named exactly as the builder expects, second-order elements, skin orientation before pressure | ClearFEA | 1 to 2 weeks |
| A second deck generator: `SimulationSpec` to builder calls (physics-critical) | ClearFEA | 2 weeks |
| A second result reader: MED to ClearFEA's `fields.bin` and `surface.bin`, reactions, balance check (physics-critical) | ClearFEA | 1 to 2 weeks |
| Worker image from `simvia/code_aster:17.4.22` plus the wheel, Python 3.11 venv, `.mo` locale, cgroup limits, exit-code handling for time limit, memory and crash (unverified today) | ClearFEA | 1 week |
| Verification cases rerun through code_aster (at least V-01 to V-10 equivalents) and the coverage matrix row per feature | ClearFEA | 1 to 2 weeks |
| Bonded multi-body (`LIAISON_MAIL`), thermal loads, mixed solid and shell, beams | codeaster-en, then ClearFEA | not in the builder yet |
| Nonlinear (`STAT_NON_LINE`, contact, plasticity): no builder method, no fixture, no convergence parsing | both | a new phase |
| Engineer review of the four critical references and the message families that fire in practice | you | days of your own time |
| PyPI publishing, 17.4.22 versus 17.4.26 image gap, ADR-007 licence confirmation | you | owner steps |

That is six to nine weeks of focused work for linear static alone, and it would be the second copy of every module the CLAUDE.md marks physics-critical. Two solvers at alpha also doubles the verification burden forever.

### What code_aster is actually for in your roadmap

The specification routes shells and beams to code_aster in Phase 1 (feature 48, the only XL item, scheduled last). Linear static solids on code_aster add no capability your users lack today; CalculiX already does that with 30 verified cases. The value of code_aster is shells, beams, and later mortar contact and pyramids. So the right first code_aster milestone is not "structural on code_aster" but "shell models on code_aster", and it should start after the alpha is stable.

### Recommended path

1. Now to launch: no runtime work. Keep codeaster-en moving only on things you can do in spare hours: publish the wheel to PyPI, do the engineer review of `AFFE_CHAR_MECA`, `AFFE_MODELE`, `DEFI_MATERIAU` and `MECA_STATIQUE`, and mirror the solver image into your own registry (Docker Hub returned 429 during one session).
2. February 2027: a two-week spike inside ClearFEA, behind a feature flag and admin-only: one verification case (a cantilever) through MED export, the builder, `run_aster` in a hardened container, and the MED reader. The exit test is the same numbers as the CalculiX run within tolerance.
3. March to April 2027: linear static solids as a second solver option for L3 users (the spec's "solver pinned per run" model), then the shell route.
4. Record the licence position before step 2: codeaster-en is GPL-3.0-or-later, ClearFEA is AGPL-3.0, and ADR-007 relies on GPLv3 section 13 compatibility. A short written confirmation from an open-source licensing lawyer is the spec's own next action 8 and costs little.

The translated codebase does make the work faster: an agent with only the Tier 1 bundle wrote a working `.comm` on the first try (its `docs/bundle-trial/`). It does not make it small.

## Q2. How to run development professionally as a solo builder

Professional delivery means predictable delivery: every change takes the same path (branch, pull request, green checks, staging, tagged release, production) and nothing reaches users that is untested, unflagged or irreversible. You already have most of the machinery (fast CI tier, phase-end verification, deck snapshots, ADRs, PROGRESS handoffs). What is missing is a release process that separates "merged" from "live", a staging environment, and a few operating habits.

### The operating model

| Practice | What to do | Why it matters for you |
| --- | --- | --- |
| Weekly milestones with acceptance criteria | Rewrite `docs/PLAN.md` so each launch milestone is one week of work with a written exit test ("a new user can top up ₹1,000 and run a job on staging") | Claude Code sessions stay inside a milestone; you can see slip within a week, not at the end |
| One task = one session = one branch = one PR | Keep the existing rule. Add a PR template with: what changed, how tested, physics-critical touched (yes/no), migration (yes/no), flag (yes/no) | Small diffs are the only diffs a solo founder can actually review |
| Definition of done | Tests pass, docs updated, PROGRESS handoff written, migration is additive and reversible, incomplete features sit behind a flag | Prevents half-features leaking to the closed beta |
| Merge to `main` deploys to staging only | Change `deploy.yml` so pushes to `main` deploy staging; production deploys only from a `v*` tag or a manual run with the GitHub `production` environment's required approval | This is the one change that lets you keep the beta alive while you build (Q3) |
| Release train twice a week | Tag `v0.9.x` on Tuesday and Friday after a green `make verify` and `make e2e` run on staging; keep `CHANGELOG.md` | Users and testers see steady progress; you always know exactly what is live |
| Self-review every diff | Run `/code-review` on the PR; run `/security-review` on anything touching auth, billing, admin, sharing or the worker token | You are the only reviewer; make the second pair of eyes automatic |
| Runbook | One `docs/RUNBOOK.md`: deploy, roll back, rotate a secret, restore D1 from Time Travel, kill a stuck job, refund a run, ban a user, take the site into maintenance | On launch day you will be doing these under stress; write them while calm |
| Issue tracker | GitHub Issues with labels `launch-blocker`, `alpha`, `post-launch`, `spec-<feature number>`; one GitHub Project board | Beta tester feedback needs a home that is not your inbox |
| Observability before features | Error tracking, structured logs with a request id, job metrics and cost alerts in the first two weeks | Staging only teaches you something if you can see what happened |
| Time budget | 60 % build, 20 % test and verify, 20 % operations, legal and company admin; code freeze from 22 December | The non-code work (entity, payment KYC, legal pages) has lead times you cannot compress at the end |

### How to work with Claude Code day to day

1. Start each session from a written task in `PLAN.md`, not from a chat idea; paste the task's acceptance test into the prompt.
2. Ask for tests first on physics-critical and billing code, then the implementation; read those diffs line by line yourself.
3. Run `make test` in the session and `make e2e` for anything that changes a user flow; the cloud environment can run Docker, so the full verification tier is available in-session.
4. Never let a session touch D1 migrations, the ledger, auth or the worker token without an ADR in the same PR.
5. End every session with the PROGRESS handoff; the next session starts by reading it. Chat memory is not project memory.
6. Keep a `docs/PARKED.md` (or the existing "Parked ideas") and move every tempting non-launch idea there within the same session.

### What "professional" looks like from the outside

- Versioned releases with a public changelog and a status page.
- Announced maintenance windows and a published support response time (for example two working days during alpha).
- Error messages that say what is wrong and what to do, never a stack trace or a solver code.
- A security page, a privacy policy, terms of service and a refund policy that match what the software actually does.
- Prices, limits and the failed-run policy published before anyone pays.

## Q3. Same repository or a fork, and how to keep the closed beta alive

Stay in `shubhs650/ClearFEA`. Do not fork. A fork is for a different product or a different owner; for the same product it doubles every bug fix, splits the verification history and breaks the AGPL story of one public codebase. The closed beta stays alive by changing how you release, not where you develop.

### Release model: `main` deploys staging, tags deploy production

Today `deploy.yml` deploys every push to `main` to `clearfea.triyalabs.com`. Replace that with a two-stage train:

| Trigger | Target | Gate |
| --- | --- | --- |
| Push to `main` | Staging (new environment, Q4) | Fast tier green, migrations applied to the staging database |
| Push of a tag `v0.*` or a manual run naming a tag | Production | Fast tier, `make verify` and `make e2e` on the tag, plus a GitHub `production` environment with you as required reviewer, so nothing goes live without a click |
| Hotfix | Branch from the production tag, cherry-pick, tag a patch release | Same gate |

Steps, in order, this week:

1. Tag the current production commit `v0.9.0-beta`. From then on production is "the last tag", not "the last merge".
2. Add a `staging` deploy job to `deploy.yml` that runs on `main`, and move the production job to `on: push: tags: ['v*']` plus `workflow_dispatch`. Keep the rollback path you already have (run the workflow from an older tag).
3. Create the GitHub `production` environment with required reviewers and put the production secrets in it; staging gets its own secrets. Environment-scoped secrets stop a staging deploy from ever touching production D1.
4. Enable branch protection on `main`: pull requests only, required status checks (fast tier and DCO), no force pushes, linear history.
5. Keep `CHANGELOG.md` and write the entry at tag time.

### Rules that make this safe

- Migrations are additive and two-step. A column is never dropped in the release that stops using it, because rolling back to the previous tag runs old code against the new schema. D1 migrations are forward-only in your deploy, so this rule is the only rollback protection you have.
- Unfinished features ship dark behind flags. You already have a `settings` table; add a `feature_flags` table keyed by flag name with global, per-user and per-organisation overrides. Beta testers get flags turned on; production users do not see half-built panels.
- One branch per task, deleted after merge. Long-lived feature branches are where forks start by accident.
- The verification tier runs on the tag before production, every time. Thirty cases take under an hour on the VPS-class runner you already use for phase-end.

### Making the repository public

Your to-do list already says "create the public GitHub repository". The AGPL obliges you to offer the source to everyone who uses the hosted service (section 13), so the repository must be public, or source offered another way, from the first public user. Do it in week 8 after these checks: run GitHub secret scanning on the full history, confirm no client geometry or copyrighted material tables were ever committed (your hard rule says none were; the history is what a stranger will read), add `SECURITY.md` with the disclosure address, issue templates and a `CODE_OF_CONDUCT.md`. If anything private is found in history, rewrite history before publishing, not after.

### What stays in codeaster-en

codeaster-en remains its own repository and its own product (a GPL overlay others can use without ClearFEA). ClearFEA consumes it as a pinned wheel when the code_aster track starts. Do not merge the two.

## Q4. Domains, environments, and whether the Contabo VPS can serve development

You need four environments, not two, and you need them before the feature work starts: a local one inside the Claude Code session, pull-request previews, a staging site you and testers can use from a browser, and production. The Contabo VPS can serve one of them, not two.

### Domain

Buy a product domain now and stop building on `triyalabs.com`. At the time of writing `clearfea.com`, `clearfea.io`, `clearfea.app` and `clearfea.dev` had no DNS records, which suggests but does not prove they are unregistered; check a registrar today. Check the trademark registers at the same time (IP India class 42, EUIPO, USPTO), which has been an open item since M17. Keep one origin for the app as you do today (landing at `/`, workbench at `/app`, API at `/api`): fewer cookie and CORS problems, one certificate, one Access policy. Reserve `docs.`, `status.` and `staging.` as subdomains.

| Environment | Host | Deployed from | Who can reach it | Data |
| --- | --- | --- | --- | --- |
| Local | `make dev` inside the Claude Code cloud session (Docker works there; CLAUDE.md documents `BUILD_CA`) | the branch being worked on | the session only | seeded test users |
| Preview | Workers preview URL per pull request (optional; `workers_dev` is off today) | each PR | you, behind Access | throwaway D1 |
| Staging | `staging.clearfea.com` | every merge to `main` | you and invited testers, behind Cloudflare Access | own D1, own R2 bucket, own secrets, own Google OAuth client; wallet in self-hosted mode |
| Production | `clearfea.com`; `clearfea.triyalabs.com` redirects after cutover | tags only | the public from launch day; `/admin` stays behind Access | production D1 and R2 |

Cloudflare Workers supports this directly: a second Worker name (`clearfea-staging`), separate D1 and R2 bindings and separate secrets, generated by the same `productionConfig.mjs` with an environment argument. Keep the current beta site exactly as it is until the production cutover in week 9; testers notice nothing.

### Cutover checklist for production (week 9)

1. Add the new custom domain to the production Worker; keep the old one as a 301.
2. Update `BETTER_AUTH_URL`, the Google OAuth redirect URIs and the Access application.
3. Remove Access from the public routes and keep it on `/admin` and `/internal` (machines keep the service token).
4. Re-run live checks against the new host before announcing.

### Backend for development: the VPS question

The production VPS has 24 GB and the manager already reserves 17 GB for the solve lane, 4 GB for the light lane and 1 GB for itself. There is no room for a second manager pointed at staging without starving beta testers' jobs. Options:

| Option | Cost | Verdict |
| --- | --- | --- |
| Second Contabo VPS for staging (4 vCPU, 8 to 12 GB) running the same `clearfea-manager.service` with staging `manager.env`, smaller lane sizes set in staging's `settings` table | about $6 to $10 per month | Do this. It also rehearses the "add a host" procedure you need for the free lane at launch |
| Time-share the production VPS by shrinking the lanes | free | No. Every staging bug becomes a production incident |
| Cloud machine per job (the parked AWS launcher) | pay per use | No. ADR-106 says the launcher needs a full review before use; not a nine-week item |

The staging solver host answers the same `POST /internal/hosts/check-in` with its own worker token, so the API only needs a second token. While the staging host is off, staging answers 503 "solver offline", which is acceptable.

### Working from the Claude Code cloud session

Most testing happens inside the session: `make test` on every change, `make e2e` for user flows and `make verify` for physics, all with Docker in the session. Staging is for human testing from a browser and for anything that needs real Google sign-in, real email or real payments in test mode. The session does not need Cloudflare credentials, because CI deploys staging on merge. If you later want a session to deploy staging directly, add a Cloudflare API token scoped to the staging Worker as an environment secret in the cloud environment's settings, never pasted into a chat.

## Q5. Claude Code setup, memory and the documents that drive development

Keep the same cloud environment and the same repository; start a fresh session per task; and rewrite the planning documents, because the specification alone will not drive the next nine weeks. Project memory for Claude Code lives in the repository (`CLAUDE.md` and `docs/`), not in a chat project, and your current setup already works that way.

### Same project or new

| Thing | Keep or new | Reason |
| --- | --- | --- |
| Claude Code cloud environment | Keep | It already has Docker, the proxy CA bundle and the network allowances you tuned (ADR-012); a new one means rediscovering them |
| Sessions | New per task, always | A session that outlives a task accumulates stale context; your "one task, one branch, one PR" rule depends on fresh sessions |
| Chat-side project (claude.ai Project with the spec as knowledge) | Optional, new | Useful for product and business conversations; irrelevant to code sessions, which read the repository |
| `CLAUDE.md` and `docs/` | Keep the system, rewrite the content | The structure (PROGRESS, PLAN, ARCHITECTURE, DECISIONS, VERIFICATION) is exactly right; the content still describes a localhost Phase 0 |

### Why the specification is not enough on its own

- It describes what the product should be, not what to build in which order with what exit test. Its own build-order section is a multi-month programme for the whole of Phase 0.
- It contradicts what you built in several places: Cloudflare Workflows, Queues and Durable Objects versus your D1 queue and VPS manager; a fresh Hetzner or AWS VM per paid job versus one host with hardened containers; Razorpay plus Paddle versus whatever you decide in Q8. A session reading the spec without a status map will "fix" working code toward the spec.
- It carries about fifteen `[unverified]` items that a session may treat as facts.
- It knows nothing about the alpha scope cut, the environments, the release train or the legal and payment work.

### The documents to write in week 1 (one session, about a day)

| Document | Content |
| --- | --- |
| `docs/SPEC.md` | The attached specification committed verbatim, with a short preamble: status, phase, and "where this disagrees with ARCHITECTURE.md, ARCHITECTURE.md wins until an ADR changes it" |
| `docs/SPEC-STATUS.md` | One row per feature number in the spec's matrix (1 to 59): built, partial, not built, not for alpha; this is the map that stops sessions rebuilding what exists |
| `docs/PLAN.md` (rewrite) | Nine launch milestones M18 to M26, one per week, each with acceptance tests written as user actions on staging; later milestones as headings only (SCL tool, cylindrical support, code_aster spike, teams) |
| `docs/ARCHITECTURE.md` (extend) | Environments and release train, payments and ledger flow, the organisation data model (planned), the security controls list, the second solver host |
| `docs/DECISIONS.md` (append) | ADRs for: alpha scope, no code_aster at launch, tag-based releases, merchant of record, ISO-aligned-not-certified, D1 queue and VPS kept instead of the spec's Workflows and VM-per-job |
| `CLAUDE.md` (edit) | New first paragraph ("public alpha on 1 January 2027"), a rule "read `docs/SPEC-STATUS.md` before building anything from the spec", rules for feature flags and additive migrations, no billing or auth change without an ADR, updated Commands for staging |
| `docs/RUNBOOK.md` | Deploy, roll back, restore D1, rotate every secret, add a solver host, kill a job, refund, ban, maintenance mode |
| `docs/LAUNCH-CHECKLIST.md` | The go-live list from the last section of this report, ticked in the repository |
| `README.md` | Replace "pre-alpha, Phase 0 in its final gate" with the alpha positioning and the link to the live site |

### A session prompt that works

Paste the milestone task verbatim, then: the acceptance test, the files it touches, whether a physics-critical module or a migration is involved, and "stop and write an ADR if you need a decision not in DECISIONS.md". End with "update PROGRESS.md with the handoff". Your existing CLAUDE.md session routine does the rest.

## Q6. Database, storage and security posture: what "enterprise-grade" means at this stage

Enterprise-grade security at alpha means a written, tested set of controls and honest claims, not a certificate. ISO 27001 certifies a management system (policies, risk register, internal audits, an external auditor) and SOC 2 attests controls over a period; both cost $15,000 to $40,000 and months, and nobody buying an alpha from a one-person company expects them. What they do expect is that you can answer "where is my geometry, who can see it, how is it backed up, what happens when you are breached" in one page with no exaggeration. Build the controls now, publish the page, and buy the certificate when a customer's procurement form demands it.

### Classify the data first

| Class | Examples | Where it lives | Rule |
| --- | --- | --- | --- |
| Customer engineering data (the crown jewels) | STEP files, meshes, decks, results, reports, logos | R2 under `owners/<id>/`, presigned per job | Never readable by staff without an explicit user grant; never used for anything but the user's own jobs; deleted on account deletion |
| Personal data | Email, name, Google picture, IP in logs | D1 `users`, `auth_*`, `events`; Workers logs | Minimise, give notice, export and delete on request; covered by the privacy policy |
| Operational | Jobs, stats, host samples, queue, settings | D1 | Retention limits so the 10 GB cap is never approached by telemetry |
| Financial | Ledger entries, provider event ids | D1 | Append-only; card data never touches your systems (the provider holds it) |
| Secrets | Worker token, Access token, R2 keys, OAuth secrets | GitHub environment secrets, Worker secrets, `/etc/clearfea/manager.env` | Rotated on a schedule and on any suspected exposure; never in chat, logs or containers longer than needed |

### D1 rules

- Keep every query inside the data-access layer with a required owner (today) and organisation id (Q9). Your isolation tests are the control that proves it; keep them growing with every new table.
- The 10 GB per-database cap on the Workers Paid plan cannot be raised. Your schema is already pointers-only; the only tables that can grow without bound are `events`, `job_logs`, `job_stats` and `host_stats`. Give each a retention rule (audit `events` stays, but move entries older than a year to an R2 export) and put the database size on the admin Overview tab.
- Keep the SQL portable (no SQLite-only features) so a move to Postgres through Hyperdrive stays a one-week job if a customer needs it.
- Backups: D1 Time Travel gives 30 days of point-in-time restore on the paid plan. Add a nightly `wrangler d1 export` to a separate `clearfea-backups` bucket whose token is write-only from CI, and do a restore drill into staging in week 8. A backup you have never restored is a hope, not a control.
- Jurisdiction: D1 and R2 accept an `eu` jurisdiction only at creation time. For an Indian company selling worldwide the default placement is fine for alpha; do not promise data residency on the security page until an organisation-level region choice exists (Q9).

### R2 rules

- One bucket per purpose and per environment: `clearfea-files` (customer data), `clearfea-worker-images`, `clearfea-backups`, later `clearfea-public`. Scope every R2 API token to one bucket.
- Job containers receive presigned URLs only, never bucket credentials (true today). Shorten the lifetimes to the job's stop limit plus a small margin, and accept that presigned URLs cannot be revoked on cancel (ADR-098 item 4): short lifetimes are the mitigation.
- No public buckets, CORS limited to the app origin, SHA-256 verified after upload, size caps enforced before the object is written.
- Encryption at rest is Cloudflare-managed AES-256 for R2 and is on by default; D1 is encrypted at rest as well. There are no customer-managed keys. If an enterprise asks for them, the honest answer is self-hosting, which the spec already positions as the sovereignty option.

### Application controls to add before launch

| Control | Status today | Work |
| --- | --- | --- |
| Security headers: strict CSP, HSTS, `frame-ancestors`, Referrer-Policy, Permissions-Policy | Only a sandbox CSP on run files | 1 day; test with the three.js viewer and the Google sign-in redirect |
| Per-host worker tokens, hashed in the `hosts` table; tokens never inside job containers | One shared token, present in containers | 2 days; the manager fetches presigned URLs and passes only those into the job |
| Admin as a database role, Cloudflare Access kept on `/admin`, step-up re-authentication for credit grants and bans | Admin is an environment variable email | 1 day |
| Dependency and secret scanning in CI (Dependabot, `pnpm audit`, `pip-audit`, GitHub secret scanning) | None | half a day |
| Account deletion with a 30-day grace period and R2 purge; export already exists | Missing | 2 days |
| Email verification and Turnstile on sign-up and on run submission once sign-up is open | Allowlist only | 1 day |
| Logs without personal data beyond a user id; 90-day retention | Not stated | half a day |
| Incident response page: detect, contain (rotate tokens, pause the queue, maintenance banner), assess, notify, post-mortem | Missing | half a day of writing |
| Vulnerability disclosure: `SECURITY.md` and a `security@` address | Missing | an hour |

### Legal obligations that apply to you specifically

- India's DPDP Act: the Rules were notified on 13 November 2025 with a phased start; consent-manager provisions begin November 2026 and the main data-fiduciary duties (notice, security safeguards, breach notification to the Data Protection Board and to affected users, data-principal rights) are reported to start in May 2027. Launching in January means you should meet them from day one: a plain-language notice at sign-up, consent you can show, a grievance contact, deletion on request, and a breach procedure. Confirm the dates and the breach-notification wording against the Gazette text with your lawyer.
- GDPR for EU users: privacy policy with a lawful basis, a data processing agreement template for business customers, a subprocessor list (Cloudflare, Google, Contabo, your payment provider, your email and error-tracking providers), export and deletion within a month. Your spec section 14.6 already describes this; build the two self-service routes.
- Terms of service with the alpha disclaimer, the "analysis tool, no compliance verdict" clause, the failed-run and refund policy, and credit validity. Payment providers also require these pages to exist before they approve your account, so write them in week 1.

### Certification roadmap

| Milestone | When | Cost and effort |
| --- | --- | --- |
| Security page, controls above, policies, subprocessor list | Launch | Your time |
| Third-party penetration test of the app and the solver sandbox | 2027 Q2, before the first Team customer | $3,000 to $8,000 for a scoped test |
| SOC 2 Type 1 through a compliance platform (Sprinto is Indian and cheaper than Vanta or Drata) | When the first enterprise security questionnaire arrives | $15,000 to $40,000 in year one, two to three months |
| ISO 27001 | When EU enterprise demand justifies it | $10,000 to $50,000, six to twelve months, shares most controls with SOC 2 |

On the security page, write only what is true: "controls aligned with ISO 27001 Annex A", "infrastructure providers hold ISO 27001 and SOC 2 Type II" (Cloudflare publishes its reports on its trust hub), never "ISO 27001 compliant" or "bank-grade".

## Q7. Admin and user management without compromising user data

The rule that protects users from their own operator is simple: an admin can see metadata and move money, but can open a user's engineering data only when that user has granted it, and every admin action lands in an audit log the user can also see. Your dashboard already follows the first half of this (ids and statistics, never project names, models or results, ADR-127 to ADR-130); the launch work is the second half plus the day-one support tools.

### Identity and roles

| Element | Recommendation |
| --- | --- |
| Roles | `users.role` with `user`, `support`, `admin`, `owner`; the owner is you and the only role that can change roles or delete the organisation. Replace the `ADMIN_EMAIL` variable with a migration that sets your row |
| Admin entry | Cloudflare Access stays on `/admin` and `/internal` after launch, requiring your Google identity with 2-step verification enforced on that Google account. Two independent gates for the most dangerous surface |
| Step-up | Credit grants, refunds, bans, deletions and role changes require a fresh sign-in within the last ten minutes |
| Separation | Admin routes under their own middleware and their own test file; a route not listed in the ROUTES table fails the suite (you already have this pattern) |
| No impersonation at alpha | The spec's model (user opt-in, banner, full audit, admins never impersonated) is right, but it is Phase 1 work. Support in alpha works through "share with support" instead |

### Day-one admin capabilities

| Capability | Exists | Build |
| --- | --- | --- |
| Search users by email or id; see plan, status, wallet, run counts, last sign-in | Yes (Users tab) | Add plan and status columns |
| Grant or refund credits with a mandatory reason, written as a ledger entry and an audit event | No | Yes, week 3 |
| Ban, suspend, unban with reason; suspended users keep data, cannot run | No | Yes, week 3 |
| Delete account on request (30-day grace, then purge D1 rows and R2 prefix) | No | Yes, week 3; the same code path as self-service deletion |
| Job monitor: queued, running, failed; kill, re-queue, reclassify a failure between user and platform with reason (this changes the charge) | Partly (cancel, re-queue, pause) | Add reclassify |
| Host status and lane utilisation per solver host | Yes (Overview, Costs) | Keep |
| Settings: quotas, rates, retention | Yes | Keep |
| Feature flags per user, organisation and global | No | Yes, week 2 |
| Announcement banner and maintenance mode | No | Yes, week 7 |
| Abuse signals: runs per day by user, accounts per IP, identical STEP hashes across accounts, sign-up grant usage | No | Yes, week 6 |
| Audit log of every admin action with who, when, from where | Yes (`events`) | Expose it on the user's own account page as "activity" |

### Protecting engineering data from the operator

- Default: admins never download or open a user's geometry, mesh, results or reports. The dashboard's privacy limits stay.
- "Share with support": the user clicks a button on the project; it creates a time-limited (7 days) read-only grant to the support role; every open is recorded and shown to the user; the grant is revocable.
- No admin export of user files; the only bulk export is the user's own.
- Break-glass: if you must look at data without a grant (a legal demand, an abuse investigation), the procedure is written in the runbook, requires an audit entry with the reason, and the user is told afterwards unless the law forbids it.

### User self-service for alpha

| Feature | Exists | Build |
| --- | --- | --- |
| Google sign-in | Yes, but the OAuth app is in Testing mode with a manual test-user list | Submit the app for verification in week 2: it needs the privacy policy URL, the homepage on your own domain and a verified domain, and takes days to weeks |
| GitHub sign-in | No | Yes, week 3 (one provider in Better Auth; the spec calls it Phase 0 Must) |
| Email and password | No | Skip for alpha; two OIDC providers cover an engineering audience and remove password-reset, breach and credential-stuffing work |
| Open sign-up | No (allowlist) | Replace the allowlist with Turnstile, email verification through the provider, and a disposable-domain blocklist |
| Profile, picture, sessions list with revoke, JSON export | Yes | Keep |
| Account deletion | No | Yes, week 3 |
| Email notifications (run finished, failed, top-up receipt, deletion scheduled) with per-event toggles | No | Yes, week 7, with a transactional email provider and SPF, DKIM and DMARC on your domain |
| Activity page (sign-ins, sessions, support grants, admin actions on the account) | No | Yes, week 3; it is the `events` table filtered by user |

### Abuse control for the free tier

The sign-up grant is the attack surface: a script can create accounts for free compute. Keep the grant small, tie it to a verified Google or GitHub identity, cap runs per day (you have 30), keep one running job per user per lane, and alert on more than three accounts from one IP in a day. Turnstile at sign-up and at run submission is cheap and the spec requires it.

## Q8. Payments: Razorpay or Dodo Payments, and how to build the money path

Use Dodo Payments as merchant of record for every customer at launch, sell prepaid wallet top-ups as one-time payments, and add Razorpay later only if Indian business customers need GST invoices from an Indian entity. The reason is not fees; it is that a merchant of record becomes the legal seller, collects and remits GST, VAT and sales tax in every country, issues the invoices, handles chargebacks and sends you a payout. With Razorpay you are the seller of record for every transaction, which means your own GST invoicing, your own foreign VAT exposure and your own dispute handling. For a solo founder that is the largest avoidable blunder class in this plan.

### The options as they stand in late 2026

| Provider | Role | Indian customers | International customers | Fees (published, verify before signing) | Tax and invoices |
| --- | --- | --- | --- | --- | --- |
| Dodo Payments | Merchant of record | UPI, cards, net banking in INR | Cards and local methods in 220+ countries | About 4 % + 15 ¢ for India domestic, international adds about 1.5 %, subscriptions add 0.5 % | Dodo computes and remits tax and issues the invoice; you receive a payout |
| Razorpay | Payment aggregator (you are the seller) | Everything, best domestic coverage | International cards at about 3 % plus GST; bank transfers at about 1 % through its export account; received the RBI cross-border licence in December 2025 | About 2 % plus GST on the fee domestically | You register for GST, issue every invoice, file returns, handle exports under a Letter of Undertaking and keep the forex certificates |
| Stripe | Aggregator | Invite-only for new Indian businesses since May 2024; video KYC required from January 2026 | Yes if you get in | Standard Stripe fees | You are the seller |
| Paddle | Merchant of record | Limited Indian methods | Strong | About 5 % + 50 ¢ | Paddle handles tax |

The fee difference between Dodo and Razorpay on a domestic transaction is about two percentage points of revenue. On ₹10 lakh of annual top-ups that is ₹20,000, less than one month of a chartered accountant handling GST returns and foreign VAT questions. Revisit when annual revenue passes about ₹50 lakh or when a customer insists on an Indian GST invoice for input credit.

Two questions to ask Dodo in writing before you sign: how an Indian GST-registered business customer is invoiced (whether a tax invoice they can claim credit on is issued, and by which entity), and which entity pays your payouts, so your accountant can treat them correctly as export of services under a Letter of Undertaking.

### Why the prepaid wallet is the right launch model

- One-time payments only: no recurring mandates, no RBI e-mandate rules on Indian cards, no dunning, no failed renewals.
- Your ledger already exists: integer micro-credits, append-only, running balance, charges written in the same batch as job completion.
- Price transparency matches the spec: a published rate per machine size in credits and in ₹ and $.
- Subscriptions (Pro, Team) can come in Phase 1 through the same provider.

### Money path design

1. The user picks an amount (minimum ₹1,000 or $20 as the spec says) on the wallet page; the API creates a `topups` row (`pending`) with the user id and an idempotency key, then redirects to the provider's hosted checkout with that id as metadata.
2. The provider sends a webhook. The handler verifies the signature, stores the raw event with its provider event id (unique index), answers 200 immediately, and only then posts the ledger entry `topup` referencing the event id. Duplicates and replays are rejected by the unique index. Never credit the wallet from the browser redirect.
3. A failed or refunded payment posts a reversing entry. A chargeback posts a reversing entry, suspends runs until the balance is positive, and raises an admin alert.
4. Platform-fault runs are refunded in credits automatically (exists). Money refunds are only for unused top-ups within 14 days and are done through the provider's dashboard, then mirrored in the ledger.
5. Daily reconciliation job: the sum of provider payouts and fees equals the sum of `topup` entries less refunds; any difference raises an alert on the admin Overview tab.
6. Holds: at submit, refuse if balance is below the estimate (exists). Charge actual seconds on completion. Allow a small negative balance at the end of a run rather than killing it, and block new runs until topped up.

### Ledger additions

| Column or table | Purpose |
| --- | --- |
| `ledger_entries.kind` | `topup`, `charge`, `refund`, `grant`, `adjustment`, `chargeback`, `storage` |
| `ledger_entries.external_ref` (unique when present) | Provider event id or admin action id; the idempotency key |
| `ledger_entries.actor` | `system`, `user:<id>`, `admin:<id>` |
| `topups` | Amount, currency, provider, provider checkout id, state, timestamps |
| `provider_events` | Raw webhook payloads, verified flag, processed timestamp |

### Price of a credit

Today one credit buys one hour of the medium lane and new users get 100 credits. Before launch, decide the money value from your real costs: the VPS is about $17 per month, the solve lane runs one job at a time, and the spec's target is a 2.5 to 3× markup over compute cost. Publish the rate in ₹ and $ per hour of the medium lane, with the free tier's quota separate from the paid rate. Re-fit the estimator from live timings before launch (your parked idea: estimates run up to 8× high), because an estimate is now a quoted price.

### Sequencing that people get wrong

- Legal pages first: Dodo and Razorpay both check that terms, privacy, refund and contact pages exist on your domain before approving the account. Write them in week 1.
- Entity and bank account first: provider KYC takes one to three weeks and needs the registered business, PAN, GST registration (needed anyway for a Letter of Undertaking on exports) and a current account.
- Test mode on staging, with webhooks per environment, before any production key exists.
- A chartered accountant before the first paid transaction: GST registration, the Letter of Undertaking, the SAC code for the service (sources disagree between 998313, 998314 and 998315; your accountant decides), and how payouts are booked.

### What to publish on the pricing page

Rates per machine size, what is metered (mesh and solve seconds, storage above the free allowance), the free tier limits, the failed-run policy (platform faults never charged), the minimum top-up, credit validity (12 months), and the refund rule. Users forgive a high price more easily than a surprise.

## Q9. A data model that survives public, private, team and enterprise use

Add organisations to the schema now and show only personal workspaces in the alpha UI. The cheapest moment to put an `org_id` on every table is before public users exist; the most expensive is after a thousand projects live under `owners/<user id>/`. Everything the spec's section 14 describes (spaces, roles, sharing modes, org materials, budgets, region) hangs off this one change.

### Entities

| Table | Purpose | Key columns |
| --- | --- | --- |
| `orgs` | The tenant. Every user gets a personal org at sign-up (`kind = personal`); teams and enterprises are `kind = team` | `id`, `kind`, `name`, `plan`, `region`, `retention_days`, `policies` (JSON: may publish publicly, may share links), `created_at` |
| `org_members` | Who belongs where, with the spec's role set | `org_id`, `user_id`, `role` (`owner`, `admin`, `member`, `viewer`), `invited_by`, `joined_at` |
| `projects` | Container; the unit of sharing | `id`, `org_id`, `created_by`, `visibility` (`private`, `org`, `link`, `public`), `deleted_at` |
| `project_shares` | Per-project grants beyond org membership | `project_id`, `subject_kind` (`user`, `org`, `link`, `support`), `subject_id`, `permission` (`view`, `copy`, `edit`), `expires_at`, `created_by` |
| `geometries`, `simulations`, `meshes`, `runs`, `views`, `report_*` | As today, plus `org_id` denormalised for cheap scoping and `project_id` as the authority |  |
| `materials` | Library, user and organisation tiers | `owner_kind` (`library`, `user`, `org`), `owner_id` |
| `ledger_entries`, `topups` | Wallet per org, not per user; a personal org is the user's wallet | `org_id` |
| `invitations` | Email invitations with token hash and expiry | `org_id`, `email`, `role`, `token_hash`, `expires_at` |
| `events` | Audit, already present | add `org_id` |
| `api_keys` (Phase 1) | Scoped keys | `org_id`, `user_id`, `scopes`, `hash`, `last_used_at` |

### The migration trick that avoids moving files

Make each personal org's id equal to the user's id. Then `owners/<id>/` in R2 is already the personal org's prefix, every existing row gets `org_id = owner_id` in one migration, and new team orgs use `orgs/<org id>/`. No object moves, no downtime.

### Authorisation in one place

- One policy function, `can(user, action, resource)`, resolves org membership, project shares and link tokens, and every route handler calls it; raw ownership checks in handlers are removed. The spec's role matrix (section 14.3) becomes a table-driven test that enumerates every role against every action.
- Keep the D1 trigger pattern that blocks cross-org links (migration 0029) and extend it to every table that gains `org_id`.
- Visibility semantics: `private` is org members by role; `org` is every member of the org; `link` is anyone holding an unguessable token (your per-run share link today); `public` is the gallery, explicit and reversible, Phase 1.

### Enterprise fields you add now and use later

| Field | Used by |
| --- | --- |
| `orgs.region` | Storage jurisdiction and solver host choice per org; a bucket per region and a host per region when a customer pays for it |
| `orgs.retention_days` | Per-org retention instead of one global setting |
| `orgs.policies` | "Members may publish", "link sharing allowed", "export allowed for viewers" |
| `orgs.sso_domain` (null) | Phase 2 SAML; costs nothing to reserve |
| `org_members.role = viewer` | Reviewers who read reports and never run |
| Ownership transfer and offboarding | Removing a member forces an inheritor for their projects (spec 14.5); build the procedure in the runbook before the UI |

### Schema hygiene that makes this portable

- Time-sortable ids (ULID) for every new table; UTC ISO timestamps; foreign keys with explicit `ON DELETE` rules; an index on `(org_id, created_at)` for every list query.
- Runs stay frozen snapshots (your hard rule); sharing never copies a run, it grants access to it.
- Soft delete with the 30-day trash you already have, applied per org.
- Export per org (STEP, setup JSON, decks, results bundle, reports) as one background job; it is also your GDPR and DPDP portability answer.

### What ships in the alpha versus later

| Now (schema and policy) | Phase 1 (UI) |
| --- | --- |
| `orgs`, `org_members`, `org_id` everywhere, personal orgs, `can()` policy, run share links, "share with support" grant | Team creation, invitations UI, spaces, org materials and report templates, per-member budgets, public gallery, API keys |

## Q10 and Q11. Compute for free and paid runs, local compliance, and whether you need a separate scheduler machine

Keep the model you have proven (a VPS running the compute manager with one hardened container per job), add a second host so free and paid work never share a lane, and do not build a separate scheduler, watcher or transfer machine. The Cloudflare Worker already is the scheduler and watcher, D1 already holds the queue state, and files already move directly between the browser, R2 and the solver host through presigned URLs. Nothing needs an always-on EC2 instance.

### Topology for the alpha

| Component | Where | Role |
| --- | --- | --- |
| API and control plane | Cloudflare Worker (serverless, always on) | Accepts jobs, stores queue state in D1, enforces quotas and balance, runs the per-minute cron (lost jobs, host check-in timeout) and the daily sweep |
| Paid solver host | Contabo VPS 8 (the current one) | Solve lane 6 cores, 17 GB; light lane for import, mesh and report |
| Free solver host | A second, smaller Contabo VPS (for example 4 to 6 cores, 12 GB) | Community lane with a smaller memory lane, which caps model size through the estimator automatically |
| Staging solver host | A small Contabo VPS (Q4) | Staging only |
| Storage and transfer | R2 with presigned URLs | Browser uploads go straight to R2; the host fetches inputs and uploads outputs itself; the API never proxies bytes |
| Scheduling | None extra | The manager on each host pulls work; the Worker's cron catches silent hosts and lost jobs within two minutes |

The manager already supports lanes, fairness, re-queue of machine faults and host check-in. The additions are a `lane` or `tier` column on `hosts` and on `machine_sizes`, so a job is claimed only by a host of its tier, and a second `manager.env`. Both are small.

### Why not a scheduler machine

- Stateless control plane: every queue decision reads D1 and writes D1; there is nothing to keep in memory on a box.
- The watcher exists: the per-minute cron fails jobs of a silent worker and re-queues machine faults (ADR-108, ADR-122), and `make kill-check` proves it.
- A long-lived scheduler VM is one more thing to patch, monitor and secure, with no benefit until you run per-job cloud VMs, which the spec places in Phase 1 and the parked AWS launcher needs a full review for (ADR-106).

### Free tier on its own host

- A free job that takes the solve lane for 13 hours blocks every paying user if both share a host. Separate hosts make the free tier a fixed monthly cost with no effect on paid latency.
- Free lane limits for alpha: keep 30 runs per day and one running job, add a wall-clock kill of 10 to 15 minutes on the free host (the spec's Community tier uses 180 s solve and 300 s job; start looser, tighten from data), raw results deleted after 7 days, storage allowance 1 GB.
- The free host also runs the nightly verification suite when idle, which is the spec's design and makes the dossier page nearly free.

### Capacity and when to add hosts

One solve at a time per host is a queue, and at alpha scale (tens of users) it is fine. Put queue wait time on the admin Overview tab; when the paid lane's 95th-percentile wait exceeds about ten minutes for a week, add a host by the runbook procedure (bootstrap script, service, token, `hosts` row). Per-job cloud VMs on Hetzner or AWS with the spec's fresh-VM isolation come after the alpha, when demand is measured rather than guessed.

### Local compliance: is data residency required now?

No. India has no general data-localisation requirement for engineering data; the DPDP Act permits cross-border transfer except to countries the government restricts by notification; the Reserve Bank's payment-data localisation applies to the payment provider, which is why card data must never touch your systems. For EU users, GDPR requires a lawful transfer mechanism, which Cloudflare's and your other providers' data processing agreements with standard contractual clauses supply. What you must do:

1. Know and publish where data sits: the Cloudflare account's default placement for D1 and R2, and the region of each Contabo VPS (check the region you chose; Contabo publishes its data-centre list).
2. Keep the subprocessor list current: Cloudflare, Contabo, Google (sign-in), the payment provider, the email provider, the error-tracking provider.
3. Offer a region choice per organisation only when a paying customer asks, using `orgs.region`, an `eu` jurisdiction bucket and a host in that region. Do not promise it earlier.
4. Keep export-controlled work out of scope, as the spec's non-goals say; self-hosting is the answer for those users.

### Hardening to add on the hosts

- Egress allowlist on job containers (R2 endpoint and the API only) through host firewall rules; today containers sit on a bridge network with no published ports but unrestricted outbound.
- Per-host worker tokens and tokens out of containers (Q6).
- gVisor or Firecracker on the free host later; the dropped capabilities, read-only root, no-new-privileges and memory limits you already have are the right first layer.
- Unattended security updates are on; add a monthly reboot window announced on the status page.

### Cost picture

Three VPS hosts cost roughly $30 to $45 per month in total, Cloudflare Workers Paid is $5 plus R2 and D1 usage, and there is no auto-provisioning that can run away. That is an advantage at alpha: your worst-case monthly bill is known before you launch.

## Q12. Everything else a SaaS needs

Most first-time SaaS blunders are not in the code. They are a missing refund policy when the first chargeback arrives, an email domain that lands in spam, a backup nobody restored, a domain that expires, or a founder who cannot take Christmas off because the only solver host died. The table is the inventory; the weeks refer to the plan in the next section.

| Area | What to put in place | Tooling that fits your stack | Week |
| --- | --- | --- | --- |
| Company and finance | Registered entity (a private limited company or LLP limits your personal liability; a proprietorship does not), current account, GST registration, Letter of Undertaking for exports, bookkeeping, a chartered accountant who has seen SaaS exports | Zoho Books or a CA's own tools | 1 |
| Name | Trademark search in IP India class 42, EUIPO and USPTO; domain purchase; GitHub organisation name | Registrar, registries | 1 |
| Legal pages | Terms of service (alpha disclaimer, no-verdict clause, failed-run and refund policy, credit validity), privacy policy (DPDP and GDPR), acceptable use (no export-controlled data, no user executables), data processing agreement template, subprocessor list, open-source licence page (AGPL for ClearFEA, GPL-2.0 for CalculiX, GPL with exception for Gmsh) | A lawyer's review of the drafts; templates from GDPR.eu and the spec's section 18 | 1 to 2 |
| Error tracking | Capture Worker, web and manager exceptions with release tags so a tagged deploy can be blamed | Sentry (free tier, Workers integration) | 2 |
| Logging and metrics | Workers Logs is on; add structured request ids, job-stage timings and cost per job to the admin Overview | Workers observability, `job_stats` | 2 |
| Uptime and status | External pinger on the health endpoint every minute, phone alert on two failures; public status page fed by the pinger and your announcements | Better Stack or UptimeRobot plus a status page (both have free tiers) | 2 |
| Transactional email | Verified sending domain with SPF, DKIM and DMARC; templates for welcome, run finished or failed, top-up receipt, deletion scheduled, new sign-in; per-event toggles | Resend, Postmark or Amazon SES | 7 |
| Product analytics | Cookieless page analytics; product events in the `events` table for the funnel sign-up, first upload, first run, first report, first top-up | Cloudflare Web Analytics; your own `events` | 7 |
| Support | A `support@` shared inbox, an in-app feedback link, GitHub Discussions for the community, a published response time, a short FAQ | GitHub Discussions, any shared inbox | 7 |
| Documentation | A docs site from the guide you already ship: first run, units, loads and supports, interpreting results, the failed-run policy, API later | Static site on Cloudflare Pages at `docs.clearfea.com` | 8 |
| Onboarding | Tutorial project pre-loaded on first sign-in, two sample STEP files, a five-minute video, empty-state text in every panel | Exists in part (tutorial download) | 7 |
| Marketing site | Landing page with pricing, security page, docs, changelog, contact; one honest "what works, what does not yet" page for the alpha | Static pages served by the same Worker | 8 |
| Backups and recovery | D1 Time Travel plus nightly export to a backups bucket; a restore drill on staging; the self-host compose stack as the disaster-recovery target (spec 17.10) | `wrangler d1 export`, CI cron | 8 |
| Edge security | Cloudflare WAF managed rules, bot fight mode, Turnstile on sign-up and run submission, rate limits (exists) | Cloudflare dashboard | 6 |
| Cost control | Cloudflare usage notifications, a monthly cost review on the admin Costs tab (exists), no auto-provisioning until Phase 1 | Cloudflare notifications | 6 |
| Open-source hygiene | Public repository checklist (Q3), `SECURITY.md`, issue and PR templates, releases with notes, a `CITATION.cff` for academic users | GitHub | 8 |
| Accessibility | Keyboard navigation of tree and panels, labels on form fields, legend values as a table; the VPAT comes when a university asks (spec 13.8) | Manual pass | post-launch |
| Launch communications | Email the closed-beta testers first, then a waitlist, then public posts; one feedback form; a changelog entry per release | Your own site, LinkedIn, the CalculiX and PrePoMax communities | 9 |
| You | Decide your support hours and write them on the site; keep the runbook current; plan one day a week with no sessions; the Christmas week is the freeze, not a sprint |  | every week |

Three of these deserve emphasis. First, email deliverability: set up the sending domain in week 2 even though notifications ship in week 7, because DMARC reputation takes time. Second, the status page and the uptime pinger are what turn a solo founder's outage from a mystery into a known event with a timeline; they cost nothing. Third, the restore drill: schedule it, do it on staging, and write down how long it took.

## The nine-week plan to 1 January 2027

The plan front-loads everything with an external lead time (entity, payment approval, Google app verification, domain, legal) and everything that makes later weeks testable (staging, error tracking), then does money, then polish, then hardening, and freezes before Christmas. Each week is one milestone in `docs/PLAN.md` with the exit test written as something you do on staging. A drawn timeline follows the table.

| Week | Dates | Milestone | Exit test on staging | Cut line if behind |
| --- | --- | --- | --- | --- |
| 1 | 2 to 6 Nov | Foundations: entity decision and payment-provider application, domain and trademark check, tag `v0.9.0-beta`, split `deploy.yml` into staging and tagged production, branch protection, docs reset (`SPEC.md`, `SPEC-STATUS.md`, `PLAN.md`, ADRs, `CLAUDE.md`), legal page drafts | A tag deploys production; a merge to `main` does not | None; everything here is a prerequisite |
| 2 | 9 to 13 Nov | Staging and observability: staging Worker, D1, R2, secrets, Access, staging VPS host; Sentry; uptime pinger and status page; email domain with SPF, DKIM, DMARC; `feature_flags` table; security headers; Google OAuth app submitted for verification | You sign in to `staging.clearfea.com`, run a job on the staging host, and see its trace in Sentry | PR previews |
| 3 | 16 to 20 Nov | Accounts: `orgs` and `org_members` migration with personal orgs, the `can()` policy, admin as a database role, GitHub sign-in, open sign-up with Turnstile and email verification, account deletion with grace period, activity page, admin credit grant, refund and ban | A stranger signs up with GitHub, runs the tutorial, deletes the account; you grant credits with a reason and see it in the audit log | GitHub sign-in |
| 4 | 23 to 27 Nov | Security hardening and hosts: per-host worker tokens, tokens out of job containers, container egress allowlist, dependency and secret scanning, nightly D1 export to the backups bucket, incident response page, `/security-review` of auth and admin; second production host for the free lane with tier-based claiming | A free job and a paid job run at the same time on different hosts; a backup exists in the bucket | Egress allowlist |
| 5 | 30 Nov to 4 Dec | Payments I: provider test mode on staging, `topups` and `provider_events` tables, webhook with signature check and idempotency, ledger kinds, wallet page, daily reconciliation job | A test top-up credits the wallet once even when the webhook is replayed; a test refund reverses it | None |
| 6 | 7 to 11 Dec | Payments II and pricing: credit price decided, estimator refitted from live timings, pricing page, free tier quotas on the free host, abuse signals, WAF and Turnstile on production, usage CSV export, production keys as soon as the provider approves | The pricing page, the estimate card and the ledger agree on the cost of one run | Usage export |
| 7 | 14 to 18 Dec | Product polish: onboarding and tutorial project, empty states, an audit of every error message, email notifications with toggles, announcement banner and maintenance mode, verification record block in the report, mesh quality badge | A beta tester completes STEP to report without asking you anything | Mesh quality badge, then email notifications (keep in-app) |
| 8 | 21 to 24 Dec | Hardening: `make verify` and `make e2e` on the release tag, restore drill into staging, load test with ten concurrent users, docs site, marketing site and security page, repository made public, legal pages final after lawyer review | Restore from last night's backup in under one hour; verification 358 of 358 | Docs site (link the in-repo guide instead) |
| 9 | 28 to 31 Dec | Freeze and cutover: production on `clearfea.com`, Access removed from public routes, live checks green, closed-beta testers invited to production, launch checklist ticked, announcement drafted | Every checklist item ticked by 30 December | Nothing new ships; only fixes |
| 10 | 1 to 8 Jan | Soft launch on 1 January to testers and the waitlist; public posts on 4 January after three quiet days; daily review of Sentry, queue wait and reconciliation |  |  |

*(The drawn timeline of these nine milestones is in the living copy of this report linked at the top; the table above carries the same dates.)*

Weeks 1 to 6 carry every external dependency and all of the money path; weeks 7 and 8 are the only feature polish; the dashed line is the soft launch.

### Contingencies

- Payment approval slips past week 7: launch with the free tier and take top-ups by bank transfer with a manual credit grant from the admin dashboard; switch the wallet page to the provider when approved.
- Google verification slips: GitHub sign-in becomes the primary button and Google stays available to the test-user list.
- Two or more weeks of slip: keep 1 January for the testers' soft launch and move the public announcement to 15 January. Do not announce a public date until week 8 is green.

### What this plan deliberately leaves out

Stress linearisation, cylindrical support, the report builder UI, the Messages pane, mesh fineness slider, participation factors, teams UI, public API, code_aster, per-job cloud machines. They are the first post-launch milestones, in roughly that order for pressure-vessel users, and they stay in `PLAN.md` as headings so nobody forgets them.

## Go-live checklist and the blunders to avoid

Copy the checklist into `docs/LAUNCH-CHECKLIST.md` and tick it in the repository; the blunder table is what the checklist is protecting against.

### Checklist

- [ ] Production deployed from a tag with `make verify` and `make e2e` green on that tag
- [ ] `clearfea.com` live, old host redirecting, Google and GitHub sign-in working on the new domain
- [ ] Cloudflare Access removed from public routes, present on `/admin` and `/internal`
- [ ] Terms, privacy, refund, acceptable use, security and pricing pages published and linked from the footer and the sign-up screen
- [ ] Payment provider in live mode; one real top-up by you, credited once, refunded, and both visible in the ledger and the provider dashboard
- [ ] Reconciliation job ran against yesterday and reported zero difference
- [ ] Free host and paid host both checking in; a job of each tier completed in the last hour
- [ ] Sentry receiving events from Worker, web and manager with the release tag
- [ ] Uptime pinger alerting your phone; status page public and linked
- [ ] Last night's D1 export present in the backups bucket; restore drill done this month
- [ ] Secrets rotated in the last 30 days; no secret present in any job container
- [ ] Branch protection on; repository public; `SECURITY.md` and disclosure address live
- [ ] Runbook covers deploy, roll back, restore, rotate, add host, kill job, refund, ban, maintenance mode
- [ ] Admin account is a database role with step-up; `ADMIN_EMAIL` variable removed
- [ ] Account deletion tested end to end, including the R2 purge after the grace period
- [ ] Email notifications delivered to Gmail and Outlook test inboxes, not spam
- [ ] Quotas, rate limits and Turnstile verified on production
- [ ] Estimator refitted; pricing page, estimate card and ledger agree
- [ ] Subprocessor list current; privacy policy names every provider in it
- [ ] Support inbox and feedback link working; response time published
- [ ] Announcement, changelog entry and tester email drafted; a quiet-period plan for the first three days

### Blunders a first-time SaaS founder makes, and the guard for each

| Blunder | How it happens | Guard in this plan |
| --- | --- | --- |
| Crediting the wallet from the browser redirect | The success page calls an API that adds credits; anyone can call it | Credits are posted only from a verified, deduplicated webhook (Q8) |
| Double-charging or double-crediting on webhook retries | Providers retry and reorder events | Unique index on the provider event id; append-only ledger |
| Being the seller of record without knowing it | Choosing an aggregator and discovering GST invoicing and foreign VAT after the first sale | Merchant of record at launch; accountant before the first transaction |
| Shipping to production on every merge | Convenient during the beta, fatal with paying users | Tag-based production with required approval |
| A migration that cannot be rolled back | Dropping a column in the same release that stops using it | Additive, two-step migrations |
| Secrets in containers, chats or logs | Tokens passed for convenience | Per-host tokens, presigned URLs only, environment secrets, log rules |
| A backup never restored | The export job runs; nobody checks it opens | Restore drill in week 8, repeated monthly |
| Over-claiming on the security page | "ISO 27001 compliant", "bank-grade" | Write only the controls you run; cite your providers' certifications as theirs |
| Free tier starving paid users | One host, one lane, one long free job | Separate hosts per tier |
| Launching with the admin as an environment variable | It worked in the beta | Role in the database, step-up, audited |
| Promising data residency or uptime you cannot deliver | A sales conversation | Only what `orgs.region` and the status page can show |
| Estimates that are wrong by 8× becoming prices | The parked idea nobody refitted | Estimator refit in week 6 is a launch blocker |
| Building code_aster, SCL and teams before launch | Each is in the spec; each is weeks | The alpha scope and the cut lines |
| No one to call on 2 January | Solo founder, holiday week | Freeze in week 9, status page, maintenance mode, three quiet days |

## Assumptions this report makes, and the questions only you can answer

I proceeded on the assumptions below rather than blocking the report on them. Where an answer differs, the affected section says what changes.

| Assumption | If it is wrong |
| --- | --- |
| You operate, or will register before launch, an Indian business entity with GST registration and a current account | Payment-provider KYC cannot start; week 1 and the payments weeks move. A sole proprietorship can onboard but leaves you personally liable |
| Your customers are Indian and international engineers, with India as the first market and pressure-vessel users as the first segment | If international is first, the merchant-of-record case is even stronger; if India B2B is first, plan Razorpay earlier for GST invoices |
| Infrastructure budget of under about $100 per month and a one-off budget of a few hundred dollars for a lawyer's review and an accountant | A larger budget buys the penetration test earlier and a Hetzner dedicated box for the free tier; a smaller one means one host with lane limits |
| "Public alpha" with real top-ups and a free tier is acceptable to you as the 1 January deliverable | If you require the spec's full Phase 0 public release (SCL tool, report builder, Messages pane), the honest date is late Q1 2027 |
| code_aster is a strategic direction, not a launch requirement | If a launch customer needs shells, the code_aster shell route is a Q2 2027 item and the customer should be told so |
| You are willing to make the repository public at launch, as the AGPL requires for a hosted service | If not, the licence or the hosting model must change, and that is a lawyer conversation |
| The current Contabo VPS region and Cloudflare account stay | A region change is a new host and a new bucket, both covered by the runbook |
| The two or three beta colleagues can test staging weekly from week 3 | Without testers, week 7's exit test cannot be run; recruit two more engineers now |

### Questions for you

1. Entity and tax: do you already have a registered company, GST registration and a Letter of Undertaking, or is that week 1 work?
2. Budget: what monthly infrastructure spend and what one-off professional fees (lawyer, accountant, penetration test) are acceptable?
3. Scope label: is "public alpha with payments" acceptable for 1 January, with the full Phase 0 release following, or must the launch carry the spec's full public-release feature set?
4. First customers: who are the ten people you expect to pay first, and do they need stress linearisation on day one? That decides whether the SCL tool moves ahead of email notifications.
5. Payments: are you comfortable with a merchant of record taking about two percentage points more than Razorpay in exchange for handling tax and invoices, and will your accountant confirm the payout treatment?
6. Free tier: do you want the spec's Community tier (private projects, node cap, daily run cap) or a simpler time-limited trial credit?
7. Public repository: is anything in the git history (test models, client files, screenshots) that must not be public?
8. Hosts: which Contabo region is the VPS in, and may I plan on two more small VPS instances (staging and free lane)?
9. Testers: can you commit two to four engineers to a weekly staging session from mid-November?
10. Name: has the "ClearFEA" trademark search been done, and is `clearfea.com` available to you?

### Sources consulted for time-sensitive facts

- [Razorpay international payments](https://razorpay.com/accept-international-payments/) and the [RBI cross-border licence report](https://www.business-standard.com/amp/companies/news/razorpay-rbi-pa-cb-licence-approval-cross-border-payments-india-fintech-125120200556_1.html)
- [Dodo Payments pricing](https://dodopayments.com/pricing)
- [Stripe: accounts are invite-only in India](https://support.stripe.com/questions/stripe-accounts-are-invite-only-in-india) and [video KYC for India onboarding](https://support.stripe.com/questions/video-kyc-for-india-onboarding)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/), [R2 data security](https://developers.cloudflare.com/r2/reference/data-security/), [R2 data location](https://developers.cloudflare.com/r2/reference/data-location/)
- [Cloudflare Containers general availability](https://developers.cloudflare.com/changelog/2026-04-13-containers-sandbox-ga) and [Workflows limits raised](https://developers.cloudflare.com/changelog/post/2026-04-15-workflows-limits-raised/index.md)
- [code_aster official containers](https://github.com/codeaster/container) and [Simvia code_aster images](https://hub.docker.com/r/simvia/code_aster)
- [DPDP Rules 2025 notified](https://www.mondaq.com/india/data-protection/1708164/digital-personal-data-protection-rules-2025-notified) and [SCC Online summary](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/)
- [SOC 2 for startups](https://www.surecloud.com/blog-hub/soc-2-for-startups) and [ISO 27001 cost and timeline](https://consilien.com/news/iso-27001-certification-cost-timeline)
- [GST treatment of SaaS exports](https://tallysolutions.com/gst/gst-software-saas-exports-international-clients/) and [SAC codes for export of services](https://www.winvesta.in/blog/businesses/sac-code-for-export-of-services-2026-list)

Fees, dates and limits above were read from these pages on 31 October 2026 and change often; confirm each before signing or publishing.
