# SPDX-License-Identifier: AGPL-3.0-or-later
"""What a report prints (M7.3, ADR-077), as a list of sections of headings, paragraphs, tables and
figures, kept apart from how a DOCX (and in M7.4 a PDF) lays them out.

Everything comes from the job's parameters, built by the API from the run's frozen record, and
from the geometry's topology.json and the run's solver log. Every value prints in the report's
unit system through ReportUnits (M7.6); setup values typed in another unit also print as entered.
Numbers only: nothing here judges a result against a limit (CLAUDE.md hard rules). Pure: no I/O.
"""

import math
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from ..deck.cases import has_load_cases
from ..deck.common import DeckError, outputs, solved_setup
from ..deck.coordinates import system_axes
from ..deck.elements import line_load_hourglass
from ..deck.loads.thermal import by_formula
from ..prep.sizing import fineness_maximum
from ..results.safety import CAP
from ..results.summary import POINT_DIFFERENCE_LIMIT, SPREAD_LIMIT
from ..spec.geometry_schema import Topology
from ..spec.report_schema import (
    ReportJobFigure,
    ReportJobParams,
    ReportJobText,
    ReportLine,
    ReportPreparation,
)
from ..spec.simulation_schema import (
    AccelerationLoad,
    BalanceCheck,
    BearingLoad,
    CentrifugalLoad,
    ConvectionLoad,
    CylindricalSupport,
    ElasticSupport,
    FixedTemperatureLoad,
    ForceLoad,
    GravityLoad,
    HeatFlowLoad,
    HeatFluxLoad,
    HeatGenerationLoad,
    HydrostaticLoad,
    IsotropicMaterial,
    LineLoad,
    MeshBody,
    MeshBodySweep,
    MeshQuality,
    MeshRepairRecord,
    NodeValue,
    PointValue,
    PrescribedDisplacement,
    PressureFormulaLoad,
    PressureLoad,
    PropertyTable,
    Quantity,
    RadiationLoad,
    RemoteLoad,
    RunView,
    SimulationSpec,
    SolveResult,
    TemperatureLoad,
)
from ..units import to_si
from .labels import ANALYSIS_KINDS, LOAD_KINDS, SECTION_TITLES, SOLVER_LABELS, SUPPORT_KINDS
from .units import ReportUnits, format_number

if TYPE_CHECKING:
    from .sections import DeckSummary, RunFiles

#: Force and moment components smaller than this share of the run's balance scales print as 0 in
#: the reaction and balance tables (ADR-079): far below the solver's precision, they are rounding
#: noise of sums that are zero, such as -1.8e-15 N or a reaction of 3e-5 lbf against 500 lbf.
NOISE_SHARE = 1e-6


@dataclass(frozen=True)
class Paragraph:
    text: str
    #: "body", or "note" for a statement or note set apart from the body text.
    style: str = "body"


@dataclass(frozen=True)
class Heading:
    """A subheading within a section (level 2)."""

    text: str


@dataclass(frozen=True)
class Table:
    """A table with a header row. Captions are numbered when laid out: "Table 3. Reactions"."""

    caption: str
    columns: list[str]
    rows: list[list[str]]
    #: Relative column widths; equal when None.
    widths: list[float] | None = None


@dataclass(frozen=True)
class Figure:
    """One of the run's stored figures. Captions are numbered when laid out: "Figure 2. ..."."""

    file: str
    caption: str
    width: int
    height: int


@dataclass(frozen=True)
class Tile:
    """One of the key results: what it is, its value and unit, and a few words under it."""

    label: str
    value: str
    unit: str = ""
    note: str = ""


@dataclass(frozen=True)
class Tiles:
    """The key results at a glance (M25.9, ADR-348 item 7): a row of large values, each under its
    name. Every value is also in a table of the report; this block adds none."""

    tiles: list[Tile]


@dataclass(frozen=True)
class FigureRow:
    """Figures set side by side, each numbered and captioned as a figure of its own: the model in
    brief's pictures of the supports and loads (M25.9)."""

    figures: list[Figure]


Block = Paragraph | Heading | Table | Figure | Tiles | FigureRow


@dataclass(frozen=True)
class Section:
    """A numbered section (level 1)."""

    title: str
    blocks: list[Block]
    #: True for the opening standing statement ("About this report"), which a report that heads
    #: its first page with its title block prints as one closing line of small type, unnumbered,
    #: word for word (M25.9 follow-up); a report with a cover page numbers it as before.
    statement: bool = False


@dataclass(frozen=True)
class TitleLine:
    label: str
    value: str


@dataclass(frozen=True)
class ReportDocument:
    title: str
    company: str
    #: The logo's file name among the job's downloads, or None.
    logo: str | None
    logo_size: tuple[int, int] | None
    date: str
    #: The title block's filled lines, for the cover.
    cover: list[TitleLine]
    #: What every page header carries: title, document number and revision.
    header: str
    sections: list[Section] = field(default_factory=list)
    #: What every page footer says of the run: its id and the start of its content hash (SPEC
    #: 12.4; M21.12, ADR-305).
    footer: str = ""

    #: True for a report that opens on its key results (M25.9, ADR-356): the title block heads
    #: the first page and the sections follow on it. False for the cover page of its own that
    #: reports without that section keep (options saved before M25.9).
    cover_in_line: bool = False

    def figures(self) -> list[Figure]:
        out: list[Figure] = []
        for section in self.sections:
            for block in section.blocks:
                if isinstance(block, Figure):
                    out.append(block)
                elif isinstance(block, FigureRow):
                    out += block.figures
        return out


#: How many of a modal run's natural frequencies the key results show: the first after its
#: rigid-body modes (M22.33, ADR-417).
KEY_MODES = 3

#: How many distinct solver warnings the report lists; the rest are counted.
MAX_WARNINGS = 50

#: The most modes a modal run solves: the schema's maximum of SimulationSpec.modes, MAX_MODES of
#: packages/spec/src/estimator.ts (the rigid-mode words' fixture holds the two equal).
MOST_MODES = 100

NOT_ENTERED = "(not entered)"
VARIES_WITH_TEMPERATURE = "Varies with temperature (table below)"

#: The statement printed before the sections; the others close the report.
OPENING_STATEMENT = "toolPositioning"

#: The unit system of units.json the solver input is written in (SPEC 6.5: SI base units).
DECK_UNIT_SYSTEM = "si"


def report_date(generated_at: str) -> str:
    """The report's date from the time it was asked for: "2026-10-17"."""
    return datetime.fromisoformat(generated_at.replace("Z", "+00:00")).date().isoformat()


def solver_warnings(log: str) -> list[str]:
    """CalculiX's warning lines in a solver log, each once with how often it appears, in the
    order they first appear: "*WARNING in e_c3d: ... (3 times)"."""
    lines = [line.strip() for line in log.splitlines() if "*WARNING" in line.upper()]
    counts = Counter(lines)
    ordered = list(dict.fromkeys(lines))
    out = [f"{line} ({counts[line]} times)" if counts[line] > 1 else line for line in ordered]
    if len(out) > MAX_WARNINGS:
        rest = len(out) - MAX_WARNINGS
        out = out[:MAX_WARNINGS] + [f"... and {rest} other warnings; the solver log has them all."]
    return out


