# SPDX-License-Identifier: AGPL-3.0-or-later
import os
import struct
from pathlib import Path

import pytest

from clearfea_worker.geometry.display import FacePatch, read_display, write_display


def test_round_trips_faces_with_their_own_vertices(tmp_path: Path) -> None:
    square = FacePatch(7, [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 1, 2, 0, 2, 3])
    tri = FacePatch(3, [0, 0, 0.5, 1, 0, 0.5, 0, 1, 0.5], [0, 1, 2])
    path = tmp_path / "display.bin"
    assert write_display(path, [square, tri]) == 3
    data = path.read_bytes()
    assert data[:4] == b"CFDM"
    assert struct.unpack_from("<IIII", data, 4) == (1, 7, 3, 2)
    # Faces are stored in tag order, each with its own vertex and triangle range.
    assert read_display(path) == [
        FacePatch(3, [0, 0, 0.5, 1, 0, 0.5, 0, 1, 0.5], [0, 1, 2]),
        square,
    ]
    assert struct.unpack_from("<iIIIIiIIII", data, len(data) - 40) == (3, 0, 3, 0, 1, 7, 3, 4, 1, 2)


def test_refuses_a_file_with_the_wrong_magic(tmp_path: Path) -> None:
    path = tmp_path / "display.bin"
    path.write_bytes(b"XXXX" + bytes(16))
    with pytest.raises(ValueError, match="not a version 1 or 2"):
        read_display(path)


FIXTURE = Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures"

# The faces in packages/spec/fixtures/display-two-faces.bin. The web viewer's reader is
# tested against the same file (apps/web/test/displayMesh.test.ts).
FIXTURE_FACES = [
    FacePatch(7, [0, 0, 0, 0.1, 0, 0, 0.1, 0.05, 0, 0, 0.05, 0], [0, 1, 2, 0, 2, 3]),
    FacePatch(3, [0, 0, 0.02, 0.1, 0, 0.02, 0, 0.05, 0.02], [0, 1, 2]),
]


def test_writes_the_shared_fixture_byte_for_byte(tmp_path: Path) -> None:
    path = tmp_path / "display.bin"
    write_display(path, FIXTURE_FACES)
    assert path.read_bytes() == (FIXTURE / "display-two-faces.bin").read_bytes()


# The same two faces with the square drawn as one quadrilateral (M20.56, ADR-314): its triangles
# (0, 1, 2) and (0, 2, 3) keep sides 0-1, 1-2 and 2-3, 3-0, and the diagonal 0-2 is in neither.
# packages/spec/fixtures/display-quad-sides.bin; the web viewer's reader is tested against it too.
QUAD_FIXTURE_FACES = [
    FacePatch(7, FIXTURE_FACES[0].positions, [0, 1, 2, 0, 2, 3], [0b011, 0b110]),
    FIXTURE_FACES[1],
]


def test_writes_version_2_only_when_a_side_is_no_element_edge(tmp_path: Path) -> None:
    path = tmp_path / "display.bin"
    square = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]
    tri = FacePatch(3, [0, 0, 0.5, 1, 0, 0.5, 0, 1, 0.5], [0, 1, 2])
    # Every side an element edge, said or not: version 1, byte for byte as before.
    write_display(path, [FacePatch(7, square, [0, 1, 2, 0, 2, 3], [7, 7]), tri])
    write_display(tmp_path / "plain.bin", [FacePatch(7, square, [0, 1, 2, 0, 2, 3]), tri])
    assert path.read_bytes() == (tmp_path / "plain.bin").read_bytes()
    assert struct.unpack_from("<I", path.read_bytes(), 4) == (1,)
    assert read_display(path) == [tri, FacePatch(7, square, [0, 1, 2, 0, 2, 3])]
    # A quadrilateral's diagonal: version 2, one byte per triangle after the face table, in
    # triangle order (the triangle of face 3 first, every side its own).
    quad = FacePatch(7, square, [0, 1, 2, 0, 2, 3], [0b011, 0b110])
    assert write_display(path, [quad, tri]) == 3
    data = path.read_bytes()
    assert struct.unpack_from("<IIII", data, 4) == (2, 7, 3, 2)
    assert data[-3:] == bytes([0b111, 0b011, 0b110])
    assert len(data) == 20 + 7 * 12 + 3 * 12 + 2 * 20 + 3
    assert read_display(path) == [FacePatch(3, tri.positions, [0, 1, 2], [0b111]), quad]


def test_writes_the_shared_quadrilateral_fixture_byte_for_byte(tmp_path: Path) -> None:
    path = tmp_path / "display.bin"
    write_display(path, QUAD_FIXTURE_FACES)
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        (FIXTURE / "display-quad-sides.bin").write_bytes(path.read_bytes())
    assert path.read_bytes() == (FIXTURE / "display-quad-sides.bin").read_bytes()
    # Only the version and the sides differ from the file of triangles alone.
    plain = (FIXTURE / "display-two-faces.bin").read_bytes()
    data = path.read_bytes()
    assert data[8:-3] == plain[8:] and data[:4] == plain[:4]


def test_refuses_sides_that_do_not_fit(tmp_path: Path) -> None:
    path = tmp_path / "display.bin"
    with pytest.raises(ValueError, match="gives 1 sides for 2 triangles"):
        write_display(path, [FacePatch(7, FIXTURE_FACES[0].positions, [0, 1, 2, 0, 2, 3], [3])])
    with pytest.raises(ValueError, match="gives 2 sides"):
        write_display(path, [FacePatch(7, FIXTURE_FACES[0].positions, [0, 1, 2, 0, 2, 3], [3, 8])])
    write_display(path, QUAD_FIXTURE_FACES)
    data = path.read_bytes()
    path.write_bytes(data[:-1] + bytes([8]))
    with pytest.raises(ValueError, match="side that does not exist"):
        read_display(path)
    path.write_bytes(data[:-1])
    with pytest.raises(ValueError, match="does not match its header"):
        read_display(path)
