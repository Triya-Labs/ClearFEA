# The job sandbox review

SPEC 18.3 asks for one review of the job containers' settings as a whole before a server is opened to people its operator does not know. This is that review (M24.1, ADR-334), of `main` at 14e7f54 on 2026-12-18. How to report a weakness is in the repository's own [SECURITY.md](../SECURITY.md); this file is what was checked, what was found and which task fixes each finding.

**In short.** The container settings hold: a job runs as a user with no capabilities and no way to gain them, on a read-only root, with its own scratch volume, a memory limit with no swap and a process limit, and a job that runs out of memory takes nothing from its neighbours. The engine's helper processes run in the job's container under its limits. But every job container holds the worker's own credential and the whole network for its life, so code that a crafted file made run inside a parser would reach every other user's jobs. Those two findings and five smaller ones are tasks M24.15 to M24.18 (section 2). Until M24.15, M24.16 and M24.17 are merged and deployed, a server must not run jobs for people its operator does not know.

**Since then.** M24.15 (ADR-337) took the network and the credential out of every job container: the compute manager moves a job's files and speaks to the API for it, and reports the time it measured itself. Findings 1 and 2 are closed, and finding 3 for the time; the failure's category is still the job's word. Measured after it in section 2, below the table, and in section 3. M24.16 and M24.17 are still to come before outside users.

## 1. What was reviewed, and how

**What untrusted input reaches a job container.** A STEP file, read by OpenCASCADE through Gmsh and through the engine's kernel, in the engine's helper processes and its repair library (import, preparation and mesh jobs). A report's figures and logo, PNG images checked by the API for type, size (5 MB) and pixels (4096), read by LibreOffice in the report job. Text typed in a setup (names, notes), which the deck generator writes as one comment line and the report as escaped text. CalculiX reads only decks the deck generator wrote and meshes the mesh job wrote. Bring-your-own-deck jobs do not exist (SPEC 10.5 row 13).

**The threat.** A parser of OpenCASCADE's size will have bugs, and one may let a crafted file run code of its author's choosing inside the job's container. The review does not look for that bug. It asks what such code could do once it runs: as the job's user, with what the container gives it. It also asks what a crafted file could do with no bug at all (a file that makes a parser loop or allocate).

**How.** `worker/spikes/sandbox_check/` (section 7): a probe that reports, from inside, what a container can see and do, run in containers that the compute manager's own `container_spec` describes, with every setting it gives a job (only the command differs); then a full local stack with the compute manager (`CLEARFEA_RUNNER=manager`), its job containers on Docker's bridge network as on a solver host, running V-01 and loading the tutorial example (import, mesh, solve and report jobs), with every process of every job container followed and the token tried from inside a running solve. The gVisor runtime (`runsc` release-20261214.0) was measured the same way, and on the twelve examples' imports and the solver benchmark's block.

**Where.** A development machine, not a solver host: 4 CPUs, 15.7 GB, Linux 6.18 inside a virtual machine (no KVM), Docker 29.9 with its default seccomp profile, control groups version 1. A solver host of `docs/DEPLOYMENT.md` 4.1 runs Ubuntu 24.04 with control groups version 2 and its own firewall. Section 6 lists what is to be confirmed on a host.

## 2. Findings, by severity

