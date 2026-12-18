# SPDX-License-Identifier: AGPL-3.0-or-later
"""The geometry of the swept-shell variant: acceptance case A's own, written by its script
(../geometry.py), which the variant splits into the bodies it sweeps (case.yaml, M20.12).

    python geometry.py OUT.step
"""

import runpy
from pathlib import Path

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).resolve().parents[1] / "geometry.py"), run_name="__main__")
