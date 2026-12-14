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
"""

import math
from pathlib import Path
from typing import Any

from .report import VALIDATION_LIMIT, KernelFacts, ValidationFinding

#: The gap, in the kernel's millimetres, across which faces in no solid are sewn to see whether
#: they close a volume together (`loose_kind`): the gap the import's check looks for
#: (`importing.ENGINE_GAP_MM`). A wider gap only keeps more of them blocking, as before M20.38.
SEWING_MM = 0.1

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


def _validation(
    path: Path,
) -> tuple[Any, list[tuple[str, str, Any, Any, Any]], Any]:
    """The file's shape, for every label that declares a property: (name, quantity,
    declared, label shape, label), and the reader that read the file."""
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
    declared: list[tuple[str, str, Any, Any, Any]] = []
    labels = TDF_ChildIterator(tool.Label(), True)
    while labels.More():
        label = labels.Value()
        labels.Next()
        if not tool.IsShape_s(label) or tool.IsReference_s(label):
            continue
        own = tool.GetShape_s(label)
        if own is None or own.IsNull():
            continue
        name = _name(label)
        volume = _attribute(label, XCAFDoc_Volume)
        if volume is not None:
            declared.append((name, "volume", float(volume.Get()), own, label))
        area = _attribute(label, XCAFDoc_Area)
        if area is not None:
            declared.append((name, "area", float(area.Get()), own, label))
        centroid = _attribute(label, XCAFDoc_Centroid)
        if centroid is not None:
            point = centroid.Get()
            declared.append((name, "centroid", (point.X(), point.Y(), point.Z()), own, label))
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
    reading, which also counts the solids the file declares and those not read (M20.33). Faces
    in no solid are told apart on every reading (``loose_kind``, M20.38), so that a preparation
    leaves out at import what its geometry's import did."""
    from mesh0_mesher.geometry_kernel import shapes

    validation = None
    compared = 0
    if _declares_validation(path):
        shape, declared, reader = _validation(path)
        bodies = shapes.subshapes(shape, "body")
        findings = []
        for name, quantity, value, own, _label in declared:
            finding = compare(name, quantity, value, _properties(own), _bodies_of(own, bodies))
            compared += 1
            if finding.difference > VALIDATION_LIMIT:
                findings.append(finding)
        validation = tuple(findings) if compared else None
    else:
        shape, reader = _read_step(path)
    loose = _loose_faces(shape)
    # The file's text is read once, where it is needed: an import counts its solids (M20.33), and
    # faces in no solid are told apart by it (M20.38).
    text = _text(path) if whole or loose else ""
    solids, unread = unread_solids(path, shape, reader, text) if whole else (0, 0)
    return KernelFacts(
        tolerance=_tolerance(shape) * scale,
        loose_faces=loose,
        solids_declared=solids,
        solids_unread=unread,
        validation=validation,
        validation_compared=compared,
        changed=changed,
        loose_left_out=loose_left_out,
        loose_kind=loose_kind(shape, text) if loose else "",
    )
