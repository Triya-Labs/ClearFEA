# Deploying your own server

How to run ClearFEA on your own accounts for your own engineers: the website, API, database and files on your own Cloudflare account and domain, and the solver on a server of your own (SPEC 17.11, 17.12). Written for someone who is not a DevOps engineer: every step says where to click and what to copy where. You do the setup once. After that, a release goes live when you start **Deploy your own** by hand in your copy of the repository with a release tag (7.1, ADR-171).

What self-hosting covers, and what it does not, is in [SELF_HOSTING.md](SELF_HOSTING.md), which also has the one-command local mode (`make dev`) for development and evaluation on one machine. Running your server day to day (inviting, removing, settings, the solver host) is in [ADMIN_GUIDE.md](ADMIN_GUIDE.md).

This repository deploys nothing by itself and holds no deployment secrets (SPEC 17.12). You deploy from **your own copy** of it: a fork, or a repository of your own that you push this code to. Every secret and variable below goes into your copy's settings, and every Cloudflare, Google and server resource is your own.

Throughout this guide, `fea.example.com` stands for your site's domain and `example.com` for the domain (Cloudflare calls it a zone) it belongs to. Put your own in their place.

## What you are setting up

| Piece | Service | What it does | Monthly cost |
| --- | --- | --- | --- |
| Website, API, sign-in | Cloudflare Workers (Paid plan) | Serves the landing page and the app at your domain, runs the API | $5 at the time of writing |
| Database | Cloudflare D1 | Projects, simulations, runs, ledger, allowlist, events, statistics; every change of the last 30 days kept by Cloudflare's Time Travel (7.8) | Included |
| Files | Cloudflare R2 | STEP files, meshes, results, reports, the worker image and each night's export of the database (7.8) | Free up to 10 GB |
| Hiding the site (optional) | Cloudflare Zero Trust (Access) | Only people and machines you let in reach the site (ADR-111) | Free plan |
| Google sign-in | Google Cloud (OAuth client) | "Sign in with Google" | Free |
| GitHub sign-in (optional) | GitHub (OAuth app) | "Sign in with GitHub", beside Google or instead of it (M19.8) | Free |
| Solver host | A VPS or server of your own, 8 vCPU and 24 GB as measured (4.1) | Always on; its compute manager takes jobs from the API and runs each in its own container (ADR-106, ADR-107) | Your provider's price |
| Deploys | GitHub Actions in your copy of the repository | Tests and deploys the release tag you type in when you start it by hand | Within the minutes GitHub includes |

The parked AWS launcher and its stack template are not needed (appendix A).

All passwords and keys for the site live in **one place: your copy's GitHub repository secrets**. The deploy workflow copies them to Cloudflare. The solver host has its own copy of the few it needs, in a file only root can read on the host (section 4). Never paste a secret into a chat, an issue, a pull request or a file in the repository.

Two kinds of values go into GitHub:

- **Secrets** (hidden after saving): GitHub → your copy of the repository → **Settings** → **Secrets and variables** → **Actions** → **Secrets** tab → **New repository secret**.
- **Variables** (visible, not sensitive): same page, **Variables** tab → **New repository variable**.

Keep a private note (a password manager is best) of what you created, since some values are shown only once.

### Order

| Step | Section |
| --- | --- |
| Your copy of the repository | 0 |
| Cloudflare plan, R2, D1, tokens | 1 |
| Google sign-in client | 2 |
| GitHub sign-in app (optional) | 2.4 |
| Random keys | 3 |
| R2 API token | 1.7 |
| Access service token (only behind Cloudflare Access) | 1.8 |
| GitHub secrets and variables, as each value is made | 5 |
| First deploy, sign in as admin | 6 |
| Order the solver host with your SSH key | 4.1 |
| Set the solver host up | 4.3 |

## 0. Your copy of the repository

1. On GitHub, open the ClearFEA repository and choose **Fork** (top right), or create a repository of your own and push this code to it. Either works; the rest of this guide calls it "your copy".
2. In your copy, open **Actions** and, if GitHub asks, allow workflows to run.
3. Release tags (`v...`) mark states of the workbench that passed the full verification and browser tiers (SPEC 17.12). You deploy a tag, never a bare commit (7.1).

## 1. Cloudflare

You need a Cloudflare account with your domain (`example.com`) on it. To add a domain you already own: Cloudflare dashboard → **Add a domain**, then change the name servers at your registrar to the two Cloudflare shows. To buy one: **Domain Registration** → **Register Domains**.

### 1.1 Check the domain is active

1. Sign in at <https://dash.cloudflare.com>.
2. Click **example.com** in the list of domains. Its status should read **Active**.

You do not need to create a DNS record for `fea.example.com`. The first deploy adds it as a Worker custom domain, with its certificate.

### 1.2 Upgrade to Workers Paid

The free plan allows only 10 ms of processor time per request, which ClearFEA's API goes over.

1. In the left menu, open **Compute (Workers)** (it may be called **Workers & Pages**).
2. Open **Plans** (or the **Upgrade** button on the overview page).
3. Choose **Workers Paid** and confirm with your payment card.

### 1.3 Turn on R2 and create the bucket

1. Left menu → **R2 Object Storage**. If asked, add a payment method; the first 10 GB stored each month are free.
2. **Create bucket**. Name: `clearfea-files` (the name `apps/api/wrangler.jsonc` binds as `FILES`). Location: Automatic. Default storage class: Standard. **Create bucket**.
3. Leave public access **off**. Files are only ever reached through the API or through short-lived signed links.

### 1.4 Create the database

1. Left menu → **Storage & Databases** → **D1 SQL Database** → **Create database**.
2. Name: `clearfea`. Location: Automatic. **Create**.
3. On the database page, copy the **Database ID** (a long id like `1a2b3c4d-...`).
4. In GitHub, add the **variable** `CLOUDFLARE_D1_DATABASE_ID` with that id. (An id is not a secret.)

### 1.5 Copy your Account ID

1. Go back to the account home (click your account name top left) and open **Compute (Workers)**, or open the **example.com** overview page.
2. On the right side there is **Account ID** with a copy button. Copy it.
3. In GitHub, add the **variable** `CLOUDFLARE_ACCOUNT_ID`.

### 1.6 Create the deploy token

This token lets your copy's workflow deploy the site. It cannot touch anything outside your account and the `example.com` zone.

1. Top right, the person icon → **My Profile** → **API Tokens** → **Create Token**.
2. Next to **Edit Cloudflare Workers**, click **Use template**.
3. Under **Permissions**, keep what the template lists and **add** two rows:
   - **Account** · **D1** · **Edit**
   - **Zone** · **DNS** · **Edit**
4. **Account Resources**: Include · *your account*.
5. **Zone Resources**: Include · Specific zone · `example.com`.
6. Leave Client IP filtering and TTL empty. **Continue to summary** → **Create Token**.
7. Copy the token (it is shown once). In GitHub, add the **secret** `CLOUDFLARE_API_TOKEN`.

### 1.7 Create the R2 API token

The API uses this to give the solver signed links to its files, and the deploy uses it to store the worker image (4.3).

1. Left menu → **R2 Object Storage** → **Manage API tokens** (on the right of the R2 overview) → **Create API token**.
2. Name: `clearfea-presign`. Permissions: **Object Read & Write**. Specify bucket: **Apply to specific buckets only** → `clearfea-files`. TTL: Forever.
3. **Create API Token**. The next page shows an **Access Key ID** and a **Secret Access Key**, once.
4. In GitHub, add the **secrets** `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.

The deploy names the account and bucket for these links itself (from `CLOUDFLARE_ACCOUNT_ID` and the bucket in `wrangler.jsonc`). Until both secrets are set, the solver moves files through the API instead, which works only for files under 100 MB (ADR-098), and no worker image is stored for the solver host.

### 1.8 Let machines and checks through Cloudflare Access (only if your site is behind Access)

Skip this section if you do not put the site behind Cloudflare Access. If you do, a program (the solver host, the deploy's health check, the **Live checks** workflow, the verification harness) gets Access's sign-in page instead of the API unless it sends a **service token** (ADR-111). People still sign in to Access as before.

1. Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**, with `fea.example.com` as its domain and a policy for people (for example, the email addresses you invite), if you have not made one yet.
2. **Access** → **Service auth** → **Service Tokens** → **Create Service Token**. Name: `clearfea-machines`. Duration: **Non-expiring**. **Generate token**.
3. The next page shows a **Client ID** (ending in `.access`) and a **Client Secret**, once. Copy both into your private note.
4. **Access** → **Applications** → the application for `fea.example.com` → **Policies** → **Add a policy**. Name: `Machines`. Action: **Service Auth**. Include: **Service Token** → `clearfea-machines`. **Save**. Keep the policy for people beside it.
5. In GitHub, add the **secrets** `CF_ACCESS_CLIENT_ID` (the Client ID) and `CF_ACCESS_CLIENT_SECRET` (the Client Secret).
6. The solver host gets the same two values as `CLEARFEA_ACCESS_CLIENT_ID` and `CLEARFEA_ACCESS_CLIENT_SECRET` (section 4.2). To run the harness against your site from your own computer, set those two as well.

The dashboard's menu names change now and then; if one is not where this says, search the Zero Trust dashboard for "Service Tokens". Check it worked: `curl -A test -H "CF-Access-Client-Id: ..." -H "CF-Access-Client-Secret: ..." https://fea.example.com/api/health` prints JSON with `"status":"ok"`; without the two headers it prints nothing (a redirect to Access). If the deploy's last step says "Cloudflare Access refused the health check", one of steps 4 and 5 is missing or the token was copied wrongly.

## 2. Google sign-in

### 2.1 Create a Google Cloud project

1. Go to <https://console.cloud.google.com> and sign in with your admin Google account.
2. Top bar → project picker → **New project**. Name: `ClearFEA`. **Create**, then select it.

### 2.2 Set up the consent screen

