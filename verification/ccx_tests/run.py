# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tier D of SPEC 19.1 (M24.10, ADR-282): CalculiX's own test decks on the pinned solver build.

    make ccx-tests                      [CCX_TESTS="beamp beam8p"] [CCX_TESTS_OUT=DIR]

which runs, from `verification/`:

    uv run --project ../worker --locked python -m ccx_tests fetch --out DIR
    (in the worker image)          python -m ccx_tests run DIR [--decks "beamp beam8p"]
    uv run --project ../worker --locked python -m ccx_tests check DIR [DIR ...] [--write]

`fetch` downloads the test archive of the CalculiX version the worker image builds, from the
address `source.json` pins, checks its size and SHA-256 (a file that is not the file listed
stops it, and nothing is unpacked), and writes the archive's test folder into DIR/decks. An
archive already in DIR with the SHA-256 listed is not downloaded again; DIR/decks is written
afresh every time.

`run` runs every deck with the `ccx` on the path twice, in two passes, each in a copy of the
decks of its own (DIR/shipped, DIR/spooles), one deck after the other the way CalculiX's own
`compare` script runs them: in the order of their names, leaving out the four decks it leaves
out, with the `.mtx` of the two substructure decks read in place of their `.dat`. Each deck's
`.dat` and `.frd` are then held to the archive's reference files by `compare`'s own rules (the
file is there, has as many lines as its reference and no NaN) and by the archive's own
`datcheck.pl` and `frdcheck.pl`, unchanged, which report a value more than 0.1 % of the largest
value of its block away from the reference.

- *shipped*: the decks as the archive has them. A step that names no equation solver gets the
  build's default, which in this build is PaStiX (CalculiX picks it first when it is built with
  it), and PaStiX's last digits differ from run to run (ADR-282), so this pass is held to
  `compare`'s outcome, deck by deck.
- *spooles*: every step that names no equation solver, or one CalculiX does not know (and so
  gives its default), names SPOOLES (`spooles_named`); a step that names one keeps it. This pass
  repeats itself bit for bit and is held so.

CalculiX runs in the worker's own environment, one thread
(`clearfea_worker.solver.solver_environment`), as every solve of the platform does, with the BLAS
library held to one kernel (`OPENBLAS_CORETYPE`): OpenBLAS otherwise picks its kernel by the
processor, and the eigenvalue solver's last digits with it. It writes DIR/results.json, each
deck's console output in DIR/<pass>/logs/, and the build it ran on: the `ccx` version line and
SHA-256, and the versions of the solver's libraries in the image.

`check` holds each run named to `record.json`, the record of the pinned build. In the spooles
pass a deck's `.dat` and `.frd` must be the recorded ones bit for bit (their SHA-256, the
`.frd`'s header lines of date, time, host and compile time left out): SPEC 19.1's "bit-level",
the files as CalculiX writes them, the strictest comparison they allow. In the shipped pass a
deck must have the recorded outcome of `compare`. A deck the record does not hold (it crashed,
stopped at the time limit or gave other outputs in one of the runs the record was written from)
is listed with its outcome and its cause. The exit status is 1 when
a held deck changed, a deck was not run, or a deck is not in the record. It writes its report to
DIR/report.md and prints it.

