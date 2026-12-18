# SPDX-License-Identifier: AGPL-3.0-or-later
"""The report sections of SPEC 12.2 that M21.12 adds (ADR-305): the revision table and sign-off
lines, scope and objective, assumptions, codes and standards referenced, connections, analysis
settings, conclusion and the appendix; and what they read: the run's solver input, read here for
its keywords and never written (CLAUDE.md: only the deck generator writes it), and the run's stored
files with their SHA-256, whose manifest gives the content hash every page's footer carries.

Each builder takes the report's builder (`content._Builder`) for the run, its units and its names,
and returns blocks; `content` imports this module only when it builds, so the two can share the
block types. Pure: no I/O; the report job hashes the files (`hash_file`) before it builds.
Numbers and the author's words only: nothing here judges a result against a limit.
"""

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ..deck.cases import has_load_cases
from ..spec.simulation_schema import (
    CentrifugalLoad,
    CylindricalSupport,
    ElasticSupport,
    GravityLoad,
    RadiationLoad,
    SimulationSpec,
)
from .content import NOT_ENTERED, Block, Heading, Paragraph, Table, report_date
from .units import format_number

if TYPE_CHECKING:
    from .content import _Builder

#: The files of a run the appendix lists, in name order.
RUN_FILES = ["deck.inp", "mesh.bin", "results.dat", "results.frd", "solver.log"]

#: The files a run keeps as long as it is there, which the content hash covers: so every report of
#: a run carries the same content hash, and it can be checked against the stored run at any time.
#: The raw output (results.dat, results.frd) is removed after its keeping time unless the run is
#: pinned, and may fail to download, so its SHA-256 is listed in the appendix but not hashed in.
HASHED_FILES = ("deck.inp", "mesh.bin", "solver.log")

#: How many characters of the content hash every page's footer prints; the appendix has it whole.
FOOTER_HASH_CHARACTERS = 16

#: What the appendix says of each file, and where its owner downloads it.
FILE_ROLES = {
    "deck.inp": "Solver input, as ClearFEA's deck generator wrote it",
    "mesh.bin": "The run's volume mesh (ClearFEA's mesh file)",
    "results.dat": "CalculiX's printed output (reaction and heat totals, frequencies)",
    "results.frd": "CalculiX's result file (fields at every node)",
    "solver.log": "CalculiX's log of the solve",
}

#: The keywords of a step that ask for output (CalculiX manual, *NODE FILE and the others).
OUTPUT_KEYWORDS = ("*NODE FILE", "*EL FILE", "*NODE PRINT", "*EL PRINT", "*CONTACT FILE")
#: The keywords that name a step's procedure.
PROCEDURES = ("*STATIC", "*HEAT TRANSFER", "*FREQUENCY", "*BUCKLE", "*DYNAMIC", "*VISCO")

#: The codes the author lists are named, never assessed (SPEC 12.2 section 5, 12.5).
CODES_NOTE = (
    "Listed by the report's author for reference. This report compares no result with them and "
    "states no judgement on the part against them (see About this report)."
)
CONCLUSION_NOTE = "The conclusion is the report's author's own text, printed as typed."
#: Said of a bond whose run recorded no tie (runs solved before M20.13a).
NOT_RECORDED_RUN = "(not recorded)"


# The run's files ------------------------------------------------------------------------------


@dataclass(frozen=True)
class StoredFile:
    """One of the run's files as the report job found it: its size and SHA-256 when it was read,
    or why it was not (a file the run never stored, raw output removed after its keeping time or
    that the store no longer gave)."""

    name: str
    size: int | None = None
    sha256: str | None = None
    missing: str | None = None


