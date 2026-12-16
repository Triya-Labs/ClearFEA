# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the kernel reads from a STEP file that the engine's report of an import does not hold
(SPEC 3.2; M20.2b): the model tolerance, the faces that belong to no solid, the validation
properties the file declares, compared with the model's own, and the solids the file holds that
the kernel could not read (M20.33, ADR-262).

Run in ClearFEA's own child of an import (`finish.py`), never in the worker's process: it loads
OpenCASCADE through OCP. The file is read with the engine's kernel and by its steps
(`geometry_kernel.shapes`: the same reader, read, transfer of every root, one shape), as the
engine read it, with the reader kept so that its record of the transfer can be read;
OpenCASCADE converts its coordinates to millimetres from the unit it declares, and ``scale``
(the engine's ``scale_applied``) takes them to metres.

Solids not read (M20.33, ADR-262): OpenCASCADE's reader translates each solid a file holds on
its own, and one it cannot translate it leaves out and hands over the others, so a file of two
bodies comes back as one with nothing to show for it. Two things are held against that, at an
import (``whole``):

- the reader's own record of the transfer: a failure recorded on a solid ("Entity was not
  translated") means no shape at all was made of it (`_failed_solids`);
- the count: the solids the file's text declares (`step_entities.declared_solids`) against the
  different solids the kernel handed over, a solid placed several times counted once
  (`_solids_read`). This also finds a solid the reader passed over without a failure: one whose
  shell holds no face it could read, one the file's product structure no longer reaches.

A solid that came out as an open shell is read: its faces are there and the check's open sheet
row holds it, so a shell outside every solid that holds a face counts as a solid read. Such
shells also come from a file's surface models, so only the shells beyond those the file's
surface models declare (`step_entities.declared_sheets`) are counted so: a loose sheet beside
the solids does not stand in for a solid that was not read.

Faces in no solid (M20.38, ADR-268) are told apart on every reading (`loose_kind`): open
surfaces beside solids that were all read whole, which the check notes as left out at import,
from faces that may be a body of the file (a solid whose shell came out open, a shell that
closes a volume), which still block until the user leaves them out (ADR-243).

Validation properties in their own unit (M20.48, ADR-287): OpenCASCADE's reader of a file's
validation properties converts an area or a volume to the model's unit only where it is written
in a DERIVED_UNIT; one written in an AREA_UNIT or a VOLUME_UNIT (as two of the NIST files write
their square and cubic inches) it takes over as written, and such a value compared with the
model's cubic millimetres differed by a factor of 16,387. Each declared area and volume the
reader took over as written, its value equal to a measure of the file's text, is converted from
the unit that measure is written in (`as_written`, `step_units.declared_measures`).

Gaps the reader closed (M20.45, ADR-281): where a face's boundary in the file does not close,
next to a point at which its surface narrows to nothing (a sphere's pole, a spline surface with
a side drawn together), OpenCASCADE's reader closes it with a degenerated edge, an edge of no
length in space whose curve on the face still runs across the gap, and widens its vertex's
tolerance to cover it. At an import (``whole``) each such edge of a face of a solid is measured
by how far its curve on the face reaches from its vertex (`gaps`): an import refuses a gap
wider than `GAP_LIMIT` of the model's size, and notes a smaller one beside the model's
tolerance.
"""

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..geometry import step_units as su
from ..geometry.step_units import POWER, Group, Item, Measure, declared_measures
from ..units import to_si
from . import handover
from .report import VALIDATION_LIMIT, KernelFacts, Unmatched, ValidationFinding

#: The gap, in the kernel's millimetres, across which faces in no solid are sewn to see whether
#: they close a volume together (`loose_kind`): the gap the import's check looks for
#: (`importing.ENGINE_GAP_MM`). A wider gap only keeps more of them blocking, as before M20.38.
SEWING_MM = 0.1

#: The widest gap the reader may have closed in a face's boundary (`gaps`), as a share of the
#: model's size, the diagonal of its box (M20.45, ADR-281): SPEC 3.2's small-edge line, 0.1 %.
#: A wider gap refuses the import: the faces there are not the body's surface the file means.
#: It is also where the mesh job's own box check stops (`mesh_finish.BOX_TOLERANCE`, a test):
#: an octant with a gap past it imports with the limit lifted, and every mesh of it is refused
#: as a hand-over fault. Neither is loosened alone.
GAP_LIMIT = 1e-3
#: How many points along a degenerated edge's curve on its face are measured (`gaps`).
GAP_POINTS = 64

#: Text that a STEP file declaring validation properties holds (ISO 10303 recommended practice:
#: PROPERTY_DEFINITION('geometric validation property', ...)).
VALIDATION_MARK = b"validation property"


def _declares_validation(path: Path) -> bool:
    mark = VALIDATION_MARK
    tail = b""
    with path.open("rb") as handle:
        while chunk := handle.read(1 << 20):
            if mark in (tail + chunk).lower():
                return True
            tail = chunk[-len(mark) :]
    return False


def _tolerance(shape: Any) -> float:
    from OCP.ShapeAnalysis import ShapeAnalysis_ShapeTolerance
    from OCP.TopAbs import TopAbs_SHAPE

    # mode 1: the largest tolerance of the vertices, edges and faces
    return float(ShapeAnalysis_ShapeTolerance().Tolerance(shape, 1, TopAbs_SHAPE))


def _faces_in_no_solid(shape: Any) -> list[Any]:
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    in_solids = K.shape_map()
    for solid in shapes.subshapes(shape, "body"):
        for face in shapes.subshapes(solid, "face"):
            in_solids.Add(face)
    return [face for face in shapes.subshapes(shape, "face") if not in_solids.Contains(face)]


def _loose_faces(shape: Any) -> int:
    return len(_faces_in_no_solid(shape))


@dataclass(frozen=True)
class Gaps:
    """The gaps the reader closed in the boundaries of the faces of the solids (`gaps`), in the
    kernel's millimetres: how many reach farther than the hand-over's round-off, the widest,
    the point it closes at (the edge's vertex) and the model's size."""

    count: int = 0
    widest: float = 0.0
    at: tuple[float, float, float] | None = None
    size: float = 0.0


def _reach(edge: Any, face: Any, vertex: tuple[float, float, float]) -> float:
    """How far a degenerated edge's curve on ``face`` reaches from its ``vertex``: the largest
    distance of `GAP_POINTS` + 1 points of the curve's image on the surface, evenly in its
    parameter."""
    from OCP.BRepAdaptor import BRepAdaptor_Curve2d, BRepAdaptor_Surface

    curve = BRepAdaptor_Curve2d(edge, face)
    surface = BRepAdaptor_Surface(face)
    a, b = curve.FirstParameter(), curve.LastParameter()
    reach = 0.0
    for i in range(GAP_POINTS + 1):
        uv = curve.Value(a + (b - a) * i / GAP_POINTS)
        q = surface.Value(uv.X(), uv.Y())
        reach = max(reach, math.dist(vertex, (q.X(), q.Y(), q.Z())))
    return reach


def gaps(shape: Any) -> Gaps:
    """Every degenerated edge of a face of a solid whose curve on that face reaches from the
    edge's vertex farther than the hand-over's round-off of the model's size (`handover.RTOL`):
    a gap in the face's boundary that OpenCASCADE's reader closed (M20.45, ADR-281), measured by
    `_reach`; the widest gap and its vertex are kept. A model with no degenerated edge, nearly
    every one, is read once and given no more. An edge whose curve OpenCASCADE cannot evaluate
    on its face is taken to reach as far as its vertex's tolerance."""
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE
    from OCP.TopExp import TopExp

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    degenerated = [
        K.as_edge(e)
        for e in shapes.subshapes(shape, "edge")
        if BRep_Tool.Degenerated_s(K.as_edge(e))
    ]
    if not degenerated:
        return Gaps()
    box = shapes.bbox(shape)
    size = math.dist(box[:3], box[3:])
    in_solids = K.shape_map()
    for solid in shapes.subshapes(shape, "body"):
        for face in shapes.subshapes(solid, "face"):
            in_solids.Add(face)
    faces_of = K.ancestor_map()
    TopExp.MapShapesAndAncestors_s(shape, TopAbs_EDGE, TopAbs_FACE, faces_of)
    count, widest, at = 0, 0.0, None
    for edge in degenerated:
        vertices = shapes.subshapes(edge, "vertex")
        if not vertices or not faces_of.Contains(edge):
            continue
        p = BRep_Tool.Pnt_s(K.as_vertex(vertices[0]))
        vertex = (p.X(), p.Y(), p.Z())
        reach = 0.0
        for face in faces_of.FindFromKey(edge):
            if not in_solids.Contains(face):
                continue
            try:
                reach = max(reach, _reach(edge, K.as_face(face), vertex))
            except Exception:  # noqa: BLE001 - an edge OpenCASCADE cannot evaluate on its face
                # is taken to reach as far as its vertex's tolerance, which the reader widened to
                # cover the gap it closed: a gap is never passed because it cannot be measured.
                reach = max(reach, BRep_Tool.Tolerance_s(K.as_vertex(vertices[0])))
        if reach <= handover.RTOL * size:
            continue
        count += 1
        if reach > widest:
            widest, at = reach, vertex
    return Gaps(count=count, widest=widest, at=at, size=size)


def _properties(shape: Any) -> tuple[float, float, tuple[float, float, float], float]:
    """Volume, area, centre of mass and bounding-box diagonal of a shape, in the kernel's unit."""
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    volume = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, volume)
    area = GProp_GProps()
    BRepGProp.SurfaceProperties_s(shape, area)
    centre = volume.CentreOfMass()
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, False)
    lo, hi = box.CornerMin(), box.CornerMax()
    diagonal = math.dist((lo.X(), lo.Y(), lo.Z()), (hi.X(), hi.Y(), hi.Z()))
    return volume.Mass(), area.Mass(), (centre.X(), centre.Y(), centre.Z()), diagonal


