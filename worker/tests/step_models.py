# SPDX-License-Identifier: AGPL-3.0-or-later
"""STEP models written for these tests with Gmsh's OpenCASCADE kernel (original geometry).

OpenCASCADE writes millimetres. ``with_length_unit`` rewrites only the unit declaration, so
the same coordinates can be tested as if the file had been drawn in another unit.
"""

import math
import re
from pathlib import Path

_MM_UNIT = re.compile(
    r"\(\s*LENGTH_UNIT\(\)\s*NAMED_UNIT\(\*\)\s*SI_UNIT\(\.MILLI\.,\.METRE\.\)\s*\)"
)
_UNIT_LIST = re.compile(r"GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\s*\((#\d+),\s*(#\d+),\s*(#\d+)\)\s*\)")


def _write(path: Path, build: str) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps the unit of an earlier import in the same process; without this a
        # model written after an import is declared in metres with millimetre coordinates.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        occ = gmsh.model.occ
        if build == "block_with_hole":
            # 100 x 50 x 20 mm with a 20 mm diameter hole through the middle: 7 faces.
            box = occ.addBox(0, 0, 0, 100, 50, 20)
            hole = occ.addCylinder(50, 25, -1, 0, 0, 22, 10)
            occ.cut([(3, box)], [(3, hole)])
        elif build.startswith("block_with_hole_r"):
            # The same block with the hole's radius given in its name (ADR-244's checks).
            box = occ.addBox(0, 0, 0, 100, 50, 20)
            radius = float(build.removeprefix("block_with_hole_r"))
            hole = occ.addCylinder(50, 25, -1, 0, 0, 22, radius)
            occ.cut([(3, box)], [(3, hole)])
        elif build == "grooved_block":
            # A 100 mm cube with 14 grooves of 1.5 mm radius along each of two opposite faces
            # (M20.40, the second reading of ADR-270): fine sizes in a skin over a coarse core, so
            # ClearFEA's count from its surface mesh is above its real count.
            box = occ.addBox(0, 0, 0, 100, 100, 100)
            grooves = [
                (3, occ.addCylinder(x, y, -1, 0, 0, 102, 1.5))
                for x in (0, 100)
                for y in range(8, 100, 7)
            ]
            occ.cut([(3, box)], grooves)
        elif build.startswith("grooved_shaft_"):
            # A round shaft along z with rings of torus grooves along it, from its name:
            # grooved_shaft_<radius>_<length>_<groove radius>_<pitch> in mm (M20.43, the second
            # reading of ADR-274): fine sizes in a skin over a coarse core, where both of
            # ClearFEA's counts from the surface mesh are over the real count at once.
            radius, length, groove, pitch = (
                float(x) for x in build.removeprefix("grooved_shaft_").split("_")
            )
            shaft = occ.addCylinder(0, 0, 0, 0, 0, length, radius)
            rings = []
            z = pitch
            while z < length - pitch / 2:
                rings.append((3, occ.addTorus(0, 0, z, radius, groove)))
                z += pitch
            occ.cut([(3, shaft)], rings)
        elif build == "wall":
            # V-13's wall: 40 mm thick along x, 60 x 60 mm along y and z.
            occ.addBox(0, 0, 0, 40, 60, 60)
        elif build == "long_bar":
            # A 400 mm bar, 20 x 20 mm across: a long edge for a local size.
            occ.addBox(0, 0, 0, 400, 20, 20)
        elif build == "plate_surface":
            occ.addRectangle(0, 0, 0, 100, 50)
        elif build == "l_section":
            # An extrusion 50 mm long of an L section: a 20 x 20 mm block with a 60 x 2 mm
            # flange along one side (a thin flange beside a thicker part of one end face).
            block = occ.addBox(0, 0, 0, 20, 20, 50)
            flange = occ.addBox(20, 0, 0, 60, 2, 50)
            occ.fuse([(3, block)], [(3, flange)])
        elif build == "two_blocks":
            # A 50 x 20 x 20 mm base and a 30 x 20 x 20 mm lug touching it at x = 50 mm.
            occ.addBox(0, 0, 0, 50, 20, 20)
            occ.addBox(50, 0, 0, 30, 20, 20)
        elif build == "block_on_plate":
            # Bond detection (M4.2). A 100 x 100 x 20 mm plate; an 80 x 80 x 30 mm block on it,
            # overhanging two sides (40 x 40 mm touching); a 30 x 30 x 30 mm block touching the
            # plate only along an edge.
            occ.addBox(0, 0, 0, 100, 100, 20)
            occ.addBox(60, 60, 20, 80, 80, 30)
            occ.addBox(100, 0, 20, 30, 30, 30)
        elif build == "blocks_with_gap":
            # Two 20 x 20 mm faces 0.5 mm apart: a clearance, not a bond.
            occ.addBox(0, 0, 0, 50, 20, 20)
            occ.addBox(50.5, 0, 0, 30, 20, 20)
        elif build == "blocks_overlapping":
            # Re-detect (M20.13a): the lug reaches 0.05 mm into the base, a penetration.
            occ.addBox(0, 0, 0, 50, 20, 20)
            occ.addBox(49.95, 0, 0, 30, 20, 20)
        elif build == "block_into_plate_edge":
            # Second read of M20.13a: an 80 x 80 mm block reaching 0.05 mm into a 100 x 100 mm
            # plate and overhanging two of its sides: a penetration, with the block's face past
            # the plate's edge.
            occ.addBox(0, 0, 0, 100, 100, 20)
            occ.addBox(60, 60, 19.95, 80, 80, 30)
        elif build == "pin_pressed_in":
            # Second read of M20.13a: a 20 mm pin in a 19.9 mm hole, longer than the hole.
            occ.addCylinder(0, 0, -10, 0, 0, 40, 10)
            hole = occ.addCylinder(0, 0, -1, 0, 0, 22, 9.95)
            occ.cut([(3, occ.addBox(-30, -30, 0, 60, 60, 20))], [(3, hole)])
        elif build == "small_block_with_gap":
            # A 20 x 20 mm block 0.05 mm above a 100 x 100 mm plate: its nodes over the plate's
            # face and the plate's around it, for the nodes a bond leaves unmatched (M20.13a).
            occ.addBox(0, 0, 0, 100, 100, 10)
            occ.addBox(40, 40, 10.05, 20, 20, 10)
        elif build == "pin_in_hole":
            # A 20 mm pin, 40 mm long, through a 20 mm hole in a 60 x 60 x 20 mm block.
            block = occ.addBox(-30, -30, 0, 60, 60, 20)
            hole = occ.addCylinder(0, 0, -1, 0, 0, 22, 10)
            occ.cut([(3, block)], [(3, hole)])
            occ.addCylinder(0, 0, -10, 0, 0, 40, 10)
        elif build == "pad_on_shell":
            # A 30 mm thick pad, 100 mm tall and 120 mm wide, on the outside of a shell of
            # 200 mm outer radius. The pad straddles the shell's seam, so its inner face is two.
            shell = occ.addCylinder(0, 0, 0, 0, 0, 300, 200)
            bore = occ.addCylinder(0, 0, -1, 0, 0, 302, 180)
            occ.cut([(3, shell)], [(3, bore)])
            ring = occ.addCylinder(0, 0, 100, 0, 0, 100, 230)
            inner = occ.addCylinder(0, 0, 99, 0, 0, 102, 200)
            (cut,), _ = occ.cut([(3, ring)], [(3, inner)])
            occ.intersect([cut], [(3, occ.addBox(150, -60, 90, 200, 120, 120))])
        elif build == "rounded_post":
            # Face radii (M20.2a): a 40 mm diameter post, 50 mm tall, whose top edge is rounded
            # with a 3 mm fillet (a torus of tube radius 3 mm), and apart from it a 10 mm ball.
            post = occ.addCylinder(0, 0, 0, 0, 0, 50, 20)
            occ.synchronize()
            top = [
                c
                for _, c in gmsh.model.getEntities(1)
                if abs(gmsh.model.getBoundingBox(1, c)[2] - 50) < 1e-6
            ]
            occ.fillet([post], top, [3])
            occ.addSphere(100, 0, 25, 5)
        elif build in ("lap_joint_5", "lap_joint_10"):
            # Two 200 x 100 x 10 mm plates in a lap joint, the upper one overlapping the lower by
            # 5 or 10 mm along x: a bond far narrower than the plates' display triangles.
            overlap = 5 if build == "lap_joint_5" else 10
            occ.addBox(0, 0, 0, 200, 100, 10)
            occ.addBox(200 - overlap, 0, 10, 200, 100, 10)
        elif build == "rings":
            # Two flat rings, 100 mm across with a 60 mm hole, 10 mm thick, one on the other with
            # their centres 40 mm apart.
            for x, z in ((0, 0), (40, 10)):
                outer = occ.addCylinder(x, 0, z, 0, 0, 10, 50)
                hole = occ.addCylinder(x, 0, z - 1, 0, 0, 12, 30)
                occ.cut([(3, outer)], [(3, hole)])
        elif build == "pad_over_disc":
            # A 40 x 40 x 10 mm pad on a 200 mm disc, 10 mm thick, centred on the disc's edge so
            # that half of it overhangs.
            occ.addCylinder(0, 0, 0, 0, 0, 10, 100)
            occ.addBox(80, -20, 10, 40, 40, 10)
        elif build == "cylinder_on_plate":
            # A 20 mm rod lying on a plate: a line contact, not a bond.
            occ.addBox(0, 0, 0, 100, 100, 10)
            occ.addCylinder(10, 50, 20, 80, 0, 0, 10)
        elif build == "chamfered_tube":
            # A tube along z, 20 and 30 mm in radius and 60 mm long, its outer edge at z = 60
            # chamfered 3 mm at 45 degrees (M20.8b): a solid of revolution whose section stays off
            # the axis, a revolved sweep, not a one-to-one one.
            corners = [(20, 0), (30, 0), (30, 57), (27, 60), (20, 60)]
            points = [occ.addPoint(x, 0, z) for x, z in corners]
            lines = [occ.addLine(points[i], points[(i + 1) % 5]) for i in range(5)]
            section = occ.addPlaneSurface([occ.addCurveLoop(lines)])
            occ.revolve([(2, section)], 0, 0, 0, 0, 0, 1, 2 * math.pi)
            # A full turn leaves the section outside the solid, a loose face on the seam.
            occ.remove([(2, section)], recursive=True)
        elif build == "cup":
            # A cup 60 x 40 x 30 mm with 1.5 mm walls and floor, open at the top (M20.8b): its
            # plane faces lie at three levels along z, a stacked sweep, with walls far thinner
            # than a mesh size of 10 mm.
            outside = occ.addBox(0, 0, 0, 60, 40, 30)
            inside = occ.addBox(1.5, 1.5, 1.5, 57, 37, 30)
            occ.cut([(3, outside)], [(3, inside)])
        elif build == "bracket_with_holes":
            # An L bracket with a hole through each leg, across the extrusion (M20.8b): no
            # direction sweeps it whole, its sweep class is blocks.
            bracket, _ = occ.fuse(
                [(3, occ.addBox(0, 0, 0, 100, 10, 50))], [(3, occ.addBox(0, 0, 0, 10, 80, 50))]
            )
            holes = [
                occ.addCylinder(60, -1, 25, 0, 12, 0, 6),
                occ.addCylinder(-1, 50, 25, 12, 0, 0, 6),
            ]
            occ.cut(bracket, [(3, h) for h in holes])
        elif build.startswith("pin_"):
            # A round pin along z from its name, pin_<radius>_<length> in mm (M20.52): a
            # one-to-one body whose round side a coarse sweep follows with few quads round.
            radius, length = (float(x) for x in build.removeprefix("pin_").split("_"))
            occ.addCylinder(0, 0, 0, 0, 0, length, radius)
        elif build.startswith("torus_"):
            # A torus about z from its name, torus_<radius>_<section radius> in mm (M20.52): a
            # revolved body whose round section a coarse sweep follows with few quads round.
            radius, section = (float(x) for x in build.removeprefix("torus_").split("_"))
            occ.addTorus(0, 0, 0, radius, section)
        elif build == "thin_floor_pocket":
            # A 100 x 100 x 10 mm plate with an 80 x 80 mm pocket that leaves a 0.5 mm floor
            # (M20.8b's second read): a stacked body whose thinnest wall is a level across its axis.
            plate = occ.addBox(0, 0, 0, 100, 100, 10)
            pocket = occ.addBox(10, 10, 0.5, 80, 80, 20)
            occ.cut([(3, plate)], [(3, pocket)])
        elif build == "slanted_rib":
            # An 80 x 60 x 5 mm plate with a rib 2 mm thick, 40 mm long and 20 mm tall on top,
            # turned 30 degrees about z (M20.8b's second read): a stacked body whose section the
            # rule-built quad meshers cannot take, so Gmsh's quad meshers make it.
            plate = occ.addBox(0, 0, 0, 80, 60, 5)
            rib = occ.addBox(-1, -20, 5, 2, 40, 20)
            occ.rotate([(3, rib)], 0, 0, 0, 0, 0, 1, math.radians(30))
            occ.translate([(3, rib)], 40, 30, 0)
            occ.fuse([(3, plate)], [(3, rib)])
        elif build == "block_over_plate_edge":
            # A 100 x 100 x 20 mm plate and an 80 x 80 x 10 mm block on it, standing 40 mm past
            # two of its edges (M20.54): they meet over 40 x 40 mm, a part of a face of each.
            occ.addBox(0, 0, 0, 100, 100, 20)
            occ.addBox(60, 60, 20, 80, 80, 10)
        elif build == "cylinder_on_saddle":
            # A round bar 20 mm in radius and 100 mm long along x, held over 60 degrees of its
            # underside between x = 40 and 60 mm by a saddle (M20.54): the lines where they meet
            # lie on the bar's side between its ends.
            edge = math.radians(30)
            occ.addCylinder(0, 0, 0, 100, 0, 0, 20)
            width, top = 20 * math.sin(edge), -20 * math.cos(edge)
            block = occ.addBox(40, -30, -width, 20, top + 30, 2 * width)
            seat = occ.addCylinder(40, 0, 0, 20, 0, 0, 20)
            occ.cut([(3, block)], [(3, seat)])
        elif build == "vessel_on_saddle":
            # A quarter of a horizontal vessel along x, 200 mm inside radius and 8 mm wall, with a
            # flat head 16 mm thick from x = 400 mm, on a saddle 60 mm wide that meets the shell's
            # underside over 60 degrees of the quarter: two bodies with a sharp edge between them
            # (the saddle vessel example's model until M22.24, when it became one with a fillet).
            outer = occ.addCylinder(0, 0, 0, 416, 0, 0, 208, angle=math.pi)
            inner = occ.addCylinder(0, 0, 0, 400, 0, 0, 200, angle=math.pi)
            for tag in (outer, inner):
                occ.rotate([(3, tag)], 0, 0, 0, 1, 0, 0, -math.pi / 2)
            occ.cut([(3, outer)], [(3, inner)])
            edge = math.radians(60)
            width, top = 208 * math.sin(edge), -208 * math.cos(edge)
            block = occ.addBox(240, -260, 0, 60, top + 260, width)
            seat = occ.addCylinder(240, 0, 0, 60, 0, 0, 208)
            occ.cut([(3, block)], [(3, seat)])
        else:
            raise ValueError(build)
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def block_with_hole(path: Path) -> Path:
    return _write(path, "block_with_hole")