@dataclass(frozen=True)
class RunFiles:
    """The run's stored files the report job read and hashed, in RUN_FILES order."""

    files: list[StoredFile] = field(default_factory=list)

    def hashed(self) -> list[StoredFile]:
        return [f for f in self.files if f.sha256 is not None]

    def manifest(self) -> str:
        """The files of HASHED_FILES that were read, as `sha256sum` writes them: "<SHA-256>
        <name>" with two spaces, a line each, every line ending in a line feed, in name order.
        Empty when none was read."""
        return "".join(
            f"{f.sha256}  {f.name}\n"
            for f in sorted(self.hashed(), key=lambda f: f.name)
            if f.name in HASHED_FILES
        )

    def content_hash(self) -> str | None:
        """The SHA-256 of the manifest's text (UTF-8): one hash of the files the run keeps as long
        as it is there, the same in every report of the run; None when none was read."""
        text = self.manifest()
        return hashlib.sha256(text.encode("utf-8")).hexdigest() if text else None


def hash_file(path: Path) -> tuple[int, str]:
    """A file's size in bytes and its SHA-256, read in pieces so a large result file needs no
    memory to match."""
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while piece := f.read(1 << 20):
            digest.update(piece)
            size += len(piece)
    return size, digest.hexdigest()


# The solver input ----------------------------------------------------------------------------


#: How many data lines of a keyword the report keeps: a procedure's or an output request's few
#: lines are printed, the thousands under *NODE or *ELEMENT only counted.
DATA_KEPT = 20


@dataclass
class Keyword:
    """A keyword line of the solver input: its line number from 1, the line as written, its first
    DATA_KEPT data lines and how many data lines are under it (comment lines left out)."""

    line: int
    text: str
    data: list[str] = field(default_factory=list)
    count: int = 0

    @property
    def name(self) -> str:
        """The keyword alone, upper case: "*NODE PRINT"."""
        return self.text.split(",")[0].strip().upper()

    @property
    def parameters(self) -> str:
        """What follows the keyword on its line: "NSET=RALL, GLOBAL=YES"."""
        parts = self.text.split(",", 1)
        return parts[1].strip() if len(parts) > 1 else ""

    def add(self, line: str) -> None:
        self.count += 1
        if len(self.data) < DATA_KEPT:
            self.data.append(line)


@dataclass(frozen=True)
class DeckStep:
    """A step of the solver input: its *STEP line and the keywords inside it."""

    opening: Keyword
    keywords: list[Keyword]

    @property
    def procedure(self) -> Keyword | None:
        return next((k for k in self.keywords if k.name in PROCEDURES), None)

    @property
    def outputs(self) -> list[Keyword]:
        return [k for k in self.keywords if k.name in OUTPUT_KEYWORDS]


@dataclass(frozen=True)
class DeckSummary:
    """What the report reads of the solver input: its unit line, its keywords in order and its
    steps."""

    units: str | None
    keywords: list[Keyword]
    steps: list[DeckStep]

    @property
    def nlgeom(self) -> bool:
        """Whether any step asks for geometric nonlinearity (large deflection)."""
        for step in self.steps:
            for part in step.opening.text.upper().split(",")[1:]:
                key, _, value = part.strip().partition("=")
                if key.strip() == "NLGEOM" and value.strip() not in ("NO", "0"):
                    return True
        return False


def read_deck(lines: Iterable[str]) -> DeckSummary:
    """The keywords and steps of a CalculiX input, read line by line (a deck of a large mesh is
    hundreds of megabytes; its node and element lines are only counted). A keyword line starts
    with one asterisk, a comment with two; every other line that is not empty is a data line of
    the keyword above it. The unit line is the generator's header comment ("Units: SI (m, kg, s,
    N, Pa)."), or None."""
    keywords: list[Keyword] = []
    units: str | None = None
    for number, raw in enumerate(lines, start=1):
        line = raw.strip()
        if not line:
            continue
        if line.startswith("**"):
            if units is None and "Units:" in line:
                units = line.split("Units:", 1)[1].strip().rstrip(".")
            continue
        if line.startswith("*"):
            keywords.append(Keyword(number, line))
        elif keywords:
            keywords[-1].add(line)
    steps: list[DeckStep] = []
    current: DeckStep | None = None
    for keyword in keywords:
        if keyword.name == "*STEP":
            current = DeckStep(keyword, [])
            steps.append(current)
        elif keyword.name == "*END STEP":
            current = None
        elif current is not None:
            current.keywords.append(keyword)
    return DeckSummary(units, keywords, steps)