1. Menu → **APIs & Services** → **OAuth consent screen** (it may open as **Google Auth Platform** → **Branding**). **Get started**.
2. App name: `ClearFEA`. User support email: your address. **Next**.
3. Audience: **External** (or **Internal** if your organisation uses Google Workspace and only its own accounts will sign in). **Next**.
4. Contact information: your address. **Next**, agree, **Create**.
5. **Branding**: add the app home page `https://fea.example.com` and under **Authorized domains** add `example.com`. **Save**.
6. **Data access**: **Add or remove scopes** → tick `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. **Update**, **Save**.
7. **Audience**: you may leave the publishing status at **Testing**. Under **Test users** → **Add users**, add your own address and each engineer's. In Testing mode, only these accounts can sign in at all (up to 100), which is a second lock on top of ClearFEA's own allowlist. To let more people in, publish the app; Google's own review rules then apply.

### 2.3 Create the OAuth client

1. **Clients** (or **APIs & Services** → **Credentials** → **Create credentials** → **OAuth client ID**).
2. Application type: **Web application**. Name: `ClearFEA web`.
3. **Authorized JavaScript origins**: `https://fea.example.com`
4. **Authorized redirect URIs**: `https://fea.example.com/api/auth/callback/google`
5. **Create**. Copy the **Client ID** and the **Client secret**.
6. In GitHub, add the **secrets** `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
7. In GitHub, add the **variable** `ADMIN_EMAIL` with your admin Google address. That account is always allowed in, and at its first sign-in, while no user is an admin, it becomes the admin (ADR-186); ADMIN_GUIDE.md section 10 says how to add another.

Your engineers' addresses do **not** go into GitHub. You add them on ClearFEA's admin dashboard after the first deploy (section 6.3).

### 2.4 GitHub sign-in (optional)

The sign-in screen shows a button for each provider whose client id and secret are both set: Google, GitHub or both (ADR-192). Leave this section out and the site offers Google alone; set GitHub's two values and leave out Google's, and it offers GitHub alone. The sign-in mode stays `AUTH_MODE=google` either way (the deploy sets it; the name is the one it had before GitHub).

1. On GitHub, open your profile picture → **Settings** → **Developer settings** (at the bottom of the left column) → **OAuth Apps** → **New OAuth App**. For an app owned by an organisation instead: the organisation's page → **Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App**.
2. **Application name**: `ClearFEA`. **Homepage URL**: `https://fea.example.com`.
3. **Authorization callback URL**: `https://fea.example.com/api/auth/callback/github`, with your domain. This is the callback address the server registers with GitHub; it must match exactly.
4. Leave **Enable Device Flow** unticked. **Register application**.
5. Copy the **Client ID**. Then **Generate a new client secret** and copy it at once: GitHub shows it only this time.
6. Give the Worker the two values as **secrets** named `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. The **Deploy your own** workflow does not forward these two yet, so set them in Cloudflare yourself: **Compute (Workers)** → your Worker → **Settings** → **Variables and Secrets** → **Add** → type **Secret**, once for each name. A Worker keeps a secret across later deploys (section 5).

What GitHub sign-in reads and checks:

- It asks GitHub only for `user:email`: the account's public profile and its list of addresses. Of that list only the address GitHub marks **primary** is used, and only when GitHub has **verified** it; the profile's public address is never read. That address is checked against the same allowlist as a Google address (the admin's and the invited addresses), and a refusal is an event on the admin dashboard.
- One address is one account, whichever provider it comes from: an engineer who first signed in with Google and then signs in with GitHub, with the same verified address, reaches the same projects. The two are joined only when both providers have verified the address; otherwise the second sign-in is refused and the screen says so.
- `ADMIN_EMAIL` makes the first admin at its first sign-in through either provider, once that provider has verified the address.
- An engineer whose GitHub primary address is not the one you invited is refused: invite that address, or ask them to make the invited address primary on GitHub (**Settings** → **Emails**).

## 3. Random keys

Make long random strings. Either use your password manager's generator (40 or more characters, letters and digits), or run this in a terminal (Git Bash, WSL, macOS or Linux), once for each:

```
openssl rand -base64 32
```

| GitHub secret | What it is |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs sign-in sessions. Changing it signs everyone out. |
| `WORKER_TOKEN` | The key the solver host's compute manager and its job containers use to talk to the API. The same value goes into the host's environment file (4.3). Changing it means changing it in both places, or the host stops getting jobs. |
| `VERIFY_TOKEN` | For the live checks (7.7): signs the verification account in, so the checks run without a Google account. The same token signs in the examples loader as the system account, the one writer of the examples (ADMIN_GUIDE.md section 9), so whoever holds it can change what every visitor reads. At least 32 characters; leave it out and neither sign-in exists, and the server holds no examples. Changing it ends both sign-ins. |

## 4. The solver host

The solver runs on one server of yours that is always on (ADR-106): a VPS from any provider, or a machine of your own, with Ubuntu. It opens no port to the internet except SSH with your key: its compute manager asks the API for work, the same way the local worker does, so nothing on the internet calls into it. **Nothing in ClearFEA creates, replaces or restarts a server**: you order it once, and when it stops you restart it by hand (4.4).

### 4.1 Order the server with your SSH key

1. Make an SSH key on your own computer if you have none. In a terminal (PowerShell on Windows, Terminal on macOS or Linux):

   ```
   ssh-keygen -t ed25519 -C clearfea-solver
   ```

   Press Enter to keep the suggested file and choose a passphrase. The **public** key is the file ending in `.pub` (for example `~/.ssh/id_ed25519.pub`); that one goes to your provider. The other file is the private key: it never leaves your computer.
2. Order a VPS with **8 vCPU and 24 GB** of memory and a fast disk with at least 100 GB, on a monthly term. The slot table in `infra/vps/manager.env.example` (SPEC 10.4's table 1), the element limits and the run estimates were measured on a host of that size (ADR-107, ADR-132); on another size, set its slot table (4.2) and expect other limits. Pick the region nearest you and your engineers.
3. On the order page, add your public key where the provider asks for the login (SSH key), so the server accepts your key from its first start. If you ordered it with a password only, add the key later in the provider's control panel.
4. Operating system: **Ubuntu 24.04** (22.04 also works). The bootstrap script (4.3) checks the version and stops on anything else.
5. When the provider's email arrives, note the server's **IP address** in your private note. The provider's control panel is where you see, restart and reinstall it.

### 4.2 What runs on the solver host

- **The compute manager** (M12.1, ADR-107, ADR-121; slots since M23.1b, ADR-328): `python -m clearfea_worker manager` from the worker image, in a container of its own with the Docker socket. It claims jobs from the API in the **slots** of the host's slot table (SPEC 10.4), one job at a time in each, and runs each job in a fresh hardened container of the worker image sized to its slot (non-root, no capabilities, read-only root, its own scratch volume, memory without swap, a process limit). On the host of 4.1 the table is SPEC 10.4's table 1: one Standard slot for solves (6 vCPU, 17 GB, the former solve lane) and one Light slot for imports, preparations, meshes and reports (1 vCPU, 4 GB, the former light lane). The remaining 1 vCPU and about 3 GB stay with the system and Docker. After its own restart it follows the job containers still running.
- **Check-ins** (M12.4, ADR-120): every 30 s the manager tells the API it is alive, with the host's load (CPU, memory, disk), its slot table and the tag of the worker image its next job runs (M23.1b). The dashboard's Overview shows each host from these; if none comes for the setting **Silence before the solver counts as offline** (Settings tab, `host_silent_seconds`, 2 minutes) the host counts as offline. A manager from before M23.1b sends no table and no tag, and the site reads its host as table 1.
- **Retries** (M12.2, ADR-122): a job lost to a machine fault (a container killed, the manager restarted, the server rebooted) is queued again, uncounted, at most twice. The manager stops taking jobs while the scratch disk has under 20 GiB free.
- **A job's disk** (M24.16, ADR-347): each job writes into a scratch of its own that holds no more than its slot's cap, 32 GiB for the Standard slot, 8 GiB for a Quick and 12 GiB for a Light one, and 100,000 files each. A job that needs more is refused the write and fails as its owner's, with words that say so and what to change (a coarser mesh, fewer output requests, fewer load cases or modes); nothing is tried again. The manager makes each scratch as a file system of that size through a short helper container of the worker image, which needs nothing installed or changed on the host; where a host cannot do it (its log says so when the manager starts, and the manager asks it again every ten minutes), jobs keep plain scratch volumes as before. On any host, if the disk still falls under 10 GiB free, or the same share of its files, the manager stops the jobs that are running, which then fail as the machine's and count no solver time, and takes none until there is room. For table 1 the caps and the 20 GiB come to 64 GiB, inside the disk of 4.1. A smaller disk needs no setting: the manager reads the disk's free space at its start, and where that is less than the caps of all slots and the 20 GiB, it gives each slot its share of what there is, and its log says each slot's cap. A host whose whole disk is 51 GB, for example, with 35 GiB of it free, has 15 GiB beyond the 20: 10.9 GiB for the Standard slot and 4.1 GiB for the Light one. To name the caps yourself, set `CLEARFEA_SCRATCH_MAX` (and `CLEARFEA_SCRATCH_FILES_MAX`) in `/etc/clearfea/manager.env`, or `scratch=` and `files=` in an entry of the slot table; the manager's log warns at its start when caps so named are more than the disk has free above the 20 GiB.
- **gVisor for the Light slots** (M24.18, ADR-367): imports, preparations, meshes and reports, where the uploaded files are read, run under gVisor (`runsc`), which puts a kernel of its own between the job and the host's; solves run under Docker's default. The bootstrap script installs gVisor at the release it names, from gVisor's own package repository, and registers it with Docker. A Light job takes a few seconds more under it (`docs/SECURITY.md` section 4). Where Docker does not list `runsc` (a host set up before this release), the Light slots run under Docker's default and the manager's log says so once at its start; `CLEARFEA_LIGHT_RUNTIME=runsc` in `/etc/clearfea/manager.env` makes the manager refuse to start without it instead, and `runc` keeps Docker's default. The manager also refuses to start when Docker applies no seccomp filter to containers; its log says what to fix.
- **Statistics** (M12.3): each try's memory, CPU and disk, read on the dashboard's Jobs and runs tab.
- **Lanes** (M23.2a, SPEC 10.4, ADR-368): the site sorts each run into the quick lane (estimated at most 60 s) or the standard lane (at most 300 s) when it is queued, and refuses one over the standard lane before it is queued, by time or by the memory of the largest Standard slot the hosts report. A quick run goes in a Quick slot, or in a Standard slot when no standard run waits; on a host without Quick slots, such as table 1, the Standard slot takes quick runs before standard ones. A run is stopped at its lane's stop time (120 s and 450 s) if its own stop limit is longer. The four times are the settings **Quick lane: longest estimate**, **Quick lane: stop time**, **Standard lane: longest estimate** and **Standard lane: stop time** on the dashboard's Settings tab. A lane's stop time is never below its longest estimate, and the quick lane's longest estimate never above the standard lane's: the tab refuses such a change. Nothing changes on the host: the manager's slots claim as they did.

The manager's settings are environment variables (`docs/ARCHITECTURE.md` section 7, "Compute manager"). On the host they are, at least:

| Setting | Value on the host |
| --- | --- |
| `CLEARFEA_API_URL` | Your site's address, such as `https://fea.example.com` (the bootstrap script asks for it, or takes it from its environment) |
| `CLEARFEA_WORKER_TOKEN` | The `WORKER_TOKEN` secret (section 3) |
| `CLEARFEA_ACCESS_CLIENT_ID`, `CLEARFEA_ACCESS_CLIENT_SECRET` | The Access service token (section 1.8), so the manager gets past Cloudflare Access; empty when the site is not behind Access |
| `CLEARFEA_HOST_NAME` | A short name the dashboard shows for the host, for example `solver-1` |
| `CLEARFEA_SOLVE_CPUSET`, `CLEARFEA_LIGHT_CPUSET` | `0-5` and `6`, so the Standard slot and the Light slot of table 1 each keep their own cores (with `CLEARFEA_SOLVE_MEMORY` and `CLEARFEA_LIGHT_MEMORY`, 17g and 4g) |
| `CLEARFEA_SLOT_TABLE` | Not set on the host of 4.1. Set only for another slot table, below; it takes the place of the four lines above |
| `CLEARFEA_SCRATCH_PATH` or `CLEARFEA_HOST_DISK_PATH` | Docker's data directory on the host, so the 20 GiB stop and the dashboard's disk alert watch the right disk |
| `CLEARFEA_SCRATCH_MAX`, `CLEARFEA_SCRATCH_FILES_MAX` | Not set: each slot's scratch then has its class's cap, or its share of what the disk has free where that is less. Set them, such as `24g` and `100000`, only to name the caps yourself |

The environment template `infra/vps/manager.env.example` holds these (with `CLEARFEA_SCRATCH_PATH=/var/lib/docker`), the rest left at their defaults. It names no site: the address is yours.

**The slot table** (SPEC 10.4, ADR-321 reading 4, ADR-328). A host whose environment file names no table runs table 1 from its four lines `CLEARFEA_SOLVE_*` and `CLEARFEA_LIGHT_*`, exactly as it ran its two lanes before M23.1b: nothing to do on a host of 4.1, or on any host set up before. Another table, for a larger host, is one line in the environment file, which takes the place of those four (they are not read while it is set). Each entry is a class, `standard`, `quick` or `light`, with its slots' `count=` (1 if left out), CPUs (`cpus=`, or `cpuset=` once per slot to pin each to its own CPUs, in Docker's form such as `0-1`) and `memory=` with its unit (`g` or `m`, at least 64 MiB; a number without one is bytes and is refused), the entries separated by semicolons. A table needs one entry at least, and not every class (M23.1c, ADR-372): solves run only in Standard slots (and, from the lanes of M23.2a, the quick lane's in Quick slots), and imports, preparations, meshes and reports only in Light slots, so a host without a class takes none of its jobs, which wait for another host that has it, and the manager says so in its log when it starts (such as `No Standard slot: this host takes no solve outside the quick lane, ...` or `No Light slot: this host takes no import, preparation, mesh or report. ...`). A Quick slot takes nothing until the lanes (M23.2a) give it the quick lane's solves; a Standard slot runs PaStiX, the default solver, on two threads (one where it has fewer than two CPUs; `threads=1` in its entry lowers it), and every other slot, and every other solver, on one (M23.5b, ADR-378): the count the host benchmark measured, which nobody sets higher. SPEC 10.4's table 2, for 6 dedicated cores and 64 GB, unpinned:

```
CLEARFEA_SLOT_TABLE=standard cpus=2 memory=18g; quick count=2 cpus=1 memory=8g; light count=2 cpus=1 memory=4g
```

To set it, open the server's console in your provider's control panel (or `ssh root@<the server's IP>`), `nano /etc/clearfea/manager.env`, add the line, save (Ctrl-O, Enter, Ctrl-X) and `systemctl restart clearfea-manager` once no job runs (`docker ps --all` shows only `clearfea-manager`: a job whose container has ended may still be uploading its results). Within a minute the dashboard's **Overview** shows the host with its new table. If the host shows as silent instead, the manager refused the table and stopped: `journalctl -u clearfea-manager -n 20` says why (a class without its slots' memory, a line that names no slot, a class named twice, more CPUs or memory in all than the machine has, a CPU the machine does not have, a CPU pinned to two slots). Correct the line, or remove it to go back to table 1, and restart the manager again. Each slot claims as `<host>-<class>-<n>` (such as `solver-1-standard-1`), which the dashboard's **Jobs and runs** shows as the worker of each try.