def block_with_hole_of(path: Path, radius_mm: float) -> Path:
    """``block_with_hole`` with a hole of another radius."""
    return _write(path, f"block_with_hole_r{radius_mm}")


def grooved_block(path: Path) -> Path:
    return _write(path, "grooved_block")


def grooved_shaft(path: Path, radius: float, length: float, groove: float, pitch: float) -> Path:
    """A shaft of ``radius`` and ``length`` with torus grooves of ``groove`` radius every
    ``pitch`` along it, in mm."""
    return _write(path, f"grooved_shaft_{radius:g}_{length:g}_{groove:g}_{pitch:g}")


def wall(path: Path) -> Path:
    return _write(path, "wall")


def l_section(path: Path) -> Path:
    return _write(path, "l_section")


def chamfered_tube(path: Path) -> Path:
    return _write(path, "chamfered_tube")


def cup(path: Path) -> Path:
    return _write(path, "cup")


def bracket_with_holes(path: Path) -> Path:
    return _write(path, "bracket_with_holes")


def long_bar(path: Path) -> Path:
    return _write(path, "long_bar")


def two_blocks(path: Path, names: tuple[str, str, str] | None = None) -> Path:
    """Two touching blocks as an assembly of two parts (M4.1), not fused.

    OpenCASCADE names its products "Open CASCADE STEP translator 7.8 N" (the assembly), "... N.1"
    and "... N.2" (the parts), N counting the files written in the process. ``names`` replaces
    these with an assembly name and two part names, as a CAD system writes them.
    """
    _write(path, "two_blocks")
    if names is not None:
        text = path.read_text()
        found = list(
            dict.fromkeys(re.findall(r"'Open CASCADE STEP translator [0-9.]+ [0-9.]+'", text))
        )
        if len(found) != 3:
            raise ValueError(f"expected three product names, found {found}")
        for placeholder, name in zip(found, names, strict=True):
            text = text.replace(placeholder, repr(name))
        path.write_text(text)
    return path