def _failed_solids(reader: Any) -> int:
    """How many solids of the file the reader could not translate, from its record of the
    transfer (``reader`` is a STEPControl_Reader after its transfer).

    A solid of the file is a MANIFOLD_SOLID_BREP (a BREP_WITH_VOIDS is one) or a FACETED_BREP.
    Only the entities that carry a failure are looked at: none of 372 real and committed files
    has one, and walking the whole record through OCP takes a minute on a large assembly.
    """
    from OCP.StepShape import StepShape_FacetedBrep, StepShape_ManifoldSolidBrep

    kinds = (
        StepShape_ManifoldSolidBrep.get_type_descriptor_s(),
        StepShape_FacetedBrep.get_type_descriptor_s(),
    )
    failed = reader.WS().TransferReader().TransientProcess().CheckList(True)
    unread = 0
    while failed.More():
        entity = failed.Value().Entity()
        if entity is not None and any(entity.IsKind(kind) for kind in kinds):
            unread += 1
        failed.Next()
    return unread


def _loose_shells(shape: Any) -> tuple[int, list[Any]]:
    """The different solids of the shape, one placed several times counted once, and its shells
    outside every solid that hold a face (a solid whose shell came out open, or a sheet of the
    file's surface models)."""
    from OCP.TopLoc import TopLoc_Location

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    nowhere = TopLoc_Location()
    different = K.shape_map()
    in_solids = K.shape_map()
    for solid in shapes.subshapes(shape, "body"):
        different.Add(solid.Located(nowhere))
        for shell in shapes.subshapes(solid, "shell"):
            in_solids.Add(shell)
    loose = [
        shell
        for shell in shapes.subshapes(shape, "shell")
        if not in_solids.Contains(shell) and shapes.subshapes(shell, "face")
    ]
    return int(different.Extent()), loose