#: A stretch of at least this many keyword lines that names at most two keywords (a node set and
#: its *TRANSFORM for each node a cylindrical support holds, which grows with the mesh) is listed as
#: one row of the appendix. Every committed deck snapshot has fewer keyword lines in all.
STRETCH_LISTED_AS_ONE = 20
#: The most rows the appendix's listing of the solver input has; past it, the first and the last
#: half are listed and a row says how many keyword lines lie between.
LISTED_ROWS = 300


def keyword_listing(keywords: list[Keyword]) -> list[list[str]]:
    """The appendix's rows of the solver input's keyword lines, in order: line, keyword line and
    data lines. A long stretch of one or two keywords is one row, and a listing still longer than
    LISTED_ROWS keeps its first and last halves, so a large deck lists in a few pages."""
    rows: list[list[str]] = []
    i = 0
    while i < len(keywords):
        names = {keywords[i].name}
        j = i + 1
        while j < len(keywords) and (keywords[j].name in names or len(names) < 2):
            names.add(keywords[j].name)
            j += 1
        if j - i >= STRETCH_LISTED_AS_ONE:
            stretch = keywords[i:j]
            counted = {
                name: sum(k.name == name for k in stretch)
                for name in dict.fromkeys(k.name for k in stretch)
            }
            rows.append(
                [
                    f"{stretch[0].line:,} to {stretch[-1].line:,}",
                    f"{len(stretch):,} keyword lines: "
                    + ", ".join(f"{name} \u00d7 {n:,}" for name, n in counted.items())
                    + f", from {stretch[0].text} to {stretch[-1].text}",
                    f"{sum(k.count for k in stretch):,}",
                ]
            )
            i = j
        else:
            k = keywords[i]
            rows.append([f"{k.line:,}", k.text, f"{k.count:,}"])
            i += 1
    if len(rows) > LISTED_ROWS:
        half = LISTED_ROWS // 2
        rows = [
            *rows[:half],
            ["", f"{len(rows) - 2 * half:,} more rows of keyword lines, not listed here", ""],
            *rows[-half:],
        ]
    return rows


def read_deck_file(path: Path) -> DeckSummary:
    """read_deck of a stored deck.inp, streamed."""
    with path.open(encoding="utf-8", errors="replace") as f:
        return read_deck(f)


def _increments(step: DeckStep) -> str:
    """A step's increments as its procedure line's data gives them (CalculiX's defaults: an
    initial increment of 1 over a step time of 1)."""
    procedure = step.procedure
    if procedure is None:
        return NOT_ENTERED
    if procedure.name == "*FREQUENCY":
        return "None: an eigenvalue step"
    numbers: list[float] = []
    if procedure.data:
        for part in procedure.data[0].split(","):
            try:
                numbers.append(float(part))
            except ValueError:
                break
    first = numbers[0] if numbers else 1.0
    period = numbers[1] if len(numbers) > 1 else 1.0
    count = period / first if first > 0 else 0
    if abs(count - round(count)) < 1e-9 and round(count) >= 1:
        many = int(round(count))
        increments = "1 increment" if many == 1 else f"{many} increments"
        return f"{increments} of {format_number(first)} over a step time of {format_number(period)}"
    return f"Initial increment {format_number(first)} over a step time of {format_number(period)}"


