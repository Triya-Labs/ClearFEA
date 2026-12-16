# Restore drills

SPEC 17.7 rule 6 and 17.10 ask for a restore drill before a server is opened to users and after every release whose migrations rebuild a table or move data (ADR-280). How to do one on a deployed server is in [DEPLOYMENT.md](DEPLOYMENT.md) section 7.8. This file records the drills done on this repository's own servers, newest first, each with what it showed and what it could not; an operator of another server keeps their own record.

## A drill on a local server

From the repository's root, with `make dev` running (a `VERIFY_TOKEN` of 32 characters or more in `apps/api/.dev.vars`, CLAUDE.md, "Examples"):

1. Fill it: `cd verification && CLEARFEA_VERIFY_TOKEN=<it> uv run --project ../worker --locked python -m harness.examples --api http://127.0.0.1:8787 --cases` (the verification and acceptance cases), then the same without `--cases` (the examples).
2. Export: `curl 'http://127.0.0.1:8787/__scheduled?cron=30+2+*+*+*'`. The API's log says `Exported the database to database-exports/<day>.sql: ...`.
3. Take the two files out of local R2, in `apps/api`: `pnpm exec wrangler r2 object get clearfea-files/database-exports/<day>.sql --local --file <dir>/<day>.sql`, and the same for `<day>.json`.
4. Load the export into an empty database: `pnpm exec wrangler d1 execute DB --local --persist-to <empty folder> --file <dir>/<day>.sql -y`.
5. Check it: `node scripts/restore-check.mjs <dir>/<day>.json DB --local --persist-to <that folder>`.
6. Use it: copy `apps/api/.wrangler/state/v3/r2` into `<that folder>/v3/`, start a second server on it (`pnpm exec wrangler dev --persist-to <that folder> --port 8791 --inspector-port 9231 --test-scheduled`), and ask both servers every visitor route of every record in the system space (`GET /api/examples`, then `GET /api/visit/<id>/...`): each answer must be the same. Then export the restored database on the second server (step 2 on port 8791, step 3 with `--persist-to <that folder>`) and compare the two `.sql` files byte for byte. Stop the second server.

## Drills

| Date | Server and release | Export | Restore | Check | Compared |
| --- | --- | --- | --- | --- | --- |
| 2026-12-16 | Local `make dev`, the branch of M24.8 on `main` 3a57637 with the second reading's fixes (rows read children first, pages cut by bytes), migrations up to 0059; filled with 45 verification and acceptance cases (662 of 662 checks passed) and the 12 examples (148 of 148) | 36 tables, 1,351 rows, 5,751,236 bytes in 2,091 lines, 1.4 s; longest statement 39,927 bytes, so no text was put in pieces | `wrangler d1 execute --local --file`: 4.7 s. Python's SQLite 3.53.1 read the same rows (the drill before the fixes, the same lines in another order) in 1.1 s | `restore-check.mjs`: all 36 tables and 1,351 rows agree, the last migration is the export's (0059), quick_check ok, no row names a missing one; 1.5 s | 57 records of the system space, 16 visitor routes each: 912 answers, every one 200 and identical on both servers (181 MB, the run reports' PDFs among them); the restored database's own export is byte for byte the first (SHA-256 `1d6820acb451d57d...`). The same held before the fixes (export 0.5 s, SHA-256 `bcecc374f55c9106...`) |

**What the local drill cannot show.** D1's import on Cloudflare (`--remote`), a multipart upload to R2 itself (the tests run it in Cloudflare's local emulation), and the time and the 1,000 queries of one invocation on a database of a real server's size. Those are shown by the first drill on a deployed server, which is due before a server of this project is opened to users (`PROGRESS.md`, "Maintainer to-do").