def _solids_read(shape: Any, sheets: int = 0) -> int:
    """How many different solids the kernel handed over: the solids of the shape, one placed
    several times counted once, and the shells outside every solid that hold a face (a solid
    whose shell came out open), less the ``sheets`` the file's own surface models declare,
    which come back as such shells too."""
    from OCP.TopLoc import TopLoc_Location

    from mesh0_mesher.geometry_kernel import _ocp as K

    nowhere = TopLoc_Location()
    solids, shells = _loose_shells(shape)
    loose = K.shape_map()
    for shell in shells:
        loose.Add(shell.Located(nowhere))
    return solids + max(0, int(loose.Extent()) - sheets)


def _text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def unread_solids(path: Path, shape: Any, reader: Any, text: str | None = None) -> tuple[int, int]:
    """The solids the STEP file at ``path`` declares, and how many of them the kernel did not
    read into ``shape``: the larger of the failures its reader recorded on solids and of what
    the count is short by. ``text``: the file's text, where it has been read already."""
    from ..geometry.step_entities import declared_sheets, declared_solids

    text = _text(path) if text is None else text
    declared = declared_solids(text)
    short = max(0, declared - _solids_read(shape, declared_sheets(text)))
    return declared, max(_failed_solids(reader), short)


def loose_kind(shape: Any, text: str) -> str:
    """What the faces of the file in no solid are (M20.38, ADR-268), for a file that has some:

    - ``"open_solid"``: fewer different solids were read whole than the file's text declares, so
      a solid came out with its shell open and its faces are among them (OpenCASCADE hands such
      a solid over as a shell in no solid). They may be a body of the file.
    - ``"closed_shell"``: a shell of them encloses a volume, as a solid's would, or they do once
      sewn together (a body written as several surfaces, or as faces that share no edge): it may
      be a body the file wrote as surfaces.
    - ``"sheets"``: neither; open surfaces beside the solids, such as the construction and
      annotation surfaces exporters write as surface models. The import leaves them out.
    """
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    from ..geometry.step_entities import declared_solids

    def closes(shell: Any) -> bool:
        closed = K.BRepCheck_Shell(K.as_shell(shell)).Closed(False)
        return K.enum_name(closed) == "BRepCheck_NoError"

    solids, shells = _loose_shells(shape)
    if solids < declared_solids(text):
        return "open_solid"
    if any(closes(shell) for shell in shells):
        return "closed_shell"
    # The faces of one body may stand in several shells, or in one shell whose faces share no
    # edge: sewn together, as a user's CAD system would sew them, they close a volume.
    sewing = BRepBuilderAPI_Sewing(SEWING_MM)
    for face in _faces_in_no_solid(shape):
        sewing.Add(face)
    sewing.Perform()
    if any(closes(shell) for shell in shapes.subshapes(sewing.SewedShape(), "shell")):
        return "closed_shell"
    return "sheets"