Severity: **critical**, code in one job reaches other users' data; **high**, it reaches beyond its job (other jobs, the host's network, the internet); **medium**, it, or a crafted file with no parser bug, can hold or fill what other jobs share, or a second layer is missing; **low**, hardening.

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| 1 | Critical | Every job container holds the worker token in its environment and in its first process's (and Cloudflare Access's service token where the site is behind Access). The API takes that token on every worker route, under any worker id. From inside a running solve container, a claim with the environment's token was answered 204 (taken; no job was waiting), and without it 401. Code in a parser could take other users' queued jobs with their setups and files, report made-up results for them or charge them solver time they never used, rewrite their stored outputs for as long as the claim's upload links last (a day for a job without a stop limit, after the API has checked them), disturb the jobs of other slots, and check in a host that is not there, which keeps a server taking jobs while its solver is down. | M24.15: closed |
| 2 | High | A job container is on the bridge network for its whole life: it reached a listener in another job container (inter-container traffic is on), the cloud metadata address and the internet, and resolved names. Anything listening on the host's addresses (SSH on a solver host) is in reach. Code in a parser could send the job's files, or with finding 1 other users', anywhere. | M24.15: closed |
| 3 | Medium | The job reports its own outcome and its own measured time: the API bills what the job container says it used. Code in a job could report its own job as a machine fault or as having used no time. | M24.15: closed for the time, but a solve's crashed attempt is the job's word up to the manager's measure; whether it succeeded and the category stay the job's word |
| 4 | Medium | Only a solve has a time limit, and stopping at it, like a cancel, is asked of the job in its heartbeat's answer; the manager ends a container only past its 13-hour ceiling (`CLEARFEA_JOB_MAX_SECONDS`). An import, preparation, mesh or report has no limit of its own (a report's conversion to PDF stops LibreOffice after 300 s; the rest of a report job has none) (SPEC 17.9 item 2 asks one for import): a STEP file that sends a parser into a loop, with no bug needed, holds the host's Light slot until someone cancels the job, and code in a job that ignores the cancel holds it for 13 hours. | M24.17 |
| 5 | Medium | The scratch volume has no limit of size or of files: the probe wrote 2 GiB into it in 1.2 s without refusal, on a file system of 252 GiB, and a job made a million empty files in it in 12.5 s, which takes the file system's inodes and almost none of its space. A count that walks the volume does not see all of it: the manager's container (root with no capabilities) cannot read into a folder the job made unreadable, and neither it nor Docker's own count sees a file the job deleted and keeps open (3 GiB gone from the disk, nothing counted). Raw output and result files have no cap per job (SPEC 17.9 item 3; the job's log is capped at a million characters and Docker's log at two files of 10 MB). The manager stops claiming while the disk has under 20 GiB free, but a running job writes on until the disk or its inodes are full, which stops every slot, Docker and the image updater. | M24.16 |
| 6 | Medium | One kernel stands between a job and the host: the container's settings, Docker's seccomp filter and, where the host runs AppArmor, Docker's profile are the only layers, all of them that kernel's own (SPEC 17.9 item 4 asks for a second to be measured). | M24.18 |
| 7 | Low | The image has 24 programs with the set-user-id or set-group-id bit (`su`, `mount`, `passwd`, `chsh` and others from Ubuntu's base); `no-new-privileges` makes them run without it, which the probe confirmed, but they need not be there. The manager does not check that Docker applies its seccomp filter. A scratch volume is left when the manager stops between making it and making its container, since a manager starting up looks only for containers. Nothing limits a job's share of the disk's bandwidth, so a job that writes without pause slows its neighbours, whose solver time is counted by the clock. The base image's packages are refreshed only when its digest pin moves. | M24.18 (the first two), M24.16 (the volume), practice (section 5) |
| 8 | Accepted | The manager runs as root with Docker's socket, and the image updater loads the image whose hash the API names, so whoever holds the API's deploy or the host's worker token controls the host's jobs and image. This is the trust boundary of SPEC 17.12, not a gap: a job container never sees the socket (checked), and after M24.15 never sees the token. | none |

**After M24.15** (ADR-337), measured on this machine with the worker image of its branch. The probe of section 7, in containers as the manager now makes them: one network interface, the loopback; no route and no name resolved; every address tried, the ports of Docker's bridge on the host (SSH, web, Docker's API, the local APIs), the metadata address and two on the internet, unreachable (ENETUNREACH); no peer job has an address to try. The environment's names and process 1's: `CLEARFEA_COMMIT`, `CLEARFEA_JOB`, `CLEARFEA_JOB_IO`, `DEBIAN_FRONTEND`, `HOME`, `HOSTNAME`, `PATH`, `PYTHONPATH`, `PYTHONUNBUFFERED`, `TMPDIR` (and `LC_CTYPE` in the probe's), no secret among them. The same from inside running import, mesh and solve containers of the manager's stack (`docker exec`, through V-01 of `CLEARFEA_RUNNER=manager make verify`): the loopback alone, the API's port and the host's unreachable, no variable of any process naming a token, a secret, Access or the API, and the claim in `CLEARFEA_JOB` naming its files by `file:///scratch/inputs/…` and `file:///scratch/outputs/…` in place of their links. The job's id, worker id, file names and links are the manager's own claim's; the manager uploads only the regular files the claim lists, from the ended container, and reports the time it measured from its first download to its last upload, less the wait from the container's end to its uploads and a solve's crashed attempt as the job reports it, never more than its own measure. It takes an outcome no longer than a row of the API's database can record, and holds the uploads to its ceiling for a job's time. The job still says whether it succeeded and, when it failed, whose fault it was.

**Before any outside user runs a job:** M24.15 (findings 1, 2 and 3), M24.16 (finding 5: the one way a parser bug could stop a whole host, and the bound on what M24.15's manager uploads) and M24.17 (finding 4: a file needs no parser bug to hold a host's Light slot). M24.18 is the second layer, worth its cost on the Light slots, where the untrusted files are parsed, but not a reason to wait once the other three are in.

## 3. What holds: SPEC 18.3's list

Measured with Docker's default runtime (`runc`); the same under gVisor except where said.

| What | Seen from inside a job container | Holds |
| --- | --- | --- |
| User | uid and gid 10001, no other groups | Yes |
| Capabilities | none: inherited, permitted, effective, bounding and ambient sets all 0 | Yes |
| Gaining privileges | `no-new-privileges` set; set-user-id programs run as the job's user; a new user namespace and a mount refused (EPERM) | Yes |
| System calls | Docker's seccomp filter applies (mode 2, one filter) | Yes (not checked by the manager: finding 7) |
| File system | the root, `/etc`, `/opt/venv`, `/opt/worker`, `/home/worker`, `/var/tmp` and `/run` read-only; `/tmp` 256 MiB, `/dev/shm` 64 MiB and the scratch volume writable; `/sys` and the control groups read-only; `/proc`'s kernel files masked; 14 devices, none a disk | Yes |
| Other jobs' files | none found under any path the job can read (2,377 folders walked while another job's file stood in its own scratch volume) | Yes |
| The container engine | no Docker or containerd socket | Yes |
| Network | the loopback interface only, no route, no name resolved; Docker's bridge, the host, the metadata address and the internet unreachable (M24.15) | Yes |
| Memory | a job over its slot's memory is killed (exit 137, out of memory); 18 such jobs one after the other in the Light slot left a job in the Standard slot 2.4 % slower (13.70 s alone, 14.03 s beside them) | Yes |
| Processes | the 1,023rd process refused (EAGAIN) under the limit of 1,024 | Yes (under gVisor the limit holds by ending the container: section 4) |
| Disk | `/tmp` and `/dev/shm` stop at their sizes (ENOSPC); the scratch volume does not, in bytes or in files | No: M24.16 |
| Time | 13 hours for every job; a solve's limit and a cancel are the job's own to honour | No: M24.17 |
| Scratch wiped | each job's scratch volume is removed with its container; in the full stack none of the seven outlived its container by a sweep | Yes (finding 7's one case: M24.16) |
| The engine's helpers | every process of every job container, sampled five times a second through an import, a mesh, two solves and a report (the job, the engine's geometry worker, `prep.finish`, `prep.mesh_engine`, `prep.mesh_finish`, CalculiX, LibreOffice), was in its container's control group | Yes |
| Credentials | none: the claim without its links, how its messages go and where its files are; the worker token, the Access pair and the API's address stay with the manager (M24.15) | Yes |
| The image | Ubuntu 24.04 by digest, 310 packages; a shell, Perl, `apt` and `dpkg` are present, no compiler, no `curl`, `wget` or `nc`; the updater loads only an image whose size and SHA-256 the API names | Yes, with finding 7 |
| The host | a solver host denies every incoming connection but SSH (key only); outgoing is open | Yes; a job reaches none of it since M24.15 |