`check --write` writes the record again from one or more whole runs of the same build: on a new
pinned build, after its run shows which decks changed and why (the pull request that moves the
pin says so). A deck is held when every run named gave it the same outputs (the spooles pass)
or the same outcome (the shipped pass) without a crash or a time limit. A deck that does not
agree with CalculiX's references, or is not held, keeps the cause the record gave it; one that
newly needs a cause is written without one, and `make test` fails until the record names it
(`causes`, in plain words). Nothing fetched is committed (CLAUDE.md; CalculiX is under the GPL,
version 2): what is committed is `source.json` and `record.json`.
"""

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
from collections import Counter
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "source.json"
RECORD = HERE / "record.json"
REPOSITORY = HERE.parents[1]
ARCHIVE = "archive"
DECKS = "decks"
LOGS = "logs"
RESULTS = "results.json"
REPORT = "report.md"
#: Written into DIR/decks by `fetch`; a decks folder without it is never removed.
MARK = ".ccx-tests"
#: The archive is 13 MB.
MAX_BYTES = 64 * 1024 * 1024
#: A deck still running after this long is stopped and recorded as such. The slowest deck takes
#: under 20 s; one deck (furnace) has once run on in PaStiX for more than 20 minutes.
TIMEOUT_S = 300.0
#: The two passes (the module's docstring).
SHIPPED, SPOOLES = "shipped", "spooles"
PASSES = (SHIPPED, SPOOLES)
#: How each pass is held to the record.
HELD = {SHIPPED: "the outcome of compare", SPOOLES: "the outputs, bit for bit"}
#: OpenBLAS's kernel for every run: AVX2, which every x86-64 machine that runs the worker has.
BLAS_CORE = "Haswell"
#: Decks whose matrix `compare` reads in place of the .dat.
MATRIX = ("substructure", "substructure2")
#: The archive's own checkers, which `compare` runs on each deck's .dat and .frd.
CHECKERS = {"dat": "datcheck.pl", "frd": "frdcheck.pl"}
#: The .frd's header lines: the run's date, time, host, user and folder, and the build's compile
#: time (lines that begin with "    1U"; frdcheck.pl reads none of them).
FRD_HEADER = b"    1U"
#: The steps that take an equation solver (the readers of ccx 2.21 that read SOLVER=), written as
#: CalculiX reads a keyword: in capitals, without blanks.
SOLVER_STEPS = (
    "*BUCKLE",
    "*CFD",
    "*COUPLEDTEMPERATURE-DISPLACEMENT",
    "*DYNAMIC",
    "*ELECTROMAGNETICS",
    "*FREQUENCY",
    "*GREEN",
    "*HEATTRANSFER",
    "*MODALDYNAMIC",
    "*STATIC",
    "*STEADYSTATEDYNAMICS",
    "*SUBSTRUCTUREGENERATE",
    "*UNCOUPLEDTEMPERATURE-DISPLACEMENT",
    "*VISCO",
)
#: The values of SOLVER= that ccx 2.21 knows; any other gives its default.
SOLVERS = (
    "SPOOLES",
    "ITERATIVESCALING",
    "ITERATIVECHOLESKY",
    "MATRIXSTORAGE",
    "PASTIX",
    "PARDISO",
    "SGI",
    "TAUCS",
)
SOLVER_PARAMETER = re.compile(r",\s*SOLVER\s*=\s*([^,]*)", re.I)
#: The solver's own libraries in the worker image (worker/Dockerfile, "CalculiX's runtime
#: libraries"): their versions are part of the build, since the image's packages are not pinned.
LIBRARIES = (
    "libarpack2t64",
    "libspooles2.2t64",
    "libscotch-7.0",
    "libhwloc15",
    "liblapacke",
    "libopenblas0-pthread",
    "libgfortran5",
    "libcublas12",
    "libcudart12",
)
#: The files whose text makes the pinned build (worker/Dockerfile's header, ADR-063).
BUILD_FILES = ("worker/ccx/build.sh", "worker/ccx/pastix4calculix.patch")
DOCKERFILE = "worker/Dockerfile"
DEVIATION = re.compile(
    r"line: (\d+) reference value: (\S+) value: (\S+).*?"
    r"relative error w\.r\.t\. largest value within same block: (\S+) %",
    re.S,
)


class CheckFailed(Exception):
    """The download, the decks or a run are not what this tier expects."""


# ---- the source and the build ------------------------------------------------------------------


def source() -> dict[str, Any]:
    return json.loads(SOURCE.read_text(encoding="utf-8"))


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def dockerfile_solver_lines(text: str) -> list[str]:
    """The lines of the worker's Dockerfile that make the solver: the pinned base image, the
    stage that builds CalculiX, the lines that name its runtime libraries and the ones that copy
    it into the image. Comments and blank lines are left out, so a reworded comment is not a new
    build; any other change to these lines is."""
    kept: list[str] = []
    in_stage = False
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("FROM "):
            in_stage = line.endswith(" AS ccx")
        if not line or line.startswith("#"):
            continue
        if (
            in_stage
            or line.startswith("ARG BASE=")
            or line.startswith("COPY --from=ccx ")
            or any(name in line.split() for name in LIBRARIES)
        ):
            kept.append(line)
    return kept


def build_inputs(root: Path = REPOSITORY) -> str:
    """The SHA-256 of what makes the pinned build: `worker/ccx/`'s two files and the Dockerfile's
    solver lines. A change to any of them is a new pinned build, which this tier runs again."""
    digest = hashlib.sha256()
    for name in BUILD_FILES:
        digest.update(name.encode() + b"\0" + (root / name).read_bytes() + b"\0")
    lines = dockerfile_solver_lines((root / DOCKERFILE).read_text(encoding="utf-8"))
    digest.update(DOCKERFILE.encode() + b"\0" + "\n".join(lines).encode() + b"\0")
    return digest.hexdigest()


def build_facts(ccx: str) -> dict[str, Any]:
    """What the run's solver is: its version line and SHA-256, the versions of its libraries
    where the system says them (the worker image), and the commit the image was built from."""
    path = shutil.which(ccx)
    if path is None:
        raise CheckFailed(f"no {ccx} on the path")
    answer = subprocess.run([path, "-v"], capture_output=True, text=True, timeout=60, check=False)
    version = next((line.strip() for line in answer.stdout.splitlines() if line.strip()), "")
    libraries: dict[str, str] = {}
    if shutil.which("dpkg-query"):
        listed = subprocess.run(
            ["dpkg-query", "-W", "-f=${Package}\t${Version}\n", *LIBRARIES],
            capture_output=True,
            text=True,
            check=False,
        )
        for line in listed.stdout.splitlines():
            name, _, number = line.partition("\t")
            if number:
                libraries[name] = number
    return {
        "ccx": version,
        "ccx_sha256": sha256(Path(path).read_bytes()),
        "libraries": dict(sorted(libraries.items())),
        "commit": os.environ.get("CLEARFEA_COMMIT", ""),
    }


def machine() -> dict[str, Any]:
    cpu = ""
    try:
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except OSError:
        pass
    return {"cpu": cpu, "processors": os.cpu_count()}


# ---- fetch -------------------------------------------------------------------------------------


def get(url: str, limit: int = MAX_BYTES, tries: int = 4) -> bytes:
    last: Exception | None = None
    for attempt in range(tries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "clearfea-ccx-tests"})
            with urllib.request.urlopen(request, timeout=300) as answer:  # noqa: S310 - pinned
                data = answer.read(limit + 1)
            if len(data) > limit:
                raise CheckFailed(f"{url}: larger than {limit} bytes")
            return data
        except CheckFailed:
            raise
        except Exception as exc:  # noqa: BLE001 - the network: try again after a pause
            last = exc
            time.sleep(2**attempt)
    raise CheckFailed(f"download failed: {url}: {last}")


def checked_archive(data: bytes, listed: dict[str, Any]) -> bytes:
    found = sha256(data)
    if len(data) != listed["bytes"] or found != listed["sha256"]:
        raise CheckFailed(
            f"{listed['name']}: {len(data)} bytes with SHA-256 {found}; source.json says "
            f"{listed['bytes']} bytes with SHA-256 {listed['sha256']}"
        )
    return data


def unpack(data: bytes, folder_in_archive: str, dest: Path) -> int:
    """Writes the files of the archive's test folder into ``dest``, flat; returns how many.
    Every member there must be a plain file directly in that folder: anything else (a link, a
    path out of it, a folder inside it) stops the unpacking."""
    count = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:bz2") as tar:
        for member in tar.getmembers():
            if not member.name.startswith(folder_in_archive):
                continue
            name = member.name[len(folder_in_archive) :]
            if member.isdir() and not name.strip("/"):
                continue
            if not member.isfile() or not name or "/" in name or name.startswith("."):
                raise CheckFailed(f"unexpected member of the archive: {member.name}")
            stream = tar.extractfile(member)
            if stream is None:
                raise CheckFailed(f"unreadable member of the archive: {member.name}")
            (dest / name).write_bytes(stream.read())
            count += 1
    return count


def remove_written(folder: Path) -> None:
    """Removes a folder this script wrote (it holds the mark); refuses any other."""
    if folder.exists():
        if not (folder / MARK).is_file():
            raise CheckFailed(f"{folder} is there and was not written by this script: not removed")
        shutil.rmtree(folder)


def fetch(out: Path, archive_file: Path | None = None) -> int:
    listed = source()["archive"]
    decks = out / DECKS
    for folder in (decks, *(out / name for name in PASSES)):
        if folder.exists() and not (folder / MARK).is_file():
            raise CheckFailed(f"{folder} is there and was not written by this script: not removed")
    out.mkdir(parents=True, exist_ok=True)
    kept = out / ARCHIVE / listed["name"]
    if archive_file is not None:
        data = checked_archive(archive_file.read_bytes(), listed)
    elif kept.is_file():
        data = checked_archive(kept.read_bytes(), listed)
    else:
        print(f"fetching {listed['address']}", flush=True)
        data = checked_archive(get(listed["address"]), listed)
    kept.parent.mkdir(exist_ok=True)
    if not kept.is_file():
        kept.write_bytes(data)
    for folder in (decks, *(out / name for name in PASSES)):
        remove_written(folder)
    decks.mkdir()
    count = unpack(data, listed["folder"], decks)
    (decks / MARK).write_text(listed["sha256"] + "\n", encoding="utf-8")
    names = deck_names(decks)
    expected = source()["decks"]
    if len(names) != expected:
        raise CheckFailed(
            f"the archive holds {len(names)} decks to run; source.json says {expected}"
        )
    print(f"{count} files, {len(names)} decks, in {decks}")
    return 0


# ---- the spooles pass's decks ------------------------------------------------------------------


def spooles_named(text: str) -> str:
    """A deck with SPOOLES named on every step that takes an equation solver and names none, or
    names one CalculiX does not know (ARPACK, in some of the archive's *FREQUENCY steps), which
    gives its default. A step that names a solver CalculiX knows keeps it. CalculiX reads a
    keyword in any case and without its blanks; the parameter goes right after the keyword, so
    a line continued on the next one stays continued."""
    out = []
    for line in text.splitlines(keepends=True):
        body = line.rstrip("\r\n")
        end = line[len(body) :]
        keyword, comma, rest = body.partition(",")
        if keyword.startswith("**") or keyword.replace(" ", "").upper() not in SOLVER_STEPS:
            out.append(line)
            continue
        rest = comma + rest
        named = SOLVER_PARAMETER.search(rest)
        if named and named.group(1).replace(" ", "").upper() in SOLVERS:
            out.append(line)
            continue
        rest = SOLVER_PARAMETER.sub("", rest)
        out.append(f"{keyword},SOLVER=SPOOLES{rest}{end}")
    return "".join(out)


def prepare_pass(out: Path, name: str) -> Path:
    """A fresh copy of the archive's decks for one pass, the spooles pass's with SPOOLES named."""
    folder = out / name
    remove_written(folder)
    shutil.copytree(out / DECKS, folder)
    if name == SPOOLES:
        for deck in folder.glob("*.inp"):
            text = deck.read_bytes().decode("latin-1")
            deck.write_bytes(spooles_named(text).encode("latin-1"))
    return folder


# ---- run ---------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Finding:
    """One thing `compare` would write to its error file about a deck."""

    file: str
    kind: str  # missing, no reference, length, NaN, deviation, checker
    line: int | None = None
    reference: float | None = None
    value: float | None = None
    percent: float | None = None
    text: str = ""

    def describe(self) -> str:
        if self.kind == "missing":
            return f"{self.file}: not written"
        if self.kind == "no reference":
            return f"{self.file}: the archive has no {self.file}.ref"
        if self.kind == "length":
            return f"{self.file}: {self.text}"
        if self.kind == "NaN":
            return f"{self.file}: holds NaN"
        if self.kind == "deviation":
            return (
                f"{self.file}: line {self.line}, {self.value:g} for {self.reference:g}, "
                f"{self.percent:g} % of the block's largest value"
            )
        return f"{self.file}: {self.text}"


def deck_names(folder: Path) -> list[str]:
    """The decks `compare` runs, in its order: every .inp, by name (byte order), but those it
    leaves out."""
    left_out = set(source()["left_out"])
    names = [p.name[: -len(".inp")] for p in folder.iterdir() if p.name.endswith(".inp")]
    return sorted((n for n in names if n not in left_out), key=lambda n: n.encode())


def line_count(path: Path) -> int:
    return path.read_bytes().count(b"\n")


def run_checker(folder: Path, script: str, name: str) -> str:
    """The archive's own checker, unchanged, as `compare` runs it."""
    answer = subprocess.run(
        ["perl", script, name],
        cwd=folder,
        capture_output=True,
        text=True,
        errors="replace",
        timeout=600,
        check=False,
    )
    return answer.stdout + answer.stderr


def parse_checker(file: str, text: str) -> list[Finding]:
    """What datcheck.pl or frdcheck.pl printed: nothing when the file agrees, else the one
    largest deviation."""
    if not text.strip():
        return []
    found = DEVIATION.search(text)
    if found is None:
        return [Finding(file, "checker", text=" ".join(text.split())[:300])]
    line, reference, value, percent = found.groups()
    return [
        Finding(
            file,
            "deviation",
            line=int(line),
            reference=float(reference),
            value=float(value),
            percent=round(float(percent), 6),
        )
    ]


Checker = Callable[[Path, str, str], str]


def compare_outputs(folder: Path, name: str, checker: Checker = run_checker) -> list[Finding]:
    """`compare`'s checks of one deck's outputs against the archive's references, in its order.
    A missing file, a missing reference, a line count that differs or a NaN in the .dat ends the
    deck's checks, as `compare` goes on to the next deck there."""
    dat, dat_ref = folder / f"{name}.dat", folder / f"{name}.dat.ref"
    if not dat.is_file():
        return [Finding(dat.name, "missing")]
    if not dat_ref.is_file():
        return [Finding(dat.name, "no reference")]
    lines, ref_lines = line_count(dat), line_count(dat_ref)
    if lines != ref_lines:
        return [Finding(dat.name, "length", text=f"{lines} lines, the reference {ref_lines}")]
    if b"NaN" in dat.read_bytes():
        return [Finding(dat.name, "NaN")]
    findings = parse_checker(dat.name, checker(folder, CHECKERS["dat"], name))
    frd, frd_ref = folder / f"{name}.frd", folder / f"{name}.frd.ref"
    has_results = frd.is_file() and any(
        line.startswith(b" -5") for line in frd.read_bytes().splitlines()
    )
    if not (has_results or frd_ref.is_file()):
        return findings
    if not frd.is_file():
        return [*findings, Finding(frd.name, "missing")]
    if not frd_ref.is_file():
        return [*findings, Finding(frd.name, "no reference")]
    lines, ref_lines = line_count(frd), line_count(frd_ref)
    if lines != ref_lines:
        return [
            *findings,
            Finding(frd.name, "length", text=f"{lines} lines, the reference {ref_lines}"),
        ]
    return [*findings, *parse_checker(frd.name, checker(folder, CHECKERS["frd"], name))]


def output_digest(path: Path) -> str | None:
    """The SHA-256 of an output, the .frd's header lines left out; None when it is not there."""
    if not path.is_file():
        return None
    data = path.read_bytes()
    if path.suffix == ".frd":
        data = b"\n".join(line for line in data.split(b"\n") if not line.startswith(FRD_HEADER))
    return sha256(data)


def run_deck(
    folder: Path, name: str, ccx: str, env: dict[str, str], timeout: float, log: Path
) -> dict[str, Any]:
    for stale in (f"{name}.dat", f"{name}.frd"):
        (folder / stale).unlink(missing_ok=True)
    started = time.monotonic()
    exit_code: int | None
    with log.open("wb") as output:
        try:
            exit_code = subprocess.run(
                [ccx, "-i", name],
                cwd=folder,
                env=env,
                stdout=output,
                stderr=subprocess.STDOUT,
                timeout=timeout,
                check=False,
            ).returncode
        except subprocess.TimeoutExpired:
            exit_code = None
    seconds = round(time.monotonic() - started, 2)
    if name in MATRIX:
        matrix = folder / f"{name}.mtx"
        if matrix.is_file():
            matrix.replace(folder / f"{name}.dat")
    findings = compare_outputs(folder, name)
    return {
        "exit": exit_code,
        "seconds": seconds,
        "outcome": "differs" if findings else "agrees",
        "findings": [asdict(f) for f in findings],
        "dat": output_digest(folder / f"{name}.dat"),
        "frd": output_digest(folder / f"{name}.frd"),
    }


def ended_badly(row: dict[str, Any]) -> bool:
    """Whether a deck's run crashed (a signal) or was stopped at the time limit."""
    return row["exit"] is None or row["exit"] < 0


def environment() -> dict[str, str]:
    from clearfea_worker.solver import solver_environment

    env = solver_environment()
    env["OPENBLAS_CORETYPE"] = BLAS_CORE
    return env


def run(out: Path, ccx: str, only: list[str], passes: list[str], timeout: float) -> int:
    if not (out / DECKS / MARK).is_file():
        raise CheckFailed(f"no decks in {out / DECKS}: run `python -m ccx_tests fetch` first")
    names = deck_names(out / DECKS)
    unknown = sorted(set(only) - set(names))
    if unknown:
        raise CheckFailed(f"not decks of the archive: {' '.join(unknown)}")
    if only:
        names = [n for n in names if n in set(only)]
    env = environment()
    facts = build_facts(ccx)
    print(f"{facts['ccx']} ({facts['ccx_sha256'][:12]}), {len(names)} decks", flush=True)
    started = time.monotonic()
    done: dict[str, Any] = {}
    for name in passes:
        folder = prepare_pass(out, name)
        logs = folder / LOGS
        logs.mkdir()
        decks: dict[str, Any] = {}
        for index, deck in enumerate(names, 1):
            row = run_deck(folder, deck, ccx, env, timeout, logs / f"{deck}.log")
            decks[deck] = row
            state = "stopped at the time limit" if row["exit"] is None else row["outcome"]
            print(
                f"{name} [{index}/{len(names)}] {deck}: {state}, {row['seconds']:.1f} s",
                flush=True,
            )
        done[name] = {"decks": decks}
        agree = sum(1 for row in decks.values() if row["outcome"] == "agrees")
        print(f"{name}: {agree} of {len(decks)} decks agree with CalculiX's references", flush=True)
    results = {
        "archive": (out / DECKS / MARK).read_text(encoding="utf-8").strip(),
        "whole": not only and tuple(passes) == PASSES,
        "finished_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "seconds": round(time.monotonic() - started, 1),
        "environment": {
            k: env[k] for k in ("OMP_NUM_THREADS", "CCX_NPROC_EQUATION_SOLVER", "OPENBLAS_CORETYPE")
        },
        "build": facts,
        "machine": machine(),
        "passes": done,
    }
    (out / RESULTS).write_text(json.dumps(results, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {out / RESULTS}")
    return 0


# ---- check -------------------------------------------------------------------------------------


def record() -> dict[str, Any]:
    if not RECORD.is_file():
        return {"causes": {}, "passes": {name: {"decks": {}} for name in PASSES}}
    return json.loads(RECORD.read_text(encoding="utf-8"))


def findings_text(row: dict[str, Any]) -> list[str]:
    return [Finding(**f).describe() for f in row["findings"]]


def state_of(row: dict[str, Any]) -> str:
    if row["exit"] is None:
        return "stopped at the time limit"
    if row["exit"] < 0:
        return f"crashed (signal {-row['exit']})"
    return row["outcome"]


@dataclass(frozen=True)
class Change:
    run_pass: str
    deck: str
    what: str  # changed, not run, not in the record
    detail: str = ""


def held(results: dict[str, Any], kept: dict[str, Any]) -> list[Change]:
    """Each deck of each pass of the run against the record: the spooles pass's outputs bit for
    bit, the shipped pass's outcome of `compare`; a deck the record does not hold is skipped."""
    changes: list[Change] = []
    for name, ran in results["passes"].items():
        recorded = kept["passes"].get(name, {}).get("decks", {})
        decks = set(ran["decks"]) | (set(recorded) if results["whole"] else set())
        for deck in sorted(decks, key=lambda n: n.encode()):
            row, was = ran["decks"].get(deck), recorded.get(deck)
            if row is None:
                changes.append(Change(name, deck, "not run"))
                continue
            if was is None:
                changes.append(Change(name, deck, "not in the record", state_of(row)))
                continue
            if was.get("held") is False:
                continue
            now = state_of(row)
            text = "; ".join(findings_text(row))
            if name == SPOOLES and (row["dat"], row["frd"]) != (was["dat"], was["frd"]):
                outputs = " and ".join("." + k for k in ("dat", "frd") if row[k] != was[k])
                detail = f"{outputs}; recorded {was['outcome']}, now {now}{': ' if text else ''}"
                changes.append(Change(name, deck, "changed", detail + text))
            elif name == SHIPPED and (ended_badly(row) or row["outcome"] != was["outcome"]):
                detail = f"recorded {was['outcome']}, now {now}{': ' if text else ''}{text}"
                changes.append(Change(name, deck, "changed", detail))
    return changes


def build_changes(results: dict[str, Any], kept: dict[str, Any]) -> list[str]:
    """How the run's build differs from the recorded one (listed, never failed by itself: the
    outputs are what is held)."""
    if "build" not in kept:
        return []
    notes = []
    was, now = kept["build"], results["build"]
    if was.get("ccx") != now.get("ccx"):
        notes.append(f"ccx: recorded `{was.get('ccx')}`, now `{now.get('ccx')}`")
    for name in sorted(set(was.get("libraries", {})) | set(now.get("libraries", {}))):
        a, b = was.get("libraries", {}).get(name), now.get("libraries", {}).get(name)
        if a != b:
            notes.append(f"{name}: recorded {a}, now {b}")
    if was.get("inputs") != build_inputs():
        notes.append("the pinned build's inputs changed since the record was written")
    if kept.get("environment") != results.get("environment"):
        notes.append(
            f"environment: recorded {kept.get('environment')}, now {results['environment']}"
        )
    return notes


def report(results: dict[str, Any], changes: list[Change], notes: list[str]) -> str:
    kept = record()
    lines = [
        "# CalculiX's own test decks on the pinned build (Tier D)",
        "",
        f"- Build: {results['build']['ccx']}, image commit "
        f"{results['build'].get('commit') or 'unknown'}, ccx SHA-256 "
        f"{results['build']['ccx_sha256'][:16]}",
        f"- Machine: {results['machine']['cpu']}, {results['machine']['processors']} processors",
        f"- {'A whole run' if results['whole'] else 'A narrowed run'}, "
        f"{results['seconds'] / 60:.1f} min",
        "",
        "| Pass | Held to the record by | Decks | Agree with CalculiX's references "
        "| Not as recorded |",
        "| --- | --- | --- | --- | --- |",
    ]
    for name, ran in results["passes"].items():
        decks = ran["decks"]
        agree = sum(1 for r in decks.values() if r["outcome"] == "agrees")
        moved = sum(1 for c in changes if c.run_pass == name)
        lines.append(f"| {name} | {HELD[name]} | {len(decks)} | {agree} | {moved} |")
    lines.append("")
    if notes:
        lines += ["## The build against the record's", "", *[f"- {n}" for n in notes], ""]
    if changes:
        lines += ["## Not as recorded", "", "| Pass | Deck | What | Detail |"]
        lines += ["| --- | --- | --- | --- |"]
        lines += [f"| {c.run_pass} | {c.deck} | {c.what} | {c.detail} |" for c in changes]
        lines.append("")
    for name, ran in results["passes"].items():
        recorded = kept["passes"].get(name, {}).get("decks", {})
        odd = [
            deck
            for deck, row in ran["decks"].items()
            if row["outcome"] != "agrees" or recorded.get(deck, {}).get("held") is False
        ]
        if not odd:
            continue
        lines += [
            f"## The {name} pass: decks that do not agree with CalculiX's references or are not "
            "held",
            "",
            "| Deck | In this run | Cause in the record | What `compare` finds |",
            "| --- | --- | --- | --- |",
        ]
        for deck in sorted(odd, key=lambda n: n.encode()):
            row, was = ran["decks"][deck], recorded.get(deck, {})
            cause = was.get("cause") or "none yet"
            if was.get("held") is False:
                cause += " (not held)"
            found = "; ".join(findings_text(row)) or "nothing"
            lines.append(f"| {deck} | {state_of(row)} | {cause} | {found} |")
        lines.append("")
    every = [(n, d, r) for n, ran in results["passes"].items() for d, r in ran["decks"].items()]
    slowest = sorted(every, key=lambda item: -item[2]["seconds"])[:10]
    lines += ["## Slowest decks", "", "| Pass | Deck | Seconds |", "| --- | --- | --- |"]
    lines += [f"| {n} | {d} | {r['seconds']:.1f} |" for n, d, r in slowest]
    return "\n".join(lines) + "\n"


# ---- the record written again ------------------------------------------------------------------


def written_record(runs: list[dict[str, Any]], kept: dict[str, Any]) -> dict[str, Any]:
    """The record from whole runs of one build: each deck's outcome and, in the spooles pass,
    its outputs' digests; a deck is not held when the runs disagree on it or one of them ended
    badly. Causes are kept for the decks that still need one."""
    first = runs[0]
    causes = kept.get("causes", {})
    passes: dict[str, Any] = {}
    for name in PASSES:
        recorded = kept.get("passes", {}).get(name, {}).get("decks", {})
        decks: dict[str, Any] = {}
        for deck in sorted(first["passes"][name]["decks"], key=lambda n: n.encode()):
            rows = [run["passes"][name]["decks"][deck] for run in runs]
            keys = {(r["dat"], r["frd"]) if name == SPOOLES else r["outcome"] for r in rows}
            holds = len(keys) == 1 and not any(ended_badly(r) for r in rows)
            row = rows[0]
            entry: dict[str, Any]
            if holds:
                entry = {"outcome": row["outcome"]}
                if row["outcome"] != "agrees":
                    entry["findings"] = findings_text(row)
            else:
                seen = Counter(state_of(r) for r in rows)
                entry = {"held": False, "seen": dict(sorted(seen.items()))}
            if not holds or row["outcome"] != "agrees":
                cause = recorded.get(deck, {}).get("cause")
                entry["cause"] = cause if cause in causes else None
            if holds and name == SPOOLES:
                entry["dat"], entry["frd"] = row["dat"], row["frd"]
            decks[deck] = entry
        counts = Counter(
            "not held" if e.get("held") is False else e["outcome"] for e in decks.values()
        )
        passes[name] = {
            "held": HELD[name],
            "counts": {k: counts.get(k, 0) for k in ("agrees", "differs", "not held")},
            "decks": decks,
        }
    used = {e.get("cause") for p in passes.values() for e in p["decks"].values()}
    return {
        "comment": (
            "The record of Tier D (SPEC 19.1; M24.10, ADR-282): every deck of CalculiX's own "
            "test archive on the pinned build, in two passes, written by `python -m ccx_tests "
            "check --write` from whole runs. In the spooles pass `dat` and `frd` are the SHA-256 "
            "of a deck's outputs (the .frd's header lines left out), which every later run must "
            "give bit for bit; in the shipped pass a deck must keep its outcome of CalculiX's "
            "`compare`. A deck that does not agree with CalculiX's references, or that is not "
            "held (`held` false: it crashed, stopped at the time limit or did not repeat in one "
            "of the runs; `seen` counts what the runs gave), names its cause."
        ),
        "archive": first["archive"],
        "recorded": {
            "on": max(run["finished_at"] for run in runs)[:10],
            "runs": len(runs),
            "minutes": round(max(run["seconds"] for run in runs) / 60, 1),
            "machine": first["machine"],
        },
        "build": {
            "inputs": build_inputs(),
            "ccx": first["build"]["ccx"],
            "commit": first["build"].get("commit", ""),
            "libraries": first["build"]["libraries"],
        },
        "environment": first["environment"],
        "causes": {k: v for k, v in sorted(causes.items()) if k in used},
        "passes": passes,
    }


def dump_record(document: dict[str, Any]) -> str:
    """One deck to a line, so that a change of the record reads deck by deck."""
    head = {k: v for k, v in document.items() if k != "passes"}
    text = json.dumps(head, indent=1, ensure_ascii=False)
    parts = []
    for name, ran in document["passes"].items():
        rows = ",\n".join(
            f"    {json.dumps(deck)}: {json.dumps(entry, ensure_ascii=False)}"
            for deck, entry in ran["decks"].items()
        )
        about = json.dumps({k: v for k, v in ran.items() if k != "decks"}, ensure_ascii=False)
        parts.append(f'  "{name}": {about[:-1]}, "decks": {{\n{rows}\n  }}}}')
    return text[: text.rfind("}")].rstrip() + ',\n "passes": {\n' + ",\n".join(parts) + "\n }\n}\n"


def load_run(out: Path) -> dict[str, Any]:
    path = out / RESULTS
    if not path.is_file():
        raise CheckFailed(f"no {RESULTS} in {out}: the run left no results")
    results = json.loads(path.read_text(encoding="utf-8"))
    if results["archive"] != source()["archive"]["sha256"]:
        raise CheckFailed(f"{out}: the run's decks are not from the archive source.json pins")
    return results


def check(outs: list[Path], write: bool) -> int:
    runs = [load_run(out) for out in outs]
    kept = record()
    failed = False
    for out, results in zip(outs, runs, strict=True):
        changes = held(results, kept)
        text = report(results, changes, build_changes(results, kept))
        (out / REPORT).write_text(text, encoding="utf-8")
        print(text)
        failed = failed or bool(changes)
    if not write:
        return 1 if failed else 0
    for out, results in zip(outs, runs, strict=True):
        whole = results["whole"] and all(
            len(results["passes"][name]["decks"]) == source()["decks"] for name in PASSES
        )
        if not whole:
            raise CheckFailed(f"{out}: the record is written only from whole runs of every deck")
    if len({(r["build"]["ccx_sha256"], json.dumps(r["environment"])) for r in runs}) != 1:
        raise CheckFailed("the runs named are not of one build in one environment")
    document = written_record(runs, kept)
    RECORD.write_text(dump_record(document), encoding="utf-8")
    missing = [
        f"{name} {deck}"
        for name, ran in document["passes"].items()
        for deck, entry in ran["decks"].items()
        if "cause" in entry and not entry["cause"]
    ]
    for name, ran in document["passes"].items():
        print(f"wrote the {name} pass: {ran['counts']}")
    if missing:
        print("name a cause in record.json for: " + ", ".join(missing))
    return 0


# ---- the command line --------------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="ccx_tests", description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("command", choices=("fetch", "run", "check"))
    parser.add_argument("outs", nargs="*", type=Path, help="run and check: the runs' folders")
    parser.add_argument("--out", type=Path, help="for fetch: the folder")
    parser.add_argument("--archive", type=Path, help="for fetch: a copy of the archive on disk")
    parser.add_argument("--decks", default="", help="for run: these decks only, by name")
    parser.add_argument("--passes", default=",".join(PASSES), help="for run: these passes only")
    parser.add_argument("--ccx", default="ccx", help="for run: the solver (default: ccx)")
    parser.add_argument("--timeout", type=float, default=TIMEOUT_S, help="for run: per deck, s")
    parser.add_argument("--write", action="store_true", help="for check: write the record")
    args = parser.parse_args(argv)
    try:
        if args.command == "fetch":
            if args.out is None:
                parser.error("fetch needs --out")
            return fetch(args.out.resolve(), args.archive)
        if not args.outs:
            parser.error(f"{args.command} needs the run's folder")
        if args.command == "run":
            if len(args.outs) != 1:
                parser.error("run takes one folder")
            only = args.decks.replace(",", " ").split()
            passes = [p for p in PASSES if p in args.passes.replace(",", " ").split()]
            if not passes:
                parser.error(f"--passes names none of {', '.join(PASSES)}")
            return run(args.outs[0].resolve(), args.ccx, only, passes, args.timeout)
        return check([out.resolve() for out in args.outs], args.write)
    except CheckFailed as exc:
        print(f"ccx_tests: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