def _read_step(path: Path) -> tuple[Any, Any]:
    """The file's shape, read as the engine's kernel reads it (`shapes.read_step`), and the
    reader that read it."""
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    reader = K.STEPControl_Reader()
    if reader.ReadFile(str(path)) != K.IFSelect_RetDone:
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    reader.TransferRoots()
    shape = reader.OneShape()
    if shape is None or shape.IsNull():
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    return shape, reader


def _attribute(label: Any, cls: Any) -> Any:
    attribute = cls()
    if label.IsNull() or not label.IsAttribute(cls.GetID_s()):
        return None
    return attribute if label.FindAttribute(cls.GetID_s(), attribute) else None


def _name(label: Any) -> str:
    from OCP.TDataStd import TDataStd_Name

    attribute = _attribute(label, TDataStd_Name)
    if attribute is None:
        return ""
    text = attribute.Get()
    return str(text.ToExtString()).strip() if text.Length() > 0 else ""


@dataclass(frozen=True)
class Declared:
    """The validation properties OpenCASCADE's reader set on one label of the file's document:
    the label's name and shape, and each of ``"volume"``, ``"area"`` and ``"centroid"`` it set,
    as the reader gave it (the last of each that the label's properties write, whatever its
    name: `STEPCAFControl_Reader::ReadValProps`)."""

    name: str
    own: Any
    values: dict[str, Any]


def _validation(path: Path) -> tuple[Any, list[Declared], Any]:
    """The file's shape, a record of every label that declares a property, and the reader that
    read the file."""
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPCAFControl import STEPCAFControl_Reader
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDF import TDF_ChildIterator
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_Area, XCAFDoc_Centroid, XCAFDoc_DocumentTool, XCAFDoc_Volume

    from mesh0_mesher.geometry_kernel import shapes

    reader = STEPCAFControl_Reader()
    reader.SetPropsMode(True)
    reader.SetNameMode(True)
    for off in (reader.SetColorMode, reader.SetLayerMode, reader.SetGDTMode, reader.SetMatMode):
        off(False)
    if reader.ReadFile(str(path)) != IFSelect_RetDone:
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    if not reader.Transfer(document):
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    shape = reader.Reader().OneShape()
    if shape is None or shape.IsNull():
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    declared: list[Declared] = []
    labels = TDF_ChildIterator(tool.Label(), True)
    while labels.More():
        label = labels.Value()
        labels.Next()
        if not tool.IsShape_s(label) or tool.IsReference_s(label):
            continue
        own = tool.GetShape_s(label)
        if own is None or own.IsNull():
            continue
        values: dict[str, Any] = {}
        volume = _attribute(label, XCAFDoc_Volume)
        if volume is not None:
            values["volume"] = float(volume.Get())
        area = _attribute(label, XCAFDoc_Area)
        if area is not None:
            values["area"] = float(area.Get())
        centroid = _attribute(label, XCAFDoc_Centroid)
        if centroid is not None:
            point = centroid.Get()
            values["centroid"] = (point.X(), point.Y(), point.Z())
        if values:
            declared.append(Declared(_name(label), own, values))
    return shape, declared, reader.Reader()


