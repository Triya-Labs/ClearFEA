# SPDX-License-Identifier: AGPL-3.0-or-later
"""The check report, the sweep class per body and the small features of an import (M20.2b).

The engine's geometry worker finds all of these on the model it imports (its kernel's validity
and self-intersection check, its small-feature thresholds, its interference and gap checks, its
sweep classifier); this module turns its report into ClearFEA's words and shapes
(`geometry.schema.json`: `CheckReport`, `BodySweep`, `SmallFeature`, `Healing`). The few facts
the engine's report does not hold (the model tolerance, faces that belong to no solid, the
validation properties a STEP file declares) come from `kernel_facts.py`, read in the same child.

SPEC 3.2 gives eight checks with starting thresholds and says the engine's thresholds win where
they differ; the threshold each row used is written in the row. Severities are the
specification's: an invalid shape and an open sheet are errors and block, gaps are information,
everything else is a warning. A body that intersects itself and has no other fault of shape is a
warning a person accepts before a simulation is set up on it, one finding for each place, with
the faces and edges there and a point (M22.38, ADR-423). Open surfaces beside solids that were
all read whole are no body of the file: they are left out at import with a note on the open
sheet's row, which then blocks nothing (M20.38, ADR-268).

Pure: no Gmsh, no engine import. Every length, area and volume is in metres, as the engine's
report is (the import asks the engine for metres, ADR-215).
"""

import math
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from ..spec.geometry_schema import (
    BodySweep,
    CheckItem,
    CheckKind,
    CheckReport,
    CheckRow,
    EntityCounts,
    Healing,
    HealingOptions,
    SmallFeature,
    SweepReason,
)
from .sharp_edges import FOLD_REMEDY, Fold, other_bodies

Row = Mapping[str, Any]

#: Every healing option off: the default of an import (SPEC 3.1).
NO_HEALING = HealingOptions(
    fix_degenerated=False,
    fix_small_edges=False,
    fix_small_faces=False,
    sew_faces=False,
    make_solids=False,
)
#: A STEP file's declared validation property and the value computed from the model differ by
#: more than this fraction: a warning (SPEC 3.2, "Validation-property mismatch").
VALIDATION_LIMIT = 0.005
#: The engine flags a face as a sliver when its area over its perimeter squared is below this
#: (its topology report; kept here only to say so in the row's note).
SLIVER_RATIO = 0.006
#: A gap the reader closed narrower than this share of the model's size is not said on the
#: tolerance row (M20.45, ADR-281): a cone's apex written to the file's own precision, not a
#: boundary that does not close.
GAP_NOTED = 1e-6

SEVERITY: dict[CheckKind, str] = {
    "invalid_shape": "error",
    "open_sheet": "error",
    "small_edges": "warning",
    "small_faces": "warning",
    "tolerance": "warning",
    "interferences": "warning",
    "gaps": "info",
    "validation_properties": "warning",
}
#: The order of SPEC 3.2's table.
ORDER: tuple[CheckKind, ...] = tuple(SEVERITY)


@dataclass(frozen=True)
class ValidationFinding:
    """A validation property the file declares for a part, against the model's own value."""

    #: "volume", "area" or "centroid", or, for the loose surfaces the file declares properties
    #: of apart (M20.49, ADR-290), "area of its loose surfaces" or "centroid of its loose
    #: surfaces".
    quantity: str
    declared: float | tuple[float, float, float]
    computed: float | tuple[float, float, float]
    #: The difference as a fraction: of the declared value, or for a centroid of the part's
    #: bounding-box diagonal.
    difference: float
    #: Tags of the bodies the part is, every placement of it; empty when they cannot be named.
    bodies: tuple[int, ...]
    part: str


@dataclass(frozen=True)
class Unmatched:
    """A validation property the file declares that cannot be matched to what was read (M20.49,
    ADR-290), and why: it is said on the row's note, never as a finding about the model's size."""

    quantity: str
    why: str
    bodies: tuple[int, ...]
    part: str