def _procedure_words(keyword: Keyword) -> str:
    words = {
        "*STATIC": "Static",
        "*HEAT TRANSFER": "Heat transfer",
        "*FREQUENCY": "Natural frequencies (eigenvalues)",
        "*BUCKLE": "Buckling",
    }.get(keyword.name, keyword.name.lstrip("*").capitalize())
    if keyword.name == "*HEAT TRANSFER" and "STEADY STATE" in keyword.text.upper():
        words = "Heat transfer, steady state"
    return f"{words} ({keyword.text})"


# Assumptions ---------------------------------------------------------------------------------


def model_assumptions(spec: SimulationSpec, bonded: bool) -> list[str]:  # noqa: C901 - one per fact
    """What the run's setup and ClearFEA's solver input assume, in words, for SPEC 12.2 section 4.
    Each holds for every run of this kind, as the deck generator writes it: linear elastic
    isotropic materials (*ELASTIC alone), no NLGEOM, one increment per static step, ties at the
    bonds, radiation to the surroundings only, faces with no thermal condition insulated."""
    analysis = spec.analysis
    loads = spec.loads
    structural = analysis in ("linear_static", "thermal_stress", "modal")
    out: list[str] = []
    if structural:
        out.append(
            "The materials are linear elastic and isotropic: stress is proportional to strain in "
            "every direction alike. No yielding, creep or damage is modelled, so a stress above "
            "the yield strength is computed as if the material stayed elastic."
        )
        out.append(
            "Deformations are small (large deflection is off): the stiffness is that of the "
            "undeformed shape, and loads keep their directions as the part deforms."
        )
    if analysis in ("linear_static", "thermal_stress"):
        out.append(
            "The analysis is static: the loads act at full size at once and are held. Inertia, "
            "damping and time play no part."
        )
        if not any(isinstance(load, GravityLoad) for load in loads):
            out.append("Self-weight is not included: the setup applies no gravity.")
        if any(isinstance(load, CentrifugalLoad) for load in loads):
            out.append(
                "A centrifugal load is the steady body force of a constant rotation; the "
                "stiffening and softening a rotation brings are not modelled."
            )
        if has_load_cases(spec):
            # Load cases and combinations (SPEC 9.1; M21.4, ADR-317).
            out.append(
                "Each load case is solved as a static step of its own on the same supports and "
                "mesh, its loads alone; a prescribed displacement acts in every load case. Each "
                "combination is the load cases' results added with its factors after the solve "
                "(linear superposition, which holds for a linear elastic, small-deformation "
                "model); its equivalent and principal stresses and its safety factor are worked "
                "out from the combined stresses, and it has no error estimate."
            )
    if analysis == "modal":
        out.append(
            "The model vibrates freely about its undeformed shape: no load and no pre-stress act, "
            "and there is no damping. The supports hold as set up."
        )
        out.append(
            "The mode shapes have no size of their own: their displacements and stresses show "
            "the shape of each mode, scaled by the solver, not the response to any load."
        )
    if analysis == "thermal_stress":
        if spec.temperature_field is not None:
            out.append(
                "The temperature of every node is given by the setup's formula; no heat flow is "
                "solved."
            )
        else:
            out.append(
                "The temperatures come from a steady-state heat transfer step solved first; the "
                "static step takes each node's temperature from it."
            )
        out.append(
            "The bodies are free of stress at the stress-free temperature, and thermal strain is "
            "the thermal expansion coefficient times the change from it."
        )
    if analysis in ("steady_thermal", "thermal_stress") and spec.temperature_field is None:
        out.append(
            "Heat transfer is steady: temperatures do not change with time and no heat is stored. "
            "Heat is conducted through each body by its thermal conductivity, the same in every "
            "direction."
        )
        out.append(
            "Heat crosses only the faces with a thermal condition; every other face is insulated."
        )
        if any(isinstance(load, RadiationLoad) for load in loads):
            out.append(
                "Radiation is exchanged with the surroundings at the temperature set up; faces of "
                "the model do not exchange radiation with each other."
            )
    if bonded:
        joined = "displacements" if analysis != "steady_thermal" else "temperatures"
        if analysis == "thermal_stress":
            joined = "displacements and temperatures"
        out.append(
            f"Bodies are joined at their bonded faces: the nodes of one face follow the other "
            f"face, so {joined} carry across each bond. The faces cannot separate or slide, and no "
            "friction or contact resistance is modelled."
        )
    if structural:
        supports = spec.supports
        if any(not isinstance(s, ElasticSupport) for s in supports):
            out.append(
                "Supports are rigid: a held face moves exactly as set up, however stiff the real "
                "fixing is."
            )
        if any(isinstance(s, ElasticSupport) for s in supports):
            out.append(
                "An elastic support acts along each face's normal only, as a foundation of the "
                "stiffness set up; it carries no load along the face."
            )
        if any(isinstance(s, CylindricalSupport) for s in supports):
            out.append(
                "A cylindrical support holds directions about an axis fitted to its faces' mesh."
            )
        out.append(
            "Stresses and strains at nodes are nodal-averaged: computed at each element's "
            "integration points, extrapolated to its nodes and averaged over the elements that "
            "share a node."
        )
    return out