def _bodies_of(part: Any, bodies: list[Any]) -> tuple[int, ...]:
    """Tags of the bodies that are this part's solids, at any placement (the kernel's index is
    the tag, ADR-215)."""
    from mesh0_mesher.geometry_kernel import shapes

    solids = shapes.subshapes(part, "body")
    return tuple(
        index
        for index, body in enumerate(bodies, start=1)
        if any(body.IsPartner(solid) for solid in solids)
    )


def compare(
    name: str,
    quantity: str,
    declared: float | tuple[float, float, float],
    computed: tuple[float, float, tuple[float, float, float], float],
    bodies: tuple[int, ...],
) -> ValidationFinding:
    """One declared property against the shape's own: the difference as a fraction of the
    declared value (of the part's diagonal for a centroid)."""
    volume, area, centre, diagonal = computed
    if quantity == "centroid":
        assert isinstance(declared, tuple)
        difference = math.dist(declared, centre) / diagonal if diagonal > 0 else 0.0
        value: float | tuple[float, float, float] = centre
    else:
        assert isinstance(declared, float)
        value = volume if quantity == "volume" else area
        difference = abs(value - declared) / abs(declared) if declared else abs(value)
    return ValidationFinding(
        quantity=quantity,
        declared=declared,
        computed=value,
        difference=difference,
        bodies=bodies,
        part=name,
    )


#: The unit of the kernel's lengths: OpenCASCADE reads a STEP file's coordinates into
#: millimetres (its xstep.cascade.unit, which the engine leaves at its default).
KERNEL_UNIT = "mm"


def _same(a: float, b: float) -> bool:
    return a == b or math.isclose(a, b, rel_tol=1e-12, abs_tol=0.0)


def as_written(
    declared: list[tuple[str, str, Any, Any, Any]], measures: list[Measure]
) -> list[tuple[str, str, Any, Any, Any]]:
    """The declared properties with each area and volume in the kernel's unit (M20.48, ADR-287).

    OpenCASCADE's reader converts a value written in a unit it reads and takes the others over as
    written. A declared area or volume equal to an area or volume measure of the file's text, as
    written, is one it took over: it is converted from the unit that measure is written in
    (``measures``). Where measures of the same value are written in different units the value's
    unit cannot be told, and it is left out of the comparison; where no measure's unit could be
    read, or none equals the value, the value is kept as the reader gave it."""
    kernel = to_si(1.0, KERNEL_UNIT, "length")
    out = []
    for name, quantity, value, own, label in declared:
        if quantity in POWER:
            units = {
                m.si_factor for m in measures if m.quantity == quantity and _same(m.value, value)
            }
            if len(units) > 1:
                continue
            factor = units.pop() if units else None
            if factor is not None:
                value = value * factor / kernel ** POWER[quantity]
        out.append((name, quantity, value, own, label))
    return out


# ---- each declared property by what it describes (M20.49, ADR-290) -------------------------

type Point = tuple[float, float, float]

#: How OpenCASCADE's reader takes each kind of item (`step_units.Item.kind`) onto a label.
_KIND = {"volume": "volume", "area": "area", "centroid": "point"}
#: What a property of each quantity describes where the file's text does not say (`by_name`):
#: the meaning a property of that quantity has had since M20.2b.
_DEFAULT = {"volume": su.VOLUME, "area": su.AREA, "centroid": su.CENTRE}
#: The words of a finding's quantity, by meaning.
QUANTITY = {
    su.VOLUME: "volume",
    su.AREA: "area",
    su.SURFACE_AREA: "area of its loose surfaces",
    su.CENTRE: "centroid",
    su.SURFACE_CENTRE: "centroid of its loose surfaces",
}
#: Two values of one property are the same within this share of the larger: a value OpenCASCADE
#: converted (in double precision, unit by unit) against the same value converted here.
SAME = 1e-9


@dataclass(frozen=True)
class Readings:
    """What was read of a label's shape that its declared properties describe, in the kernel's
    unit: its solids' volume, area and centre of volume, the area of every face, its loose
    surfaces' (faces in no solid) area and centre of area, and its box's diagonal.

    A surface has no volume: the volume integral of an open surface is not zero, but depends on
    where the surface lies (a loose sheet beside a solid put 1 to 23 % into four NIST parts'
    volumes), so a volume is the solids' alone. Where the shape has no solid its centre is that
    of its faces' area, not that of a volume of nothing (which OpenCASCADE gives as the origin)."""

    faces: int
    solids: int
    loose: int
    volume: float
    solids_area: float
    area: float
    loose_area: float
    centre: Point | None
    loose_centre: Point | None
    diagonal: float