@dataclass(frozen=True)
class KernelFacts:
    """What the kernel reads from the file that the engine's report does not hold."""

    #: The largest OpenCASCADE tolerance stored in the model (vertices, edges, faces), metres.
    tolerance: float
    #: Faces of the file that belong to no solid: the engine leaves them out of the model.
    loose_faces: int
    #: The validation properties the file declares, compared; None when it declares none.
    validation: tuple[ValidationFinding, ...] | None = None
    #: Properties declared and compared, all of them (a finding is one over the limit).
    validation_compared: int = 0
    #: Properties declared that cannot be matched to what was read, each with why (M20.49).
    validation_unmatched: tuple[Unmatched, ...] = ()
    #: Properties declared of what a model of solids does not hold (curves, points, bounding
    #: boxes, tessellations), which are not compared (M20.49).
    validation_aside: int = 0
    notes: tuple[str, ...] = field(default_factory=tuple)
    #: Whether a recipe's steps changed the model after the file was read (M20.3b): the
    #: properties the file declares then describe the file, not the model.
    changed: bool = False
    #: Whether a prepare job's recipe leaves the file's loose faces out (M20.22, ADR-243): the
    #: open sheet then notes them and blocks on them no more.
    loose_left_out: bool = False
    #: What the faces in no solid are, where there are some (M20.38, ADR-268): ``"sheets"``, open
    #: surfaces beside solids that were all read whole, which every reading of the file leaves
    #: out with a note; ``"open_solid"``, a solid the file declares came out with its shell open,
    #: so they may be that body; ``"closed_shell"``, a shell of them, or all of them sewn
    #: together, closes a volume, so they may be a body the file wrote as surfaces. The last
    #: two, and ``""`` (not known), block as before.
    loose_kind: str = ""
    #: At an import (M20.33, ADR-262): the solids the file declares, and how many of them the
    #: kernel did not read. An import that would leave one out is refused.
    solids_declared: int = 0
    solids_unread: int = 0
    #: At an import (M20.45, ADR-281): the gaps OpenCASCADE's reader closed in the boundaries
    #: of the faces of the solids (`kernel_facts.gaps`): how many, the widest (metres), the
    #: point it closes at (metres) and the widest as a share of the model's size. An import
    #: refuses one wider than `kernel_facts.GAP_LIMIT` and notes the others.
    gaps: int = 0
    gap: float = 0.0
    gap_at: tuple[float, float, float] | None = None
    gap_share: float = 0.0


def options_on(options: HealingOptions) -> bool:
    """Whether any healing option is on."""
    return any(options.model_dump().values())


# ---- sweep classes ---------------------------------------------------------------------------


def sweep_of(entry: Row | None) -> BodySweep:
    """A body's sweep class from the engine's `sweep` entry of the body (its report's tags).

    An entry the engine did not write (a failure before the classifier ran) reads as a body not
    analysed. The faces in the way are listed only when the engine matched them to its report.
    """
    if entry is None:
        return BodySweep(
            class_="none",
            analysed=False,
            summary="not analysed",
            axis=None,
            reason=SweepReason(
                code="error",
                text="The sweep analysis gave no result for this body.",
                faces=[],
            ),
        )
    cls = str(entry["class"])
    analysed = bool(entry.get("analysed", True))
    reason = entry.get("reason")
    axis = entry.get("axis")
    listed = bool(entry.get("entities_listed", True))
    sweep_reason = None
    if cls == "none":
        reason = reason or {}
        faces = sorted(int(f) for f in reason.get("faces") or []) if listed else []
        if not faces and listed and reason.get("face") is not None:
            faces = [int(reason["face"])]
        sweep_reason = SweepReason(
            code=str(reason.get("code") or "error"),
            text=str(reason.get("text") or "The body cannot be swept."),
            faces=faces,
        )
    return BodySweep(
        class_=cls,  # type: ignore[arg-type]  # the engine's five classes are the schema's
        analysed=analysed,
        summary=str(entry.get("summary") or ("not analysed" if not analysed else cls)),
        axis=[float(a) for a in axis]
        if axis is not None and cls not in ("blocks", "none")
        else None,
        reason=sweep_reason,
    )


# ---- small features --------------------------------------------------------------------------