# Section builders ----------------------------------------------------------------------------


def _lines(text: str) -> list[Block]:
    """The author's text as paragraphs, a line each; empty lines left out."""
    return [Paragraph(line.strip()) for line in text.splitlines() if line.strip()]


def author_text(b: "_Builder") -> Any:
    return b.params.author_text


def revisions(b: "_Builder") -> list[Block]:
    """Section 2: the revision rows the author entered, else the title block's revision as one
    row, and sign-off lines with room for signatures."""
    t = b.params.title_block
    text = author_text(b)
    rows = [
        [r.revision, r.date, r.description, r.prepared_by, r.checked_by, r.approved_by]
        for r in (text.revisions if text is not None else [])
    ]
    blocks: list[Block] = []
    if not rows:
        rows = [
            [
                t.revision or NOT_ENTERED,
                report_date(b.params.generated_at),
                NOT_ENTERED,
                t.prepared_by,
                t.checked_by,
                t.approved_by,
            ]
        ]
        blocks.append(
            Paragraph("No revisions were entered; the row is this report's revision and date.")
        )
    columns = ["Revision", "Date", "Description", "Prepared by", "Checked by", "Approved by"]
    blocks.insert(0, Table("Revisions", columns, rows, [1, 1.2, 3, 1.4, 1.4, 1.4]))
    blocks.append(
        Table(
            "Sign-off",
            ["Role", "Name", "Signature", "Date"],
            [
                ["Prepared by", t.prepared_by, "", ""],
                ["Checked by", t.checked_by, "", ""],
                ["Approved by", t.approved_by, "", ""],
            ],
            [1.2, 2, 2, 1.2],
        )
    )
    return blocks


def scope(b: "_Builder") -> list[Block]:
    text = author_text(b)
    return _lines(text.scope) if text is not None else []


def conclusion(b: "_Builder") -> list[Block]:
    text = author_text(b)
    blocks = _lines(text.conclusion) if text is not None else []
    return [*blocks, Paragraph(CONCLUSION_NOTE, "note")] if blocks else []


def codes(b: "_Builder") -> list[Block]:
    text = author_text(b)
    listed = text.codes if text is not None else []
    if not listed:
        return []
    return [
        Table("Codes and standards referenced", ["Code or standard"], [[c] for c in listed]),
        Paragraph(CODES_NOTE, "note"),
    ]


def assumptions(b: "_Builder") -> list[Block]:
    """Section 4: what the model assumes, from the run's setup, then the author's own."""
    bonded = any(bond.status != "removed" for bond in b.spec.bonds or [])
    listed = model_assumptions(b.spec, bonded)
    blocks: list[Block] = [Paragraph("ClearFEA lists these from the run's setup:")]
    blocks += [Paragraph(f"{i}. {text}") for i, text in enumerate(listed, start=1)]
    text = author_text(b)
    own = _lines(text.assumptions) if text is not None else []
    if own:
        blocks += [Heading("Assumptions stated by the author"), *own]
    return blocks