def _compound(parts: list[Any]) -> Any:
    from OCP.BRep import BRep_Builder
    from OCP.TopoDS import TopoDS_Compound

    builder = BRep_Builder()
    compound = TopoDS_Compound()
    builder.MakeCompound(compound)
    for part in parts:
        builder.Add(compound, part)
    return compound


def _mass(shape: Any, volume: bool) -> tuple[float, Point]:
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    props = GProp_GProps()
    if volume:
        BRepGProp.VolumeProperties_s(shape, props)
    else:
        BRepGProp.SurfaceProperties_s(shape, props)
    centre = props.CentreOfMass()
    return props.Mass(), (centre.X(), centre.Y(), centre.Z())


def readings(own: Any) -> Readings:
    """The `Readings` of a label's shape."""
    from mesh0_mesher.geometry_kernel import shapes

    solids = shapes.subshapes(own, "body")
    faces = shapes.subshapes(own, "face")
    loose = _faces_in_no_solid(own)
    volume, centre = _mass(_compound(solids), True) if solids else (0.0, None)
    solids_area = _mass(_compound(solids), False)[0] if solids else 0.0
    area, face_centre = _mass(own, False) if faces else (0.0, None)
    loose_area, loose_centre = _mass(_compound(loose), False) if loose else (0.0, None)
    return Readings(
        faces=len(faces),
        solids=len(solids),
        loose=len(loose),
        volume=volume,
        solids_area=solids_area,
        area=area,
        loose_area=loose_area,
        centre=centre if solids else face_centre,
        loose_centre=loose_centre,
        diagonal=_properties(own)[3],
    )


def _near(a: float, b: float) -> bool:
    return math.isclose(a, b, rel_tol=SAME, abs_tol=0.0) or a == b


def _near_point(a: Point, b: Point) -> bool:
    return math.dist(a, b) <= SAME * max(1.0, *map(abs, a), *map(abs, b))


def _kernel(item: Item) -> float | Point | None:
    """The item's value in the kernel's unit: an area or a volume from its unit's lengths (None
    where its unit cannot be read); a point as OpenCASCADE scales it, by its representation's
    length unit, and as written where that declares none."""
    kernel = to_si(1.0, KERNEL_UNIT, "length")
    if item.kind == "point":
        if item.si is None:
            return item.written
        assert isinstance(item.si, tuple)
        return (item.si[0] / kernel, item.si[1] / kernel, item.si[2] / kernel)
    if item.si is None:
        return None
    assert isinstance(item.si, float)
    return item.si / kernel ** POWER[item.kind]


def _gives(item: Item, value: Any) -> bool:
    """Whether OpenCASCADE's reader gives ``value`` for ``item``: a point as it scales it, an
    area or a volume converted (a DERIVED_UNIT) or as written (an AREA_UNIT or a VOLUME_UNIT,
    `as_written`)."""
    kernel = _kernel(item)
    if item.kind == "point":
        return kernel is not None and _near_point(value, kernel)  # type: ignore[arg-type]
    return _near(value, item.written) or (kernel is not None and _near(value, kernel))  # type: ignore[arg-type]


def _last(group: Group, kind: str) -> Item | None:
    found = [item for item in group.items if item.kind == kind]
    return found[-1] if found else None


def explains(group: Group, declared: Declared) -> bool:
    """Whether ``declared`` is what OpenCASCADE's reader sets from ``group`` alone: the same
    kinds of item, and of each kind the last one the group writes giving the label's value."""
    if {item.kind for item in group.items} != {_KIND[q] for q in declared.values}:
        return False
    for quantity, value in declared.values.items():
        last = _last(group, _KIND[quantity])
        if last is None or not _gives(last, value):
            return False
    return True


@dataclass(frozen=True)
class Property:
    """A declared property to compare: what it describes (`step_units.VOLUME` ...) and its value
    in the kernel's unit."""

    meaning: str
    value: float | Point
    #: An area that is the solids' alone: the group that declares it declares its loose
    #: surfaces' area apart (CAx-IF's 'independent surface area measure'), so the faces in no
    #: solid are not in it, and it is not compared with every face's area.
    solids_only: bool = False