**A host of 8 processors and 15.6 GiB, measured** (M23.4b, ADR-377). The first host benchmark committed (`docs/VERIFICATION.md`, "The host's rows") ran on a host smaller than 4.1's, with the table `CLEARFEA_SLOT_TABLE=standard cpus=5 memory=10g; light cpus=2 memory=4g`. With every slot busy no job ran out of its slot: the largest solve the benchmark sized to the Standard slot (PaStiX, 98,179 10-node tetrahedra) peaked at 6.76 GiB of its 10, and the Light slot meshed up to 676,060 first-order elements in its 4. That table is kept for a host of that size, as the maintainer decided on 2026-12-21 from these rows; another table for it is measured again by a new run of the benchmark (4.3), about 22 minutes. Mind that the element limits are still set for table 1's Standard slot of 17 GB (`packages/spec/estimator.json`): on a Standard slot of 10 GiB a PaStiX model of 10-node tetrahedra between about 100,000 elements and the limit of 148,000 may run out of that slot's memory, which the refit (M23.3a) takes up.

**A host of Quick and Light slots beside one with a Standard slot** (M23.1c, ADR-372). A smaller machine added to take the imports, preparations, meshes and reports off the host of 4.1 needs no Standard slot: give it a table of the classes it has, such as `CLEARFEA_SLOT_TABLE=quick count=2 cpus=1 memory=8g; light count=2 cpus=1 memory=4g` on a machine of 6 vCPU and 32 GB, and add it as 4.6 says. It checks in and takes Light jobs at once; its Quick slots take the quick lane's solves once the site has lanes (M23.2a), and nothing before. Every other solve goes to a host with a Standard slot and waits in the queue while none checks in, as it waits while every Standard slot is busy: the site refuses new jobs as "the solver is offline" only when no host at all checks in, so keep the host with the Standard slot running. The host benchmark (4.3) measures solves: run it while a host with a Standard slot checks in, or it stops before it solves and says so.

### 4.3 Set the solver host up and redeploy it

Everything on the host comes from the folder `infra/vps/` (M12.5, ADR-110, ADR-131): a **bootstrap script** you run once, the **compute manager** as a systemd service that starts with the server and comes back by itself if it stops, an **image updater** that every 5 minutes loads the worker image the site names, and the **environment file** with the manager's settings. Nothing in it orders, replaces or restarts a server.

**How a new worker image reaches the host.** When a release tag's `worker/` or `packages/spec/` differs from every stored image, the deploy's **Worker image** job builds the image and stores it as a compressed archive in the `clearfea-files` bucket (`worker-images/src-....tar.gz`, a few GB; the newest three are kept), using the R2 keys of section 1.7, so nothing new goes into GitHub. The deployed site then names that image. Within 5 minutes the host's updater downloads and loads it, and every job after that runs it; a job already running finishes on the old one. The manager moves to the new image as soon as no job is running. A release that changes neither folder builds nothing and the host keeps its image. The host follows the deployed release only. Since the release in which a job's container has no network and no credential (M24.15, ADR-337), the manager moves a job's files and speaks to the API for it. Moving to that release needs nothing by hand: until the manager moves to the new image, it runs the new image's jobs as it always did. Moving back from it needs nothing either, but the host takes no job in between: a newer manager does not run a job of an older image, which would need the network and the token, so it claims nothing (its log says why) until the updater restarts it onto that image, which it does once no job runs. If the manager is restarted onto the older image while a job still runs (a reboot, or `systemctl restart clearfea-manager`), that try is lost and the job runs again.

#### First setup (about 15 minutes)

You need: the server's IP address, your SSH key on it (4.1), your site's address, and from your private note the `WORKER_TOKEN` secret (section 3) and, if the site is behind Access, the service token's **Client ID** and **Client Secret** (section 1.8). The site must have deployed once, so an image is stored (your copy's **Actions** tab, **Deploy your own**, a green run whose **Worker image** job says "Stored ...").

1. **Get the folder onto your computer, from the release the site runs.** On GitHub, open your copy, pick the release tag (for example `v0.10.0`) in the branch menu at the top left (**Tags** tab), then **Code** → **Download ZIP**, and unzip it. (With a clone, `git fetch --tags && git checkout v0.10.0` instead.) The folder you need is `infra/vps` inside it. The host's scripts then match the site and the worker image the release deployed.
2. **Copy it to the server.** In a terminal in the unzipped folder (PowerShell on Windows, Terminal on macOS):

   ```
   scp -r infra/vps root@<the server's IP>:clearfea-vps
   ```

   The first time, SSH asks whether to trust the server's key fingerprint: type `yes`.
3. **Log in and check the Ubuntu version.**

   ```
   ssh root@<the server's IP>
   cat /etc/os-release
   ```

   The `VERSION=` line must say 24.04 or 22.04. If it says anything else, reinstall the server with Ubuntu 24.04 in the provider's control panel (it erases the server, which holds nothing you need yet), add your SSH key again, and start from step 2.
4. **Run the bootstrap script** (still logged in to the server):

   ```
   bash clearfea-vps/bootstrap.sh
   ```

   If your site is **not** behind Cloudflare Access, run `CLEARFEA_NO_ACCESS=1 bash clearfea-vps/bootstrap.sh` instead, so it does not ask for the service token.

   It first asks for your site's address and the secrets one by one. Paste each and press Enter; nothing shows while you paste a secret. It then updates the system (a few minutes), turns off password logins (SSH by key only, and only once your key is there), closes every port except SSH, installs gVisor and Docker, and saves the values in `/etc/clearfea/manager.env`, which only root can read. It then downloads the worker image (a few minutes) and starts the manager, and finally prints the manager's first log lines. Each step says what it did, or what it left as it was and why.

   **Or give it every value in one command** (M24.19, ADR-373), for a server you set up from your provider's console, a script of your own or a set-up tool, where no one answers questions: put the values before the command, in the same line.

   ```
   CLEARFEA_API_URL=https://fea.example.com CLEARFEA_WORKER_TOKEN=<the token> CLEARFEA_ACCESS_CLIENT_ID=<the Client ID> CLEARFEA_ACCESS_CLIENT_SECRET=<the Client Secret> bash clearfea-vps/bootstrap.sh
   ```

   With `CLEARFEA_NO_ACCESS=1` in place of the two Access values for a site that is not behind Access. Any other setting of `manager.env.example` may be given the same way, such as `CLEARFEA_HOST_NAME=solver-2` or `CLEARFEA_SLOT_TABLE='standard cpus=2 memory=18g; light count=2 cpus=1 memory=4g'` (quoted, since it has spaces). Through `sudo`, use `sudo -E`, or the values are left behind. The script never shows a secret and never puts one on another program's command line, but your shell may keep the command in its history: start the line with a space (Ubuntu's shell then keeps none of it), or give the values from a file only root reads (`set -a; . ./values; set +a; bash clearfea-vps/bootstrap.sh`). When a value it needs is in neither the command nor `/etc/clearfea/manager.env` and no one is at a terminal, it asks nothing: it ends with exit code 2 and the names of the missing values, before it has changed anything on the server.
5. **Check it is up.** Within a minute the dashboard's **Overview** shows the host `solver-1` online with its load, and the **Events** tab has a `host_online` event. From then on the site sends it every job (4.5).

If step 4 stops with a message, it says what to do; fix that and run the same command again. Running it again is always safe, also on a host that runs jobs: it changes only what differs from what it writes, restarts Docker only when Docker's settings change, and never restarts the manager itself; the image updater moves the manager onto changed settings once no job runs (below).

#### Day to day on the host

All of these are typed on the server after `ssh root@<the server's IP>`:

| To | Type |
| --- | --- |
| See the manager's log, live (Ctrl-C to stop watching) | `journalctl -u clearfea-manager -f` |
| See what the image updater did | `journalctl -u clearfea-image-update -n 50` |
| Load a new image now instead of within 5 minutes | `systemctl start clearfea-image-update` |
| Restart the manager (running jobs keep going and are followed again) | `systemctl restart clearfea-manager` |
| Stop taking jobs until you start it again (running jobs keep going) | `systemctl disable --now clearfea-manager`, later `systemctl enable --now clearfea-manager` |
| See which image runs | `docker image ls clearfea-worker` (the `current` tag has the same IMAGE ID as the `src-...` it runs) |
| See running jobs | `docker ps` |

**Roll back the worker image.** Usually you roll back the whole release instead (7.2), which also brings back its image while that archive is still stored. To pin only the image, find the one that worked: the `src-...` printed by the **Worker image** job of an earlier deploy run in the Actions tab (only the newest three are stored). On the host, `nano /etc/clearfea/manager.env`, set `CLEARFEA_IMAGE_PIN=src-...`, save (Ctrl-O, Enter, Ctrl-X), then `systemctl start clearfea-image-update`. The host keeps that image whatever later deploys store, until you empty the line again.

**Change a secret** (after rotating `WORKER_TOKEN` in section 3, or making a new Access service token in 1.8): update GitHub first and run the deploy, then on the host `nano /etc/clearfea/manager.env`, replace the value after `CLEARFEA_WORKER_TOKEN=`, `CLEARFEA_ACCESS_CLIENT_ID=` or `CLEARFEA_ACCESS_CLIENT_SECRET=` (no quotes, no spaces), save and `systemctl restart clearfea-manager`. The site's address is changed the same way, on the line `CLEARFEA_API_URL=`. Or run the bootstrap script again with the new value before it (`CLEARFEA_WORKER_TOKEN=<the new token> bash clearfea-vps/bootstrap.sh`): a value given replaces the file's, and every other line stays. Either way, if you do not restart the manager yourself, the image updater restarts it within five minutes of the moment no job runs, since its settings are newer than it (M24.19, ADR-373).

