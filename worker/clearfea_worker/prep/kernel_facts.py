# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the kernel reads from a STEP file that the engine's report of an import does not hold
(SPEC 3.2; M20.2b): the model tolerance, the faces that belong to no solid, and the validation
properties the file declares, compared with the model's own.

Run in ClearFEA's own child of an import (`finish.py`), never in the worker's process: it loads
OpenCASCADE through OCP. The file is read with the engine's kernel (`geometry_kernel.shapes`), as
the engine read it; OpenCASCADE converts its coordinates to millimetres from the unit it declares,
and ``scale`` (the engine's ``scale_applied``) takes them to metres.

Validation properties (SPEC 3.1, "Validation-property cross-check") are read through
OpenCASCADE's XDE reader with its property mode on, only when the file's text names a
"validation property": a part's declared volume, surface area and centroid are compared with
those of its own shape, in the part's own frame, so a placement never enters the comparison.
They are compared on the shape as the file holds it, before any healing.
"""

import math
from pathlib import Path
from typing import Any

from .report import VALIDATION_LIMIT, KernelFacts, ValidationFinding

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


def _loose_faces(shape: Any) -> int:
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    in_solids = K.shape_map()
    for solid in shapes.subshapes(shape, "body"):
        for face in shapes.subshapes(solid, "face"):
            in_solids.Add(face)
    return sum(1 for face in shapes.subshapes(shape, "face") if not in_solids.Contains(face))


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
) -> tuple[Any, list[tuple[str, str, Any, Any, Any]]]:
    """The file's shape, and for every label that declares a property: (name, quantity,
    declared, label shape, label)."""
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
    return shape, declared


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
    path: Path, scale: float, *, changed: bool = False, loose_left_out: bool = False
) -> KernelFacts:
    """The kernel's facts of the STEP file at ``path``; ``scale`` takes the kernel's millimetres
    to the model's metres. ``changed``: a prepare job's recipe changed the model after the file
    was read (M20.3b), so the validation properties are not compared with it. ``loose_left_out``:
    its recipe leaves the file's loose faces out (M20.22, ADR-243)."""
    from mesh0_mesher.geometry_kernel import shapes

    validation = None
    compared = 0
    if _declares_validation(path):
        shape, declared = _validation(path)
        bodies = shapes.subshapes(shape, "body")
        findings = []
        for name, quantity, value, own, _label in declared:
            finding = compare(name, quantity, value, _properties(own), _bodies_of(own, bodies))
            compared += 1
            if finding.difference > VALIDATION_LIMIT:
                findings.append(finding)
        validation = tuple(findings) if compared else None
    else:
        shape = shapes.read_step(str(path))
    return KernelFacts(
        tolerance=_tolerance(shape) * scale,
        loose_faces=_loose_faces(shape),
        validation=validation,
        validation_compared=compared,
        changed=changed,
        loose_left_out=loose_left_out,
    )
