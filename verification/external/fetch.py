# SPDX-License-Identifier: AGPL-3.0-or-later
"""The fetch script of the files from outside the project (M20.19, ADR-239 item 6).

    cd verification && uv run --project ../worker --locked python -m external \
        [--out DIR] [--only nist,mfcad] [--fresh]
    cd verification && uv run --project ../worker --locked python -m external pick LISTING

It downloads every file `sources.json` lists, from its source at the version pinned there, and
checks each against its SHA-256: the archive first, where a source is one archive, then every
file taken from it. A file that is not the file listed stops the script with the file's name
and exit status 1, and is not written; nothing is ever put in its place. A source under a
licence file has that text checked at the pinned commit before any of its files is taken. It
then writes `SOURCES.md` beside the files, with each source's licence as the source states it,
its link and the acknowledgement it asks for, and the source's own licence or README text.

A file already in --out with the SHA-256 listed is kept and not downloaded again; one there
with another SHA-256 stops the script like a wrong download. --fresh downloads everything
again whatever is there.

Nothing fetched is committed (CLAUDE.md, "Test models must be ones created for this project";
the default --out, `verification/external/files/`, is ignored by git). What is committed is
`sources.json` and the record of each file's outcome, `outcomes.json`.

`pick` writes again, from a listing of the MFCAD repository's tree at the pinned commit (one
path a line, as `git ls-tree -r --name-only <commit>` prints it), the paths `sources.json`
must hold for that source, and says whether it does: the files were picked once by the rule
of `picked`, and the rule is kept so that the pick can be checked.
"""

import argparse
import hashlib
import io
import json
import os
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SOURCES = HERE / "sources.json"
FILES = HERE / "files"
ATTRIBUTION = "SOURCES.md"
RAW = "https://raw.githubusercontent.com"
#: No download here is larger: the one archive is 14 MB, the largest file inside it 6 MB.
MAX_BYTES = 64 * 1024 * 1024

MIT_GRANT = "Permission is hereby granted, free of charge, to any person obtaining a copy"
MIT_WARRANTY = 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND'


class CheckFailed(Exception):
    """A download or a file is not what `sources.json` says."""


def sources() -> dict[str, Any]:
    return json.loads(SOURCES.read_text(encoding="utf-8"))


def source(name: str) -> dict[str, Any]:
    return next(s for s in sources()["sources"] if s["id"] == name)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def local_name(path: str) -> str:
    """The name a file is written under, in its source's folder: its own name, without the
    folders it has at the source."""
    return path.rsplit("/", 1)[-1]


def file_id(source_id: str, path: str) -> str:
    """The id of a file in the tables: its source and its name, in small letters and hyphens."""
    stem = local_name(path).rsplit(".", 1)[0].lower().replace("_", "-")
    return stem if stem.startswith(f"{source_id}-") else f"{source_id}-{stem}"


def get(url: str, limit: int = MAX_BYTES, tries: int = 4) -> bytes:
    last: Exception | None = None
    for attempt in range(tries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "clearfea-external-fetch"})
            with urllib.request.urlopen(request, timeout=120) as answer:  # noqa: S310 - https only
                data = answer.read(limit + 1)
            if len(data) > limit:
                raise CheckFailed(f"{url}: larger than {limit} bytes")
            return data
        except CheckFailed:
            raise
        except Exception as exc:  # noqa: BLE001 - the network: try again with a pause
            last = exc
            time.sleep(2**attempt)
    raise CheckFailed(f"download failed: {url}: {last}")


def checked(name: str, data: bytes, listed: dict[str, Any]) -> bytes:
    """``data`` when it is the file ``listed`` (its SHA-256, and a STEP file), else stops."""
    found = sha256(data)
    if found != listed["sha256"]:
        raise CheckFailed(f"{name}: SHA-256 is {found}, sources.json says {listed['sha256']}")
    if not data.lstrip(b"\xef\xbb\xbf").startswith(b"ISO-10303-21;"):
        raise CheckFailed(f"{name}: not a STEP file")
    return data


def kept(dest: Path, name: str, listed: dict[str, Any]) -> bool:
    """Whether the file already at ``dest`` is the file listed; stops on one that is not."""
    if not dest.exists():
        return False
    checked(f"{name} (the file already at {dest})", dest.read_bytes(), listed)
    return True