def small_features(report: Row, edges: Collection[int] | None = None) -> list[SmallFeature]:
    """The engine's small-feature list (SPEC 4.5), as it flags them, in its order. ``edges``: the
    tags of the edges the model's topology holds; a short edge it leaves out, one with which the
    STEP reader closed a gap in a face's boundary (M20.45, ADR-281), is not listed, as on the
    check's small-edge row (`check_report`)."""
    return [
        SmallFeature(
            kind=row["kind"],
            tag=int(row["tag"]),
            value=float(row["value"]),
            threshold=float(row["threshold"]),
            hint=str(row["hint"]),
        )
        for row in report.get("small_features") or []
        if edges is None or row["kind"] != "short_edge" or int(row["tag"]) in edges
    ]


# ---- healing ---------------------------------------------------------------------------------


def counts(rows: Mapping[str, Sequence[Any] | int]) -> EntityCounts:
    def n(value: Sequence[Any] | int) -> int:
        return value if isinstance(value, int) else len(value)

    return EntityCounts(bodies=n(rows["bodies"]), faces=n(rows["faces"]), edges=n(rows["edges"]))


def healing_record(options: HealingOptions, report: Row, after: EntityCounts) -> Healing:
    """The options an import took, with the model's counts as the kernel read it (the hand-over
    to Gmsh, before healing; loose faces included) and as imported."""
    handoff = ((report.get("kernel") or {}).get("handoff") or {}).get("counts")
    before = counts(handoff) if handoff else after
    return Healing(options=options, before=before, after=after)


# ---- the check report ------------------------------------------------------------------------


def _item(
    text: str,
    *,
    bodies: Sequence[int] = (),
    faces: Sequence[int] = (),
    edges: Sequence[int] = (),
    value: float | None = None,
    point: Sequence[float] | None = None,
) -> CheckItem:
    return CheckItem(
        bodies=sorted(set(bodies)),
        faces=sorted(set(faces)),
        edges=sorted(set(edges)),
        value=value,
        text=text,
        point=None if point is None else [float(x) for x in point],
    )


def _row(
    check: CheckKind,
    items: list[CheckItem],
    *,
    threshold: float | None = None,
    status: str = "checked",
    value: float | None = None,
    note: str | None = None,
    asks: bool = False,
) -> CheckRow:
    # A row that asks (M22.38) is the warning a person accepts in place of the check's error.
    severity = "warning" if asks else SEVERITY[check]
    return CheckRow(
        check=check,
        severity=severity,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
        threshold=threshold,
        count=len(items),
        blocks=severity == "error" and bool(items),
        asks=True if asks else None,
        value=value,
        note=note,
        items=items,
    )


def _plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


@dataclass(frozen=True)
class Model:
    """The model as imported, for naming what the kernel's check found by its indices.

    The engine hands the kernel's shape to Gmsh with every tag equal to the kernel's index,
    verified (ADR-215); the cleanup after it removes loose entities without renumbering. Healing
    may rebuild entities, so after healing that changed the model's counts the kernel's indices
    are not named as tags.
    """

    bodies: frozenset[int]
    faces: frozenset[int]
    same_tags: bool
    #: The tags of the edges the model's topology holds; None: not known, so no edge is named.
    edges: frozenset[int] | None = None

    def body(self, index: int) -> list[int]:
        return [index] if self.same_tags and index in self.bodies else []

    def face_list(self, indices: Sequence[int]) -> list[int]:
        if not self.same_tags:
            return []
        return [i for i in indices if i in self.faces]

    def edge_list(self, indices: Sequence[int]) -> list[int]:
        if not self.same_tags or self.edges is None:
            return []
        return [i for i in indices if i in self.edges]


def model_of(report: Row, healing: Healing, edges: Collection[int] | None = None) -> Model:
    changed = (
        options_on(healing.options) and healing.before.model_dump() != healing.after.model_dump()
    )
    return Model(
        bodies=frozenset(int(b["tag"]) for b in report["bodies"]),
        faces=frozenset(int(f["tag"]) for f in report["faces"]),
        same_tags=not changed,
        edges=None if edges is None else frozenset(edges),
    )


