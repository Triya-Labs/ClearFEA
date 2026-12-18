# SPDX-License-Identifier: AGPL-3.0-or-later
"""The Light slot's work timed in one container (M24.1, SPEC 17.9 item 4): each example's STEP file
imported through the engine adapter, as an import job does (`prep.importing.import_geometry`: the
engine's geometry worker and ClearFEA's finish, each a child process). check.py's README line in
docs/SECURITY.md runs it under Docker's runtime and under gVisor's to compare.

    python light_bench.py SAMPLES OUT [ROUNDS]

SAMPLES is packages/spec/samples; one JSON line per import, then the totals.
"""

import json
import sys
import time
from pathlib import Path

from clearfea_worker.prep.importing import import_geometry


def main(samples: Path, out: Path, rounds: int) -> None:
    files = sorted(samples.glob("*/*.step"))
    totals: dict[str, float] = {}
    for round_ in range(rounds):
        for step in files:
            target = out / f"{step.stem}-{round_}"
            started = time.monotonic()
            import_geometry(step, target, None)
            seconds = time.monotonic() - started
            totals[step.stem] = totals.get(step.stem, 0.0) + seconds
            print(json.dumps({"model": step.stem, "round": round_, "seconds": round(seconds, 2)}))
    print(
        json.dumps(
            {
                "files": len(files),
                "rounds": rounds,
                "seconds": round(sum(totals.values()), 2),
                "byModel": {k: round(v / rounds, 2) for k, v in sorted(totals.items())},
            }
        )
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 1)