@dataclass(frozen=True)
class Named:
    """What a label's declared properties are, read by their names (`by_name`): those to compare,
    the reasons some cannot be, and how many describe what a model of solids does not hold."""

    properties: tuple[Property, ...]
    unmatched: tuple[tuple[str, str], ...] = ()
    aside: int = 0


def _same_value(a: float | Point, b: float | Point) -> bool:
    if isinstance(a, tuple) and isinstance(b, tuple):
        return _near_point(a, b)
    if isinstance(a, float) and isinstance(b, float):
        return _near(a, b)
    return False


def _from_group(group: Group, declared: Declared) -> Named:
    """Every item of the group that explains the label, by what its name says it describes."""
    values: dict[str, list[float | Point]] = {}
    unmatched: list[tuple[str, str]] = []
    aside = 0
    for item in group.items:
        if item.meaning is None:
            aside += 1
            continue
        value = _kernel(item)
        if value is None:
            # Its unit cannot be read here: the reader's value stands for the one it kept.
            quantity = next(q for q, kind in _KIND.items() if kind == item.kind)
            if item is _last(group, item.kind):
                value = as_written(
                    [(declared.name, quantity, declared.values[quantity], None, None)], []
                )[0][2]
            else:
                unmatched.append((item.meaning, "it is written in a unit ClearFEA cannot read"))
                continue
        found = values.setdefault(item.meaning, [])
        if not any(_same_value(value, v) for v in found):
            found.append(value)
    properties = []
    apart = su.SURFACE_AREA in values
    for meaning, found in values.items():
        if len(found) > 1:
            unmatched.append((meaning, "the file declares more than one for it"))
        else:
            properties.append(Property(meaning, found[0], meaning == su.AREA and apart))
    return Named(tuple(properties), tuple(unmatched), aside)


def _by_value(declared: Declared, groups: list[Group], measures: list[Measure]) -> Named:
    """The label's values as the reader gave them, where no group of the file's text explains
    them: each by the name of the items that give it, or, where none does, as before M20.49."""
    properties: list[Property] = []
    unmatched: list[tuple[str, str]] = []
    aside = 0
    for quantity, raw in declared.values.items():
        meanings = {
            item.meaning
            for group in groups
            for item in group.items
            if item.kind == _KIND[quantity] and _gives(item, raw)
        }
        if not meanings:
            meaning: str | None = _DEFAULT[quantity]
        elif len(meanings) == 1:
            meaning = meanings.pop()
        else:
            why = "ClearFEA cannot tell which of its properties it is"
            unmatched.append((_DEFAULT[quantity], why))
            continue
        if meaning is None:
            aside += 1
            continue
        value = raw
        if quantity in POWER:
            written = as_written([(declared.name, quantity, raw, None, None)], measures)
            if not written:
                unmatched.append((meaning, "its unit cannot be told"))
                continue
            value = written[0][2]
        properties.append(Property(meaning, value))
    return Named(tuple(properties), tuple(unmatched), aside)


def by_name(declared: Declared, groups: list[Group], measures: list[Measure]) -> Named:
    """What the label's declared properties describe (M20.49, ADR-290).

    OpenCASCADE's reader sets on a label the last area, the last volume and the last point of
    its properties, whatever their names say: in seven of the NIST files the centre of the
    file's curves or points, or the area of its loose surfaces, stood for the part's own. The
    properties are therefore read from the file's text (`step_units.validation_groups`), and
    the group the label's values come from is found by them: where every group that explains
    the label (`explains`) declares the same, each of its items is compared by what its name
    says it describes; otherwise the label's values are compared as the reader gave them, each
    by the names of the items that give it (`_by_value`)."""
    found = [_from_group(group, declared) for group in groups if explains(group, declared)]
    if found and all(f == found[0] for f in found[1:]):
        return found[0]
    return _by_value(declared, groups, measures)