def _folded(found: Sequence[Fold], bodies: int = 1) -> list[CheckItem]:
    """One item for each pair of faces of a body that lie on each other (M20.51, ADR-295);
    ``bodies``: how many the model has (with others, Suppress body is named)."""
    return [
        _item(
            f"Body {fold.body} folds back on itself: {fold.words()}, a part of the body with no "
            "thickness, which no mesh can fill at any mesh size. "
            + FOLD_REMEDY
            + (" " + other_bodies([fold]) if bodies > 1 else ""),
            bodies=[fold.body],
            faces=list(fold.faces),
            edges=list(fold.edges),
        )
        for fold in found
    ]


#: Said on the invalid-shape row when the folds were not read on every body (M20.51).
FOLDS_NOT_READ = (
    "The reading of folds did not reach every body (its time budget, or an error the import's log "
    "names)."
)


#: How many faces or edges of a place a finding's words name; the finding itself holds them all.
NAMED = 6


def _named(kind: str, tags: Sequence[int]) -> str:
    """ "edge 3", "edges 3 and 7", "edges 1, 2, 3, 4, 5, 6 and 4 more"."""
    said = [str(t) for t in tags[:NAMED]]
    if len(tags) > NAMED:
        said.append(f"{len(tags) - NAMED} more")
    listed = said[0] if len(said) == 1 else f"{', '.join(said[:-1])} and {said[-1]}"
    return f"{kind if len(tags) == 1 else kind + 's'} {listed}"


def _self_intersections(entry: Row, who: str, model: Model) -> list[CheckItem]:
    """One finding for each place at which a body intersects itself (M22.38, ADR-423), with the
    faces and edges that touch or cross there and the point; one for the body where the kernel's
    check named no place, or where healing gave the model other tags and it has no point either.
    """
    body = model.body(int(entry["index"]))
    risk = "Meshing may stop there, or give the body a wrong shape or volume there."
    items = []
    for place in entry.get("self_intersecting_at") or []:
        faces = model.face_list([int(f) for f in place.get("faces") or []])
        edges = model.edge_list([int(e) for e in place.get("edges") or []])
        point = place.get("point")
        names = " and ".join(
            _named(kind, tags) for kind, tags in (("face", faces), ("edge", edges)) if tags
        )
        if not names and point is None:
            continue
        at = f"at {names}, which touch or cross" if names else "at one place: parts of it cross"
        items.append(
            _item(
                f"{who} intersects itself {at} where they should not. {risk}",
                bodies=body,
                faces=faces,
                edges=edges,
                point=point,
            )
        )
    more = int(entry.get("self_intersecting_places") or 0) - len(
        entry.get("self_intersecting_at") or []
    )
    if items and more > 0:
        items.append(
            _item(
                f"{who} intersects itself at {_plural(more, 'more place')}, not listed here.",
                bodies=body,
            )
        )
    if items:
        return items
    faces = model.face_list([int(f) for f in entry.get("self_intersecting_faces") or []])
    where = f" at {_named('face', faces)}" if faces else ""
    unknown = "" if faces else " The check could not say where."
    return [
        _item(
            f"{who} intersects itself{where}.{unknown} Meshing it may stop, or give it a wrong "
            "shape or volume.",
            bodies=body,
            faces=faces,
        )
    ]