def bond_model(path: Path, build: str) -> Path:
    """A multi-body model for bond detection (M4.2): ``block_on_plate``, ``blocks_with_gap``,
    ``pin_in_hole``, ``pad_on_shell``, ``cylinder_on_plate``, ``lap_joint_5``, ``lap_joint_10``,
    ``rings`` or ``pad_over_disc`` (M20.2a's), ``blocks_overlapping`` or
    ``small_block_with_gap`` (M20.13a's)."""
    return _write(path, build)


def rounded_post(path: Path) -> Path:
    """A post with a filleted top edge and a ball beside it: cylinder, torus and sphere faces."""
    return _write(path, "rounded_post")


def plate_surface(path: Path) -> Path:
    """A bare rectangular surface: no solid body."""
    return _write(path, "plate_surface")


def with_length_unit(text: str, unit: str) -> str:
    """The STEP text with its millimetre unit replaced by ``m``, ``um``, ``in`` or ``none``."""
    if len(_MM_UNIT.findall(text)) != 1:
        raise ValueError("expected one millimetre length unit")
    if unit == "m":
        return _MM_UNIT.sub("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) )", text)
    if unit == "um":
        return _MM_UNIT.sub("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MICRO.,.METRE.) )", text)
    if unit == "none":
        found = _UNIT_LIST.search(text)
        if found is None:
            raise ValueError("expected a three-unit context")
        return text.replace(
            found.group(0), f"GLOBAL_UNIT_ASSIGNED_CONTEXT(({found.group(2)},{found.group(3)}))"
        )
    if unit == "in":
        last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", text, re.M))
        a, b, c = last + 1, last + 2, last + 3
        new = f"( CONVERSION_BASED_UNIT('INCH',#{a}) LENGTH_UNIT() NAMED_UNIT(#{c}) )"
        extra = (
            f"#{a} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#{b});\n"
            f"#{b} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
            f"#{c} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n"
        )
        out = _MM_UNIT.sub(new, text)
        return out.replace("ENDSEC;\nEND-ISO-10303-21;", extra + "ENDSEC;\nEND-ISO-10303-21;")
    raise ValueError(f"unsupported unit {unit!r}")


def thin_floor_pocket(path: Path) -> Path:
    return _write(path, "thin_floor_pocket")


def slanted_rib(path: Path) -> Path:
    return _write(path, "slanted_rib")


def pin(path: Path, radius: float, length: float) -> Path:
    """A round pin of ``radius`` and ``length`` along z, in mm."""
    return _write(path, f"pin_{radius:g}_{length:g}")


def torus(path: Path, radius: float, section: float) -> Path:
    """A torus about z of ``radius`` with a round section of ``section`` radius, in mm."""
    return _write(path, f"torus_{radius:g}_{section:g}")


def block_over_plate_edge(path: Path) -> Path:
    return _write(path, "block_over_plate_edge")


def cylinder_on_saddle(path: Path) -> Path:
    return _write(path, "cylinder_on_saddle")


def vessel_on_saddle(path: Path) -> Path:
    return _write(path, "vessel_on_saddle")