def judge(
    name: str,
    prop: Property,
    read: Readings,
    bodies: tuple[int, ...],
) -> ValidationFinding | str:
    """One declared property against what was read of its shape, or why it cannot be compared.

    An area is the solids' alone or every face's: exporters total a part of solids and loose
    surfaces either way (NIST `ctc_04` and `ctc_05` both ways), so it is compared with the nearer
    of the two, which are the same where the part has no loose surface; one whose group declares
    the loose surfaces' area apart (`Property.solids_only`) is the solids' alone."""
    meaning, value = prop.meaning, prop.value
    if read.faces == 0:
        return "what was read for it has no faces"
    computed: float | Point
    if meaning in (su.SURFACE_AREA, su.SURFACE_CENTRE) and read.loose == 0:
        return "no loose surface was read for it"
    if meaning in (su.CENTRE, su.SURFACE_CENTRE):
        assert isinstance(value, tuple)
        centre = read.centre if meaning == su.CENTRE else read.loose_centre
        assert centre is not None
        computed = centre
        difference = math.dist(value, centre) / read.diagonal if read.diagonal > 0 else 0.0
    else:
        assert isinstance(value, float)
        if meaning == su.VOLUME:
            computed = read.volume
        elif meaning == su.SURFACE_AREA:
            computed = read.loose_area
        elif prop.solids_only:
            computed = read.solids_area
        else:
            computed = min((read.solids_area, read.area), key=lambda a: abs(a - value))
        difference = abs(computed - value) / abs(value) if value else abs(computed)
    return ValidationFinding(
        quantity=QUANTITY[meaning],
        declared=value,
        computed=computed,
        difference=difference,
        bodies=bodies,
        part=name,
    )


def loose_faces(path: Path) -> int:
    """The faces of the STEP file at ``path`` that belong to no solid (a prepare job's step Leave
    loose faces out, M20.22, ADR-243): the kernel's own count, as the check report's."""
    from mesh0_mesher.geometry_kernel import shapes

    return _loose_faces(shapes.read_step(str(path)))


def read(
    path: Path,
    scale: float,
    *,
    changed: bool = False,
    loose_left_out: bool = False,
    whole: bool = False,
) -> KernelFacts:
    """The kernel's facts of the STEP file at ``path``; ``scale`` takes the kernel's millimetres
    to the model's metres. ``changed``: a prepare job's recipe changed the model after the file
    was read (M20.3b), so the validation properties are not compared with it. ``loose_left_out``:
    its recipe leaves the file's loose faces out (M20.22, ADR-243). ``whole``: an import's
    reading, which also counts the solids the file declares and those not read (M20.33) and
    measures the gaps the reader closed in the faces' boundaries (M20.45). Faces
    in no solid are told apart on every reading (``loose_kind``, M20.38), so that a preparation
    leaves out at import what its geometry's import did."""
    from mesh0_mesher.geometry_kernel import shapes

    validation = None
    compared = 0
    unmatched: list[Unmatched] = []
    aside = 0
    declares = _declares_validation(path)
    # The file's text is read once, where it is needed: the units of the validation properties
    # (M20.48) and their names (M20.49), an import's count of solids (M20.33), and the faces in
    # no solid (M20.38).
    text = _text(path) if declares or whole else None
    if declares:
        assert text is not None
        shape, declared, reader = _validation(path)
        groups = su.validation_groups(text)
        measures = declared_measures(text)
        bodies = shapes.subshapes(shape, "body")
        findings = []
        for label in declared:
            named = by_name(label, groups, measures)
            owners = _bodies_of(label.own, bodies)
            aside += named.aside
            unmatched += [
                Unmatched(QUANTITY[meaning], why, owners, label.name)
                for meaning, why in named.unmatched
            ]
            read = readings(label.own)
            for prop in named.properties:
                verdict = judge(label.name, prop, read, owners)
                if isinstance(verdict, str):
                    unmatched.append(Unmatched(QUANTITY[prop.meaning], verdict, owners, label.name))
                    continue
                compared += 1
                if verdict.difference > VALIDATION_LIMIT:
                    findings.append(verdict)
        validation = tuple(findings) if declared else None
    else:
        shape, reader = _read_step(path)
    loose = _loose_faces(shape)
    if text is None:
        text = _text(path) if loose else ""
    solids, unread = unread_solids(path, shape, reader, text) if whole else (0, 0)
    found = gaps(shape) if whole else Gaps()
    return KernelFacts(
        tolerance=_tolerance(shape) * scale,
        loose_faces=loose,
        solids_declared=solids,
        solids_unread=unread,
        validation=validation,
        validation_compared=compared,
        validation_unmatched=tuple(unmatched),
        validation_aside=aside,
        changed=changed,
        loose_left_out=loose_left_out,
        loose_kind=loose_kind(shape, text) if loose else "",
        gaps=found.count,
        gap=found.widest * scale,
        gap_at=tuple(c * scale for c in found.at) if found.at else None,  # type: ignore[arg-type]
        gap_share=found.widest / found.size if found.size > 0 else 0.0,
    )