def _invalid_shape(
    report: Row, model: Model, folds: Sequence[Fold] = (), folds_read: bool = True
) -> CheckRow:
    check = (report.get("kernel") or {}).get("check")
    if check is None:
        return _row(
            "invalid_shape",
            _folded(folds, len(model.bodies)),
            status="partial",
            note="The kernel's validity check did not run on this import."
            + ("" if folds_read else " " + FOLDS_NOT_READ),
        )
    # What cannot be a solid's shape, and a fold, which no mesh can fill, block; a body that only
    # intersects itself is the person's to accept (ADR-423).
    # What blocks is listed first, since a long list shows its first few items.
    items: list[CheckItem] = []
    asked: list[CheckItem] = []
    folded = _folded(folds, len(model.bodies))
    blocks = bool(folded)
    for entry in check.get("invalid") or []:
        index = int(entry["index"])
        body = model.body(index)
        who = f"Body {body[0]}" if body else f"Body {index} of the file"
        if not entry.get("brepcheck", True):
            problems = entry.get("problems") or {}
            kinds = ", ".join(
                _plural(int(n), kind, "vertices" if kind == "vertex" else None)
                for kind, n in (problems.get("counts") or {}).items()
            )
            items.append(
                _item(
                    f"{who} fails OpenCASCADE's validity check (BRepCheck"
                    + (f": invalid {kinds}" if kinds else "")
                    + "). Meshing it may fail or give a wrong volume; heal it, or repair it in "
                    "your CAD system and upload it again.",
                    bodies=body,
                    faces=model.face_list([int(f) for f in problems.get("faces") or []]),
                )
            )
            blocks = True
        if entry.get("self_intersecting"):
            asked.extend(_self_intersections(entry, who, model))
    items.extend(folded)
    items.extend(asked)
    skipped = int(check.get("self_intersection_skipped") or 0)
    note = None
    if skipped:
        note = (
            f"The self-intersection check did not reach {_plural(skipped, 'body', 'bodies')} of "
            f"{check.get('bodies')} (its time budget, or more faces than it checks); "
            f"{'it is' if skipped == 1 else 'they are'} not known to be free of it."
        )
    if not folds_read:
        note = f"{note} {FOLDS_NOT_READ}" if note else FOLDS_NOT_READ
    return _row(
        "invalid_shape",
        items,
        status="partial" if skipped or not folds_read else "checked",
        note=note,
        asks=bool(items) and not blocks,
    )


def left_out(loose_faces: int, bodies_before: int, faces_before: int, faces_after: int) -> int:
    """Faces of the file in no solid of the model as imported. A file of surfaces only that sewing
    closed into solids used its faces; those sewing did not take are left out, as are the loose
    faces of a file that has solids (``loose_faces``, the kernel's count). ``*_before`` count the
    file as the kernel read it, ``faces_after`` the model as healed."""
    if bodies_before == 0:
        return max(0, faces_before - faces_after)
    return loose_faces


def _left_out(facts: KernelFacts, healing: Healing) -> int:
    return left_out(
        facts.loose_faces, healing.before.bodies, healing.before.faces, healing.after.faces
    )


#: Why faces in no solid are not left out at import (M20.38, ADR-268), by `KernelFacts.loose_kind`.
LOOSE_KEPT = {
    "open_solid": (
        " A solid the file declares came out with its shell open, so these faces may be that "
        "body, and they are not left out without your word."
    ),
    "closed_shell": (
        " Sewn together, they close a volume, so they may be a body the file wrote as surfaces, "
        "and they are not left out without your word."
    ),
}


def left_out_at_import(n: int) -> str:
    """The open sheet's note on the faces every reading of the file leaves out (M20.38)."""
    one = n == 1
    return (
        f"{_plural(n, 'face')} of the file {'belongs' if one else 'belong'} to no solid: open "
        f"{'surface' if one else 'surfaces'} beside the solids, left out of the model at import. "
        f"ClearFEA analyses solids only; if {'it' if one else 'they'} should be part of a solid, "
        f"close {'it' if one else 'them'} into one in your CAD system and upload the file again."
    )


def _open_sheet(report: Row, facts: KernelFacts, healing: Healing, model: Model) -> CheckRow:
    items = []
    note = None
    n = _left_out(facts, healing)
    if n and facts.loose_left_out:
        # The recipe's step leaves them out by the user's choice (ADR-243): they block nothing.
        one = n == 1
        note = (
            f"{_plural(n, 'face')} of the file {'belongs' if one else 'belong'} to no solid and "
            f"{'is' if one else 'are'} left out of the model, as the step Leave loose faces out "
            "chose."
        )
    elif n and healing.before.bodies > 0 and facts.loose_kind == "sheets":
        # Open surfaces beside solids that were all read whole are no body of the file: they are
        # left out at import with a note, as every reading of the file does (ADR-268). Faces that
        # sewing did not take, in a file of surfaces only, are not among them.
        note = left_out_at_import(n)
    elif n:
        # A closed shell is no open sheet: the words name it as what it is (ADR-268).
        closed = facts.loose_kind == "closed_shell"
        items.append(
            _item(
                f"{_plural(n, 'face')} of the file {'belongs' if n == 1 else 'belong'} to no "
                f"solid: {'surfaces' if closed else 'an open sheet'}, left out of the model as "
                "imported."
                + LOOSE_KEPT.get(facts.loose_kind, "")
                + " Leave the loose faces out to carry on with the solids alone, "
                + ("make them a solid" if closed else "close the sheet into a solid")
                + " in your CAD system, or upload the surfaces alone with sewing and making "
                "solids among the healing options.",
            )
        )
    check = (report.get("kernel") or {}).get("check") or {}
    for entry in check.get("invalid") or []:
        shells = (entry.get("problems") or {}).get("shells") or []
        if any("NotClosed" in s for s in shells):
            index = int(entry["index"])
            body = model.body(index)
            who = f"Body {body[0]}" if body else f"Body {index} of the file"
            items.append(
                _item(
                    f"{who} has free edges: its shell is not closed, so it does not enclose a "
                    "volume.",
                    bodies=body,
                )
            )
    return _row("open_sheet", items, note=note)