def connections(b: "_Builder") -> list[Block]:
    """Section 10: each bonded face pair with its bodies, the face that follows, its area and gap
    and how its nodes were tied; the bonds the author removed; the detection tolerance."""
    spec, topology = b.spec, b.topology
    bonds = spec.bonds or []
    if not bonds:
        bodies = len(topology.bodies) if topology is not None else len(spec.bodies)
        if bodies <= 1:
            return [Paragraph("The model has one body, so it has no connections.")]
        return [Paragraph("No bonds join the bodies of this model: each body is held on its own.")]
    candidates = {tuple(c.faces): c for c in (topology.bonds or [])} if topology else {}
    tied_nodes = {tuple(n.faces): n for n in b.result.bonds or []}
    rows: list[list[str]] = []
    removed: list[str] = []
    for bond in bonds:
        key = (bond.faces[0], bond.faces[1])
        pair = f"{key[0]} and {key[1]}"
        if bond.status == "removed":
            removed.append(pair)
            continue
        candidate = candidates.get(key)
        area = bond.area if bond.area is not None else (candidate.area if candidate else None)
        gap = bond.gap if bond.gap is not None else (candidate.gap if candidate else None)
        nodes = tied_nodes.get(key)
        bodies = " and ".join(
            ", ".join(b.body_labels.get(body, f"Body {body}") for body in b.face_bodies.get(f, []))
            for f in key
        )
        rows.append(
            [
                pair,
                bodies,
                str(nodes.slave) if nodes is not None else NOT_RECORDED_RUN,
                NOT_ENTERED if area is None else b.si(area, "area"),
                NOT_ENTERED if gap is None else b.si(gap, "length"),
                NOT_RECORDED_RUN if nodes is None else f"{nodes.tied:,} of {nodes.nodes:,}",
                NOT_RECORDED_RUN if nodes is None else f"{nodes.unmatched:,}",
            ]
        )
    blocks: list[Block] = []
    if rows:
        blocks.append(
            Table(
                "Bonded face pairs",
                ["Faces", "Bodies", "Face that follows", "Area", "Gap", "Nodes tied", "Not tied"],
                rows,
                [1.1, 2.2, 1, 1.2, 1, 1.2, 0.9],
            )
        )
        detection = spec.bond_detection
        tolerance = (
            f" within the detection tolerance of {b.q(detection.tolerance, 'length')}"
            if detection is not None
            else ""
        )
        blocks.append(
            Paragraph(
                f"Each pair was found{tolerance} and is tied: the nodes of the face that follows "
                "take the displacement (and in a heat analysis the temperature) of the point of "
                "the other face closest to them. Nodes not tied lie farther from the other face "
                "than the tolerance; nodes held by supports, or shared where three bodies meet, "
                "are counted with neither."
            )
        )
    else:
        blocks.append(
            Paragraph("Every candidate bond of this model was removed: no faces are joined.")
        )
    if removed:
        blocks.append(
            Paragraph(
                f"The author removed {len(removed)} candidate "
                f"{'bond' if len(removed) == 1 else 'bonds'}, whose faces are not joined: faces "
                + "; ".join(removed)
                + "."
            )
        )
    return blocks


