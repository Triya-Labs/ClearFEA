# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's healing pass, applied again to a model in Gmsh (SPEC 3.1; M20.2b).

An import heals the model when the user turns a healing option on (`importing.healing`). Until
the mesh job runs through the engine (M20.4b), it reads the STEP file with Gmsh's own import and
checks it against `topology.json`; a healed import would not match. This module lets the mesh job
heal its own copy the way the engine healed the import's: the same steps of the engine's
`load_geometry` (find the pole edges, heal, keep unhealed what would lose them, sew a file of
surfaces with the engine's ladder of tolerances, drop loose entities), with the same settings,
on a model whose tags are the import's (ADR-215). The mesh job's comparison with `topology.json`
still decides: a model healed differently fails it as a platform fault, as before.

Runs wherever Gmsh holds the model; the engine's functions act on the current Gmsh model.
"""

from collections.abc import Callable
from types import ModuleType

from ..spec.geometry_schema import HealingOptions
from .report import options_on


def heal_like_the_import(
    gmsh: ModuleType, options: HealingOptions, reimport: Callable[[], None]
) -> None:
    """Heals the model in ``gmsh`` as an import with ``options`` healed it.

    ``reimport`` reads the file again into an empty model, as the first read did: the engine
    reads again to keep the pole edges of a body that healing would take them from.
    """
    if not options_on(options):
        return
    from mesh0_mesher.models import HealingSettings
    from mesh0_mesher.worker import geometry_io as engine

    from .importing import healing

    settings = HealingSettings.model_validate(healing(1.0, options))
    engine.apply_healing_options(settings)
    bodies = len(gmsh.model.getEntities(3))
    surface_only = bodies == 0 and len(gmsh.model.getEntities(2)) > 0
    base = settings.tolerance if settings.tolerance > 0 else 1e-8
    top = 3 if bodies else 2
    poles = engine.degenerate_curves(top)
    engine._heal(settings, base, surface_only)
    keep = engine.lost_poles(top, poles)
    if keep:
        reimport()
        engine._heal(settings, base, surface_only, keep=keep)
    if (
        surface_only
        and settings.sew_faces
        and settings.make_solids
        and not gmsh.model.getEntities(3)
    ):

        def restore() -> None:
            reimport()
            engine._heal(settings, base, surface_only, keep=keep)

        engine._sew_surfaces(base, "m", {"warnings": []}, restore, log=lambda *args, **kw: None)
    engine._remove_stray_entities()