def _small(report: Row, kinds: tuple[str, ...]) -> list[Row]:
    return [row for row in report.get("small_features") or [] if row["kind"] in kinds]


def _fraction(report: Row) -> float:
    return float((report.get("healing_applied") or {}).get("small_feature_fraction", 0.0))


def _threshold(report: Row) -> float:
    return _fraction(report) * float(report["diagonal"])


def _small_edges(report: Row, edges: Collection[int] | None) -> CheckRow:
    items = [
        _item(
            f"Edge {int(row['tag'])} is shorter than the small-edge length: it forces tiny "
            "elements nearby.",
            edges=[int(row["tag"])],
            value=float(row["value"]),
        )
        for row in _small(report, ("short_edge",))
        if edges is None or int(row["tag"]) in edges
    ]
    return _row(
        "small_edges",
        items,
        threshold=_threshold(report),
        note=f"The engine's threshold: an edge shorter than {_fraction(report) * 100:g} % of the "
        "model's diagonal.",
    )


def _small_faces(report: Row) -> CheckRow:
    items = []
    for row in _small(report, ("small_face", "sliver_face")):
        tag = int(row["tag"])
        if row["kind"] == "small_face":
            text = f"Face {tag} is smaller than the small-face area."
        else:
            text = (
                f"Face {tag} is a sliver: its area over its perimeter squared is "
                f"{float(row['value']):.3g}, below {SLIVER_RATIO:g}."
            )
        items.append(_item(text, faces=[tag], value=float(row["value"])))
    threshold = _threshold(report)
    return _row(
        "small_faces",
        items,
        threshold=threshold * threshold,
        note=(
            "The engine's thresholds: a face of less area than the square of "
            f"{_fraction(report) * 100:g} % of the model's diagonal, or a sliver, whose area over "
            f"its perimeter squared is below {SLIVER_RATIO:g}."
        ),
    )


def _tolerance(facts: KernelFacts) -> CheckRow:
    closed = (
        f" The file's faces did not quite close at {_plural(facts.gaps, 'point')}: the STEP "
        f"reader closed the gaps, the widest {facts.gap_share * 100:.2g} % of the model's size, "
        "and widened the tolerance there to cover them."
        if facts.gaps and facts.gap_share >= GAP_NOTED
        else ""
    )
    return _row(
        "tolerance",
        [],
        value=facts.tolerance,
        note=(
            "The largest tolerance stored in the model. An element smaller than it may not mesh "
            "the face it lies on." + closed
        ),
    )


#: How near two bodies' volume, area, centre and box must be for them to be one body twice. It
#: is the line within which the engine's trace of a body takes one body for another.
SAME_BODY = 1e-5

#: The share of each of two bodies' volumes that the space they share must reach for them to be
#: said to be one body twice: the whole of each, or all but a copy's move of less than the bond
#: tolerance. Two different bodies alike in volume, area, centre and box (a Z section and its
#: mirror image) share less, and are bodies that overlap. `packages/spec/src/runWarnings.ts`
#: holds the same line.
NEARLY_WHOLE = 0.99


