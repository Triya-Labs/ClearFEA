# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes an example's model as a STEP file, the same bytes every time (M19.6c).

Each example folder's geometry.py builds its solids with Gmsh's OpenCASCADE kernel and calls
write(). The file is committed beside it, since the loader uploads it as it is, and
verification/harness/tests/test_examples.py runs every geometry.py again and fails when the
file it writes differs from the committed one. So the STEP file is always the script's own:

    cd packages/spec/samples
    uv run --project ../../../worker python <id>/geometry.py <id>/<id>.step

OpenCASCADE stamps the time of writing into the header and names every product "Open CASCADE
STEP translator ..."; write() puts a fixed date in place of the first and the part names in
place of the second, as a CAD system writes them, so the Bodies group lists them by name.
"""

import re
from collections.abc import Callable
from pathlib import Path

import gmsh

#: The date written into every example's header in place of the time of writing.
STAMP = "2026-12-10T00:00:00"

#: A part: its name and the one solid (dimension 3, tag) it is.
Part = tuple[str, list[tuple[int, int]]]


def write(path: str, build: Callable[[], list[Part]], assembly: str) -> None:
    """Builds the parts in a fresh Gmsh session and writes them to ``path`` in millimetres.

    ``assembly`` names the file's top product when it holds more than one part.
    """
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        parts = build()
        gmsh.model.occ.synchronize()
        names: dict[int, str] = {}
        for name, dimtags in parts:
            if len(dimtags) != 1 or dimtags[0][0] != 3:
                raise RuntimeError(f"expected one solid for {name}, got {dimtags}")
            names[dimtags[0][1]] = name
        solids = [tag for _, tag in gmsh.model.getEntities(3)]
        if sorted(names) != solids:
            raise RuntimeError(f"expected exactly the parts {names} as solids, got {solids}")
        gmsh.write(path)
    finally:
        gmsh.finalize()
    ordered = [names[tag] for tag in sorted(names)]
    fix(Path(path), ordered if len(ordered) == 1 else [assembly, *ordered])


def fix(step: Path, names: list[str]) -> None:
    """Puts STAMP in the header and ``names`` in place of the product names, in file order."""
    text = step.read_text()
    text, stamped = re.subn(
        r"(FILE_NAME\('[^']*',')[0-9T:-]+(')", lambda m: m[1] + STAMP + m[2], text, count=1
    )
    if stamped != 1:
        raise ValueError("no time stamp found in the STEP header")
    found = list(dict.fromkeys(re.findall(r"'Open CASCADE STEP translator [0-9.]+ [0-9.]+'", text)))
    if len(found) != len(names):
        raise ValueError(f"expected {len(names)} product names, found {found}")
    for placeholder, name in zip(found, names, strict=True):
        text = text.replace(placeholder, repr(name))
    step.write_text(text)