def write(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    part.write_bytes(data)
    os.replace(part, dest)


def licence_problem(text: str, kind: str) -> str | None:
    """None when ``text`` is the licence ``kind`` names, else why not."""
    if kind != "MIT":
        return f"no check is written for the licence {kind}"
    ok = MIT_GRANT in text and MIT_WARRANTY in text.upper()
    return None if ok else "the licence file is not the MIT text"


def fetch_archive(listed: dict[str, Any], folder: Path, fresh: bool) -> dict[str, bytes]:
    """A source that is one archive: its files, and the text of its own to keep beside them."""
    files = listed["files"]
    wanted = [f for f in files if fresh or not kept(folder / local_name(f["path"]), f["path"], f)]
    notes = {name: folder / local_name(name) for name in listed.get("keep", [])}
    if not wanted and all(path.exists() for path in notes.values()):
        return {name: path.read_bytes() for name, path in notes.items()}
    blob = get(listed["archive"]["address"])
    found = sha256(blob)
    if found != listed["archive"]["sha256"]:
        raise CheckFailed(
            f"{listed['archive']['name']}: SHA-256 is {found}, "
            f"sources.json says {listed['archive']['sha256']}"
        )
    kept_text = {}
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        # Members by the names listed only, each read into memory and written under a name of
        # ours: nothing is extracted by the archive's own paths.
        for entry in wanted:
            info = archive.getinfo(entry["path"])
            if info.file_size > MAX_BYTES:
                raise CheckFailed(f"{entry['path']}: {info.file_size} bytes")
            data = checked(entry["path"], archive.read(info), entry)
            write(folder / local_name(entry["path"]), data)
        for name, path in notes.items():
            kept_text[name] = archive.read(archive.getinfo(name))
            write(path, kept_text[name])
    return kept_text


def fetch_repository(listed: dict[str, Any], folder: Path, fresh: bool) -> dict[str, bytes]:
    """A source that is a repository at a commit: its licence text checked, then its files."""
    repo = listed["repository"]
    base = f"{RAW}/{repo['name']}/{repo['commit']}"
    name = repo["licence_file"]
    text = get(f"{base}/{urllib.parse.quote(name)}", limit=1 << 20)
    problem = licence_problem(text.decode("utf-8", "replace"), listed["licence"]["spdx"])
    if problem:
        raise CheckFailed(f"{repo['name']} at {repo['commit'][:12]}, {name}: {problem}")
    write(folder / name, text)

    def one(entry: dict[str, Any]) -> None:
        dest = folder / local_name(entry["path"])
        if not fresh and kept(dest, entry["path"], entry):
            return
        data = checked(entry["path"], get(f"{base}/{urllib.parse.quote(entry['path'])}"), entry)
        write(dest, data)

    with ThreadPoolExecutor(max_workers=8) as pool:
        # Every file is tried, so that a run names every file that is wrong, in the list's order.
        problems = []
        for future in [pool.submit(one, entry) for entry in listed["files"]]:
            try:
                future.result()
            except CheckFailed as failed:
                problems.append(str(failed))
        if problems:
            raise CheckFailed("\n".join(problems))
    return {name: text}


def attribution(chosen: list[dict[str, Any]], texts: dict[str, dict[str, bytes]]) -> str:
    """The attribution written beside the files: each source's licence as the source states
    it, with its link, and what it asks of a user of the files."""
    lines = [
        "# Files from outside the project: sources and licences",
        "",
        "Fetched by `python -m external` (ClearFEA, `verification/external/fetch.py`) from the",
        "list `verification/external/sources.json`, each file checked against the SHA-256 listed",
        "there. The files are used unchanged, to test the import and the meshing of ClearFEA.",
        "Do not commit these files.",
    ]
    for listed in chosen:
        licence = listed["licence"]
        lines += ["", f"## {listed['name']}", "", f"Source: <{listed['page']}>", ""]
        if "archive" in listed:
            archive = listed["archive"]
            lines.append(
                f"Version: the archive `{archive['name']}` from <{archive['address']}>, "
                f"{archive['bytes']:,} bytes, SHA-256 `{archive['sha256']}`."
            )
        else:
            repo = listed["repository"]
            lines.append(
                f"Version: commit `{repo['commit']}` of "
                f"<https://github.com/{repo['name']}/tree/{repo['commit']}>."
            )
        lines += ["", f"Licence, as the source states it ({licence['name']}, <{licence['link']}>):"]
        lines += ["", f"> {licence['statement']}"]
        if licence.get("acknowledgement"):
            lines += ["", licence["acknowledgement"]]
        for name in texts.get(listed["id"], {}):
            lines += ["", f"The source's own text is beside the files: `{listed['id']}/{name}`."]
        lines += ["", f"{len(listed['files'])} files, in `{listed['id']}/`:", ""]
        lines += [f"- `{local_name(f['path'])}`: `{f['path']}`" for f in listed["files"]]
    return "\n".join(lines) + "\n"


def fetch(out: Path, only: set[str], fresh: bool = False) -> int:
    listed = sources()["sources"]
    unknown = only - {s["id"] for s in listed}
    if unknown:
        print(f"No source is called {', '.join(sorted(unknown))}.", file=sys.stderr)
        return 2
    chosen = [s for s in listed if not only or s["id"] in only]
    texts: dict[str, dict[str, bytes]] = {}
    status = 0
    for one in chosen:
        folder = out / one["id"]
        try:
            take = fetch_archive if "archive" in one else fetch_repository
            texts[one["id"]] = take(one, folder, fresh)
            print(f"{one['id']}: {len(one['files'])} files in {folder}, every SHA-256 as listed")
        except (CheckFailed, KeyError, zipfile.BadZipFile) as failed:
            print(f"{one['id']}: NOT fetched\n{failed}", file=sys.stderr)
            status = 1
    if status == 0:
        (out / ATTRIBUTION).write_text(attribution(chosen, texts), encoding="utf-8")
        print(f"Sources and licences in {out / ATTRIBUTION}. Do not commit these files.")
    return status


# ---- the pick ------------------------------------------------------------------------------------


def pick(paths: list[str], rule: dict[str, Any]) -> list[str]:
    """The files of a source taken by its rule: of the paths under ``folder`` that end in
    ``suffix``, the ``count`` whose SHA-256 of ``"<seed>\\n<path>"`` are smallest, in the order
    of their paths. The rule leans on nothing but SHA-256, so any program picks the same."""
    among = [p for p in paths if p.startswith(rule["folder"]) and p.endswith(rule["suffix"])]
    if len(among) != rule["among"]:
        raise CheckFailed(f"the listing holds {len(among)} such files, the rule {rule['among']}")
    ranked = sorted(among, key=lambda p: sha256(f"{rule['seed']}\n{p}".encode()))
    return sorted(ranked[: rule["count"]])


def check_pick(listing: Path) -> int:
    listed = source("mfcad")
    paths = [line for line in listing.read_text(encoding="utf-8").splitlines() if line]
    try:
        chosen = pick(paths, listed["picked"])
    except CheckFailed as failed:
        print(failed, file=sys.stderr)
        return 1
    held = [f["path"] for f in listed["files"]]
    if chosen != held:
        print("sources.json does not hold the files its rule picks:")
        for path in sorted(set(chosen) ^ set(held)):
            print(f"  {'missing' if path in chosen else 'not picked'}: {path}")
        return 1
    print(f"sources.json holds the {len(chosen)} files its rule picks of {len(paths)} paths.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="external", description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("command", nargs="?", default="fetch", choices=("fetch", "pick"))
    parser.add_argument("listing", nargs="?", type=Path, help="for pick: the tree's paths")
    parser.add_argument("--out", type=Path, default=FILES, help="folder for the files")
    parser.add_argument("--only", default="", help="sources, by id, with commas between")
    parser.add_argument("--fresh", action="store_true", help="download again what is there")
    args = parser.parse_args(argv)
    if args.command == "pick":
        if args.listing is None:
            parser.error("pick needs the listing of the repository's tree")
        return check_pick(args.listing)
    only = {name for name in args.only.split(",") if name}
    return fetch(args.out.resolve(), only, args.fresh)


if __name__ == "__main__":
    raise SystemExit(main())