def analysis_settings(b: "_Builder") -> list[Block]:
    """Section 12: the analysis, its steps with their increments, large deflection, the equation
    solver and the output requests, read from the run's solver input, and a count of its
    keywords."""
    from .labels import ANALYSIS_KINDS, SOLVER_LABELS

    spec, deck = b.spec, b.deck
    solver = b.result.solver or spec.solver or "spooles"
    rows = [["Analysis type", ANALYSIS_KINDS[spec.analysis]]]
    if deck is None:
        rows += [
            ["Equation solver", SOLVER_LABELS[solver]],
            ["Large deflection (NLGEOM)", "Off: small deformation"],
        ]
        return [
            Table("Analysis settings", ["Setting", "Value"], rows, [1, 2]),
            Paragraph(
                "The run's solver input is not available, so its steps and output requests are "
                "not listed."
            ),
        ]
    for number, step in enumerate(deck.steps, start=1):
        label = f"Step {number}" if len(deck.steps) > 1 else "Step"
        procedure = step.procedure
        rows.append([label, NOT_ENTERED if procedure is None else _procedure_words(procedure)])
        rows.append([f"{label}: increments", _increments(step)])
        if procedure is not None and procedure.name == "*FREQUENCY" and procedure.data:
            rows.append([f"{label}: modes asked for", procedure.data[0].split(",")[0].strip()])
    rows += [
        [
            "Large deflection (NLGEOM)",
            "On" if deck.nlgeom else "Off: small deformation (no NLGEOM on any step)",
        ],
        ["Equation solver", SOLVER_LABELS[solver]],
        ["Units of the solver input", deck.units or "SI"],
    ]
    outputs = [
        [
            str(number) if len(deck.steps) > 1 else "",
            keyword.name,
            keyword.parameters,
            ", ".join(line for line in keyword.data) or NOT_ENTERED,
        ]
        for number, step in enumerate(deck.steps, start=1)
        for keyword in step.outputs
    ]
    blocks: list[Block] = [Table("Analysis settings", ["Setting", "Value"], rows, [1, 2])]
    if outputs:
        columns = ["Step", "Request", "Where", "Variables"]
        widths = [0.6, 1.4, 2.2, 1.6]
        if len(deck.steps) <= 1:
            columns, widths = columns[1:], widths[1:]
            outputs = [row[1:] for row in outputs]
        blocks.append(Table("Output requests", columns, outputs, widths))
    counts: dict[str, list[int]] = {}
    for keyword in deck.keywords:
        entry = counts.setdefault(keyword.name, [0, 0])
        entry[0] += 1
        entry[1] += keyword.count
    blocks.append(
        Table(
            "Keywords of the solver input",
            ["Keyword", "Times", "Data lines"],
            [[name, f"{n:,}", f"{lines:,}"] for name, (n, lines) in counts.items()],
            [2, 1, 1],
        )
    )
    blocks.append(
        Paragraph(
            "Read from the run's solver input (deck.inp), which ClearFEA's deck generator wrote "
            "from the setup and the mesh; the appendix lists every keyword line in order."
        )
    )
    return blocks