## 4. SPEC 17.9's launch additions

1. **No network once inputs are fetched [choose by experiment]: inputs and outputs through the manager.** Cutting the network after the download was tried: V-01's solve container was disconnected from the network while CalculiX ran, and the try ended as a machine fault (`container_exited`, exit 1, 9 to 10 s later, in each of three runs) because its heartbeats and uploads could no longer reach the API; the job was tried again with its network and passed. Cutting would also leave the token in the container (finding 1). Through the manager was tried with Docker's archive calls, which the manager already reaches: files written into the scratch volume of a created container with no network and a read-only root, read from it after the container ended, with the job's user as owner, under both runtimes; writing into the root was refused ("container rootfs is marked read-only"). Chosen: through the manager (ADR-334 item 2), built by M24.15.
2. **Import in the Light slot with its own time and memory caps.** It runs in the Light slot (table 1: 1 CPU, 4 GB on a host of 4.1) under that slot's memory; it has no time cap of its own (finding 4): M24.17.
3. **Result and log size caps per job.** The log is capped; results and the scratch volume are not (finding 5): M24.16.
4. **A second isolation layer [measure].** gVisor (`runsc`), measured here:
   - Imports, the twelve examples one after the other in a Light slot (1 CPU, 4 GB), three rounds each, alternating: 67.0 s in all with `runc`, 91.2 s with `runsc`, 1.36 times as long (1.25 to 1.48 by model, 1.5 to 3 s more per import).
   - Solves, the solver benchmark's block with PaStiX on 2 CPUs and 8 GB, three rounds each, alternating: at 25,000 elements 12.0 s against 13.4 s (1.12 times; the solver alone 1.13), at 50,000 elements 31.4 s against 32.3 s (1.03; the solver alone 1.01). The solver's peak memory as reported was 0.6 GiB larger under `runsc` (1.31 against 1.94 GiB, 3.0 against 3.6 GiB).
   - Starting a container: 0.19 s against 0.20 s.
   - The probe's findings were the same under `runsc` (kernel `4.19.0-gvisor`), with one difference: the process limit counts gVisor's own threads, so the container ends, with no error inside, when a job starts somewhere between 300 and 500 processes under the limit of 1,024, where `runc` refuses the 1,023rd.
   - Firecracker could not be measured: it needs KVM, which this machine does not have. It would also need the manager to start virtual machines instead of containers, a larger change than a runtime setting.
   - Chosen (ADR-334 item 4): gVisor for the Light slots, where the untrusted files are parsed and a few seconds more per import are acceptable; the Standard slots stay on `runc`, since a solve never reads the user's file: CalculiX reads only the deck ClearFEA's generator wrote from the setup and the mesh, which the generator reads in Python (a mesh written by a mesh job that a crafted file took over reaches CalculiX only through it), and a solve's memory as gVisor reports it would count against the estimate's limits. M24.18, which needs `runsc` installed on each host.