def _same_place(a: Row, b: Row, diagonal: float, *, wholly: bool) -> bool:
    """Whether two bodies of the engine's report have the same volume and centre, which is all
    its trace of a body reads; ``wholly``: and the same area and box too, a body twice."""

    def close(x: float, y: float) -> bool:
        return abs(x - y) <= SAME_BODY * max(abs(x), abs(y), 1e-30)

    read = ("volume", "centroid", "area", "bbox") if wholly else ("volume", "centroid")
    if any(row.get(fact) is None for row in (a, b) for fact in read):
        return False  # a report that does not say: no body is taken for another
    reach = SAME_BODY * diagonal
    same = close(float(a["volume"]), float(b["volume"])) and (
        math.dist(a["centroid"], b["centroid"]) <= reach
    )
    if not same or not wholly:
        return same
    return close(float(a["area"]), float(b["area"])) and all(
        abs(float(p) - float(q)) <= reach for p, q in zip(a["bbox"], b["bbox"], strict=True)
    )


def _overlapping(report: Row) -> list[tuple[int, int, bool, Row]]:
    """The pairs of bodies that overlap, lower tag first, each once: whether the two are one body
    twice in the same place, and the engine's row.

    The engine finds an overlap between two bodies of the file and then names each by the body
    of the model with its volume and centre, the first it comes to. Of a body copied onto itself
    it therefore names the first copy twice, "bodies 1 and 1", and an overlap of the second copy
    with a third body it gives to the first (M22.14, ADR-341). A row of one body is read here as
    the bodies that body cannot be told from (the copies of it if it has any), and a row of a
    body that has copies as a row of each copy.
    """
    bodies = {int(b["tag"]): b for b in report["bodies"]}
    diagonal = float(report.get("diagonal") or 0.0)

    def like(tag: int, *, wholly: bool) -> list[int]:
        body = bodies.get(tag)
        if body is None:
            return []
        return [
            other
            for other, row in bodies.items()
            if other != tag and _same_place(body, row, diagonal, wholly=wholly)
        ]

    def copy(pair: tuple[int, int], row: Row) -> bool:
        # One body twice: the space the two share is the whole of each, or nearly.
        shared = float(row.get("volume") or 0.0)
        volumes = [bodies.get(tag, {}).get("volume") for tag in pair]
        return pair[0] != pair[1] and all(
            v is not None and shared >= NEARLY_WHOLE * float(v) > 0.0 for v in volumes
        )

    found: dict[tuple[int, int], tuple[bool, Row]] = {}
    for row in report.get("interfaces") or []:
        if row.get("kind") != "overlap":
            continue
        a, b = int(row["body_a"]), int(row["body_b"])
        copies_a, copies_b = like(a, wholly=True), like(b, wholly=True)
        if a == b:
            group = [a, *(copies_a or like(a, wholly=False))]
            pairs = [(p, q) for p in group for q in group if p < q] or [(a, a)]
        else:
            pairs = [
                (min(p, q), max(p, q)) for p in [a, *copies_a] for q in [b, *copies_b] if p != q
            ]
        for pair in pairs:
            found.setdefault(pair, (copy(pair, row), row))
    return [(a, b, is_copy, row) for (a, b), (is_copy, row) in sorted(found.items())]


def _interferences(report: Row) -> CheckRow:
    items = []
    for a, b, copy, row in _overlapping(report):
        if a == b:
            text = (
                f"Body {a} overlaps another body, which the check could not name: each is "
                "meshed whole and the space they share is counted twice in the mass. Look for a "
                "body that lies inside it or on it, and suppress one of the two or remove the "
                "overlap in your CAD system."
            )
        elif copy:
            text = (
                f"Bodies {a} and {b} are the same body in the same place, as a body copied "
                "onto itself: both are meshed, so the part is twice as heavy and, bonded face "
                "to face, twice as stiff. Suppress one of the two, or delete the copy in your "
                "CAD system."
            )
        else:
            text = (
                f"Bodies {a} and {b} overlap: each is meshed "
                "whole, joined to the other only where their faces touch, and the space they share "
                "is counted twice in the mass. Fix interferences subtracts the smaller from the "
                "larger; or remove the overlap in your CAD system."
            )
        items.append(
            _item(
                text,
                bodies=[a, b],
                faces=[int(f) for f in row.get("face_tags") or []],
                value=float(row.get("volume") or 0.0),
            )
        )
    return _row("interferences", items)