def appendix(b: "_Builder") -> list[Block]:
    """Section 20: every keyword line of the solver input in order, the run's files with their
    sizes and SHA-256 and where to download them, and the run's manifest with its content
    hash."""
    run, params = b.run, b.params
    blocks: list[Block] = [Heading("Solver input listing")]
    if b.deck is None:
        blocks.append(Paragraph("The run's solver input is not available, so it is not listed."))
    else:
        blocks.append(
            Paragraph(
                "Every keyword line of the solver input, in order, with the number of data lines "
                "under it; a long stretch of one or two keywords (such as a node set and a "
                "*TRANSFORM for each node a cylindrical support holds) is one row. The data lines "
                "themselves (node coordinates, elements, sets, equations and loads) are in "
                "deck.inp, whose SHA-256 is given below."
            )
        )
        blocks.append(
            Table(
                "Solver input keywords in order",
                ["Line", "Keyword line", "Data lines"],
                keyword_listing(b.deck.keywords),
                [0.8, 5, 1],
            )
        )
    blocks.append(Heading("Run files"))
    rows = []
    for stored in b.files.files:
        if stored.sha256 is not None:
            size = f"{stored.size:,} bytes" if stored.size is not None else ""
            rows.append([stored.name, size, stored.sha256])
        else:
            rows.append([stored.name, "", stored.missing or "Not read"])
    if rows:
        blocks.append(
            Table("Run files and their SHA-256", ["File", "Size", "SHA-256"], rows, [1.0, 1.1, 5.6])
        )
    blocks.append(
        Table(
            "What each file is",
            ["File", "What it holds"],
            [[name, FILE_ROLES[name]] for name in RUN_FILES],
            [1, 3],
        )
    )
    blocks.append(
        Paragraph(
            "The run's owner downloads them in the workbench, from the run in the Run panel: "
            "the solver input and the solver log, the raw solver output (results.frd and "
            "results.dat) while it is kept, and the mesh and results as a VTK file (Export). The "
            "VTK file is written in the browser from the stored mesh and results each time and is "
            f"not stored, so it has no hash here. From the server: GET /api/runs/{run.id}/files/"
            f"<file> for the solver input, log and raw output, and GET /api/runs/{run.id}/mesh "
            "for the mesh, signed in as the owner."
        )
    )
    blocks.append(Heading("Run manifest"))
    s = run.software
    manifest_rows = [
        ["Run", run.id],
        ["Project", params.project_name],
        ["Simulation", params.simulation_name],
        ["Mesh", run.mesh_id],
        ["Geometry file", params.geometry.name],
        ["Geometry file's SHA-256", params.geometry.sha256 or "(not recorded)"],
        ["Run started", _stamp(run.created_at)],
        ["Run finished", _stamp(run.finished_at)],
        ["ClearFEA", s.clearfea or "(not recorded)"],
        ["Deck format", "(not recorded)" if s.deck_format is None else str(s.deck_format)],
        ["CalculiX", s.calculix or "(not recorded)"],
        ["Gmsh", s.gmsh or "(not recorded)"],
        ["OpenCASCADE", s.occt or "(not recorded)"],
    ]
    blocks.append(Table("Run manifest", ["Item", "Value"], manifest_rows, [1, 2.4]))
    content = b.files.content_hash()
    if content is None:
        blocks.append(
            Paragraph(
                "None of the run's files could be read, so this report has no content hash; its "
                "pages carry the run's id alone."
            )
        )
        return blocks
    blocks.append(
        Paragraph(
            "The content hash, whose first "
            f"{FOOTER_HASH_CHARACTERS} characters every page's footer carries, is the SHA-256 of "
            "the lines below saved as a text file, each line ending in a line feed: one line for "
            "each file the run keeps as long as it is there (its solver input, mesh and solver "
            "log), written as the sha256sum program writes them. The raw solver output is not "
            "part of it, as it is removed after its keeping time unless the run is pinned: so "
            "every report of this run carries the same content hash. Saved under the names "
            "below, the downloaded files can be checked against these lines with sha256sum -c."
        )
    )
    blocks += [Paragraph(line, "note") for line in b.files.manifest().splitlines()]
    blocks.append(Paragraph(f"Content hash: {content}"))
    return blocks


def _stamp(value: str | None) -> str:
    from .content import _timestamp

    return _timestamp(value) or "(not recorded)"


def footer_line(run_id: str, files: RunFiles) -> str:
    """What every page's footer says of the run: its id and the start of the content hash."""
    content = files.content_hash()
    if content is None:
        return f"Run {run_id}"
    return f"Run {run_id}  ·  Content hash {content[:FOOTER_HASH_CHARACTERS]}"


BUILDERS = {
    "revisions": revisions,
    "scope": scope,
    "assumptions": assumptions,
    "codes": codes,
    "connections": connections,
    "analysisSettings": analysis_settings,
    "conclusion": conclusion,
    "appendix": appendix,
}

#: The sections left out of a report when they have nothing to print: the author wrote nothing.
LEFT_OUT_WHEN_EMPTY = {"scope", "codes", "conclusion"}