**Install an updated `infra/vps`** (when a release you deploy changes the scripts or the slot table's settings): steps 1, 2 and 4 again, with the folder from that release's tag. The script keeps your environment file and its secrets; a changed setting in `manager.env.example` is not copied over it, so the release's notes say which line to change, by hand or by giving it to the script (`NAME=value bash clearfea-vps/bootstrap.sh`).

**Install gVisor on a host set up before it** (M24.18, ADR-367; once per host, when the release you deploy is the first with it). Until you do, the host runs its Light jobs under Docker's default, as before, and nothing breaks. Install the release's `infra/vps` as above (steps 1, 2 and 4: running `bootstrap.sh` again installs gVisor and registers it with Docker, and keeps your environment file); you may do it from the server's console in your provider's control panel instead of SSH. Then, once no job runs (`docker ps --all` shows only `clearfea-manager`: a job whose container has ended may still be uploading its results), `systemctl stop clearfea-manager`, run the sandbox check of `docs/SECURITY.md` section 6 (it runs under both runtimes on this host's kernel, which the release's own measurements could not), and `systemctl start clearfea-manager`. The check must end "Every row holds." under both. Then check the manager's log: within a minute `journalctl -u clearfea-manager -n 30` says "The slots light-1 run their jobs under gVisor (runsc)", once gVisor has run a container of the worker image. If it says that Docker lists no runtime runsc, the script did not finish: run it again and read its last message. If it says that gVisor could not run a container, or a row of the check failed under `runsc`, the Light slots run under Docker's default (as before) until you fix it: set `CLEARFEA_LIGHT_RUNTIME=runc` in `/etc/clearfea/manager.env` to keep them there without the message, and report what the log or the check said.

**Security updates** install themselves every day. The server never reboots by itself, since a reboot stops a running solve; when the login message says "System restart required", reboot when no job is running (`docker ps --all` shows only `clearfea-manager`: a job whose container has ended may still be uploading its results) with `reboot`. The manager starts again with the server.

#### Benchmark the host (once per host, from the Actions tab)

The run estimate, the element limits and the solver's thread count are checked on the host through the site itself: the **Live checks** workflow's suite `benchmark` (M23.4a, ADR-324) runs the short set of ADR-321 reading 2 as the verification account and the system account, each model the way a user's run goes (upload, import, mesh, solve), with every slot of the host kept busy: while one model solves, the next one is meshed, and spare meshes fill the meshing slot. It takes about an hour of the host's time, and the same of a GitHub runner that waits on it. Nothing is done at the host and nothing needs a terminal. It needs what the live checks need (7.7): the repository secret `VERIFY_TOKEN` and the site's own `VERIFY_TOKEN`, equal (section 3), and the Access service token's secrets when the site is behind Access (1.8).

1. Deploy the release that has the benchmark (7.1). Then wait about 10 minutes: the host's image updater loads the new worker image by itself between jobs, every 5 minutes (4.2). If you start too early, the benchmark stops at its first run and says that the host's image is older than the site; start it again a few minutes later.
2. Pick an hour when few people use the site: their jobs wait behind the benchmark's, and the benchmark's rows are slower when other jobs share the host.
3. On GitHub, open your copy of the repository → **Actions** → **Live checks** (on the left) → **Run workflow** (on the right).
4. Under **The site's address**, type the site's address, such as `https://fea.example.com`. Under **What to run against the live site**, choose `benchmark`. Leave **Case ids or keys** empty: the whole set runs. Press the green **Run workflow**.
5. Wait about an hour; the run's page shows each step, and a red cross when something stopped it. When it ends, the run's summary page shows the tables (the stored runs' estimate against actual, the block's solves, PaStiX on one and two threads, the examples on a finer mesh, the mesh jobs), and at the bottom of that page, under **Artifacts**, `host-benchmark` holds the rows. Download it and give it, or the run's address, to whoever commits the rows (M23.4b). The stored runs' table reads the examples and verification cases your site's system space holds, so it is empty until the suite `examples` has loaded them (7.7); the examples on a finer mesh are uploaded from the repository and need no load.
6. A run that ends red with "Nothing more was run" says why and what to do (deploy the release that has the benchmark, or wait for the host's updater); do that and run it again. A row that could not be measured is listed under "Not measured" in the table, and the run ends red; the rest of its rows are kept. When the benchmark stops by its own rule, it cancels its runs still on the host and puts its projects in the trash, so nothing it started keeps the host busy. Let it end rather than press **Cancel workflow**: a cancelled workflow run may leave its last solve running on the host until that solve ends.

The rows name the benchmark's own id (`bench-` with the date and time it started and four characters), never the site's address or a host's name; the benchmark's projects are put in the trash of the two accounts when it ends. Keys narrow the set when one row is to be measured again, for example `pastix-50k pastix-50k-t2` (`verification/harness/benchmark.py` lists them).

**The set is sized to your host** (M23.4c, ADR-352). The benchmark asks the site for the slot tables its hosts checked in (4.2) and chooses its block sizes from the memory of the Standard slot: where the largest solve of a solver's rows would not fit that slot, by the same margin the run estimate uses, that solver's sizes are all made coarser by one ratio, so it still measures as many sizes; the spare meshes follow the Light slot's memory. On a host of the size in 4.1, or a larger one, the sizes are exactly the full set's; with several hosts, the smallest Standard and Light slots among those checking in decide, since a job may go to any of them. The top of the run's summary page says which slot memory the sizes were chosen for, and, when any size differs from the full set's, a table of each row's size in the full set, the size it was run at and why. A row keeps its key (`pastix-130k` is still the largest PaStiX row, at whatever size it ran). You do nothing for this; a site that names no slot table (no host checking in, or a release from before M23.4c) is given the full set.

A host of another size than the one in 4.1 is measured with the same set, sized to it as above. If its rows disagree with the committed laws, the long benchmark below, at the host with a shell, is the maintainer's question (ADR-321 reading 2).

##### The long benchmark at the host

The element limits, the run estimate and the lane sizes were first measured on the host itself by `infra/vps/benchmark.sh`: every case runs in a container like the manager's, on the CPUs and memory of table 1's Standard and Light slots (the lines `CLEARFEA_SOLVE_*` and `CLEARFEA_LIGHT_*`; it does not read `CLEARFEA_SLOT_TABLE`), with the image the manager runs. It needs a copy of the whole repository, not only `infra/vps`, and takes about 12 to 15 hours; nothing else should run on the host meanwhile, so do it before the site sends jobs to it, or pause the queue on the dashboard first. It waits for a running job to end before each case. A host of the size in 4.1 needs no benchmark of its own.

1. Get the repository onto your computer as in step 1 of the first setup, and copy the whole unzipped folder: `scp -r <the unzipped folder> root@<the server's IP>:clearfea-src`
2. On the host: `bash clearfea-src/infra/vps/benchmark.sh start`. You may log out; it runs as the unit `clearfea-benchmark`.
3. Progress, any time: `bash clearfea-src/infra/vps/benchmark.sh status`. `stop` stops it, and `start` again goes on after the last finished case (also after a reboot).
4. When `status` says finished, copy the results to your computer: `scp -r root@<the server's IP>:/var/lib/clearfea-benchmark/results clearfea-benchmark-results`. `worker/benchmarks/solver/README.md` says how results become element limits and estimates. Then `rm -rf clearfea-src` on the host.

#### Rebuild on a reinstalled or new server

If the server is reinstalled from the provider's panel, or you order a replacement (4.1), do the first setup again: nothing on the host is of record. Keep the same `CLEARFEA_HOST_NAME` so the dashboard keeps one host; jobs that were running on the old one are queued again by the site within a few minutes (4.4). A new IP address changes nothing on the site, since the site never calls the host.

### 4.4 When the solver host stops (restart it by hand)

When the solver host has not checked in for 2 minutes (the setting **Silence before the solver counts as offline**, 4.2):

- The dashboard's **Overview** shows the alert "The solver host ... has not checked in ...", and the **Events** tab has a `host_offline` event (M13.1, M13.5). Alerts are on the dashboard only: nothing emails you and nothing restarts or replaces the server.
- New imports, meshes and runs are refused with a plain message (503) until the host is back. Jobs already queued wait in the queue. A job that was running when the host stopped is queued again by the site's per-minute check about 2 minutes after its last heartbeat, uncounted, at most twice (4.2, retries), and waits for the host too.

To bring it back:

1. Open your provider's control panel, find the server and use its **Restart** action (it may be called reboot or power cycle). If the panel shows it as running but it still does not check in, restart it anyway.
2. Within a few minutes of the server being up, the Overview shows the host online again and the Events tab has a `host_online` event: the manager starts with the server by itself (4.3).
3. If it does not come back, look at the server's console in the provider's control panel. A server that cannot be recovered is reinstalled or replaced by you, by hand, then set up again with 4.3.

### 4.5 The site sends every job to the solver host

The production configuration (`apps/api/scripts/productionConfig.mjs`) sets `MACHINES=vps`, so this is part of every deploy and there is nothing to do by hand. What it means:

- Every job waits in the queue for the compute manager on the host, which claims it in a Standard slot (solve jobs) or a Light slot (import, prepare, mesh, report). Nothing starts a machine: the AWS launcher runs only with `MACHINES=cloud`, which nothing sets.
- While no host has checked in for 2 minutes (the setting **Silence before the solver counts as offline**), every import, mesh, run and report is refused with a plain "solver offline" message (503), and the dashboard shows the host alert (4.4). Jobs already queued wait for it; none is failed. Before the first host has ever checked in nothing is refused: jobs wait in the queue, and the Overview says that no solver host has checked in yet (M23.1a, ADR-325). The same rule holds whatever `MACHINES` says: a site any host has checked in to refuses jobs while every host is silent.
- Runs are offered only the sizes switched on (the standard size, the solve lane, 7.3), and nothing is refused for the solver time used (ADR-106 item 6, ADR-169).
- To go back to no solver at all, pause the queue on the dashboard; do not change `MACHINES`.

After the first deploy and the host's first check-in, run the live checks (7.7) once: the quick tier shows that your site, its files and the host work together.

### 4.6 Runbooks: add, remove or replace a host, update the image, a host fails

The four host tasks of SPEC 17.5, as they are done today (ADR-280). A host runs its jobs in the slots of its slot table (SPEC 10.4; M23.1b, ADR-328): table 1 from the template's lines on a host of the size in 4.1, which needs no step, or the one line `CLEARFEA_SLOT_TABLE` of its environment file (4.2). Each check-in sends the table and the image tag, and the Overview shows them for each host.

| Task | Steps |
| --- | --- |
| Add a host | Order it (4.1) and do the first setup (4.3) with a `CLEARFEA_HOST_NAME` of its own, such as `solver-2`; never the name of a host that is still running, since a slot's claim fails the jobs its worker id still holds. **Set its slot table**: a host of the size in 4.1 keeps the template's table 1 and needs nothing; a host of another size gets the line `CLEARFEA_SLOT_TABLE` (4.2, "The slot table"), leaving about 1 vCPU and 3 GB to the system; a table need not have every class, so a smaller host may have Quick and Light slots alone beside a host with a Standard slot (4.2, "A host of Quick and Light slots"). A host with a Standard slot is benchmarked before it takes jobs: right after the first setup, `systemctl disable --now clearfea-manager`, run the benchmark (4.3), then `systemctl enable --now clearfea-manager`. Within a minute the Events tab has its `host_online` and the Overview its slot table. Each host claims its own jobs, slot by slot; the claim is one statement, so no job is ever taken by two hosts. |
| Remove a host | On it, `systemctl disable --now clearfea-manager`: it takes no new job, and the jobs it was running finish and report by themselves. When `docker ps` shows no container named `clearfea-job-...`, cancel the server at your provider. Nothing moves, since a host holds no data. If it was the only host, the site refuses new jobs until another checks in (4.5). To run with no solver host for good (jobs run by a worker that does not check in), delete the hosts' rows too, or the site keeps refusing: Cloudflare → **D1** → `clearfea` → **Console**, `DELETE FROM hosts`. |
| Replace a host | Add the new host, then remove the old one. To keep one host on the dashboard, give the new one the old one's name, but only after the old one's manager is stopped and its jobs have finished (Remove a host, first step). |
| Update the worker image | Nothing by hand: a deploy that changes `worker/` or `packages/spec/` stores a new image, and every host's updater loads the image the site names between jobs (4.3, "How a new worker image reaches the host"). Each job records the software it ran with (its run's report, and **Jobs and runs**). To hold one host on an image, pin it (4.3, "Roll back the worker image"). |
| A host fails | The site queues its running jobs again about 2 minutes after their last heartbeat, uncounted, at most twice (4.2), and the Events tab records its `host_offline`. With no host left, new jobs are refused with "the solver is offline" and the Overview alerts; everything else on the site keeps working, and queued jobs wait. Bring it back (4.4) or replace it (above). |

**With more than one host**, the Overview lists every host, the one that checked in last first, each with its slot table, image tag and the time since its check-in (M23.1a); its alert follows the host that checked in last, and the "solver offline" refusal comes only when every host is silent. A host that stops while another runs shows only as its `host_offline` event on the **Events** tab, so look there after adding a second host, and after a host's provider reports a problem.

## 5. GitHub: the full list

Your copy's **Settings** → **Secrets and variables** → **Actions** should show:

| Name | Kind | From |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | 1.5 |
| `CLOUDFLARE_D1_DATABASE_ID` | Variable | 1.4 |
| `CLEARFEA_DOMAIN` | Variable | Your site's domain on its own, without `https://`, such as `fea.example.com` (ADR-170) |
| `CLEARFEA_WORKER_NAME` | Variable | The Worker's name in Cloudflare, such as `clearfea` (ADR-170) |
| `CLOUDFLARE_API_TOKEN` | Secret | 1.6 |
| `R2_ACCESS_KEY_ID` | Secret | 1.7 |
| `R2_SECRET_ACCESS_KEY` | Secret | 1.7 |
| `CF_ACCESS_CLIENT_ID` | Secret | 1.8 (only behind Access) |
| `CF_ACCESS_CLIENT_SECRET` | Secret | 1.8 (only behind Access) |
| `GOOGLE_CLIENT_ID` | Secret | 2.3 |
| `GOOGLE_CLIENT_SECRET` | Secret | 2.3 |
| `GITHUB_CLIENT_ID` | Worker secret, set in Cloudflare | 2.4 (optional; the workflow does not forward it yet) |
| `GITHUB_CLIENT_SECRET` | Worker secret, set in Cloudflare | 2.4 (optional; the workflow does not forward it yet) |
| `ADMIN_EMAIL` | Variable | 2.3 |
| `BETTER_AUTH_SECRET` | Secret | 3 |
| `WORKER_TOKEN` | Secret | 3 |
| `VERIFY_TOKEN` | Secret | 3 (optional, for the live checks) |

The worker image archive (4.3) needs nothing more: the deploy stores it with `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.

**No AWS values.** `AWS_REGION` and `AWS_DEPLOY_ROLE_ARN` (variables) and `AWS_LAUNCHER_ACCESS_KEY_ID` and `AWS_LAUNCHER_SECRET_ACCESS_KEY` (secrets) belong to the parked AWS launcher (appendix A). Leave them out. The deploy sends the launcher keys to the site whenever they are set, so leaving them out is what keeps a queued job from trying to start an AWS machine. A Worker keeps a secret it was once given even after GitHub stops sending it: if you ever set them, also delete them in Cloudflare → **Compute (Workers)** → your Worker → **Settings** → **Variables and Secrets**.

Optional: to approve each deploy yourself, go to **Settings** → **Environments** → `production` (created by the first deploy) → tick **Required reviewers** and add yourself. Deploys then wait for your click in the Actions tab.

## 6. First deploy and inviting engineers

### 6.1 Run the first deploy

1. GitHub → your copy → **Actions** → **Deploy your own** (in the list on the left) → **Run workflow** → leave **Use workflow from** on `main`, type the release tag (for example `v0.10.0`) under **Release tag to deploy** → **Run workflow**.
2. Click the run to watch it. It runs the tests first, then the **Worker image** and **Site and API** jobs. Each step turns green. The **Check the deploy settings** step stops the run and names anything from section 5 that is missing. The first job names the tag and its commit, and refuses a tag that is not on `main`. The last step checks that `https://fea.example.com/api/health` answers with the tag's commit, through Cloudflare Access with the service token when the site is behind Access (1.8).
3. Open `https://fea.example.com`. The landing page appears; the first visit can take a minute while the certificate is issued.

Each later release goes live the same way (7.1). The first **Worker image** job builds the image without a cache: up to about 40 minutes.

### 6.2 Sign in as admin

1. On the landing page, **Sign in with Google**, with your admin address.
2. The bar along the bottom of the workbench shows **Admin** next to **Usage**. Open it.

### 6.3 Invite an engineer

`ADMIN_GUIDE.md` section 1 has these steps with a message to send them.

1. Admin dashboard → **Users** → **Allowed addresses** → type the engineer's Google address → **Add**. If the site is behind Cloudflare Access and its policy for people lists addresses, add it there too (ADMIN_GUIDE.md section 1, step 0).
2. While the Google client is in Testing, check the same address is a **Test user** on the Google consent screen (2.2 step 7).
3. Send them the link `https://fea.example.com` and the user guide's tutorial. They sign in with Google; there is nothing to install.

To remove someone, select **Remove** next to their address on the dashboard's **Users** tab. They are signed out at once and cannot sign in again; their projects stay in the database. Adding the address again lets them back in to the same account.

If someone sees "This Google account's address is not on this site's list of people who may sign in", the address they chose on Google's screen is not on the list: check for a second Google account, or add the exact address they used.

## 7. Day to day

### 7.1 How a change goes live

Your site runs a **release tag**, not the newest `main` (ADR-146, ADR-171). Nothing deploys by itself: not a merge, not a pushed tag.

1. Bring your copy up to date: on a fork, **Sync fork** on its main page; otherwise pull this repository's `main` into yours. Your own changes, if you make any, are merged into your `main` as usual.
2. Make a release tag on your `main`: GitHub → your copy → **Releases** → **Draft a new release** → **Choose a tag** → type a new tag that starts with `v` and a digit (such as `v0.11.0`) → **Create new tag on publish**, target `main` → **Publish release**. Tags of this repository mark states that passed the full verification and browser tiers; give yours the same name when your `main` is exactly that state.
3. **Actions** → **Deploy your own** → **Run workflow**, keep **Use workflow from** on `main`, type the tag, **Run workflow**. It checks the tag is on `main`, runs the tests on that commit, then the worker image if needed, the database changes, the site and the API.
4. About 5 minutes after the image (more when it is built) the site runs the release; its health check (`/api/health`) reports the tag's commit. Your engineers see it on their next page load.

If the tests fail, nothing is deployed and the site keeps the previous release. When a release changes the worker, the deploy first stores a new worker image in R2 (its **Worker image** job, up to about 40 minutes when nothing is cached) and the host takes it between jobs (4.3). A release whose API sends the worker something an older worker does not read leaves a few minutes in which runs fail: from the deploy of the API until the host loads the new image, and for a job already running. Runs that fail so count no solver time; start them again once the site's health check reports the new commit. The release with the bonds' detection tolerance in every run (M20.13a, ADR-249) is one: during that window every run fails. Rolling back the image alone, with the API left on that release, brings the same failure back. The release with Swap sides for bonds (M20.27, ADR-255) is a narrower one: only a run whose setup names the face of a bond that follows fails on a worker image from before it, and every other run is as before. The release that counts warned elements body by body (M20.36, ADR-266) leaves the same few minutes the other way round: a mesh the older image finishes then carries no counts, and a run on it, when it warns and has several bodies, asks for the tick until the mesh is generated again. It also leaves the examples and verification cases already in the system space meshed before the count: a copy of one of several bodies whose mesh warns (acceptance case A today) asks for the tick until they are loaded again, and the loader skips an unchanged definition, so load them with `--force` (the Live checks suite `examples`, 7.7, with `--force` typed under **cases**, then again with `--force V A B`). The releases that add result quantities (M21.7, ADR-303: Tresca, the equivalent and thermal strains, the error estimate; M21.11, ADR-307: the result summary table and each body's mass and centre of gravity; M21.15, ADR-315: the spread round the peak, which decides the warning on the nodal peak) leave the examples and verification cases already in the system space solved before them, and their stored runs show none of the new quantities until they are solved again: load them with `--force` in the same two runs once the host has loaded the new image. A run of the verification harness in the few minutes before then is solved by the older image; each check of a quantity its result does not hold is a failed row that says so ("The run's result has no tresca field ..."), never a stop of the whole run (ADR-307): run the checks again once the host has the new image. The release of the spread round the peak (M21.15, ADR-315) adds a field to a run's result, which the site's result schema closes: a page left open from before the deploy refuses a run solved after it, with an error in place of its result, until the page is reloaded. The release that draws hexahedra with their four sides (M20.56, ADR-314) needs the site before the image, which is the order above: a page opened before the deploy refuses a mesh of hexahedra that the new image makes, with words that say to reload it, and a reload draws it. If the `production` environment has a rule that limits which branches may deploy (**Settings** → **Environments** → `production` → **Deployment branches and tags**), keep `main` on it.

### 7.2 Undo a bad deploy

GitHub → your copy → **Actions** → **Deploy your own** → **Run workflow**, keep **Use workflow from** on `main`, and type the tag of the last good release. The site, the database migrations already applied excepted, and the worker image (while its archive is among the three newest) go back to that release. To go back to a commit that has no tag, tag it first (7.1 step 2). Data changes are not undone by this; to get data back, Time Travel restores the database to any minute in the last 30 days (7.8).

**Going back past the release that stores files once (M20.3e, ADR-227).** From that release on, a record may point to a file that another record's folder holds (a second upload of the same STEP file, a duplicated project, a copied example). The releases before it do not know this: a record that points elsewhere shows no files under them, and their daily sweep deletes a project's files and old raw solver output without asking whether another record points to them. Files deleted from storage do not come back with **Time Travel**, which restores the database only. So, before you deploy a release older than that one:

1. In the workbench, **Admin** → **Settings**, set **Days in the trash** and **Days raw solver output is kept** both to 3650 (the most each allows), and note the values they had. The sweep then deletes nothing while the older release runs.
2. Deploy the older release as above. Records that point to another's files show them as missing until step 3.
3. Deploy the fixed release (the one storing files once, or a later one) as soon as you can, then set the two settings back to the values you noted.

Going back for good, with no return, needs every record that points elsewhere removed or given its own copy first; `apps/api/scripts/0055-files-stored-once-undo.sql` refuses to take the migration out until then.

Going back to a release from before setups were carried across preparations (M20.3d, ADR-228) needs one more step, since that code refuses a saved setup that carries fingerprints and so could neither save nor copy any setup saved since: Cloudflare → **D1** → `clearfea` → **Console**, and run the first statement of `apps/api/scripts/0056-mapping-reports-undo.sql` (`UPDATE simulations SET spec = json_remove(…)`). Run the whole script only to take the migration out as well.

**Going back past a release that writes what an older one cannot read** (M20.24). The browser code checks every record it reads against its own schemas and refuses one that carries a field or a value it does not know (`packages/spec/src/validate.ts`; the schemas close their objects). A saved setup, a geometry's `topology.json`, a preparation's recipe and a mesh's quality record are stored as written and handed to the browser as they are, so records written by a newer release can carry what an older release refuses. Nothing is changed or deleted by this, and deploying the newer release again shows those records as before; but while the older release runs, the project or panel that reads one of them shows an error instead. The releases since `v0.10.0` that do this, each with the records an older release then cannot read:

| Going back to before | Commit | Records an older release cannot read |
| --- | --- | --- |
| Import through the engine (M20.2a, ADR-215) | `abab441` | Every geometry imported since: its topology carries fingerprints, face radii and the engine's version |
| The geometry check (M20.2b, ADR-218) | `13811ee` | Every geometry imported since: its topology carries the check, the healing and each body's sweep class |
| Body names and colours (M20.10e, ADR-222) | `c96abb4` | A setup that names or colours a body |
| The sizing set (M20.4c, ADR-226) | `5b5bff6` | A setup with a sizing set, edge divisions, a region, a gap refinement, or a local size that is hard, soft or on vertices; every setup started since M20.10f (`5b4d973`), which starts with a sizing set |
| Saved selections (M20.10d, ADR-231) | `87d39db` | Every geometry imported since (its topology lists the file's NS_ names, empty when it has none), and a setup with a saved selection |
| The mesh quality gate (M20.9a, ADR-232) | `830cbf5` | Every mesh made since: its quality carries the gate's verdict and metrics |
| The mesh method per body (M20.8a, ADR-234) | `1c64fa5` | Every mesh made since (its quality lists each body's elements and method), every setup started since M20.10f (`5b4d973`), which starts on the Automatic method, and a setup with a method per body |
| Automatic mesh repair (M20.9b, ADR-236) | `d8bc421` | Every mesh made since (its quality records the repair, Off included), every setup started since M20.9c (`b928206`), which starts with Automatic repair, and a setup that sets repair |
| Leave loose faces out (M20.22, ADR-243) | `4f7215c` | A preparation that leaves the loose faces out (a step kind the older recipe does not have) |
| Selections of mesh elements (M20.9c, ADR-245) | `b928206` | A setup with a saved selection of mesh elements |
| Bond detection rules (M20.13a, ADR-249) | `97be318` | Every geometry imported since whose bodies touch (its bonds carry `overlap`), every run made since (its setup carries the detection tolerance; a run with bonds, its result's counts per bond), and a setup whose bonds were found again |
| Proximity capture left out on a body over the limit (M20.25, ADR-248) | `2c403e0` | A mesh made since on which proximity capture left gaps out or was off on a body (its quality's body rows carry `proximity`) |
| Swap sides for bonds (M20.27, ADR-255) | this release | A setup in which a bond names the face that follows (`slave`), every run of such a setup, and a run whose result names the finer face of such a bond |
| Imprint at import (M20.26, ADR-253) | this release | Every geometry imported since: its topology carries what the import did about touching bodies (`imprint`). The older API also refuses the setups and mapping reports of such a geometry, and the older worker its meshes |
| Warned elements counted body by body (M20.36, ADR-266) | this release | Every mesh made since: its quality's body rows carry `warnedElements`. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a mesh job that the newer image finishes, and that mesh fails: mesh it again |
| Each body's volume against its geometry's (M20.39, ADR-269) | this release | Every mesh made since: its quality's body rows carry `volumeError`. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a mesh job that the newer image finishes, and that mesh fails: mesh it again |
| Tensile strength on materials (M21.10, ADR-275) | this release | A setup with a material that has a tensile strength (every setup given a library material since, as every library material has one, and the tutorial example) and every run of it. In the few minutes before the solver host loads the new image (4.3), the older worker also refuses a run of such a setup, which counts no solver time: start it again |
| The cylindrical support (M21.2, ADR-291) | this release | A setup with a cylindrical support, and every run of it. In the few minutes before the solver host loads the new image (4.3), the older worker also refuses a run of such a setup, which counts no solver time: start it again |
| Defeature, merge faces and collapse edges (M20.10i, ADR-294) | this release | A preparation with a defeature, merge-faces or collapse-edges step (step kinds the older recipe does not have), and the topology of a preparation made with a defeature step, which carries what the step changed (`changes`): the older API refuses it, so a simulation on that preparation shows its geometry as unreadable. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a prepare job with one of these steps that the newer image finishes, and that preparation fails; in the few minutes before it loads the new one, the older worker refuses such a recipe. Apply it again |
| Each body's change of volume in a defeature (M20.53, ADR-298) | this release | Nothing stored: a defeature's volumes, body by body and feature by feature, are in its prepare job's result only. In the few minutes before the solver host loads the older image (4.3), the older API refuses the result of a defeature that the newer image finishes, and that preview or preparation fails: preview or apply it again |
| Result quantities and what a contour says about itself (M21.7, ADR-303) | this release | Every structural run solved since (linear static and thermal stress): its result carries `tresca`, `equivalentStrain`, `stressError` and `integrationPoints`, so the older release shows an error in place of the runs of every simulation that has one; and a saved view or a report figure that shows one of the new quantities (Tresca, maximum shear, equivalent, mechanical or thermal strain, the error estimate). In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a run that the newer image finishes, and that run fails: run it again. Going forward, a run that the older image finishes in the few minutes before the host loads the new one has none of the new quantities, and keeps none: run it again to see them |
| Report sections in the author's order (M21.12, ADR-305) | this release | The report options of every simulation saved since: they carry the author's text (`authorText`) and may list the new sections. The older Report panel refuses them, and the older worker refuses a report of such a simulation, which counts no solver time. In the few minutes before the solver host loads the new image (4.3), the older worker also refuses every report the newer API asks for (its parameters carry the author's text and the STEP file's hash): make it again |
| Stacked and revolved sweeps (M20.8b, ADR-289) | this release | Every mesh made since in which a body was swept through the levels of a stack or round an axis: its quality's body row carries the sweep kind `stacked` or `revolve`, and may carry `turn` and `across`. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a mesh job that sweeps such a body, and that mesh fails. Mesh it again |
| Face split and scale (M20.14, ADR-306) | this release | A preparation with a face-split or scale step (step kinds the older recipe does not take), and the topology of a preparation made with a scale step, which carries the scale's factor in `changes`: the older API refuses it, so a simulation on that preparation shows its geometry as unreadable. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a prepare job with a scale step that the newer image finishes, and that preparation fails; in the few minutes before it loads the new one, the older worker refuses such a recipe. Apply it again |
| Hexahedral blocks (M20.8c, ADR-309) | this release | Every mesh made since in which a body was meshed in blocks: its quality's body row carries the sweep kind `blocks` and the blocks' counts (`blocks`); and a setup with Blocks off (`MeshSettings.blocks`), with every mesh made from it. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a mesh job that meshes a body in blocks, and that mesh fails; in the few minutes before it loads the new one, the older worker refuses a mesh job with Blocks off. Mesh it again |
| The result summary table and each body's mass (M21.11, ADR-307) | this release | Every run solved since: its result carries `bodies` (each body's volume, mass and centre of gravity) and, but for a modal run, `extremes` (the summary table), so the older release shows an error in place of the runs of every simulation that has one; and a saved view or a report figure with a log scale, continuous colours or settings of the safety factor tool (`scale`, `continuous`, `safety`). In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a run that the newer image finishes, and that run fails: run it again. Going forward, a run that the older image finishes in the few minutes before the host loads the new one has no summary table and no masses, and keeps none: run it again to see them. The download of a run's solver files in one ZIP is a route of this release only and stores nothing |
| Warnings before a run acknowledged (M21.8, ADR-310) | this release | Nothing an older release reads: it never reads the column migration 0063 adds, so its runs show without the Warnings acknowledged, and it runs a setup without asking for them. In the few minutes before the solver host loads the new image (4.3), the older worker refuses a report the newer API asks for of a run started with a Warning acknowledged (its parameters carry the words), which counts no solver time: make it again. After going back, a browser page loaded on this release that sends a run's acknowledgement is refused by the older API; reloading the page sends none. Every modal run solved since carries `rigidModes` in its result, which the older release's closed result schema refuses, so it shows an error in place of the runs of a modal simulation that has one; and in the few minutes before the host loads the older image, the older API refuses the outcome of a modal run the newer image finishes, and that run fails: run it again. Going forward, a modal run the older image finishes before the host loads the new one has no rigid-mode count and keeps its note |
| A setup carried across a scale (M20.55, ADR-311) | this release | A setup moved onto a scaled preparation that kept a displacement or a formula in x, y and z as typed (`scaledSetup`): the older API refuses to save or copy it and the older browser to open it. Nothing else changes: the places and sizes scaled are ordinary numbers, and a run's setup never carries the record. For good, Cloudflare → **D1** → `clearfea` → **Console**: `UPDATE simulations SET spec = json_remove(spec, '$.scaledSetup') WHERE json_type(spec, '$.scaledSetup') IS NOT NULL` (the values stay; only the check before a run is forgotten) |
| Model and Solve items (M21.9, ADR-312) | this release | A setup with a heat flow, perfectly insulated faces, a symmetry support, an acceleration, a force on edges or vertices, a suppressed support or load, output requests or a frequency range, and every run of it. Every modal run with a frequency range solved since carries `frequencyRangeCovered` in its result, which the older release's closed result schema refuses, so it shows an error in place of the runs of a simulation that has one; and in the few minutes before the host loads the older image, the older API refuses the outcome of such a run the newer image finishes, and that run fails: run it again. In the few minutes before the solver host loads the new image (4.3), the older worker also refuses a run of such a setup, which counts no solver time: start it again |
| Hexahedra drawn with their four sides in the Mesh view (M20.56, ADR-314) | this release | Every mesh made since that holds a hexahedron: its display file is version 2, which the older viewer refuses ("The display mesh is format version 2 ... Reload the page"), so the Mesh view of such a mesh shows that error in place of the mesh; its runs and results are unaffected. Mesh it again under the older release (change a setting), or deploy the newer release again |
| The spread round the peak (M21.15, ADR-315) | this release | Every structural run solved since (linear static and thermal stress): its result's `integrationPoints` carries `spread`, which the older release's closed result schema refuses, so it shows an error in place of the runs of every simulation that has one. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a structural run that the newer image finishes, and that run fails: run it again. Going forward, a run that the older image finishes in the few minutes before the host loads the new one has no spread and warns on the 10 % line alone, as runs did before; run it again for the spread |
| Load cases and combinations (M21.4, ADR-317) | this release | A setup with load cases or combinations (`loadCases`, `combinations`), which the older API refuses to save or copy and the older browser to open, and every run of one: its result carries `resultSets`, its estimate `loadCases` and its job the files `fields-k.bin` and `nodes-k.bin`, which the older release's closed schemas refuse, so it shows an error in place of the runs of such a simulation; a saved view naming a result set (`resultSet`) is refused by the older viewer. In the few minutes before the solver host loads the older image (4.3), the older API refuses the outcome of a run of load cases the newer image finishes, and that run fails: run it again. Going forward, the older worker refuses a run of a setup with load cases in the few minutes before the host loads the new image, which counts no solver time: start it again |
| Slot classes on the server (M23.1a, ADR-325) | this release | Nothing an older release reads: it never reads the columns migration 0065 adds (a host's slot table and image tag; a try's slot class, elements by type, threads and estimate) or the setting `host_silent_seconds`, whose row stays and is not listed on its Settings tab. It waits 120 s before the solver counts as offline, and with `MACHINES=vps` it refuses every job while no host has checked in, as before. A compute manager of M23.1b or later sends a slot table, an image tag and a slot class, which the older API refuses; that manager then checks in and claims without them (the next row) |
| The report's presets (M25.9, ADR-356) | this release | Report options saved since that name the sections `keyResults` or `model`: every new simulation's (the Summary), and any saved with a preset chosen. An older release's closed schema refuses them, so its Report panel shows an error for that simulation and its report is not made; under the older release, set the simulation's options again from the panel's defaults, or remove the two names from the row's `sections` in `report_options`. Options saved before are untouched either way. In the few minutes before the solver host loads the new image (4.3), the older worker refuses a report whose sections name either, which counts no solver time: make it again. Figures stored with an item beginning `auto-` are ignored by the older release |
| Slot classes in the compute manager (M23.1b, ADR-328) | this release | Nothing stored. A deploy stores the worker image and the host's updater loads it only once the site names it (4.3), so the API that takes a slot table always comes before the manager that sends one. Going back, the site goes back at once and the host loads the older image once no job runs. Until then its manager checks in and claims without its table and slot classes, as a manager before M23.1b did: no job is refused or lost, its Quick slots claim nothing, and where the older API names a run's host it names the slot's worker id (`solver-1-standard-1`) instead; the open default's scheduler reads no host name. If the older image is no longer stored (4.3), the manager stays in that mode until the newer release is deployed again; it tries its table at each check-in and takes it up again within 30 s. The older manager does not read `CLEARFEA_SLOT_TABLE`: a host that set it runs the lines `CLEARFEA_SOLVE_*` and `CLEARFEA_LIGHT_*`, or their defaults (6 CPUs and 17 GB, 1 CPU and 4 GB) where they were removed, so put those lines back first on a host smaller than that |
| Fix interferences (M22.13, ADR-333) | this release | A preparation with a fix-interferences step (a step kind the older recipe does not have): the older API refuses a recipe that holds it, so no step can be added to that preparation; its model, topology (`changes` in the shape a defeature writes) and meshes are read as before. In the few minutes before the solver host loads the older image (4.3), the older API also refuses the outcome of a prepare job with this step that the newer image finishes (its `overlaps`), and that preview or preparation fails; in the few minutes before it loads the new one, the older worker refuses such a recipe. Apply it again |
| A time limit for every job (M24.17, ADR-345) | this release | Nothing an older release reads: it never reads the four rows migration 0066 adds (`import_max_seconds`, `prepare_max_seconds`, `mesh_max_seconds`, `report_max_seconds`), which stay and are not listed on its Settings tab, and it gives an import, a preparation, a mesh and a report no limit. A job of those types claimed under the newer release keeps the limit it was given; if it reaches it under the older API it ends as stopped rather than failed, with no words: start it again. A compute manager of this release asks for the limit with its claim, which the older API refuses; that manager then claims without it and holds its 13-hour ceiling alone, as before, and asks again after its next check-in. Going forward, the site is deployed before the host loads the new image (4.3): until then the older manager's jobs are asked to stop at the limit by their heartbeats' answers and end as the newer API records them, but nothing ends one that does not stop. No step on the host either way |
| The solver's thread count (M23.5b, ADR-378) | this release | Every run solved since: its result carries `threads`, the count its solver ran on, which the older API shows as it is stored and does not read, so its runs show no thread count. A host whose updater has loaded this release's worker image while the site runs an older one has its solves refused when they end, until the updater loads the older image (every 5 minutes, 4.3): the older API refuses a solve's result that names `threads`, and such a run fails as a fault of the platform's, which counts nothing. Run it again |
| A disk cap for every job (M24.16, ADR-347) | this release | Nothing an older release cannot read: no record's shape changes and there is no migration. A job that met its slot's cap is recorded failed with the cause `scratch_full`, and one stopped for the host's disk with `host_disk_low`, which an older site shows by their codes. On the solver host an older manager makes plain scratch volumes again, with no cap, and leaves the volume `clearfea-scratch-<host>` of the newer one where it is: it is empty once no job runs, and the newer manager clears it at its next start. No step on the host either way |
| Lanes by estimate (M23.2a, ADR-368) | this release | Nothing an older release reads: it never reads the column migration 0069 adds (a job's lane) or the four `lane_*` settings, whose rows stay and are not listed on its Settings tab; it queues every run in its one solve lane again, refuses none over a lane and caps no stop limit by one. A run queued under the newer release and claimed under the older one runs as before. A run that ended at a lane's stop time keeps its record (a failure in ClearFEA, `lane_limit`), which the older release shows by its code. Drain or cancel the queue first: a run queued with a stop limit its lane brought down, and stopped there under the older release, counts against its owner. No step on the host either way |
| Classification lines on every load case (M22.19, ADR-399) | this release | Nothing stored that an older release reads: it ignores the figure of the lines on the model (`auto-locations`). In the few minutes before the solver host loads the new image (4.3), the older worker refuses a report the newer API asks for of a run of load cases with classification lines (each line carries `set` and `sets`), which counts no solver time: make it again; it prints any other report with classification lines without the figure of where they are. After going back, a browser page loaded on this release has that figure and such a report refused by the older API; reloading the page mends both |
| Cancelling a mesh, an import and a preparation (M24.36, ADR-404) | this release | Nothing stored that an older release cannot read: a cancelled mesh or import is stored as one that was not made, with its reason, and the older release shows it so. A job asked to stop just before going back still stops. A browser page loaded on this release has its Cancel answered as not found by the older API until it is reloaded. Going forward, a page left open from the release before cannot read the answer to Generate, which now says how the mesh's job is getting on: the mesh is made, and the page shows it once it is reloaded |
| The gaps beside each face (M24.39, ADR-412) | this release | Every geometry imported and every preparation made since: its topology carries `gapReach`, and `gap` and `bendRadius` on its faces, which the older API, the older page and the older worker all refuse. Its setup, viewer and meshes answer that the topology is missing or unreadable until the newer release is deployed again; upload the file again under the older release to work on it there. Geometries imported before are read as before, meshes and runs made since stay stored, and no migration is taken out. Going forward, the site is deployed before the host loads the new image (4.3): until then the older worker's imports have no gaps recorded, which both releases read and whose estimates before Generate are wide, and a page left open from the release before cannot read a geometry imported since until it is reloaded |

Going back past the release that deletes accounts (M24.4, ADR-278) needs no step: the older release does not read the three columns migration 0053 adds, so it neither holds nor deletes an account set to be deleted, and a deletion asked for waits until the newer release is deployed again. An account whose deletion has begun has no address, password or linked sign-in left, so it cannot sign in under the older release either; what its deletion had not removed yet is removed by the next daily sweep of the newer release. `apps/api/scripts/0053-account-deletion-undo.sql` takes the migration out of a database that goes back for good, and forgets every deletion asked for and not begun.

Going back past the release that tells a server's own records of an account's deletion (M24.12, ADR-288) needs no step: the older release never reads the table migration 0061 adds, writes no notice and deletes accounts as before. A notice written meanwhile that no hook has taken yet waits in the table until the newer release is deployed again, and is then told; a change made under the older release is not told at all. With the open defaults the table is empty. `apps/api/scripts/0061-deletion-notices-undo.sql` takes the migration out of a database that goes back for good, and forgets the notices no hook has taken.

Going back past the release that lets an admin ask for an account's deletion in its user's place (M24.13, ADR-299) needs no step: the older release never reads the column migration 0062 adds. A deletion an admin asked for stays asked for and is carried out as before; under the older release it reads as the user's own (the Profile page says they asked) and no admin can take it back, while the user still can. The older release leaves the column as it is when the user cancels such a deletion or asks again: so a deletion the user asks for under the older release, after cancelling one an admin asked for, reads under the newer release as the admin's, and an admin could take it back; to avoid that on a long rollback, run `UPDATE users SET deletion_requested_by = NULL;` in the D1 console before deploying the newer release again (it makes every deletion asked for the user's own). `apps/api/scripts/0062-deletion-requested-by-undo.sql` takes the migration out of a database that goes back for good.

Going back past the release that asks for a tick for every Warning before a run (M21.8, ADR-310) needs no step beyond the row above. `apps/api/scripts/0063-warnings-acknowledged-undo.sql` takes the migration out of a database that goes back for good, and forgets which Warnings each run's user acknowledged.

Going back past the release that refuses uploads, runs and restores over the storage limit (M23.5, ADR-322) needs no step: the older release never reads the row migration 0064 adds and refuses nothing for storage, so an account over the limit can upload, run and restore again until the newer release is deployed. A browser page loaded on the newer release reads the older API's storage answer, which has no `trashBytes` or `noticeDays`, as an error in the start page's Usage area and on the Usage page until it is reloaded; in the minutes of a deploy, a page loaded on the older release reads the newer answer the same way. `apps/api/scripts/0064-raw-output-notice-undo.sql` takes the migration out of a database that goes back for good.

Going back past the release that limits every job's time (M24.17, ADR-345) needs no step beyond the row above. `apps/api/scripts/0066-job-time-limits-undo.sql` takes the migration out of a database that goes back for good.

Going back past the release that caps every job's disk (M24.16, ADR-347) needs no step: it has no migration, and a manager from before it runs the jobs on plain scratch volumes as it did. A job running on a capped scratch when the manager is restarted onto the older image is followed to its end, and its file is removed by the next manager of the newer release.

Going back past the release whose compute manager runs a slot table (M23.1b, ADR-328) needs no step beyond its row above, and no migration.

Going back past the release that takes slot classes on the server (M23.1a, ADR-325) needs no step beyond its row above. `apps/api/scripts/0065-slot-classes-undo.sql` takes the migration out of a database that goes back for good, and forgets the hosts' slot tables and image tags, what the tries recorded of their slots, elements, threads and estimates, and the setting's value; run it before the undo script of any earlier migration.

After going back past the release that asks for the tick on a mesh's warnings only above a share of its elements (M20.35, ADR-265), a browser page that was loaded on that release shows no box for a mesh under the share and its run is refused; reloading the page brings the box back. No record needs changing for it.

So go back past one of these only for as long as it takes to deploy a fixed release. Going back for good would need each such record changed by hand to the older shape first; no script does that for these. The setups that carry fingerprints (M20.3d, above) are the one case with a script.

### 7.3 Machine sizes

On the solver host every run goes into the solve lane; the standard size is that lane (6 vCPU, 17 GB), whose element limits and estimates were measured on a host of the size in 4.1 (ADR-132). The large machine (8 vCPU, 32 GB) exists only for the parked AWS launcher and is off. The dashboard's **Settings** tab → **Machine sizes** shows what runs may choose.

### 7.4 Check what it costs

- The solver host: your provider's invoices, in its control panel.
- Cloudflare → **Manage account** → **Billing**.
- ClearFEA dashboard → **Month**: a month's jobs, machine time and solver time by user and job type, beside the solver host's and Cloudflare's monthly cost. Those two amounts are settings (**Settings** → **Hosting**): set them to what you actually pay.

### 7.5 Check the solver host

Dashboard → **Overview**: the solver host with its latest CPU, memory and disk, each lane's running and waiting jobs, and the alerts (host offline, disk low, out of memory, repeated platform failures, queue paused). Each alert says what to do. The disk alert asks you to free space on the host. Log in (`ssh root@<the server's IP>`) and type `docker system df` to see what uses the disk, then `docker container prune -f && docker volume prune -f && docker image prune -f` (it removes only stopped containers, volumes no container uses and images without a tag, so a running job and its files are kept) and `journalctl --vacuum-size=500M`. If the disk is still full, `df -h /` and `docker system df` show what fills it.

### 7.6 Pause, remove AWS, shut down

- **Pause the solver**: dashboard → **Overview** → **Pause the queue**. No job starts; new jobs still queue and jobs already running finish; the site stays up. **Resume the queue** to start again.
- **Remove the parked AWS stack**, if you ever created it from `infra/aws/clearfea.yaml` (appendix A). In the AWS console, in the region the stack is in:
  1. **Elastic Container Service** → **Clusters** → `clearfea` → **Tasks**: the list should be empty. Stop any task left.
  2. **ECR** → **Repositories** → `clearfea-worker` → select all images → **Delete**. The stack cannot delete a repository that still holds images.
  3. **CloudFormation** → `clearfea` → **Delete**. This removes everything the stack made: the network, the image store, the cluster and machine definitions, the log group, the `/clearfea/launch` setting, the budget alarm, the GitHub deploy role and the `clearfea-launcher` user with its key. Wait for **DELETE_COMPLETE**; if it fails, the **Events** tab names the resource that stopped it.
  4. **IAM** → **Identity providers**: if `token.actions.githubusercontent.com` is still listed and nothing else in the account uses it, delete it (the stack made it only when `CreateGitHubOidcProvider` was true).
  5. Remove the AWS values from GitHub and from the Worker (section 5).
  6. A few days later, **Billing and Cost Management** → **Bills** should show nothing new.
- **Take the site down**: Cloudflare → **Compute (Workers)** → your Worker → **Settings** → **Domains & Routes** → remove `fea.example.com`.

### 7.7 Run the live checks

GitHub → your copy → **Actions** → **Live checks** → **Run workflow**, type your site's address under **site** (such as `https://fea.example.com`; ADR-170), and pick a suite: `quick` (the coarse verification tier, a few minutes of solver time), `acceptance` (cases A and B), `examples` (loads the examples into your site's system space as the system account, ADMIN_GUIDE.md section 9; an unchanged example is not loaded again unless your workers run other versions than those that made its stored run; `--all` under **cases** takes every example, verification case and acceptance case), `benchmark` (the host benchmark of 4.3, about an hour; its rows are the run's artefact) or `limits` (a model at each solver's element limit, about six hours of solver time on the host; that is longer than the workflow's 340-minute limit, so run it in two parts, first with `cases` set to every key except `modal-spooles-2`, then `modal-spooles-2` alone (about four hours); the solve lane takes one job at a time, so your engineers' runs wait behind it: warn them first). The result table is on the run's summary page. They sign in as the verification account (`VERIFY_TOKEN`, section 3), get through Cloudflare Access with the service token when the site is behind Access (1.8), and the account is not an admin. It shows on the dashboard as "Verification account (live checks)". Nothing starts them on their own.

**The weekly refresh.** The workflow **Refresh the examples** runs `examples` with `--all` every Sunday at 03:00 UTC against `https://` and your `CLEARFEA_DOMAIN` variable, with the secrets the live checks read (`VERIFY_TOKEN`, and the Access service token if the site is behind Access), so your examples and verification cases follow each release by themselves (M24.9, ADR-338). A copy without `CLEARFEA_DOMAIN` skips it. To stop it: GitHub → your copy → **Actions** → **Refresh the examples** → **⋯** → **Disable workflow**. Its jobs wait for idle capacity, so a run on a busy site takes longer but never delays an engineer's job.

### 7.8 Backups and restoring the database

The database has two backups, both in your Cloudflare account (SPEC 17.7 rule 6, ADR-280). Neither holds the files (STEP files, meshes, results, reports): those stay in R2 for as long as a record names them, and a restored database finds them there.

- **Time Travel.** Cloudflare keeps every change of the last 30 days (Workers Paid), and puts the database back to any minute of them. It is always on and needs no setting. It restores the database in place, so use it to undo a mistake, not to look at an old state beside the current one.
- **The nightly export.** Every night at 02:30 UTC the site writes the whole database as one SQL file into the `clearfea-files` bucket, `database-exports/<date>.sql`, with `database-exports/<date>.json` beside it, which lists every table with its number of rows, the release's commit and the last migration. Exports are kept for 30 days and then removed: change that under **Admin** → **Settings** → Storage, **Days a database export is kept**. An export outlives the database and can be downloaded. It holds every record of the night it was made, those of an account deleted since included, until it is removed; if you promise a time for erasing an account's data, keep the days at or under it.

**See that the exports are made.** Cloudflare → **R2 Object Storage** → `clearfea-files` → folder `database-exports/`: a `.sql` and a `.json` for every night since the release with the export (M24.8), each `.json` a few kilobytes. A night without one: Cloudflare → **Compute (Workers)** → your Worker → **Settings** → **Trigger Events** → **View events** lists each run of the `30 2 * * *` trigger and whether it failed; the Worker's logs have the message, which says what to do. The earlier exports are kept when one fails.

**Commands, once.** Restoring is done with Cloudflare's command-line tool, wrangler, on your own computer: install Node.js 22.13 or later (nodejs.org), then in a terminal `npx wrangler@4 login`, which opens Cloudflare in your browser to let it in (`npx wrangler@4 logout` afterwards). Type the commands of Time Travel in an empty folder (`mkdir clearfea-restore`, `cd clearfea-restore`), never inside a copy of the repository, where `apps/api/wrangler.jsonc` names a database `clearfea` that only local runs use. Restoring from an export and its check also need your copy of the repository at the release your site runs (7.1), with `corepack enable` and `pnpm install` done in it once, and Node.js 22.13 or later, whose SQLite `restore-order.mjs` uses.

#### Undo a mistake: Time Travel

1. Pick the minute to go back to, in UTC, just before the mistake. In the empty folder: `npx wrangler@4 d1 time-travel info clearfea --timestamp=2026-12-16T09:00:00Z` (your database's name and your minute) shows that a state of that minute exists.
2. Pause the queue (**Admin** → **Overview** → **Pause the queue**) and wait until the Overview shows no job running, so that no job reports into the database while it is put back.
3. `npx wrangler@4 d1 time-travel restore clearfea --timestamp=2026-12-16T09:00:00Z`, and answer `y`. It replaces the whole database; requests made meanwhile fail. **Copy the "previous bookmark" it prints into your private note:** `npx wrangler@4 d1 time-travel restore clearfea --bookmark=<it>` puts back the state from just before the restore, if you went back too far.
4. Resume the queue. Work saved after that minute is gone, and whatever was deleted after it is back: delete again what was deleted since (a person removed, a project emptied from the trash, whose files R2 no longer holds and which shows them as missing). Jobs the restored database shows as waiting start again, and so do those it shows as running, once the site's per-minute check finds them silent (as after a host failure, 4.4); the solver time of work done after that minute is gone with its ledger rows. Files uploaded after that minute stay in R2 with no record naming them; nothing removes them, and they only use storage.

#### Restore from a nightly export

For a database that is lost, or for a state older than 30 days, or to check a backup (the drill, below):

1. Cloudflare → **R2 Object Storage** → `clearfea-files` → `database-exports/` → the night's `.sql` → **Download**, and its `.json` too.
2. **Storage & Databases** → **D1 SQL Database** → **Create database**, named for instance `clearfea-restored-2026-12-16` (not `clearfea`). Location: Automatic. A new database is empty, which the export needs.
3. Put its rows in the order they load in. The export writes a table's rows before the rows they name, which is what keeps every row's parent in the file while the site serves, and D1 loads a large file over more than one transaction, so the file as it is stops with "FOREIGN KEY constraint failed" (ADR-376). In your copy of the repository, in `apps/api`: `node scripts/restore-order.mjs <the downloaded .sql> <a new file, such as restore-2026-12-16.sql>`. It reads the whole file into a scratch database on your computer, checks that every row's parent is in it, and writes the same lines with each row after the rows it names; about a minute for a file of a few hundred megabytes, and the disk for two copies of it. It ends with "Wrote ..." and changes nothing else. If it says instead that rows name a row the file does not hold, the export caught a deletion half made (it is read while the site serves, not as one snapshot, ADR-280): nothing was written; start again from step 1 with the night before. Every export since the release with the export (M24.8) is read so, the ones made before this step was added too.
4. Load it, in `apps/api`: `pnpm exec wrangler d1 execute clearfea-restored-2026-12-16 --remote --file <the file step 3 wrote>`, and answer `y`. It takes a few minutes for a large file. If it stops with an error, the new database may hold part of the file, so do not use it: delete it, create another (step 2) and load again; the error says what failed.
5. Check it: `node scripts/restore-check.mjs <the downloaded .json> clearfea-restored-2026-12-16 --remote`. It counts every table's rows against the export's list, looks for tables the export did not have, reads the last migration, and runs SQLite's own two checks; it ends with "All ... agree" or with what does not, and changes nothing. A database that does not agree is not used: download the night before and start again from step 2.
6. To make the site use it: on the new database's page copy its **Database ID**, set GitHub's variable `CLOUDFLARE_D1_DATABASE_ID` to it (1.4), and run **Deploy your own** with the tag the site runs (7.1 step 3); it applies only migrations newer than the export's. Work saved after the export is gone and what was deleted after it is back, as with Time Travel (delete it again), and the exports go on being written by the new database each night. Keep the old database until you are sure, then delete it on its page (**Settings** → **Delete**).

#### The restore drill

A server is not opened to users before one restore of its own export has been done and checked, and the drill is done again after every release whose migrations rebuild a table or move data (SPEC 17.10): steps 1 to 5 above, with the latest export, into a scratch database; then delete the scratch database. Write the date, the release, the export's size, the time it took and the check's last line in your own notes. The drills of this repository's own test servers are in [RESTORE-DRILLS.md](RESTORE-DRILLS.md).

## 8. When something goes wrong

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Deploy fails at "Release tag" saying the tag is not a release tag or not on `main` | A typo in the tag typed in, or a tag made on a branch other than `main` | Type the exact tag (it starts with `v` and a digit), or make the tag on a commit of `main` (7.1) |
| Deploy fails at "Check the deploy settings" | A secret or variable from section 5 is missing | The error names each missing one and its section; add it and run the deploy again (6.1) |
| Deploy fails at "Authenticate to Cloudflare" | `CLOUDFLARE_API_TOKEN` missing, mistyped or lacking a permission | Make a new token as in 1.6 and replace the secret |
| Deploy's last step says "Cloudflare Access refused the health check" | The Access policy or service token of 1.8 is missing or was copied wrongly | Check 1.8 steps 4 and 5 |
| Google says "Error 400: redirect_uri_mismatch" | The redirect URI in 2.3 differs from the site's | It must be exactly `https://fea.example.com/api/auth/callback/google`, with your domain |
| GitHub says "The redirect_uri is not associated with this application" | The callback URL in 2.4 differs from the site's | It must be exactly `https://fea.example.com/api/auth/callback/github`, with your domain |
| No "Sign in with GitHub" button | One of the two GitHub values is missing on the Worker | Set both `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (2.4 step 6); with only one, the site answers that the other is missing |
| Google says "Access blocked: ClearFEA has not completed the Google verification process" | The account is not a test user | Add it under Test users (2.2 step 7) |
| ClearFEA says the address is not invited | Not on the allowlist | Add it on the dashboard (6.3) |
| Imports, meshes and runs are refused saying the solver is offline | No host has checked in for the setting **Silence before the solver counts as offline**, 2 minutes (4.5) | Restart the server by hand (4.4); if every host was taken away for good, delete their rows (4.6, Remove a host) |
| The Overview says the host's disk is low | Old images, stopped containers or raw output fill the host's disk | Free space on the host (7.5); at 20 GiB free the lanes stop taking jobs |
| A job failed with words that say it needed more disk space, or made more files, than its slot holds (`scratch_full`) | The job wrote more into its scratch than its slot's cap (4.2, **A job's disk**) | The model needs a coarser mesh, fewer output requests or fewer load cases or modes. If jobs you expect to fit meet the cap, raise `CLEARFEA_SCRATCH_MAX` in `/etc/clearfea/manager.env` on a host whose disk holds it, and restart the manager |
| Jobs failed with `host_disk_low` | The host's disk fell under 10 GiB free, or the same share of its files, and the manager stopped the running jobs | Free space on the host (7.5); the manager takes jobs again by itself at 20 GiB free. Start the failed jobs again |
| The host's `journalctl -u clearfea-image-update` says no image to load, or the pinned image cannot be loaded | No deploy has stored an image yet, or the pinned archive was pruned | Run **Deploy your own** with the current release tag (6.1) and check its **Worker image** job; for a pin, choose one of the three newest tags (4.3) |
| The manager's log says the Docker image is not loaded, or `systemctl status clearfea-manager` keeps restarting | The image updater has not loaded an image yet | `systemctl start clearfea-image-update`, then read `journalctl -u clearfea-image-update -n 50` |
| The bootstrap script says `CLEARFEA_API_URL` is empty, or the manager cannot reach the API | The site's address is missing or wrong in `/etc/clearfea/manager.env` | Run the bootstrap script again in an SSH session, or with `CLEARFEA_API_URL=https://...` before it, or correct the `CLEARFEA_API_URL=` line and `systemctl restart clearfea-manager` (4.3) |
| The Overview reports tries out of memory | A model was too large for its lane | Look at the job's peak memory in **Jobs and runs**; an accepted model should not run out of memory on a host of the size in 4.1, so report it as an issue |
| Loading an export stops with "FOREIGN KEY constraint failed" | The export was loaded as it was downloaded, whose rows come before the rows they name | Delete the new database, create another, put the export's rows in order with `restore-order.mjs` and load the file it writes (7.8 steps 3 and 4) |
| `restore-order.mjs` says rows name a row the file does not hold | The export was read while a row it names was being deleted | Nothing was written: download the night before and start again (7.8) |
| No export in R2's `database-exports/` for last night | The trigger did not run (Cloudflare can miss a run for up to 15 minutes after a deploy changes the triggers), or the export failed | Look at **Trigger Events** → **View events** and the Worker's logs (7.8); the message says what failed. The earlier exports are kept, and the next night tries again |
| The Overview reports repeated platform failures | Something on the host or in ClearFEA keeps failing jobs | Read the `job_failed` and `job_retried` events and the jobs' logs on the dashboard; if the host is the cause, pause the queue and restart the server by hand (4.4) |

## 9. Coding agents in a cloud environment

Deploys happen in GitHub Actions, and the solver host is set up by you over SSH, so a coding agent never needs your Cloudflare, provider or Google keys. If an agent that runs in a cloud environment with a network allowlist should check your site after a deploy, add `fea.example.com` to that environment's allowed domains, and, when the site is behind Access, give it the service token as the environment variables `CLEARFEA_ACCESS_CLIENT_ID` and `CLEARFEA_ACCESS_CLIENT_SECRET` (1.8).

## Appendix A. AWS, parked

The launcher that starts solver machines on AWS Fargate (ADR-099 to ADR-101) is parked by ADR-106: the launcher (`apps/api/src/launcher/`), the stack template (`infra/aws/clearfea.yaml`), the image script (`infra/aws/worker-image.sh`) and the **Machine logs** workflow stay in the repository, unused. The stack template names no site and no repository: its `ApiUrl` and `GitHubRepository` parameters are yours to give. Any code that starts AWS machines should be reviewed before it is used again (ADR-106 item 4). The step-by-step AWS setup this guide used to hold (account, stack, launcher key, large machine, troubleshooting) is in this file's history, at commit `069785e` (`git show 069785e:docs/DEPLOYMENT.md`, sections 4 and 7 to 8); bring it back and review it rather than following it as it was.