5. **Scratch wiped, and an out-of-memory job does not disturb its neighbours (tested).** Both hold (section 3). The check is `worker/spikes/sandbox_check/check.py`, run by hand; M24.16 makes it a command.
6. **The engine's helper processes inside the job's container, under its limits.** Confirmed (section 3).

## 5. Practice for an operator

- Run jobs for people you do not know only through the compute manager. The plain worker (`python -m clearfea_worker` without `manager`, the default runner of `make dev` and `make verify`) holds the token and the network in the process that parses files: it is for development only. The parked AWS machines (`docs/DEPLOYMENT.md` Appendix A) run that plain worker: review them again before they are unparked.
- Keep the solver host's firewall as `infra/vps/bootstrap.sh` sets it, and put nothing on the host that listens on an address a container reaches.
- Move the base image's digest pin in `worker/Dockerfile` when Ubuntu publishes security updates for it, at least at every release, so the image's packages are refreshed (finding 7).
- Keep `/etc/clearfea/manager.env` readable by root only: it holds the worker token.

## 6. To confirm on a solver host

This machine is not a solver host. On the first host after M24.15, M24.16 and M24.17 are deployed, run the check as root while no job runs (stop the manager once its slots are idle, and start it again after: the check pins its containers to the host's first CPUs, fills 2 GiB of its disk and runs jobs that run out of memory), from the worker image as M24.16 makes it runnable (a host set up by `infra/vps/bootstrap.sh` has no checkout of the repository and no `uv`), and compare with sections 3 and 4:

- control groups version 2: the memory kill and the neighbour's time; the process limit;
- Docker's AppArmor profile (`docker-default`) on each job container, a layer this machine did not have;
- what a container on the host's bridge reaches before M24.15 (the host's SSH port, the provider's metadata address, if any) and nothing after it;
- `runsc` on the host's kernel (M24.18): the probe, the twelve imports' times, and the process limit with the engine's helpers and LibreOffice running.

## 7. Running the check again

From the repository's root, as root on a machine with Docker and the worker image (`make worker-image`):

```
cd worker && uv run --locked python spikes/sandbox_check/check.py --out DIR
cd worker && uv run --locked python spikes/sandbox_check/check.py --runtime runsc --out DIR
cd worker && uv run --locked python spikes/sandbox_check/check.py --watch HOST --seconds 600 --out DIR
cd worker && docker run --rm --runtime runc --cpuset-cpus 0 --memory 4g --memory-swap 4g \
  --pids-limit 1024 --user 10001:10001 --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  --cap-drop ALL --security-opt no-new-privileges:true --network none \
  -e HOME=/out -e TMPDIR=/out -v DIR:/out \
  -v "$PWD/spikes/sandbox_check:/bench:ro" -v "$PWD/../packages/spec/samples:/samples:ro" \
  --entrypoint python clearfea-worker /bench/light_bench.py /samples /out/imports 1
```

The first two run the probe in containers as the manager makes them (with `runc`, then gVisor) and write `sandbox-check.json`: identity, capabilities, writable paths, mounts, the names of the environment's variables (never their values), devices, set-user-id programs, the network (the gateway's ports, a listener in another job's container, the ports of Docker's bridge on the host by address, the metadata address, the internet; since M24.15 a job container has no gateway and no address, so only the addresses are tried), another job's file, the process limit, filling `/tmp`, `/dev/shm` and the scratch volume, and a job's time beside repeated out-of-memory jobs. The third follows a running manager's job containers (`HOST` is its `CLEARFEA_HOST_NAME`) and writes `sandbox-watch.json`: each process by job type and whether it is in its container's control group, and how long any scratch volume outlived its container. The fourth imports the twelve examples through the engine once, in a container made as a Light slot's job container (one CPU, 4 GB, no network), under `runc` or, with `--runtime runsc` in its place, gVisor; `DIR` is an empty folder that user 10001 may write. Section 4 item 4's numbers are three runs under each runtime, taken in turn.