class _Builder:
    """Builds the sections of one report."""

    def __init__(
        self,
        params: ReportJobParams,
        run: RunView,
        topology: Topology | None,
        log: str | None,
        deck: "DeckSummary | None" = None,
        files: "RunFiles | None" = None,
    ) -> None:
        from .sections import RunFiles

        self.params = params
        self.run = run
        # The setup as solved: suppressed supports and loads are left out (M21.9, ADR-312).
        self.spec = solved_setup(run.spec)
        #: The run's solver input as read for its keywords, and its files as hashed (M21.12).
        self.deck = deck
        self.files = files if files is not None else RunFiles()
        if run.result is None:
            raise ValueError("A report is made from a run that has succeeded.")
        self.result: SolveResult = run.result
        self.topology = topology
        self.log = log
        self.units = ReportUnits.of(params.unit_system)
        self.figures: dict[tuple[str, str], ReportJobFigure] = {
            (f.kind, f.item): f for f in params.figures
        }
        self.body_labels = _body_labels(topology, self.spec.bodies)
        self.face_bodies: dict[int, list[int]] = (
            {} if topology is None else {face.tag: face.bodies for face in topology.faces}
        )

    # Values -----------------------------------------------------------------------------------

    def q(self, quantity: Quantity | None, kind: str) -> str:
        return NOT_ENTERED if quantity is None else self.units.quantity_text(quantity, kind)

    def si(self, value: float, kind: str) -> str:
        return self.units.text(value, kind)

    def number(self, value: float, kind: str) -> str:
        """A value stored in SI, in the report's unit, without the unit (for table cells)."""
        return format_number(self.units.value(value, kind))

    def head(self, label: str, kind: str) -> str:
        """A column heading with its unit: "Fx (N)"; a ratio has none."""
        unit = self.units.unit(kind)
        return label if unit == "1" else f"{label} ({unit})"

    def components(self, values: list[Quantity | None], kind: str) -> str:
        """Three typed components, as one vector in the report's unit: "(0, 0, -9.807) m/s²",
        with the components as entered when any was typed in another unit."""
        unit = self.units.unit(kind)
        if any(v is None for v in values):
            parts = [NOT_ENTERED if v is None else self.q(v, kind) for v in values]
            return "x " + parts[0] + ", y " + parts[1] + ", z " + parts[2]
        typed = [v for v in values if v is not None]
        numbers = ", ".join(format_number(self.units.quantity_value(v, kind)) for v in typed)
        text = f"({numbers}) {unit}" if unit != "1" else f"({numbers})"
        if all(v.unit == unit for v in typed):
            return text
        entered = ", ".join(f"{format_number(v.value)} {v.unit}" for v in typed)
        return f"{text} (entered as {entered})"

    def place(self, position: list[float]) -> str:
        """A place in the model: a coordinate under a millionth of the model's size, 4e-14 mm where
        it should be 0, is round-off of the mesher or of a sum and prints as 0 (M22.33, ADR-417).
        Without a box of the model, of the place's own largest coordinate."""
        box = None if self.topology is None else self.topology.bbox
        size = (
            max(abs(x) for x in position)
            if box is None
            else max(box[axis + 3] - box[axis] for axis in range(3))
        )
        return self.units.vector_text([_denoised(x, size) for x in position], "length")

    def where(self, value: NodeValue) -> str:
        return f"node {value.node + 1} at {self.place(value.position)}"

    def factor(self, value: float) -> str:
        """A safety factor: "15 or more" at the cap the run's field is kept to (ADR-054), which
        stands for every factor above it (M22.33, ADR-417)."""
        return f"{format_number(CAP)} or more" if value >= CAP else self.number(value, "ratio")

    def faces(self, tags: list[int]) -> str:
        """Which faces an item uses, and on which bodies: "2 faces (tags 3, 7) of Block"."""
        count = "1 face" if len(tags) == 1 else f"{len(tags)} faces"
        text = f"{count} (tag{'s' if len(tags) != 1 else ''} {', '.join(map(str, tags))})"
        bodies = sorted({b for tag in tags for b in self.face_bodies.get(tag, [])})
        if bodies:
            text += " of " + ", ".join(self.body_labels.get(b, f"Body {b}") for b in bodies)
        return text

    def figure(self, kind: str, item: str) -> list[Block]:
        found = self.figures.get((kind, item))
        if found is None:
            return [Paragraph("No figure was drawn for this item.")]
        return [Figure(found.file, found.caption, found.width, found.height)]

    # Sections ---------------------------------------------------------------------------------

    def tile(self, label: str, value: float, kind: str, note: str = "") -> Tile:
        """A key result in the report's unit: the number large, its unit beside it."""
        unit = self.units.unit(kind)
        return Tile(label, self.number(value, kind), "" if unit == "1" else unit, note)

    def key_results(self) -> list[Block]:
        """The run's largest values at a glance (M25.9, ADR-348 item 7), each of a load case or
        combination under its name (M21.4). Every one is also in a table of the report: the
        extremes, the reactions and balance, or the natural frequencies. Numbers only."""
        if self.spec.analysis == "modal":
            frequencies = self.result.frequencies or []
            # The first modes that deform the part: a free body's six rigid-body modes come before
            # them, at or near zero, and are counted (M22.33, ADR-417).
            rigid = rigid_body_modes(self.result)
            tiles = [
                self.tile(f"Mode {i + 1}", hz, "frequency", "natural frequency")
                for i, hz in enumerate(frequencies[: rigid + KEY_MODES])
                if i >= rigid
            ]
            note = "" if rigid == 0 else f"{rigid} rigid-body, at or near zero"
            tiles.append(Tile("Modes found", str(len(frequencies)), "", note))
            return [Tiles(tiles)]
        blocks: list[Block] = []
        for label, r in self.result_sets():
            tiles = []
            if r.von_mises is not None:
                tiles.append(
                    self.tile(
                        "Von Mises stress, largest",
                        r.von_mises.max.value,
                        "pressure",
                        "nodal average",
                    )
                )
            if r.displacement is not None:
                tiles.append(self.tile("Displacement, largest", r.displacement.max.value, "length"))
            if r.safety_factor is not None:
                lowest = self.factor(r.safety_factor.min.value)
                tiles.append(Tile("Safety factor, lowest", lowest, "", "against yield"))
            if r.temperature is not None:
                tiles.append(
                    self.tile("Temperature, highest", r.temperature.max.value, "temperature")
                )
                if r.von_mises is None:
                    tiles.append(
                        self.tile("Temperature, lowest", r.temperature.min.value, "temperature")
                    )
            if r.heat_flux is not None and r.von_mises is None:
                tiles.append(self.tile("Heat flux, largest", r.heat_flux.max.value, "heatFlux"))
            if r.balance is not None:
                total = math.hypot(*r.balance.reaction_force)
                tiles.append(
                    self.tile(
                        "Reaction force, total",
                        _denoised(total, r.balance.force_scale),
                        "force",
                    )
                )
            elif r.heat_balance is not None:
                tiles.append(self.tile("Heat in", r.heat_balance.heat_in, "heatFlow"))
            if not tiles:
                continue
            if label is not None:
                blocks.append(Heading(label))
            blocks.append(Tiles(tiles))
        return blocks

    def model(self) -> list[Block]:  # noqa: C901 - one row per fact
        """The model in brief (M25.9, ADR-348 item 7): a picture of each support and load, side by
        side, and one table of the geometry, the materials, the mesh with what its quality limits
        found, the supports, the loads and the analysis. The Full record's sections print each of
        these whole; nothing here is in no other section."""
        spec = self.spec
        pictures = [
            Figure(f.file, f.caption, f.width, f.height)
            for kind, items in (("support", spec.supports), ("load", spec.loads))
            for item in items
            for f in [self.figures.get((kind, item.id))]
            if f is not None
        ]
        blocks: list[Block] = [
            FigureRow(pictures[i : i + 2]) if len(pictures) - i > 1 else pictures[i]
            for i in range(0, len(pictures), 2)
        ]
        geometry = self.params.geometry.name
        if self.topology is not None:
            box = self.topology.bbox
            extents = [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
            count = len(self.topology.bodies)
            geometry += (
                f", {count} {'body' if count == 1 else 'bodies'}, "
                f"{self.units.vector_text(extents, 'length')} along x, y, z"
            )
        rows = [["Geometry", geometry]]
        preparation = self.params.preparation
        if preparation is not None and preparation.steps:
            rows.append(["Preparation", _preparation_notes(preparation)])
        used: dict[str, list[str]] = {}
        for body in spec.bodies:
            if body.material is not None:
                used.setdefault(body.material, []).append(
                    self.body_labels.get(body.tag, f"Body {body.tag}")
                )
        several = len(spec.materials) > 1
        for m in spec.materials:
            rows.append(["Material", self.material_line(m, used.get(m.id, []) if several else [])])
        tied = [b for b in spec.bonds or [] if b.status != "removed"]
        removed = len(spec.bonds or []) - len(tied)
        if tied:
            pairs = "1 bonded face pair" if len(tied) == 1 else f"{len(tied)} bonded face pairs"
            # How many nodes the ties left free qualifies "tied": the connections section's
            # counts, summed (second read of M25.9).
            counted = {tuple(n.faces): n for n in self.result.bonds or []}
            found = [counted.get((b.faces[0], b.faces[1])) for b in tied]
            words = f"{pairs}, tied"
            if found and all(n is not None for n in found):
                held = [n for n in found if n is not None]
                nodes = sum(n.nodes for n in held)
                tied_nodes = sum(n.tied for n in held)
                free = sum(n.unmatched for n in held)
                words += f"; {tied_nodes:,} of {nodes:,} nodes tied, {free:,} not tied"
            if removed:
                words += f"; {removed} candidate {'bond' if removed == 1 else 'bonds'} removed"
            rows.append(["Connections", words])
        elif removed:
            rows.append(["Connections", "Every candidate bond was removed: no faces are joined"])
        elif self.topology is not None and len(self.topology.bodies) > 1:
            rows.append(["Connections", "None: each body is held on its own"])
        mesh = self.run.mesh
        quality = (
            None
            if self.params.mesh_quality is None
            else MeshQuality.model_validate(self.params.mesh_quality)
        )
        bodies = [] if quality is None else list(quality.bodies or [])
        rows.append(
            [
                "Mesh",
                f"{_count(mesh.element_count)} elements, {_count(mesh.node_count)} nodes; "
                f"{self.element_order(bodies)}; global element size {self.element_size()}",
            ]
        )
        # SPEC 4.3 and ADR-348 item 14: the Summary keeps what the mesh's quality limits found.
        rows.append(["Mesh quality limits", self.gate_verdict(quality)])
        for support in spec.supports:
            facts = [f"{k} {v}" for k, v in self.axes_rows(support) + self.support_rows(support)]
            edges = getattr(support, "edges", None) or []
            where = [self.faces(support.faces)] if support.faces or not edges else []
            where += [_edges(edges)] if edges else []
            rows.append(
                [
                    "Support",
                    f"{support.name}: {SUPPORT_KINDS[support.type]}, "
                    + "; ".join([*facts, " and ".join(where)]),
                ]
            )
        for load in spec.loads:
            facts = [f"{k}: {v}" for k, v in self.axes_rows(load) + self.load_rows(load)]
            faces = getattr(load, "faces", None)
            edges = getattr(load, "edges", None)
            if isinstance(load, ForceLoad) and load.points is not None:
                facts.append(f"{len(load.points)} vertices")
            elif edges:
                facts.append(_edges(edges))
            elif faces:
                facts.append(self.faces(faces))
            rows.append(["Load", f"{load.name}: {LOAD_KINDS[load.type]}, " + "; ".join(facts)])
        if has_load_cases(spec):
            names = {c.id: c.name for c in spec.load_cases or []}
            rows.append(["Load cases", ", ".join(names.values())])
            for c in spec.combinations or []:
                rows.append(["Combination", f"{c.name}: {combination_words(c.terms, names)}"])
        solver = self.result.solver or spec.solver or "spooles"
        analysis = ANALYSIS_KINDS[spec.analysis]
        if spec.analysis != "steady_thermal":
            # As the analysis settings read it from the solver input, where it was read.
            large = self.deck is not None and self.deck.nlgeom
            analysis += ", large deflection (NLGEOM)" if large else ", small deformation"
        if spec.analysis == "modal" and spec.modes:
            analysis += f", {spec.modes} modes asked for"
        calculix = self.run.software.calculix
        analysis += (
            f"; CalculiX{'' if calculix is None else ' ' + calculix} with {SOLVER_LABELS[solver]}"
        )
        rows.append(["Analysis", analysis])
        rows.append(["Units of this report", self.units.name])
        blocks.append(Table("Model", ["Item", "Value"], rows, [1, 4]))
        return blocks

    def material_line(self, m: IsotropicMaterial, bodies: list[str]) -> str:
        """A material in one line of the model in brief: its elastic constants and, where given,
        its yield strength and density, in the report's units."""
        youngs = self.q(m.youngs_modulus, "pressure")
        poisson = NOT_ENTERED if m.poissons_ratio is None else format_number(m.poissons_ratio)
        if m.youngs_modulus is None and m.youngs_modulus_table and m.youngs_modulus_table.rows:
            youngs = "varies with temperature"
        if m.poissons_ratio is None and m.poissons_ratio_table and m.poissons_ratio_table.rows:
            poisson = "varies with temperature"
        parts = [f"E {youngs}", f"ν {poisson}"]
        if m.yield_strength:
            parts.append(f"yield strength {self.q(m.yield_strength, 'pressure')}")
        if m.density:
            parts.append(f"density {self.q(m.density, 'density')}")
        if m.thermal_conductivity:
            conductivity = self.q(m.thermal_conductivity, "thermalConductivity")
            parts.append(f"thermal conductivity {conductivity}")
        of = f" ({', '.join(bodies)})" if bodies else ""
        return f"{m.name}{of}: " + ", ".join(parts)

    def project(self) -> list[Block]:
        t = self.params.title_block
        rows = [
            ["Project", self.params.project_name],
            ["Simulation", self.params.simulation_name],
            ["Report title", t.title],
            ["Document number", t.document_number],
            ["Revision", t.revision],
            ["Prepared by", t.prepared_by],
            ["Checked by", t.checked_by],
            ["Approved by", t.approved_by],
            ["Report date", report_date(self.params.generated_at)],
            ["Run", self.run.id],
            ["Run started", _timestamp(self.run.created_at)],
            ["Run finished", _timestamp(self.run.finished_at)],
            ["Analysis type", ANALYSIS_KINDS[self.spec.analysis]],
        ]
        rows = [r for r in rows if r[1]]
        return [Table("Project and revision", ["Item", "Value"], rows, [1, 2])]

    def geometry(self) -> list[Block]:
        rows = [
            ["Geometry file", self.params.geometry.name],
            ["Length unit of the file", self.params.geometry.unit or "(not confirmed)"],
            ["Unit system of this report", self.units.name],
        ]
        blocks: list[Block] = []
        if self.topology is not None:
            box = self.topology.bbox
            extents = [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
            rows += [
                ["Size along x, y, z", self.units.vector_text(extents, "length")],
                ["Bodies", str(len(self.topology.bodies))],
                ["Faces", str(len(self.topology.faces))],
            ]
        tied = [b for b in self.spec.bonds or [] if b.status != "removed"]
        if self.spec.bonds is not None:
            rows.append(["Bonded face pairs", str(len(tied))])
        blocks.append(Table("Geometry", ["Item", "Value"], rows, [1, 2]))
        materials = {m.id: m.name for m in self.spec.materials}
        if self.topology is not None:
            body_rows = [
                [
                    self.body_labels.get(b.tag, f"Body {b.tag}"),
                    str(b.tag),
                    materials.get(assigned, NOT_ENTERED) if assigned else NOT_ENTERED,
                    str(len(b.faces)),
                ]
                for b in self.topology.bodies
                for assigned in [_assigned(self.spec.bodies, b.tag)]
            ]
            blocks.append(
                Table("Bodies", ["Body", "Tag", "Material", "Faces"], body_rows, [2, 1, 2, 1])
            )
        kinds = _kinds_used(self.spec.analysis)
        if any(isinstance(load, LineLoad) for load in self.spec.loads):
            # A line load's force per length (M21.3, ADR-296), listed only where one is set up.
            kinds.insert(kinds.index("moment") + 1, "forcePerLength")
        # The deck's unit system beside the report's (SPEC 6.5, 12.2 section 6; M21.12, ADR-305).
        deck = ReportUnits.of(DECK_UNIT_SYSTEM)
        blocks.append(
            Table(
                "Units used in this report and in the solver input",
                ["Quantity", "In this report", "In the solver input"],
                [[_KIND_NAMES[k], self.units.unit(k), deck.unit(k)] for k in kinds],
                [2, 1, 1],
            )
        )
        return blocks

    def materials(self) -> list[Block]:
        blocks: list[Block] = []
        used: dict[str, list[str]] = {}
        for body in self.spec.bodies:
            if body.material is not None:
                used.setdefault(body.material, []).append(
                    self.body_labels.get(body.tag, f"Body {body.tag}")
                )
        for material in self.spec.materials:
            blocks.append(Heading(material.name))
            blocks.extend(self.material(material, used.get(material.id, [])))
        if not blocks:
            blocks.append(Paragraph("The setup has no materials."))
        return blocks

    def material(self, m: IsotropicMaterial, bodies: list[str]) -> list[Block]:
        youngs = self.q(m.youngs_modulus, "pressure")
        poisson = NOT_ENTERED if m.poissons_ratio is None else format_number(m.poissons_ratio)
        # A value given only as a table against temperature is not missing.
        if m.youngs_modulus is None and m.youngs_modulus_table and m.youngs_modulus_table.rows:
            youngs = VARIES_WITH_TEMPERATURE
        if m.poissons_ratio is None and m.poissons_ratio_table and m.poissons_ratio_table.rows:
            poisson = VARIES_WITH_TEMPERATURE
        rows = [
            ["Bodies", ", ".join(bodies) or "(none)"],
            ["Model", "Linear elastic, isotropic"],
            ["Young's modulus", youngs],
            ["Poisson's ratio", poisson],
        ]
        optional = [
            ("Density", m.density, "density"),
            ("Thermal expansion coefficient", m.thermal_expansion, "thermalExpansion"),
            ("Thermal conductivity", m.thermal_conductivity, "thermalConductivity"),
            ("Yield strength", m.yield_strength, "pressure"),
            ("Tensile strength", m.tensile_strength, "pressure"),
        ]
        rows += [[label, self.q(value, kind)] for label, value, kind in optional if value]
        if m.source:
            rows.append(["Source", m.source])
        blocks: list[Block] = [Table(f"Material {m.name}", ["Property", "Value"], rows, [1, 2])]
        tables = [
            ("Young's modulus", m.youngs_modulus_table, "pressure"),
            ("Poisson's ratio", m.poissons_ratio_table, "ratio"),
            ("Thermal expansion coefficient", m.thermal_expansion_table, "thermalExpansion"),
            ("Thermal conductivity", m.thermal_conductivity_table, "thermalConductivity"),
        ]
        for label, table, kind in tables:
            if table is not None and table.rows:
                blocks.append(self.property_table(m.name, label, table, kind))
        if m.thermal_expansion_table is not None and m.thermal_expansion_table.rows:
            reference = self.q(m.thermal_expansion_table.reference_temperature, "temperature")
            blocks.append(
                Paragraph(
                    "The thermal expansion coefficients are mean coefficients measured from "
                    f"{reference}."
                )
            )
        return blocks

    def property_table(self, name: str, label: str, table: PropertyTable, kind: str) -> Table:
        rows = []
        for row in table.rows:
            if row.temperature is None or row.value is None:
                continue
            temperature = Quantity(value=row.temperature, unit=table.temperature_unit)
            value = (
                format_number(row.value)
                if kind == "ratio"
                else format_number(
                    self.units.quantity_value(Quantity(value=row.value, unit=table.unit), kind)
                )
            )
            rows.append(
                [format_number(self.units.quantity_value(temperature, "temperature")), value]
            )
        return Table(
            f"{label} of {name} against temperature",
            [self.head("Temperature", "temperature"), self.head(label, kind)],
            rows,
        )

    def element_order(self, bodies: list[MeshBody]) -> str:
        """The mesh's element order and types in words: "Second order (10-node tetrahedra,
        C3D10)", with the hexahedra of swept bodies (M20.8a) beside any tetrahedral body."""
        mesh = self.run.mesh
        hexahedra = [b for b in bodies if _value(b.element) == "C3D20"]
        hex_name = "C3D20" if _value(self.spec.mesh.integration) == "full" else "C3D20R"
        if mesh.order == 2 and hexahedra:
            return (
                f"Second order (20-node hexahedra, {hex_name})"
                if len(hexahedra) == len(bodies)
                else f"Second order (20-node hexahedra, {hex_name}, and 10-node tetrahedra, C3D10)"
            )
        return (
            "Second order (10-node tetrahedra, C3D10)"
            if mesh.order == 2
            else "First order (4-node tetrahedra, C3D4)"
        )

    def element_size(self) -> str:
        """The mesh's global element size, or the fineness that gave it (M20.4c) with the largest
        element it gives, as a share of the model's diagonal (M22.26)."""
        mesh = self.run.mesh
        if mesh.size is None and mesh.sizing is not None:
            fineness = mesh.sizing.fineness
            share = 100 * fineness_maximum(fineness, 1.0)
            given = f"at most {share:.1f} % of the model's diagonal"
            return f"set by fineness {fineness} of 10 ({given})"
        return self.q(mesh.size, "length")

    def mesh(self) -> list[Block]:
        mesh = self.run.mesh
        quality = (
            None
            if self.params.mesh_quality is None
            else MeshQuality.model_validate(self.params.mesh_quality)
        )
        bodies = [] if quality is None else list(quality.bodies or [])
        hexahedra = [b for b in bodies if _value(b.element) == "C3D20"]
        full = _value(self.spec.mesh.integration) == "full"
        hex_name = "C3D20" if full else "C3D20R"
        order = self.element_order(bodies)
        sizing = mesh.sizing
        size = self.element_size()
        rows = []
        preparation = self.params.preparation
        if preparation is not None:
            rows.append(["Preparation", _preparation_name(preparation)])
        rows.append(["Global element size", size[:1].upper() + size[1:]])
        if sizing is not None:
            # The sizing set (M20.4c): its preset, and the fineness when it gave the size.
            preset = f"{sizing.preset.capitalize()} preset"
            rows.append(
                [
                    "Sizing",
                    preset if mesh.size is not None else f"{preset}, fineness {sizing.fineness}",
                ]
            )
        rows += [
            ["Element order", order],
            ["Nodes", _count(mesh.node_count)],
            ["Elements", _count(mesh.element_count)],
        ]
        if hexahedra:
            rows.append(
                [
                    "Hexahedra written as",
                    f"{hex_name}, "
                    + ("full integration" if full else "reduced integration (the default)"),
                ]
            )
        shape = "gamma; SICN for hexahedra" if hexahedra else "gamma"
        if quality is not None:
            rows += [
                [f"Smallest element shape ({shape})", format_number(quality.shape_min)],
                [f"Mean element shape ({shape})", format_number(quality.shape_mean)],
                ["Smallest scaled Jacobian", format_number(quality.jacobian_min)],
            ]
        repair = None if quality is None else quality.repair
        if repair is not None:
            rows.append(["Automatic repair", repair_summary(repair)])
        rows.append(["Mesh quality limits", self.gate_verdict(quality)])
        blocks: list[Block] = [Table("Mesh", ["Item", "Value"], rows, [1, 2])]
        if preparation is not None:
            blocks.append(Paragraph(_preparation_notes(preparation)))
        blocks += self.mesh_methods(bodies, hex_name)
        blocks += self.proximity_blocks(bodies)
        blocks += self.repair_blocks(repair)
        blocks += self.gate_blocks(quality)
        local = self.spec.mesh.local or []
        if local:
            blocks.append(
                Table(
                    "Local element sizes",
                    ["Name", "Applies to", "Size"],
                    [[s.name, f"{len(s.tags)} {s.scope}", self.q(s.size, "length")] for s in local],
                    [2, 1, 2],
                )
            )
        if quality is not None:
            blocks.append(
                Paragraph(
                    "Element shape is Gmsh's gamma, the ratio of inscribed to circumscribed sphere "
                    "radius scaled so that a regular tetrahedron is 1 and a flat one 0."
                    + (
                        " A hexahedron's shape is Gmsh's SICN, the signed inverse condition "
                        "number of its corners, 1 for a cube and 0 or less for a flat or folded "
                        "element."
                        if hexahedra
                        else ""
                    )
                )
            )
            bands = [f"{i / 10:.1f} to {(i + 1) / 10:.1f}" for i in range(10)]
            blocks.append(
                Table(
                    "Elements by shape",
                    [f"Shape ({shape})", "Elements"],
                    [
                        [band, f"{n:,}"]
                        for band, n in zip(bands, quality.shape_histogram, strict=True)
                    ],
                )
            )
        return blocks

    def mesh_methods(self, bodies: list[MeshBody], hex_name: str) -> list[Block]:
        """How each body was meshed (SPEC 4.10, M20.8a, M20.8b), when any body asked for
        hexahedra: swept one-to-one, as a stack or turned about an axis, from which end face to
        which in how many layers, or tetrahedra and why. Nothing falls back silently; a mesh that
        asked for no hexahedra prints nothing here."""
        if not any(_value(b.element) == "C3D20" or b.reason is not None for b in bodies):
            return []
        rows = []
        for body in sorted(bodies, key=lambda b: b.tag):
            label = self.body_labels.get(body.tag, f"Body {body.tag}")
            if body.sweep is not None:
                sweep = body.sweep
                method = _sweep_words(sweep)
                elements = f"{body.elements:,} hexahedra ({hex_name})"
                note = ""
            else:
                method = "Tetrahedra"
                kind = "C3D10" if _value(body.element) == "C3D10" else "C3D4"
                elements = f"{body.elements:,} tetrahedra ({kind})"
                note = (
                    body.reason.text
                    if body.reason is not None
                    else "Tetrahedra chosen for this body"
                    if body.chosen
                    else ""
                )
            rows.append([label, method, elements, note])
        return [
            Table(
                "Mesh method by body",
                ["Body", "Method", "Elements", "Why tetrahedra"],
                rows,
                [2, 3, 2, 4],
            )
        ]

    def proximity_blocks(self, bodies: list[MeshBody]) -> list[Block]:
        """What proximity capture left out on a body to keep it under the per-body limit of
        elements (M20.25, ADR-248), in the mesh section: nothing falls back silently. Nothing for
        a mesh whose bodies proximity capture sized as set."""
        rows = [
            [self.body_labels.get(b.tag, f"Body {b.tag}"), b.proximity.text]
            for b in sorted(bodies, key=lambda b: b.tag)
            if b.proximity is not None
        ]
        if not rows:
            return []
        return [Table("Proximity capture by body", ["Body", "What was left out"], rows, [1, 4])]

    def repair_blocks(self, repair: MeshRepairRecord | None) -> list[Block]:
        """SPEC 4.11's record of automatic repair in the mesh section (12.2, M20.9b): what ran, on
        how many elements, with what result, how far it moved the model's nodes and why anything
        was not done. Nothing for a mesh made with repair off or before M20.9b."""
        if repair is None or _value(repair.mode) == "off":
            return []
        target = repair.target
        what = "straight-sided SICN at or below " + format_number(
            target.min_sicn if target is not None else 0.01
        )
        if target is not None and target.max_edge_ratio is not None:
            what += ", or longest over shortest edge above " + format_number(target.max_edge_ratio)
        # What was targeted and what was held, with the counts; how the repair works is the user
        # guide's to say (M25.9, ADR-348 item 7).
        text = f"Automatic repair targets tetrahedra with {what}."
        locked = repair.locked_faces or 0
        if locked:
            text += f" It moved no node of the {locked:,} faces between bodies and bonded faces."
        # A repair that was not kept moved nothing in this mesh, which is the mesh made without
        # repair: its numbers are said of the repaired mesh that was set aside.
        set_aside = _value(repair.outcome) == "not_kept"
        if repair.tetrahedra is not None and repair.before is not None:
            text += (
                f" Of {repair.tetrahedra:,} linear tetrahedra, {repair.before:,} were targets"
                + (
                    f"; the repaired mesh, which had {repair.after or 0:,} left, was set aside, "
                    "so no node of this mesh was moved by the repair."
                    if set_aside
                    else f" before the repair and {repair.after or 0:,} after it."
                )
            )
        if (
            not set_aside
            and repair.largest_node_move is not None
            and repair.volume_change_percent is not None
        ):
            text += (
                f" The largest move of a node is {self.si(repair.largest_node_move, 'length')}; "
                "the tetrahedra's volume changed by "
                f"{format_number(repair.volume_change_percent)} %."
            )
        if repair.without is not None and not set_aside:
            without = repair.without
            text += (
                " The mesh made without repair has "
                f"{without.failed_elements:,} elements outside the limits that block a run and "
                f"{without.warned_elements:,} outside the warning limits."
            )
        blocks: list[Block] = [Paragraph(text)]
        operators = repair.operators or []
        if operators:
            blocks.append(
                Table(
                    "Automatic repair, set aside" if set_aside else "Automatic repair",
                    [
                        "Operator",
                        "Elements worked on",
                        "Targets before",
                        "Targets after",
                        "Kept in the repaired mesh" if set_aside else "Kept",
                    ],
                    [
                        [
                            REPAIR_OPERATORS[_value(o.name)],
                            f"{o.elements:,}",
                            f"{o.before:,}",
                            f"{o.after:,}",
                            "Yes" if o.kept else "No",
                        ]
                        for o in operators
                    ],
                    [3, 1, 1, 1, 1],
                )
            )
        if repair.notes:
            blocks.append(Paragraph("Repair notes: " + " ".join(repair.notes)))
        return blocks

    def gate_verdict(self, quality: MeshQuality | None) -> str:
        """What the mesh's quality limits found (M20.9a), said of the mesh and never of the
        design, without a verdict word (CLAUDE.md), and the acknowledgement of warned elements
        where the run records one: a run is asked for it only when more than a small share of
        the mesh's elements is warned (M20.35, ADR-265)."""
        gate = None if quality is None else quality.gate
        if gate is None:
            return "Not checked: the mesh was made before the quality limits were checked"
        verdict = _value(gate.verdict)
        if verdict == "fail":
            return (
                f"{gate.failed_elements:,} elements outside the limits that block a run, "
                "so the mesh cannot be solved"
            )
        if verdict == "warn":
            acknowledged = self.run.mesh.warnings_acknowledged is True
            when = ", acknowledged when the run started" if acknowledged else ""
            return f"{gate.warned_elements:,} elements outside the warning limits{when}"
        return "No element outside the mesh quality limits"

    def gate_blocks(self, quality: MeshQuality | None) -> list[Block]:
        """The quality limits with their counts, those that counted named first, the statistics
        of each metric, and what the curving rule did (SPEC 4.11, 12.2 row 9)."""
        if quality is None or quality.gate is None:
            return []
        gate = quality.gate
        blocks: list[Block] = []
        blocks.append(
            Table(
                "Mesh quality limits",
                ["Limit", "Outside it", "Count"],
                [
                    [r.label, GATE_LEVELS[_value(r.level)], f"{r.count:,} {_value(r.unit)}"]
                    for r in gate.rules
                ],
                [3, 1, 1],
            )
        )
        blocks.append(Paragraph(GATE_NOTE))
        metrics = [m for m in quality.metrics or [] if _value(m.metric) in METRIC_NAMES]
        if metrics:
            blocks.append(
                Table(
                    "Mesh quality metrics",
                    ["Metric", "Elements", "Smallest", "Mean", "Largest"],
                    [
                        [
                            f"{METRIC_NAMES[_value(m.metric)]} ({_value(m.shape)})",
                            f"{m.count:,}",
                            format_number(m.min),
                            format_number(m.mean),
                            format_number(m.max),
                        ]
                        for m in metrics
                    ],
                    [3, 1, 1, 1, 1],
                )
            )
        curving = quality.curving
        if curving is not None:
            blocks.append(
                Paragraph(
                    "Quadratic elements are curved onto the model: "
                    f"{curving.curved:,} tetrahedra are curved; "
                    f"{curving.straightened:,} were given straight edges, or edges as straight as "
                    "the move limit allows, because only their curved shape was below the "
                    "Jacobian ratio limit; "
                    f"{curving.over_limit:,} kept their curved edges because straightening them "
                    "would move a boundary node farther than 0.5 % of its body's diagonal; the "
                    "largest move of a boundary node is "
                    f"{self.si(curving.largest_boundary_move, 'length')}."
                )
            )
        return blocks

    def loads_supports(self) -> list[Block]:
        blocks: list[Block] = self.coordinate_systems()
        for support in self.spec.supports:
            blocks.append(Heading(f"{support.name} ({SUPPORT_KINDS[support.type].lower()})"))
            rows = [["Kind", SUPPORT_KINDS[support.type]]]
            edges = getattr(support, "edges", None) or []
            if support.faces or not edges:
                rows.append(["Faces", self.faces(support.faces)])
            if edges:
                # A support on edges (ADR-105).
                rows.append(["Edges", _edges(edges)])
            rows += self.axes_rows(support)
            rows += self.support_rows(support)
            blocks.append(Table(support.name, ["Item", "Value"], rows, [1, 2]))
            blocks.extend(self.figure("support", support.id))
        for load in self.spec.loads:
            blocks.append(Heading(f"{load.name} ({LOAD_KINDS[load.type].lower()})"))
            rows = [["Kind", LOAD_KINDS[load.type]]]
            faces = getattr(load, "faces", None)
            if isinstance(load, ForceLoad) and load.points is not None:
                # A force on vertices or edges (M21.9, ADR-312).
                rows.append(
                    [
                        "Vertices",
                        "; ".join(self.components([p.x, p.y, p.z], "length") for p in load.points),
                    ]
                )
            elif isinstance(load, ForceLoad) and load.edges is not None:
                rows.append(["Edges", _edges(load.edges)])
            elif faces is not None:
                rows.append(["Faces", self.faces(faces)])
            if isinstance(load, LineLoad):
                rows.append(["Edges", _edges(load.edges)])
            rows += self.axes_rows(load)
            rows += self.load_rows(load)
            blocks.append(Table(load.name, ["Item", "Value"], rows, [1, 2]))
            blocks.extend(self.figure("load", load.id))
        blocks += self.load_cases()
        if not blocks:
            blocks.append(Paragraph("The setup has no supports or loads."))
        return blocks

    def load_cases(self) -> list[Block]:
        """SPEC 12.2 section 11's load-case and combination table (SPEC 9.1; M21.4, ADR-317):
        each load case's loads, then each combination's factors. Nothing for a run without."""
        if not has_load_cases(self.spec):
            return []
        names = {load.id: load.name for load in self.spec.loads}
        cases = self.spec.load_cases or []
        case_names = {c.id: c.name for c in cases}
        blocks: list[Block] = [
            Heading("Load cases and combinations"),
            Table(
                "Load cases, each solved as a static step of its own",
                ["Step", "Load case", "Loads"],
                [
                    [str(k + 1), c.name, ", ".join(names.get(i, i) for i in c.loads) or "None"]
                    for k, c in enumerate(cases)
                ],
                [0.6, 1.6, 3],
            ),
        ]
        combinations = self.spec.combinations or []
        if combinations:
            blocks.append(
                Table(
                    "Combinations, worked out from the load cases' results after the solve",
                    ["Combination", "Load cases and factors"],
                    [[c.name, combination_words(c.terms, case_names)] for c in combinations],
                    [1.6, 3.6],
                )
            )
        return blocks

    def result_sets(self) -> list[tuple[str | None, SolveResult]]:
        """The results the report prints one after another: each load case's and combination's
        of a run of load cases, under its name (M21.4, ADR-317), else the run's one result."""
        sets = self.result.result_sets or []
        if not sets:
            return [(None, self.result)]
        return [
            (f'{"Load case" if s.kind == "loadCase" else "Combination"} "{s.name}"', s.result)
            for s in sets
        ]

    def coordinate_systems(self) -> list[Block]:
        """The setup's local coordinate systems (M16.1): origin and axes in global axes."""
        systems = self.spec.coordinate_systems or []
        if not systems:
            return []
        rows = []
        for system in systems:
            o = system.origin
            try:
                axes = [
                    "(" + ", ".join(format_number(round(c, 6) + 0.0) for c in a) + ")"
                    for a in system_axes(system)
                ]
            except DeckError:
                axes = [NOT_ENTERED] * 3
            rows.append([system.name, self.components([o.x, o.y, o.z], "length"), *axes])
        return [
            Heading("Coordinate systems"),
            Paragraph(
                "Components of the items below that name a coordinate system are along its "
                "axes, given here as unit vectors in global axes; the others are along the "
                "global axes."
            ),
            Table(
                "Coordinate systems",
                ["Name", "Origin", "x axis", "y axis", "z axis"],
                rows,
                [2, 2, 2, 2, 2],
            ),
        ]

    def axes_rows(self, item: object) -> list[list[str]]:
        """The coordinate system an item's components are along, when it is not global."""
        ref = getattr(item, "coordinate_system", None)
        if ref is None:
            return []
        names = {s.id: s.name for s in self.spec.coordinate_systems or []}
        return [["Axes", f'Coordinate system "{names.get(ref, ref)}"']]

    def support_rows(self, support: object) -> list[list[str]]:
        if isinstance(support, PrescribedDisplacement):
            return [
                [
                    f"Displacement {axis}",
                    "free"
                    if value == "free"
                    else self.q(value if isinstance(value, Quantity) else None, "length"),
                ]
                for axis, value in (("x", support.x), ("y", support.y), ("z", support.z))
            ]
        if isinstance(support, ElasticSupport):
            return [["Stiffness per unit area", self.q(support.stiffness, "foundationStiffness")]]
        if isinstance(support, CylindricalSupport):
            return [
                [direction.capitalize(), getattr(support, direction).capitalize()]
                for direction in ("radial", "tangential", "axial")
            ]
        return []

    def load_rows(self, load: object) -> list[list[str]]:  # noqa: C901 - one branch per load type
        if isinstance(load, PressureLoad):
            return [["Pressure", self.q(load.magnitude, "pressure")]]
        if isinstance(load, ForceLoad):
            return [["Total force", self.components([load.x, load.y, load.z], "force")]]
        if isinstance(load, GravityLoad):
            return [["Acceleration", self.components([load.x, load.y, load.z], "acceleration")]]
        if isinstance(load, AccelerationLoad):
            return [
                [
                    "Acceleration of the frame",
                    self.components([load.x, load.y, load.z], "acceleration"),
                ],
                ["Load on the bodies", "their inertia: density times the opposite acceleration"],
            ]
        if isinstance(load, TemperatureLoad):
            return [["Temperature change", self.q(load.change, "temperatureDifference")]]
        if isinstance(load, CentrifugalLoad):
            d = load.axis_direction
            direction = (
                NOT_ENTERED
                if None in (d.x, d.y, d.z)
                else "(" + ", ".join(format_number(v or 0.0) for v in (d.x, d.y, d.z)) + ")"
            )
            p = load.axis_point
            return [
                ["Angular velocity", self.q(load.angular_velocity, "angularVelocity")],
                ["Point on the axis", self.components([p.x, p.y, p.z], "length")],
                ["Axis direction", direction],
            ]
        if isinstance(load, RemoteLoad):
            p, f, m = load.point, load.force, load.moment
            return [
                ["Reference point", self.components([p.x, p.y, p.z], "length")],
                ["Force", self.components([f.x, f.y, f.z], "force")],
                ["Moment about the point", self.components([m.x, m.y, m.z], "moment")],
            ]
        if isinstance(load, PressureFormulaLoad):
            # Pressure by formula, bearing and line loads (M21.3, ADR-296).
            f = load.formula
            return [
                [
                    "Pressure",
                    f"p(x, y, z) = {' '.join(f.expression.split())} ({f.unit}; x, y and z in "
                    f"{f.length_unit}, global axes), positive towards the body",
                ]
            ]
        if isinstance(load, BearingLoad):
            return [
                ["Total force", self.components([load.x, load.y, load.z], "force")],
                [
                    "Spread",
                    "p0 cos θ normal to the faces on the half the force pushes on, none on the "
                    "other half; axis found from the mesh",
                ],
            ]
        if isinstance(load, LineLoad):
            return [
                ["Force per length", self.components([load.x, load.y, load.z], "forcePerLength")]
            ]
        if isinstance(load, HydrostaticLoad):
            g, s = load.gravity, load.free_surface
            return [
                ["Fluid density", self.q(load.fluid_density, "density")],
                ["Gravity", self.components([g.x, g.y, g.z], "acceleration")],
                ["Point on the free surface", self.components([s.x, s.y, s.z], "length")],
            ]
        if isinstance(load, FixedTemperatureLoad):
            return [["Temperature", self.q(load.temperature, "temperature")]]
        if isinstance(load, HeatFluxLoad):
            return [["Heat flux into the faces", self.q(load.flux, "heatFlux")]]
        if isinstance(load, HeatFlowLoad):
            return [["Heat flow into the faces", self.q(load.flow, "heatFlow")]]
        if isinstance(load, ConvectionLoad):
            return [
                ["Film coefficient", self.q(load.coefficient, "heatTransferCoefficient")],
                ["Ambient temperature", self.q(load.ambient_temperature, "temperature")],
            ]
        if isinstance(load, RadiationLoad):
            emissivity = NOT_ENTERED if load.emissivity is None else format_number(load.emissivity)
            return [
                ["Emissivity", emissivity],
                ["Surroundings temperature", self.q(load.ambient_temperature, "temperature")],
            ]
        if isinstance(load, HeatGenerationLoad):
            bodies = ", ".join(self.body_labels.get(b, f"Body {b}") for b in load.bodies)
            return [
                ["Bodies", bodies],
                ["Heat generated per unit volume", self.q(load.power, "heatGeneration")],
            ]
        return []

    def solver(self) -> list[Block]:
        spec, run = self.spec, self.run
        # The solver that solved it, which the result names since M12.2 (ADR-108).
        solver = self.result.solver or spec.solver or "spooles"
        label = SOLVER_LABELS[solver]
        if spec.solver is not None and solver != spec.solver:
            label += f" (after {SOLVER_LABELS[spec.solver]} crashed)"
        rows = [
            ["Analysis type", ANALYSIS_KINDS[spec.analysis]],
            ["Equation solver", label],
        ]
        if spec.analysis == "modal":
            rows.append(["Modes asked for", str(spec.modes) if spec.modes else NOT_ENTERED])
            if spec.frequency_range is not None:
                # M21.9, ADR-312: the lowest modes found, those inside kept.
                r = spec.frequency_range
                rows.append(
                    [
                        "Frequency range",
                        f"{'none' if r.lower is None else self.q(r.lower, 'frequency')} to "
                        f"{'none' if r.upper is None else self.q(r.upper, 'frequency')}",
                    ]
                )
        if spec.analysis in ("linear_static", "thermal_stress") and spec.output_requests:
            # The static step's output requests (M21.9, ADR-312): what it wrote, where the setup
            # set them (a run from before M21.7 wrote no error estimate, so none is claimed).
            asked = outputs(spec)
            written = ["displacement"] + [
                name
                for name, on in (
                    ("stress", asked.stress),
                    ("strain", asked.strain),
                    ("reactions", asked.reactions),
                    ("error estimate", asked.error_estimate),
                )
                if on
            ]
            rows.append(["Output requests", ", ".join(written)])
        if spec.analysis == "thermal_stress":
            rows.append(
                ["Stress-free temperature", self.q(spec.stress_free_temperature, "temperature")]
            )
            rows.append(["Temperatures", _temperature_source(spec)])
        # Where it ran and the solver time it used (M18.4, ADR-169); sizes and rates are internal.
        lane = f"{run.slot.slot_class} lane"
        rows.append(["Slot", lane if run.slot.host is None else f"{lane} on {run.slot.host}"])
        if run.usage is not None:
            rows.append(["Solve time", f"{run.usage.seconds} s"])
        s = run.software
        versions = [
            ["ClearFEA", s.clearfea],
            ["Deck format", None if s.deck_format is None else str(s.deck_format)],
            ["CalculiX", s.calculix],
            ["Gmsh", s.gmsh],
            ["OpenCASCADE", s.occt],
        ]
        return [
            Table("Solver settings", ["Setting", "Value"], rows, [1, 2]),
            Table(
                "Software versions",
                ["Software", "Version"],
                [[name, value or "(not recorded)"] for name, value in versions],
                [1, 2],
            ),
            *self._footer_hash(),
        ]

    def _footer_hash(self) -> list[Block]:
        """What the footer's content hash is, said where every report has it, since the appendix
        that lists the hashed files may be left out (M21.12)."""
        from .sections import FOOTER_HASH_CHARACTERS

        # The files hashed in, as the manifest names them: a run from before a file was stored
        # has fewer than the three.
        names = [line.split("  ", 1)[1] for line in self.files.manifest().splitlines()]
        if not names:
            return []
        listed = names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"
        return [
            Paragraph(
                f"Every page's footer carries the run's id and the first {FOOTER_HASH_CHARACTERS} "
                "characters of its content hash: the SHA-256 of the lines the sha256sum program "
                f"writes for the run's {listed}, in that order, each line ending in a line feed."
            )
        ]

    def results(self) -> list[Block]:
        blocks: list[Block] = [
            Figure(f.file, f.caption, f.width, f.height)
            for f in self.params.figures
            if f.kind == "view"
        ]
        if not blocks:
            blocks.append(Paragraph("No result plots were drawn for this report."))
        return blocks

    def reactions(self) -> list[Block]:
        if self.spec.analysis == "modal":
            return [
                Paragraph(
                    "A modal analysis applies no loads, so it has no reactions or balance check."
                )
            ]
        blocks: list[Block] = []
        r = self.result
        if self.spec.analysis == "steady_thermal" or (
            self.spec.analysis == "thermal_stress" and not by_formula(self.spec)
        ):
            blocks += self.heat_balance(r)
        if self.spec.analysis != "steady_thermal":
            # A run of load cases has each load case's and combination's (M21.4, ADR-317).
            for label, result in self.result_sets():
                blocks += self.force_balance(result, label)
        return blocks

    def heat_balance(self, r: SolveResult) -> list[Block]:
        names = {load.id: load.name for load in self.spec.loads}
        blocks: list[Block] = [Heading("Heat balance")]
        if r.heat_flows:
            blocks.append(
                Table(
                    "Heat flow of each thermal load into the bodies (negative out)",
                    ["Load", self.head("Heat flow", "heatFlow")],
                    [
                        [names.get(f.load_id, f.load_id), self.number(f.heat, "heatFlow")]
                        for f in r.heat_flows
                    ],
                    [2, 1],
                )
            )
        if r.heat_balance is not None:
            b = r.heat_balance
            blocks.append(
                Table(
                    "Heat balance",
                    ["Item", "Value"],
                    [
                        ["Heat in", self.si(b.heat_in, "heatFlow")],
                        ["Heat out", self.si(b.heat_out, "heatFlow")],
                        ["Difference over the loads' heat", _percent(b.ratio)],
                    ],
                    [2, 1],
                )
            )
        else:
            blocks.append(Paragraph("This run was solved before heat balances were recorded."))
        return blocks

    def force_balance(self, r: SolveResult, label: str | None = None) -> list[Block]:
        """The reactions, the applied loads and their balance; of one load case or combination
        when `label` names it (M21.4)."""
        names = {s.id: s.name for s in self.spec.supports}
        load_names = {load.id: load.name for load in self.spec.loads}
        of = "" if label is None else f": {label}"
        blocks: list[Block] = [Heading(f"Reactions{of}")]
        f = self.head
        force_scale = 0.0 if r.balance is None else r.balance.force_scale
        moment_scale = 0.0 if r.balance is None else r.balance.moment_scale

        def force_cell(v: float) -> str:
            return self.number(_denoised(v, force_scale), "force")

        def moment_cell(v: float) -> str:
            return self.number(_denoised(v, moment_scale), "moment")

        if r.reactions:
            rows = []
            for reaction in r.reactions:
                force = [force_cell(v) for v in reaction.force]
                moment = (
                    ["", "", ""]
                    if reaction.moment is None
                    else [moment_cell(v) for v in reaction.moment]
                )
                rows.append([names.get(reaction.support_id, reaction.support_id), *force, *moment])
            blocks.append(
                Table(
                    "Reaction of each support; moments about the centroid of its faces",
                    [
                        "Support",
                        f("Fx", "force"),
                        f("Fy", "force"),
                        f("Fz", "force"),
                        f("Mx", "moment"),
                        f("My", "moment"),
                        f("Mz", "moment"),
                    ],
                    rows,
                    [2, 1, 1, 1, 1, 1, 1],
                )
            )
        if r.loads:
            rows = [
                [
                    load_names.get(t.load_id, t.load_id),
                    *[force_cell(v) for v in t.force],
                    *[moment_cell(v) for v in t.moment],
                ]
                for t in r.loads
            ]
            blocks.append(
                Table(
                    "Total of each load as applied; moments about the origin",
                    [
                        "Load",
                        f("Fx", "force"),
                        f("Fy", "force"),
                        f("Fz", "force"),
                        f("Mx", "moment"),
                        f("My", "moment"),
                        f("Mz", "moment"),
                    ],
                    rows,
                    [2, 1, 1, 1, 1, 1, 1],
                )
            )
        if r.balance is not None:
            blocks.append(Heading(f"Balance check{of}"))
            blocks += self.balance(r.balance)
        elif not outputs(self.spec).reactions:
            # The output requests left the reactions out (M21.9, ADR-312).
            blocks.append(
                Paragraph(
                    "The setup's output requests left the reactions out, so this run has no "
                    "reactions or balance check."
                )
            )
        else:
            blocks.append(Paragraph("This run was solved before balance checks were recorded."))
        return blocks

    def balance(self, b: BalanceCheck) -> list[Block]:
        def v(values: list[float], kind: str) -> str:
            scale = b.force_scale if kind == "force" else b.moment_scale
            return self.units.vector_text([_denoised(x, scale) for x in values], kind)

        rows = [
            ["Applied force", v(b.applied_force, "force")],
            ["Reaction force", v(b.reaction_force, "force")],
            ["Applied moment about the origin", v(b.applied_moment, "moment")],
            ["Reaction moment about the origin", v(b.reaction_moment, "moment")],
            ["Force out of balance, over the loads' size", _percent(b.force_ratio)],
            ["Moment out of balance, over its scale", _percent(b.moment_ratio)],
        ]
        return [
            Table("Applied loads against reactions", ["Item", "Value"], rows, [3, 2]),
            Paragraph(
                "The force out of balance is the size of the sum of applied loads and reactions "
                "over the larger of the loads' gross size and the reactions' total size; the "
                "moment is measured likewise. Force and moment components smaller than one "
                "millionth of these scales print as 0 in this section."
            ),
        ]

    def extremes(self) -> list[Block]:
        if self.spec.analysis == "modal":
            return self.set_extremes(self.result, None)
        # A run of load cases has each load case's and combination's (SPEC 12.2 section 15).
        blocks: list[Block] = []
        said: set[str] = set()
        for label, result in self.result_sets():
            if label is not None:
                blocks.append(Heading(label))
            for block in self.set_extremes(result, label):
                # What a paragraph explains is said once, under the first load case.
                if isinstance(block, Paragraph):
                    if block.text in said:
                        continue
                    said.add(block.text)
                blocks.append(block)
        return blocks

    def set_extremes(self, r: SolveResult, label: str | None) -> list[Block]:
        """The smallest and largest values of one result: the run's, or one load case's or
        combination's (M21.4)."""
        if self.spec.analysis == "modal":
            frequencies = r.frequencies or []
            rigid = rigid_body_modes(r)
            return [
                Table(
                    "Natural frequencies",
                    ["Mode", self.head("Frequency", "frequency")],
                    [
                        [
                            f"{i + 1}, rigid body" if i < rigid else str(i + 1),
                            self.number(hz, "frequency"),
                        ]
                        for i, hz in enumerate(frequencies)
                    ],
                ),
                *(
                    [Paragraph(FREQUENCY_RANGE_NOT_COVERED)]
                    if r.frequency_range_covered is False
                    else []
                ),
                Paragraph(
                    "Bodies that no support holds have rigid-body modes at or near zero frequency."
                    if r.rigid_modes is None
                    else rigid_modes_words(r.rigid_modes.expected, r.rigid_modes.found)
                ),
            ]
        rows: list[list[str]] = []
        round_off = False

        def cell(value: float, kind: str) -> str:
            # The one ratio here is the safety factor.
            return self.factor(value) if kind == "ratio" else self.si(value, kind)

        def add(label: str, kind: str, low: NodeValue | None, high: NodeValue | None) -> None:
            rows.append(
                [
                    label,
                    "" if low is None else cell(low.value, kind),
                    "" if low is None else self.where(low),
                    "" if high is None else cell(high.value, kind),
                    "" if high is None else self.where(high),
                ]
            )

        if r.displacement is not None:
            add("Displacement magnitude", "length", None, r.displacement.max)
        if r.von_mises is not None:
            low, high = r.von_mises.min, r.von_mises.max
            round_off = low.value != 0 and _denoised(low.value, high.value) == 0
            if round_off:
                low = low.model_copy(update={"value": 0.0})
            add("Von Mises stress", "pressure", low, high)
        if r.tresca is not None:
            add("Tresca stress (stress intensity)", "pressure", None, r.tresca.max)
        if r.equivalent_strain is not None:
            add("Equivalent strain (von Mises, ν′ = 0.5)", "strain", None, r.equivalent_strain.max)
        if r.temperature is not None:
            add("Temperature", "temperature", r.temperature.min, r.temperature.max)
        if r.heat_flux is not None:
            add("Heat flux magnitude", "heatFlux", None, r.heat_flux.max)
        if r.safety_factor is not None:
            add("Safety factor against yield", "ratio", r.safety_factor.min, None)
        blocks: list[Block] = [
            Table(
                "Smallest and largest values at the nodes"
                + ("" if label is None else f", {label}"),
                ["Quantity", "Minimum", "Where", "Maximum", "Where"],
                rows,
                [2, 1.3, 2.2, 1.3, 2.2],
            ),
            Paragraph(
                f"Nodes are numbered from 1 in the run's mesh of {_count(self.result.nodes)} "
                "nodes. Stresses are CalculiX's values extrapolated to the nodes and averaged "
                "there."
            ),
            *(
                [
                    Paragraph(
                        "A smallest von Mises stress under one millionth of the largest is "
                        "round-off and is shown as 0."
                    )
                ]
                if round_off
                else []
            ),
        ]
        if r.equivalent_strain is not None:
            blocks.append(
                Paragraph(
                    "The Tresca stress is the largest principal stress less the smallest. The "
                    "equivalent strain is the square root of two thirds of e':e', e' the "
                    "deviatoric part of the total strain; for a linear elastic material it is the "
                    "von Mises stress over three times the shear modulus."
                )
            )
        if r.safety_factor is not None:
            blocks.append(
                Paragraph(
                    "The safety factor is each material's yield strength over the von Mises stress "
                    "at each node. It is a number computed from the model, not an assessment of "
                    "the part."
                    + (
                        ""
                        if r.safety_factor.min.value < CAP
                        else f" Factors above {format_number(CAP)} are not told apart."
                    )
                )
            )
        return blocks + self.integration_points(r)

    def integration_points(self, r: SolveResult) -> list[Block]:
        """The largest stresses where CalculiX computes them, beside the nodal ones, the warning
        on their difference, and the error estimate (SPEC 11.1, 2.2.1; M21.7, ADR-303), of one
        result (M21.4). Nothing for a run solved before M21.7."""
        points = r.integration_points
        blocks: list[Block] = []
        if points is not None:

            def row(label: str, value: PointValue) -> list[str]:
                body = self.body_labels.get(value.body, f"Body {value.body}")
                return [
                    label,
                    self.si(value.value, "pressure"),
                    f"element {value.element + 1}, point {value.point}",
                    body,
                    self.place(value.position),
                ]

            difference = points.difference
            side = "above" if difference > 0 else "below"
            share = format_number(abs(difference) * 100)
            spread = points.spread
            nodal = ""
            if r.von_mises is not None:
                largest = self.si(r.von_mises.max.value, "pressure")
                nodal = (
                    f"The largest nodal von Mises stress, {largest}, is {share} % {side} the "
                    "largest at the integration points. "
                )
                if spread is not None:
                    nodal += (
                        "Each element's own stress at the nodes round it, extrapolated from its "
                        f"points, is within {format_number(spread * 100)} % of the averaged one "
                        "there. "
                    )
            blocks += [
                Table(
                    "Largest stresses at the integration points",
                    ["Quantity", "Value", "Element and point", "Body", "Element's centre"],
                    [
                        row("Von Mises stress, largest", points.von_mises),
                        row("Tresca stress, largest", points.tresca),
                        row("Maximum principal stress σ1, largest", points.principal1),
                        row("Minimum principal stress σ3, smallest", points.principal3),
                    ],
                    [2.2, 1.2, 1.6, 1.4, 2.2],
                ),
                Paragraph(
                    f"CalculiX computes stresses at the {_count(points.points)} integration points "
                    "of the elements. The values at the nodes are extrapolated from them and "
                    "averaged over the elements of each node (nodal-averaged), and are less "
                    f"accurate. {nodal}Elements and integration points are numbered as in the "
                    "solver's input, from 1."
                ),
            ]
            limit = format_number(POINT_DIFFERENCE_LIMIT * 100)
            refine = (
                "Refine the mesh where the stress peaks and run again: a peak that holds is "
                "converged, one that keeps rising is a singularity (a sharp corner, or a load or "
                "support on an edge or a point), not a stress to rely on."
            )
            if points.warned and spread is None:
                # Solved before M21.15, or a hexahedron at the peak is the only element
                # through a wall the stress changes across (results.spread.spans_a_wall): the
                # 10 % line alone, and its words.
                blocks.append(
                    Paragraph(
                        f"Warning: the two differ by more than {limit} %. The nodal value is "
                        "extrapolated from points inside the elements, so the two differ where the "
                        "stress changes steeply: at a concentration, but also where it changes "
                        "evenly through a few elements, as in bending through a thin wall, where "
                        "the nodal value is the better one. Refine the mesh where the stress peaks "
                        "(for a swept body, more elements through the thickness) and run again: a "
                        "peak that holds is converged, one that keeps rising is a singularity (a "
                        "sharp corner, or a load or support on an edge or a point), not a stress "
                        "to rely on."
                    )
                )
            elif points.warned and spread is not None:
                blocks.append(
                    Paragraph(
                        f"Warning: the two differ by more than {limit} %, and the elements round "
                        f"the peak disagree there by up to {format_number(spread * 100)} %, more "
                        f"than {format_number(SPREAD_LIMIT * 100)} %. Where the elements follow "
                        "the stress, as in bending through a few elements, they agree and the "
                        "difference is only how deep inside them the points lie. Here they do not, "
                        "so the mesh is too coarse for the stress where it peaks, the stress there "
                        "is singular, or two materials meet there and the stress jumps between "
                        f"them. {refine}"
                    )
                )
            elif (
                spread is not None
                and abs(difference) > POINT_DIFFERENCE_LIMIT
                and spread <= SPREAD_LIMIT
            ):
                blocks.append(
                    Paragraph(
                        f"The two differ by more than {limit} %, but the elements round the peak "
                        "agree there: the difference comes from how deep inside the elements the "
                        "points lie, as in bending through a few elements, and the nodal value is "
                        "the better of the two. Elements that agree do not show that the mesh is "
                        "fine enough for the peak: where it matters, refine the mesh there and "
                        "check that the peak holds."
                    )
                )
        if r.stress_error is not None:
            blocks.append(
                Paragraph(
                    "The error estimate is CalculiX's (ERR): an estimated error of the stress at "
                    "a node, which CalculiX derives by an empirical relationship of each element "
                    "type from how much the principal stress largest in size changes between the "
                    "integration points of the elements at the node. It is "
                    f"{self.si(r.stress_error.at_peak, 'fraction')} at the node of the largest "
                    "von Mises stress. CalculiX's manual says it is not an error estimator in a "
                    "strict sense: it is also large where the stress changes evenly across an "
                    "element, as in bending, which the element follows exactly, and wherever the "
                    "stress is small or changes sign, near a neutral axis, whatever the mesh "
                    f"(its largest in the model is {self.si(r.stress_error.max.value, 'fraction')}"
                    "). An element with one integration point (a 4-node tetrahedron) always "
                    "shows 0."
                )
            )
        return blocks

    def linearisation(self) -> list[Block]:
        """SPEC 12.2 section 17's linearisation tables (M21.1, ADR-286): each classification line
        of the simulation as the browser linearised it on the run when the report was asked for,
        in the line's own frame, with the categories the user tagged and the ratios to the limits
        they entered. Numbers only: a ratio is printed, never what it means."""
        params = self.params
        if params.lines is None and params.unsent_lines:
            names = ", ".join(f"“{name}”" for name in params.unsent_lines)
            return [
                Paragraph(
                    f"The simulation has classification lines ({names}), but this report was asked "
                    "for without their tables. They are worked out in the browser: open the run's "
                    "results in a project of your own (for an example, Copy to my projects first) "
                    "and make the report from the Report tab to print them."
                )
            ]
        if not params.lines:
            return []
        blocks: list[Block] = [
            Paragraph(
                "Each classification line runs straight through a wall from x = 0 (its start, the "
                "inner surface) to x = t (its end). Its stress is interpolated along it from the "
                "run's nodal-averaged stress at evenly spaced points, and split into membrane "
                "(the mean through the wall), bending (the linear part with zero at the middle, of "
                "the same moment) and peak (what is left), as σm = Σ σi dxi / t and "
                "σb = 6 Σ σi (xi − t/2) dxi / t², with half weights at the ends. Components are in "
                "the line's frame: x through the wall, y hoop, z meridional. Equivalent stresses "
                "are worked out from each row's tensor."
            )
        ]
        first = (self.result.result_sets or [None])[0]
        if first is not None and any(line.sets for line in params.lines):
            # A run of load cases (M22.19, ADR-399): each line is read on every one of them.
            blocks.append(
                Paragraph(
                    "Each line is read on every load case and combination of the run. A table "
                    "lists them side by side; the table of components, the ratios, the notes and "
                    "the graph are of the one with the line's largest membrane plus bending "
                    "stress, which their captions name."
                )
            )
        elif first is not None:
            # Sent by a page from before M22.19, which read the first set alone.
            blocks.append(
                Paragraph(f'The lines are read on the run\'s first load case, "{first.name}".')
            )
        if ("line", LINE_LOCATIONS) in self.figures:
            blocks += self.figure("line", LINE_LOCATIONS)
        for line in params.lines:
            blocks += self.line_blocks(line)
        return blocks

    def line_blocks(self, line: ReportLine) -> list[Block]:
        method = LINE_METHODS[line.method]
        blocks: list[Block] = [Heading(line.name)]
        frame = (
            "automatic" if line.system is None else f"hoop round coordinate system “{line.system}”"
        )
        facts = [
            ["Method", method],
            [
                "Start (x = 0)",
                NOT_ENTERED if line.start is None else self.place(line.start),
            ],
            [
                "End (x = t)",
                NOT_ENTERED if line.end is None else self.place(line.end),
            ],
            ["Points along the line", str(line.samples)],
            ["Frame", frame],
        ]
        if line.thickness is not None:
            facts.insert(3, ["Thickness t", self.si(line.thickness, "length")])
        if line.axes is not None:
            for name, axis in zip(
                ("x, through the wall", "y, hoop", "z, meridional"), line.axes, strict=True
            ):
                facts.append(
                    [
                        f"Axis {name}",
                        "(" + ", ".join(format_number(round(c, 6) + 0.0) for c in axis) + ")",
                    ]
                )
        tags = [t for t in (line.membrane, line.bending, line.peak) if t is not None]
        facts.append(["Categories", ", ".join(tags) if tags else "Not tagged"])
        symbol = "S" if line.method == "asme" else "f"
        facts.append(
            [
                f"Allowable stress {symbol}",
                NOT_ENTERED if line.allowable is None else self.si(line.allowable, "pressure"),
            ]
        )
        if line.method == "asme":
            facts.append(
                [
                    "Yield strength Sy",
                    NOT_ENTERED
                    if line.yield_strength is None
                    else self.si(line.yield_strength, "pressure"),
                ]
            )
        blocks.append(Table(f"Classification line “{line.name}”", ["Item", "Value"], facts, [1, 2]))
        if line.problem is not None or line.rows is None:
            blocks.append(Paragraph(line.problem or "This line was not read on the run.", "note"))
            return blocks
        blocks += self.line_sets(line)
        # Which load case or combination the tables from here on are of (M22.19, ADR-399).
        name = None if line.set is None else self.set_names().get(line.set)
        of = "" if name is None else f", {name}"
        columns = ["", *[self.head(label, "pressure") for label in LINE_COLUMNS]]
        rows = [
            [LINE_ROWS[r.row], *[self.number(v, "pressure") for v in r.values]] for r in line.rows
        ]
        blocks.append(
            Table(
                f"Linearised stress along “{line.name}”, {method}{of}",
                columns,
                rows,
                [2.4, *[1] * 8],
            )
        )
        if line.ratios:
            equivalent = LINE_EQUIVALENTS[line.method]
            blocks.append(
                Table(
                    f"Ratios to the reference limits entered for “{line.name}”{of}",
                    [
                        "Category",
                        self.head(f"Stress, {equivalent}", "pressure"),
                        "Limit",
                        self.head("Limit", "pressure"),
                        "Ratio",
                    ],
                    [
                        [
                            r.category,
                            self.number(r.value, "pressure"),
                            r.limit,
                            self.number(r.limit_value, "pressure"),
                            f"{r.ratio:.2f}",
                        ]
                        for r in line.ratios
                    ],
                    [1.6, 1.2, 1.8, 1.2, 0.8],
                )
            )
            # SPEC 11.4: the ratios carry the footnote, so it stands under every ratio table.
            blocks.append(Paragraph(RATIO_FOOTNOTE, "note"))
        blocks += [Paragraph(w, "note") for w in line.warnings or []]
        blocks += self.figure("line", line.id) if ("line", line.id) in self.figures else []
        return blocks

    def set_names(self) -> dict[int, str]:
        """The run's load cases and combinations as `result_sets` names them, by their numbers."""
        sets = self.result.result_sets or []
        return {s.set: name or "" for s, (name, _) in zip(sets, self.result_sets(), strict=False)}

    def line_sets(self, line: ReportLine) -> list[Block]:
        """A line's membrane and membrane plus bending stress on each load case and combination of
        the run, with the ratios to the limits entered (M22.19, ADR-399)."""
        if not line.sets:
            return []
        names = self.set_names()
        equivalent = LINE_EQUIVALENTS[line.method]
        # A ratio's column is its category's and limit's: the same in every set that was read, as
        # both are the line's own.
        limits = list(
            dict.fromkeys((r.category, r.limit) for s in line.sets for r in s.ratios or [])
        )
        rows, notes = [], []
        for s in line.sets:
            name = names.get(s.set) or f"Result set {s.set}"
            if (
                s.membrane is None
                or s.membrane_bending_start is None
                or s.membrane_bending_end is None
            ):
                rows.append([name, *[NOT_GIVEN] * (3 + len(limits))])
                notes.append(f"{name}: {s.problem or 'this line was not read on it.'}")
                continue
            ratios = {(r.category, r.limit): f"{r.ratio:.2f}" for r in s.ratios or []}
            rows.append(
                [
                    name,
                    self.number(s.membrane, "pressure"),
                    self.number(s.membrane_bending_start, "pressure"),
                    self.number(s.membrane_bending_end, "pressure"),
                    *[ratios.get(limit, NOT_GIVEN) for limit in limits],
                ]
            )
        blocks: list[Block] = [
            Table(
                f"“{line.name}” on each load case and combination, {equivalent} stress",
                [
                    "Load case or combination",
                    self.head("Membrane", "pressure"),
                    self.head("Membrane + bending, start", "pressure"),
                    self.head("Membrane + bending, end", "pressure"),
                    *[f"Ratio, {category} to {limit}" for category, limit in limits],
                ],
                rows,
                [2, 1, 1.2, 1.2, *[1.2] * len(limits)],
            )
        ]
        blocks += [Paragraph(note, "note") for note in notes]
        return blocks

    def hourglass(self) -> list[str]:
        """The Warning the deck writes for each line load on edges of a body of 20-node
        hexahedra with reduced integration (M21.3, ADR-296; `deck/elements.py`), and each force on
        its edges or vertices (M21.9, ADR-312), found from the run's setup, its mesh's bodies and
        the topology: the edges' faces' bodies, a vertex's being those of the edges ending at
        it."""
        if self.topology is None or self.params.mesh_quality is None:
            return []
        if _value(self.spec.mesh.integration) == "full":
            return []
        quality = MeshQuality.model_validate(self.params.mesh_quality)
        hexahedral = {b.tag for b in quality.bodies or [] if _value(b.element) == "C3D20"}
        edge_faces = {edge.tag: edge.faces or [] for edge in self.topology.edges or []}
        out = []
        for load in self.spec.loads:
            if isinstance(load, LineLoad):
                kind, where, edges = "Line load", "edges", load.edges
            elif isinstance(load, ForceLoad) and load.points:
                kind, where, edges = "Force", "vertices", self.vertex_edges(load)
            elif isinstance(load, ForceLoad) and load.edges:
                kind, where, edges = "Force", "edges", load.edges
            else:
                continue
            bodies = {
                body
                for edge in edges
                for face in edge_faces.get(edge, [])
                for body in self.face_bodies.get(face, [])
            }
            for body in sorted(bodies & hexahedral):
                out.append(
                    line_load_hourglass(
                        load.name, self.body_labels.get(body, f"body {body}"), kind, where
                    )
                )
        return out

    def vertex_edges(self, load: ForceLoad) -> list[int]:
        """The edges of the topology that end at a vertex of a force on vertices (M21.9): their
        first or last point within 1e-6 of the model's size of it."""
        assert self.topology is not None
        tolerance = 1e-6 * (self.topology.size or 1.0)
        points = []
        for p in load.points or []:
            if p.x is None or p.y is None or p.z is None:
                continue
            points.append(tuple(to_si(c.value, c.unit, "length") for c in (p.x, p.y, p.z)))
        out = []
        for edge in self.topology.edges or []:
            ends = [edge.points[:3], edge.points[-3:]] if edge.points else []
            if any(math.dist(end, point) <= tolerance for end in ends for point in points):
                out.append(edge.tag)
        return out

    def warnings(self) -> list[Block]:
        # The Warnings before the run that its user acknowledged when it started, in the words
        # the run recorded (SPEC 1.4, 10.5; M21.8, ADR-310), then the deck's own that are not
        # among them.
        acknowledged = list(self.run.acknowledged_warnings or [])
        ours = [w for w in self.hourglass() if w not in acknowledged]
        blocks: list[Block] = []
        if acknowledged:
            blocks += [
                Paragraph(
                    "The run's user acknowledged these Warnings before it started "
                    f"({len(acknowledged)}):"
                ),
                *[Paragraph(line, "note") for line in acknowledged],
            ]
        if ours:
            blocks += [
                Paragraph(f"ClearFEA warns of this run's setup ({len(ours)}):"),
                *[Paragraph(line, "note") for line in ours],
            ]
        if self.log is None:
            return [
                *blocks,
                Paragraph("The run's solver log is not available, so its warnings are not listed."),
            ]
        found = solver_warnings(self.log)
        if not found:
            return [*blocks, Paragraph("CalculiX printed no warnings for this run.")]
        return [
            *blocks,
            Paragraph(f"CalculiX printed these warnings while it solved the run ({len(found)}):"),
            *[Paragraph(line, "note") for line in found],
        ]

    def build(self) -> list[Section]:
        from .sections import BUILDERS, LEFT_OUT_WHEN_EMPTY

        params = self.params
        opening = [s for s in params.statements if s.id == OPENING_STATEMENT]
        closing = [s for s in params.statements if s.id != OPENING_STATEMENT]
        sections: list[Section] = []
        # A report that prints its key results opens on them, and the opening statement follows
        # them, word for word (M25.9, ADR-356); any other opens on the statement, as before.
        after_first = bool(params.sections) and params.sections[0] == "keyResults"
        about = (
            [Section(opening[0].title, [Paragraph(opening[0].text, "note")], statement=True)]
            if opening
            else []
        )
        if not after_first:
            sections += about
        builders = {
            "keyResults": self.key_results,
            "model": self.model,
            "project": self.project,
            "geometry": self.geometry,
            "materials": self.materials,
            "mesh": self.mesh,
            "loadsSupports": self.loads_supports,
            "solver": self.solver,
            "results": self.results,
            "reactions": self.reactions,
            "extremes": self.extremes,
            "linearisation": self.linearisation,
            "warnings": self.warnings,
            # SPEC 12.2's sections 2 to 5, 10, 12, 19 and 20 (M21.12, ADR-305).
            **{name: (lambda build=build: build(self)) for name, build in BUILDERS.items()},
        }
        # Printed in the order the options list them (M21.12, ADR-305).
        for name in params.sections:
            if name == "linearisation" and not params.lines and not params.unsent_lines:
                # A simulation without classification lines has no section 17 tables to print,
                # so the section is left out rather than printed empty (ADR-286).
                continue
            title = SECTION_TITLES[name]
            if name == "reactions" and self.spec.analysis == "steady_thermal":
                title = "Heat balance check"
            blocks = builders[name]()
            if not blocks and (name in LEFT_OUT_WHEN_EMPTY or name == "keyResults"):
                # Scope, codes and conclusion are the author's alone: none written, none printed.
                continue
            sections.append(Section(title, blocks))
            if after_first and name == "keyResults":
                sections += about
        if after_first and not any(s.title == SECTION_TITLES["keyResults"] for s in sections):
            # The run has no key result to print (its section was left out as empty).
            sections = about + sections
        if params.notes:
            sections.append(Section("Notes on accuracy", _texts(params.notes)))
        if closing:
            sections.append(Section("Software and verification", _texts(closing)))
        return sections


#: The footnote every table of ratios carries (SPEC 11.4), as the Linearize panel words it.
RATIO_FOOTNOTE = (
    "Reference limits entered by the user; classification is the engineer's responsibility."
)

#: The item of the figure of all the classification lines on the model (M22.19, ADR-399);
#: LINE_LOCATIONS of packages/spec/src/reportOptions.ts.
LINE_LOCATIONS = "auto-locations"

#: The linearisation methods (SPEC 11.4), as the report names them.
LINE_METHODS = {"asme": "ASME VIII-2 Annex 5-A", "en": "EN 13445-3 Annex C"}

#: The equivalent stress each method's limits read (ADR-286).
LINE_EQUIVALENTS = {"asme": "von Mises", "en": "Tresca"}

#: A line's table's columns, in the line's frame, then the equivalent stresses of each row.
LINE_COLUMNS = ["σx", "σy", "σz", "τxy", "τyz", "τzx", "von Mises", "Tresca"]

#: A line's table's rows, as the report names them.
LINE_ROWS = {
    "membrane": "Membrane",
    "bendingStart": "Bending, start",
    "bendingEnd": "Bending, end",
    "membraneBendingStart": "Membrane + bending, start",
    "membraneBendingEnd": "Membrane + bending, end",
    "peakStart": "Peak, start",
    "peakEnd": "Peak, end",
    "totalStart": "Total, start",
    "totalMiddle": "Total, middle",
    "totalEnd": "Total, end",
}

# Automatic repair's operators (SPEC 4.11, M20.9b), as the report names them.
REPAIR_OPERATORS = {
    "collapse": "Collapse a short boundary edge",
    "snap": "Snap a node onto the opposite edge",
    "peel": "Peel a flat element off a face",
    "patch_remesh": "Re-mesh the patch, surface held",
    "finer_remesh": "Re-mesh with a finer local size",
}


# A modal run whose frequency range may hold more natural frequencies than it found (SPEC 2.2.2;
# M21.9, ADR-312; SolveResult.frequencyRangeCovered false): the solver finds the lowest modes asked
# for and keeps those inside the range. The Run panel shows the same words
# (packages/spec/src/runWarnings.ts, ``FREQUENCY_RANGE_NOT_COVERED``).
FREQUENCY_RANGE_NOT_COVERED = (
    "The frequency range may hold more natural frequencies than these: the solver finds the "
    "lowest modes asked for and keeps those inside the range, and the highest it found lies "
    "below the range's upper bound. Ask for more modes to find them all."
)


def combination_words(terms: list, cases: dict[str, str]) -> str:
    """A combination's terms in words, with its load cases' names: "1.35 × Dead + 1.5 × Live",
    as the browser words them (packages/spec's loadCases.ts, ``combinationWords``)."""
    out = ""
    for k, term in enumerate(terms):
        name = cases.get(term.load_case, term.load_case)
        size = format_number(abs(term.factor))
        sign = ("−" if k == 0 else " − ") if term.factor < 0 else ("" if k == 0 else " + ")
        out += f"{sign}{size} × {name}"
    return out or "No load case"


def rigid_body_modes(result: SolveResult) -> int:
    """How many of a modal run's modes are rigid-body modes, which come first (M22.33, ADR-417):
    those the run found at or near zero (M21.8, ADR-310); 0 where it could not say. The browser's
    figures and results follow the same rule (packages/spec/src/runWarnings.ts,
    ``rigidBodyModes``)."""
    found = None if result.rigid_modes is None else result.rigid_modes.found
    return found if found is not None and found < len(result.frequencies or []) else 0


def rigid_modes_words(expected: int, found: int | None) -> str:
    """What a modal run's rigid-body modes say (SPEC 2.2.2, 11.1; M21.8, ADR-310): the count the
    supports leave free against the modes found at or near zero, in the words the Run panel shows
    (packages/spec/src/runWarnings.ts, ``rigidModesWords``). Numbers only."""

    def modes(n: int) -> str:
        return "1 mode" if n == 1 else f"{n} modes"

    free = (
        "the supports leave no motion free"
        if expected == 0
        else f"the supports leave {expected} free"
    )
    if found is None:
        # A run solves at most MOST_MODES modes: where the supports leave that many free, no
        # more can be asked for.
        ask = (
            "Ask for more modes to compare them."
            if expected < MOST_MODES
            else f"A run solves at most {MOST_MODES} modes, so they cannot be compared."
        )
        return (
            f"Rigid-body modes: {free}, and no more modes than that were solved, so no elastic "
            f"mode above them shows where they end. {ask}"
        )
    if found == expected:
        if expected == 0:
            return "Rigid-body modes: none found, and the supports leave no motion free."
        return (
            f"Rigid-body modes: {modes(found)} found at or near zero, the {expected} the "
            "supports leave free."
        )
    if found > expected:
        return (
            f"Rigid-body modes: {modes(found)} found at or near zero (each under a thousandth of "
            f"the next mode's frequency), where {free}. A part of the model moves without "
            f"deforming in {modes(found - expected)} more than the supports explain: look for a "
            "body no support or bond holds, bodies joined only along a line or at a point, or an "
            "elastic support too soft to hold it."
        )
    lowest = (
        "the lowest mode is not under a tenth of mode 2's frequency"
        if expected == 1
        else f"the lowest {expected} are not all under a tenth of mode {expected + 1}'s frequency"
    )
    return (
        f"Rigid-body modes: {modes(found)} found at or near zero, where {free}, but {lowest}. "
        "Compare the lowest mode shapes with the supports and bonds."
    )


def repair_summary(repair: MeshRepairRecord) -> str:
    """What automatic repair came to, in one line of the mesh table (M20.9b), said of the mesh."""
    outcome = _value(repair.outcome)
    before, after = repair.before or 0, repair.after or 0
    targets = f"{before:,} elements at or below the target"
    if outcome == "off":
        return "Off"
    if outcome == "no_tetrahedra":
        return "On; the mesh has no tetrahedra to repair"
    if outcome == "nothing_to_repair":
        return "On; no element at or below the target, so the mesh is the one made without repair"
    if outcome == "repaired":
        return f"{targets}; every one repaired"
    if outcome == "improved":
        return f"{targets}; {before - after:,} repaired, {after:,} left"
    if outcome == "not_kept":
        return (
            f"{targets}; the repair was not kept, since the finished mesh would have been worse, "
            "and the mesh is the one made without repair"
        )
    return f"{targets}; no repair step was kept"


# The kinds of a prep recipe's steps (prep-recipe.schema.json), by the ribbon's names (SPEC 13.3).
PREP_STEP_NAMES = {
    "heal": "Heal",
    "split": "Split by plane",
    "imprint": "Imprint",
    "share_topology": "Share topology",
    "defeature": "Defeature",
    "merge_faces": "Merge faces",
    "collapse_edges": "Collapse edges",
    "suppress_body": "Suppress body",
    "face_split": "Split faces",
    "scale": "Scale",
    "leave_loose_faces": "Leave loose faces out",
    "fix_interferences": "Fix interferences",
}


def _step_name(kind: object) -> str:
    text = _value(kind)
    return PREP_STEP_NAMES.get(text, text)


def _preparation_name(preparation: ReportPreparation) -> str:
    """A preparation as the workbench names it: its own name, else its number and last step."""
    own = (preparation.name or "").strip()
    if own:
        return own
    last = _step_name(preparation.steps[-1]) if preparation.steps else "As imported"
    return f"Preparation {preparation.number} · {last}"


def _preparation_notes(preparation: ReportPreparation) -> str:
    """The mesh section's preparation notes (SPEC 12.2): what the meshed model was made from."""
    name = _preparation_name(preparation)
    if not preparation.steps:
        return (
            f"The mesh is made from {name}: the model as the import read it, with no step applied."
        )
    steps = ", ".join(f"{i}. {_step_name(k)}" for i, k in enumerate(preparation.steps, start=1))
    return (
        f"The mesh is made from {name}, preparation {preparation.number} of its geometry: the "
        f"model as imported with these steps applied in order: {steps}."
    )


#: The quality metrics of a mesh as the report names them (M20.9a); the volume is left out.
# What being outside a quality limit means for a run (SPEC 4.3), in place of the levels' names.
# An element outside a warning limit stops nothing; a run asks its user to acknowledge the warned
# elements only when they are more than a small share of the mesh (M20.35, ADR-265), and the
# report's row "Mesh quality limits" says when a run did.
GATE_LEVELS = {"fail": "Blocks a run", "warn": "Warning only"}

#: What stands under the mesh quality limits wherever a report prints them.
GATE_NOTE = "The limits describe the mesh, not the design."

METRIC_NAMES = {
    "jacobian": "Jacobian ratio",
    "scaled_jacobian": "Scaled Jacobian",
    "element_quality": "Element quality",
    "sicn": "SICN",
    "gamma": "Shape (gamma)",
    "aspect": "Aspect ratio",
    "skewness": "Skewness",
    "min_angle": "Smallest angle (°)",
    "max_angle": "Largest angle (°)",
    "shape_factor": "Tet shape factor",
}


def _sweep_words(sweep: MeshBodySweep) -> str:
    """A swept body's method in words (M20.8b, ADR-289): the kind of sweep, its layers and its
    end faces, and where its section has fewer elements across its narrowest walls than asked,
    how many. A sweep recorded before M20.8b has no kind and was one-to-one; a full turn has no
    end faces."""
    words = _sweep_kind_words(sweep)
    if sweep.across is not None:
        words += (
            f"; about {sweep.across.got} across its narrowest walls where "
            f"{sweep.across.asked} were asked"
        )
    return words


def _sweep_kind_words(sweep: MeshBodySweep) -> str:
    kind = _value(sweep.kind) if sweep.kind is not None else "one_to_one"
    ends = f"from {_face_tags(sweep.source_faces)} to {_face_tags(sweep.target_faces)}"
    if kind == "revolve":
        turn = sweep.turn if sweep.turn is not None else 360.0
        if turn >= FULL_TURN or not sweep.source_faces or not sweep.target_faces:
            return f"Revolved sweep, a full turn in {sweep.layers} layers"
        return f"Revolved sweep, {turn:.4g} degrees in {sweep.layers} layers {ends}"
    if kind == "stacked":
        return f"Stacked sweep, {sweep.layers} layers {ends}"
    if kind == "blocks" and sweep.blocks is not None:
        cuts = sweep.blocks.cuts
        return (
            f"Swept in {sweep.blocks.count} blocks ({cuts} plane cut{'' if cuts == 1 else 's'}), "
            f"up to {sweep.layers} layers a block"
        )
    return f"Swept, {sweep.layers} layers {ends}"


#: A revolved sweep through this many degrees or more is a full turn (the engine records 360).
FULL_TURN = 359.999


def _face_tags(tags: list[int]) -> str:
    """Faces by tag, as the mesh summary names a sweep's end faces: "face 3", "faces 3, 4"."""
    return f"face {tags[0]}" if len(tags) == 1 else "faces " + ", ".join(map(str, tags))


def _value(field: object) -> str:
    """An enumeration's text, whether the model kept it as an Enum or a string."""
    return str(getattr(field, "value", field))


#: What the title block shows for a line the author left empty.
NOT_GIVEN = "–"


def build_report(
    params: ReportJobParams,
    topology: Topology | None,
    log: str | None,
    deck: "DeckSummary | None" = None,
    files: "RunFiles | None" = None,
) -> ReportDocument:
    """The report of a succeeded run: its cover and sections, in printing order. `deck` is the
    run's solver input as read (sections.read_deck) and `files` the run's files as the job hashed
    them (M21.12); without them the analysis settings and the appendix say they were not read."""
    from .sections import RunFiles, footer_line

    run = RunView.model_validate(params.run)
    if run.status != "succeeded" or run.result is None:
        raise ValueError("A report is made from a run that has succeeded.")
    t = params.title_block
    in_line = "keyResults" in params.sections
    spec_analysis = ANALYSIS_KINDS[run.spec.analysis]
    lines = [
        # The title block of a report that opens on its key results also names the project and
        # the analysis, which the cover page left to the first section (M25.9).
        *([TitleLine("Project", params.project_name)] if in_line else []),
        *([TitleLine("Analysis", spec_analysis)] if in_line else []),
        TitleLine("Document number", t.document_number),
        TitleLine("Revision", t.revision),
        TitleLine("Date", report_date(params.generated_at)),
        TitleLine("Prepared by", t.prepared_by),
        TitleLine("Checked by", t.checked_by),
        TitleLine("Approved by", t.approved_by),
    ]
    if in_line:
        # The order of the approved drawing: project, author, date and revision first.
        first = ("Project", "Prepared by", "Date", "Revision")
        lines.sort(key=lambda line: first.index(line.label) if line.label in first else len(first))
    title = t.title or params.simulation_name
    header = " · ".join(
        part
        for part in [
            title,
            t.document_number,
            f"Revision {t.revision}" if t.revision else "",
        ]
        if part
    )
    # A title block at the head of the first page always shows who prepared the report and its
    # revision, as a printed form does, with a dash where the author gave none (M25.9 follow-up).
    always = {"Prepared by", "Revision"} if in_line else set()
    cover = [
        line if line.value or line.label not in always else TitleLine(line.label, NOT_GIVEN)
        for line in lines
        if line.value or line.label in always
    ]
    return ReportDocument(
        title=title,
        company=params.company_name,
        logo="logo" if params.logo is not None else None,
        logo_size=None if params.logo is None else (params.logo.width, params.logo.height),
        date=report_date(params.generated_at),
        cover=cover,
        header=header,
        sections=_Builder(params, run, topology, log, deck, files).build(),
        footer=footer_line(run.id, files if files is not None else RunFiles()),
        cover_in_line=in_line,
    )


def _texts(texts: list[ReportJobText]) -> list[Block]:
    blocks: list[Block] = []
    for text in texts:
        blocks += [Heading(text.title), Paragraph(text.text, "note")]
    return blocks


def _body_labels(topology: Topology | None, named: list | None = None) -> dict[int, str]:
    """The setup's name for each body, as bodyLabels in packages/spec/src/simulation.ts: the name
    the user gave it in the setup (M20.10e), else its part name, "Body <tag>" when it has neither,
    and the tag added to a name several bodies share."""
    if topology is None:
        return {}
    given = {b.tag: b.name for b in named or [] if getattr(b, "name", None)}
    names = {b.tag: given.get(b.tag, b.name) for b in topology.bodies}
    uses = Counter(name for name in names.values() if name is not None)
    return {
        tag: f"Body {tag}" if name is None else (f"{name} (body {tag})" if uses[name] > 1 else name)
        for tag, name in names.items()
    }


def _assigned(bodies: list, tag: int) -> str | None:
    for body in bodies:
        if body.tag == tag:
            return body.material
    return None


def _count(value: int | None) -> str:
    return "(not recorded)" if value is None else f"{value:,}"


def _denoised(value: float, scale: float) -> float:
    """0 for a component below NOISE_SHARE of its scale (ADR-079); the value otherwise, and always
    when there is no scale (a run solved before balance checks were recorded)."""
    return 0.0 if abs(value) < NOISE_SHARE * scale else value


def _percent(ratio: float) -> str:
    return f"{format_number(ratio * 100)} %"


def _timestamp(value: str | None) -> str:
    """A stored UTC time as "2026-10-17 03:12 UTC"."""
    if not value:
        return ""
    moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return moment.strftime("%Y-%m-%d %H:%M UTC")


#: What the units table is printed as, per kind.
_KIND_NAMES: dict[str, str] = {
    "length": "Length",
    "force": "Force",
    "moment": "Moment",
    "forcePerLength": "Force per length",
    "pressure": "Pressure and stress",
    "density": "Density",
    "acceleration": "Acceleration",
    "angularVelocity": "Angular velocity",
    "foundationStiffness": "Elastic support stiffness",
    "temperature": "Temperature",
    "temperatureDifference": "Temperature change",
    "thermalExpansion": "Thermal expansion coefficient",
    "thermalConductivity": "Thermal conductivity",
    "heatFlux": "Heat flux",
    "heatTransferCoefficient": "Film coefficient",
    "heatGeneration": "Heat generation",
    "heatFlow": "Heat flow",
    "frequency": "Frequency",
}

_STRUCTURAL = ["length", "force", "moment", "pressure", "density", "acceleration"]
_THERMAL = [
    "temperature",
    "thermalConductivity",
    "heatFlux",
    "heatTransferCoefficient",
    "heatGeneration",
    "heatFlow",
]


def _edges(edges: list[int]) -> str:
    """Edges by tag, as a support on edges and a line load name them: "2 edges (tags 3, 4)"."""
    count = "1 edge" if len(edges) == 1 else f"{len(edges)} edges"
    return f"{count} (tag{'s' if len(edges) != 1 else ''} {', '.join(map(str, edges))})"


def _temperature_source(spec: SimulationSpec) -> str:
    """Where a thermal stress run's static step took its temperatures (M21.14, ADR-293)."""
    field = spec.temperature_field
    if field is None:
        return "Solved by the thermal step from the thermal loads"
    f = field.formula
    return (
        f"Given by the formula T(x, y, z) = {' '.join(f.expression.split())} ({f.unit}; x, y and "
        f"z in {f.length_unit}, global axes), at every node; no thermal step"
    )


def _kinds_used(analysis: str) -> list[str]:
    """The quantity kinds whose units a report of this analysis lists."""
    if analysis == "steady_thermal":
        return ["length", *_THERMAL]
    if analysis == "modal":
        return ["length", "pressure", "density", "frequency"]
    kinds = [*_STRUCTURAL, "temperatureDifference", "thermalExpansion"]
    if analysis == "thermal_stress":
        kinds = [*_STRUCTURAL, "thermalExpansion", *_THERMAL]
    return kinds