def _gaps(report: Row) -> CheckRow:
    items = [
        _item(
            f"Bodies {int(row['body_a'])} and {int(row['body_b'])} do not touch but are closer "
            "than the gap distance: they are not bonded.",
            bodies=[int(row["body_a"]), int(row["body_b"])],
            value=float(row["distance"]),
        )
        for row in report.get("gaps") or []
    ]
    healing = report.get("healing_applied") or {}
    return _row("gaps", items, threshold=float(healing.get("gap_tolerance", 0.0)))


def _validation(facts: KernelFacts) -> CheckRow:
    if facts.changed and facts.validation is not None:
        return _row(
            "validation_properties",
            [],
            threshold=VALIDATION_LIMIT,
            status="not_applicable",
            note=(
                "The recipe's steps changed the model, so the properties the file declares no "
                "longer describe it; they are compared on the model as imported."
            ),
        )
    if facts.validation is None:
        return _row(
            "validation_properties",
            [],
            threshold=VALIDATION_LIMIT,
            status="not_applicable",
            note=(
                "The file declares no validation properties (volume, area or centroid) to compare."
            ),
        )
    items = []
    for finding in facts.validation:
        against = "what was read" if "loose" in finding.quantity else "the model's"
        items.append(
            _item(
                f"{_who(finding.bodies, finding.part)}: the {finding.quantity} the file declares "
                f"differs from {against} by {finding.difference * 100:.3g} %. The file may have "
                "been read differently from how it was written; check the model's size and shape.",
                bodies=finding.bodies,
                value=finding.difference,
            )
        )
    aside = (
        f" Not compared: {_plural(facts.validation_aside, 'property', 'properties')} of the "
        "file's curves, points, bounding boxes or tessellations, which the model does not hold."
        if facts.validation_aside
        else ""
    )
    unmatched = "".join(
        f" Not compared: the {u.quantity} the file declares for "
        f"{_who(u.bodies, u.part, capital=False)}, since {u.why}."
        for u in dict.fromkeys(facts.validation_unmatched)
    )
    if facts.validation_compared == 0:
        return _row(
            "validation_properties",
            [],
            threshold=VALIDATION_LIMIT,
            status="not_applicable",
            note="The file declares validation properties, but none that can be compared with "
            "the model." + aside + unmatched,
        )
    return _row(
        "validation_properties",
        items,
        threshold=VALIDATION_LIMIT,
        note=_plural(facts.validation_compared, "declared property", "declared properties")
        + " compared."
        + aside
        + unmatched,
    )


def _who(bodies: tuple[int, ...], part: str, capital: bool = True) -> str:
    """The part a validation property is declared for: its bodies, or its name."""
    words = (
        "Body " + ", ".join(str(b) for b in bodies)
        if bodies
        else f"Part {part or 'without a name'}"
    )
    return words if capital else words[0].lower() + words[1:]


def check_report(
    report: Row,
    facts: KernelFacts,
    healing: Healing,
    *,
    own_tags: bool = False,
    edges: Collection[int] | None = None,
    folds: Sequence[Fold] = (),
    folds_read: bool = True,
) -> CheckReport:
    """The eight checks of SPEC 3.2 for the engine's ``report`` of an import.

    ``own_tags``: the report is of a prepared model (M20.3b), which the engine read with every
    index equal to the model's tag, whatever healing did before it was written. ``edges``: the
    tags of the edges the model's topology holds; a short edge it leaves out, one with which the
    STEP reader closed a gap in a face's boundary (M20.45, ADR-281), is not named, nor is one at
    a place where a body intersects itself. ``folds``:
    the faces of a body that lie on each other (`sharp_edges.folds`, M20.51, ADR-295), read on
    the model as loaded, by its own tags, which the invalid-shape row names and blocks on;
    ``folds_read``: whether that reading reached every body.
    """
    model = model_of(report, healing, edges)
    if own_tags:
        model = replace(model, same_tags=True)
    rows = [
        _invalid_shape(report, model, folds, folds_read),
        _open_sheet(report, facts, healing, model),
        _small_edges(report, edges),
        _small_faces(report),
        _tolerance(facts),
        _interferences(report),
        _gaps(report),
        _validation(facts),
    ]
    assert tuple(r.check for r in rows) == ORDER
    return CheckReport(blocked=any(r.blocks for r in rows), checks=rows)
