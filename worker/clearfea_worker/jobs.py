# SPDX-License-Identifier: AGPL-3.0-or-later
"""Job handlers, one per job type."""

import json
import os
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from pydantic import ValidationError

from .api import AccessBlocked, ApiError, ClaimedJob
from .spec.jobs_schema import FailureCategory

if TYPE_CHECKING:
    from .api import ApiClient
    from .deck.loads.tie import Tie
    from .meshing.volume import VolumeMesh
    from .prep.preparing import Imprint
    from .report.sections import DeckSummary, RunFiles
    from .spec.prep_recipe_schema import PrepareSource
    from .spec.simulation_schema import BondNodes, SimulationSpec, SolveResult


class JobFailure(Exception):
    """A handler's reason for failing a job: who is at fault, a cause code and what to do, and
    for a mesh job what stopped it, by entity (``evidence``, a `FailureEvidence` as JSON; SPEC
    4.5, M20.9d)."""

    def __init__(
        self,
        category: FailureCategory,
        cause: str,
        message: str,
        evidence: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.category = category
        self.cause = cause
        self.message = message
        self.evidence = evidence


class JobStopped(Exception):
    """The API asked for the job to end, because its owner cancelled it or it reached its stop
    limit (M8.2, ADR-085). The runner reports the time it used; the API decides the rest."""


@dataclass
class Files:
    """The job's transfer URLs (ADR-005), used by name."""

    job: ClaimedJob
    #: None where the compute manager moves the files (RelayedFiles).
    client: "ApiClient | None"
    workdir: Path

    def _api(self) -> "ApiClient":
        if self.client is None:
            raise RuntimeError("This job's files are moved by the compute manager.")
        return self.client

    def _url(self, name: str, direction: str) -> str:
        for transfer in self.job.transfers:
            if transfer.name == name and transfer.direction == direction:
                return transfer.url
        raise JobFailure(
            "platform_fault", "transfer_missing", f"The API gave no {direction} URL for {name}."
        )

    def offers(self, name: str, direction: str = "download") -> bool:
        """Whether the API gave a URL for ``name`` in this direction."""
        return any(t.name == name and t.direction == direction for t in self.job.transfers)

    def download(self, name: str) -> Path:
        path = self.workdir / name
        self._api().download(self._url(name, "download"), path)
        return path

    def upload(self, name: str, path: Path) -> None:
        self._api().upload(self._url(name, "upload"), path)


@dataclass
class RelayedFiles(Files):
    """The job's files when the compute manager moves them (M24.15, ADR-337): the job container
    has no network, so the manager wrote each download into ``workdir`` before the container
    started, and uploads the files the job leaves in ``outputs`` once it has ended. The names
    are still the claim's, so a name the API did not offer fails as it does with transfer URLs;
    a file the manager could not download is a failed transfer, as a failed download is."""

    outputs: Path = Path("/nonexistent")

    def download(self, name: str) -> Path:
        self._url(name, "download")
        path = self.workdir / name
        if not path.is_file():
            raise ApiError(f"The compute manager could not download {name} for this job.")
        return path

    def upload(self, name: str, path: Path) -> None:
        """Leaves the file for the manager to upload under ``name``: a second name for the same
        file where the file system allows, else a copy. Each name holds a file of its own, since
        the manager takes a link between two of them as a link and refuses it."""
        self._url(name, "upload")
        self.outputs.mkdir(exist_ok=True)
        target = self.outputs / name
        target.unlink(missing_ok=True)
        held = path.stat()
        if any(
            (other.stat().st_dev, other.stat().st_ino) == (held.st_dev, held.st_ino)
            for other in self.outputs.iterdir()
        ):
            shutil.copyfile(path, target)
            return
        try:
            os.link(path, target)
        except OSError:
            shutil.copyfile(path, target)


#: Most log text one heartbeat carries (HeartbeatRequest.log in jobs.schema.json).
LOG_CHUNK_CHARS = 65536
#: Most log text a job streams to the API; the full log is uploaded as a file.
LOG_STREAM_CHARS = 1_000_000
LOG_CUT_NOTE = "\n[The log is too long to show here; the full log is kept with the run.]\n"


@dataclass
class LogQueue:
    """Log text on its way to the API's heartbeats: at most LOG_STREAM_CHARS in all, then one
    note and nothing more; taken in chunks of at most LOG_CHUNK_CHARS. The job's own, and the
    compute manager's for each job container it relays (M24.15), which holds the job to the same
    cap whatever the job writes."""

    _log: list[str] = field(default_factory=list)
    _logged: int = 0
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def add(self, text: str) -> None:
        """Queues log text. Past LOG_STREAM_CHARS, adds one note and drops the rest."""
        with self._lock:
            room = LOG_STREAM_CHARS - self._logged
            if room <= 0:
                return
            if len(text) > room:
                self._log.append(text[:room] + LOG_CUT_NOTE)
                self._logged = LOG_STREAM_CHARS
            else:
                self._log.append(text)
                self._logged += len(text)

    def take(self, limit: int = LOG_CHUNK_CHARS) -> str:
        """Removes and returns up to ``limit`` characters of queued log text."""
        with self._lock:
            text = "".join(self._log)
            self._log = [text[limit:]] if len(text) > limit else []
            return text[:limit]

    def has(self) -> bool:
        with self._lock:
            return any(self._log)

    def unread(self, text: str) -> None:
        """Puts back text that could not be sent, ahead of anything queued since."""
        if text:
            with self._lock:
                self._log.insert(0, text)


@dataclass
class JobContext:
    """What a handler may use while it runs."""

    stage: str | None = None
    cancelled: threading.Event = field(default_factory=threading.Event)
    files: Files | None = None
    #: The largest resident memory of the job's solver, reported with its outcome (M12.2).
    peak_memory_bytes: int | None = None
    #: Time on the machine that is ClearFEA's fault, left out of the billable time: a solve that
    #: crashed before the run was solved again with another solver (M12.2, ADR-108).
    uncharged_ns: int = 0
    #: A solve of several steps: (steps finished, steps), from the solver's status file, which the
    #: heartbeat carries (M23.2c, ADR-374); None for anything else, and until the solver starts.
    progress: tuple[int, int] | None = None
    _log: LogQueue = field(default_factory=LogQueue)

    def set_stage(self, stage: str) -> None:
        self.stage = stage

    def set_progress(self, steps_done: int, steps: int) -> None:
        self.progress = (steps_done, steps)

    def check_stopped(self) -> None:
        """Ends the handler with JobStopped once the API has asked for the job to end."""
        if self.cancelled.is_set():
            raise JobStopped()

    def log(self, text: str) -> None:
        """Queues log text for the next heartbeat. Past LOG_STREAM_CHARS, adds one note
        and drops the rest."""
        self._log.add(text)

    def take_log(self, limit: int = LOG_CHUNK_CHARS) -> str:
        """Removes and returns up to ``limit`` characters of queued log text."""
        return self._log.take(limit)

    def has_log(self) -> bool:
        return self._log.has()

    def unread_log(self, text: str) -> None:
        """Puts back text that could not be sent, ahead of anything queued since."""
        self._log.unread(text)

    def require_files(self) -> Files:
        if self.files is None:
            raise RuntimeError("This job was started without file transfers.")
        return self.files


Handler = Callable[[ClaimedJob, JobContext], dict[str, Any]]


def run_noop(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Does nothing. Exists to prove the claim, heartbeat and completion path."""
    context.set_stage("noop")
    return {"message": "No-op job completed."}


def run_import(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Imports an uploaded STEP file through the engine, behind the adapter: topology.json and
    display.bin (M1.2; M20.2a), with the healing options the job names (M20.2b)."""
    from .geometry.importer import ImportFailure
    from .prep import allow, child
    from .prep.importing import PlatformFault, import_geometry
    from .spec.geometry_schema import ImportParams

    try:
        params = ImportParams.model_validate(job.params or {})
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_params", f"Import parameters: {error}") from None
    files = context.require_files()
    context.set_stage("downloading")
    step = files.download("model.step")
    context.set_stage("importing")
    try:
        output = import_geometry(
            step,
            files.workdir / "out",
            params.confirmed_unit,
            on_event=engine_events(context),
            stopped=context.cancelled.is_set,
            options=params.healing,
        )
    except ImportFailure as failure:
        raise JobFailure("user_fault", failure.cause, failure.message) from None
    except PlatformFault as fault:
        raise JobFailure("platform_fault", fault.cause, fault.message) from None
    except allow.Refused as refused:
        raise JobFailure("platform_fault", "held_back", refused.message) from None
    except child.Stopped:
        raise JobStopped() from None
    context.set_stage("uploading")
    files.upload("topology.json", output.topology_path)
    files.upload("display.bin", output.display_path)
    return mesh_result_json(output.result)


def mesh_result_json(made: Any) -> dict[str, Any]:
    """An import's or a mesh's result as the job reports it: a body's row (MeshBody, M20.8a), its
    sweep's record included (a revolved sweep's turn, M20.8b), and the repair's record
    (MeshRepairRecord, M20.9b) leave out what does not apply to them, since the schema gives them
    no nulls."""
    result = made.model_dump(mode="json", by_alias=True)
    quality = result.get("quality") or {}
    if quality.get("bodies"):
        quality["bodies"] = [_without_nulls(row) for row in quality["bodies"]]
    if quality.get("repair") is not None:
        quality["repair"] = _without_nulls(quality["repair"])
    return result


def _without_nulls(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _without_nulls(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_without_nulls(v) for v in value]
    return value


def run_prepare(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Applies a prep recipe to a geometry (SPEC 3.8 rules 2 to 5; M20.3b, ADR-221): the new
    preparation's topology.json, display.bin and model.brep, or, for a preview, only the answer."""
    from .geometry.bonds import tolerance_problem
    from .geometry.importer import ImportFailure
    from .prep import allow, child
    from .prep.importing import PlatformFault
    from .prep.preparing import PrepareFailure, document, prepare_geometry
    from .spec.geometry_schema import Topology
    from .spec.prep_recipe_schema import FoundBond, PrepareParams

    params_in = dict(job.params or {})
    recipe = params_in.get("recipe")
    try:
        # The recipe's own rules are the adapter's (`prep/recipe.py`): it names what it refuses.
        # Strict, as JSON: "yes" is not a preview.
        params = PrepareParams.model_validate_json(
            json.dumps({**params_in, "recipe": {"version": 1, "steps": []}}), strict=True
        )
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_params", f"Prepare parameters: {error}") from None
    if params.bond_tolerance is not None and not params.preview:
        raise JobFailure(
            "platform_fault", "bad_params", "A detection tolerance is for a preview only."
        )
    files = context.require_files()
    context.set_stage("downloading")
    step = files.download("model.step")
    imprint = imported_imprint(files)
    context.set_stage("preparing")
    try:
        output = prepare_geometry(
            step,
            files.workdir / "out",
            params.confirmed_unit,
            recipe,
            preview=params.preview,
            on_event=engine_events(context),
            stopped=context.cancelled.is_set,
            bond_tolerance=params.bond_tolerance,
            imprint=imprint,
        )
    except PrepareFailure as failure:
        raise JobFailure(failure.category, failure.cause, failure.message) from None
    except ImportFailure as failure:
        raise JobFailure("user_fault", failure.cause, failure.message) from None
    except PlatformFault as fault:
        raise JobFailure("platform_fault", fault.cause, fault.message) from None
    except allow.Refused as refused:
        raise JobFailure("platform_fault", "held_back", refused.message) from None
    except child.Stopped:
        raise JobStopped() from None
    if params.bond_tolerance is not None:
        # Re-detect (SPEC 7.1, M20.13a): the bonds of the preparation the recipe makes, found at
        # the asked tolerance. Nothing is uploaded: the API writes them into the setup.
        assert output.topology_path is not None
        found = Topology.model_validate_json(output.topology_path.read_text())
        problem = tolerance_problem(params.bond_tolerance, found.size)
        if problem is not None:
            raise JobFailure("user_fault", "bad_tolerance", problem)
        output.result.bond_tolerance = found.bond_tolerance
        output.result.bonds = [
            FoundBond.model_validate(
                {**bond.model_dump(by_alias=True), "overlap": bond.overlap or 0.0}
            )
            for bond in found.bonds or []
        ]
        result = document(output.result)
        result.pop("mappings", None)
        return result
    result = document(output.result)
    # The schema has no null for mappings: a preview, and a recipe applied without sources, have
    # none, so the field is left out (the API refuses a result that holds null there).
    result.pop("mappings", None)
    if not params.preview:
        assert output.topology_path and output.display_path and output.model_path
        mappings = map_from_sources(params.sources or [], output.topology_path, files, context)
        if params.sources is not None:
            result["mappings"] = mappings
        context.set_stage("uploading")
        files.upload("topology.json", output.topology_path)
        files.upload("display.bin", output.display_path)
        files.upload("model.brep", output.model_path)
    return result


def imported_imprint(files: Files) -> "Imprint | None":
    """The imprint a prepare job repeats (SPEC 3.3, 7.1; M20.26, ADR-253): the one the geometry's
    import made, read from its topology.json. None for a geometry whose import imprinted nothing
    (one imported before M20.26 among them), whose file is read as it was then, and where the API
    does not offer the file (an API from before M20.26, which no imprinting worker runs beside
    for long: `docs/DEPLOYMENT.md` 7.1)."""
    from .prep.preparing import imprint_of
    from .spec.geometry_schema import Topology

    if not files.offers(IMPORTED_TOPOLOGY):
        return None
    try:
        imported = Topology.model_validate_json(files.download(IMPORTED_TOPOLOGY).read_bytes())
    except ValidationError as error:
        raise JobFailure(
            "platform_fault", "bad_topology", f"The geometry's topology.json: {error}"
        ) from None
    return imprint_of(imported)


def map_from_sources(
    sources: "list[PrepareSource]", topology_path: Path, files: Files, context: JobContext
) -> list[dict[str, Any]]:
    """Maps each preparation the geometry's simulations are on to the new one (SPEC 3.8 rule 6;
    M20.3d, ADR-228): reads the nth's topology as ``source-n.json`` and uploads its mapping as
    ``mapping-n.json``; returns each mapping counted. The topologies are the API's own files, so a
    source that is not one is a platform fault."""
    from .prep.remapping import counted, map_preparations
    from .spec.geometry_schema import Topology

    if not sources:
        return []
    context.set_stage("mapping")
    new = json.loads(topology_path.read_text())
    summaries: list[dict[str, Any]] = []
    for index, source in enumerate(sources):
        path = files.download(f"source-{index}.json")
        try:
            old = json.loads(path.read_text())
            Topology.model_validate(old)
        except (ValueError, ValidationError) as error:
            raise JobFailure(
                "platform_fault",
                "bad_source",
                f"The topology of preparation {source.preparation_id} could not be read: {error}",
            ) from None
        mapping = map_preparations(old, new, source.preparation_id)
        written = topology_path.parent / f"mapping-{index}.json"
        written.write_text(json.dumps(mapping, separators=(",", ":")))
        files.upload(f"mapping-{index}.json", written)
        summaries.append(counted(mapping))
    return summaries


#: The stage of the job while each phase of the engine's geometry worker, or of the adapter's own
#: check, runs (the phases of their progress events).
ENGINE_STAGES = {
    "import": "importing",
    "topology": "analysing",
    "tessellate": "tessellating",
    "done": "checking",
    "check": "checking",
    "bonds": "finding bonds",
    "prepare": "preparing",
    "imprint": "imprinting",
}


#: The stage of a mesh job while each phase of the engine's mesh worker, or of the adapter's own
#: checks, runs; any other phase of the engine's is meshing.
MESH_STAGES = {
    "import": "reading the model",
    # A first preparation whose import imprinted it is read with that imprint again (M20.26).
    "imprint": "reading the model",
    "prepare": "reading the model",
    "check": "checking the model",
    "handover": "checking the mesh",
}
#: The topology.json of the geometry's import, which a prepare job reads when the API offers it
#: (M20.26): it says whether the import imprinted touching bodies, to read the file so again.
IMPORTED_TOPOLOGY = "import.json"
#: The prepared model a mesh job reads when the API offers it (M20.3b, M20.4b).
PREPARED_MODEL = "model.brep"


def engine_events(
    context: JobContext, stages: dict[str, str] | None = None
) -> Callable[[dict[str, Any]], None]:
    """Turns the engine's progress and log lines into the job's stage and log (SPEC 4.9 item 2).

    ``stages`` maps a phase to a stage; without it, the geometry job's (ENGINE_STAGES). A mesh
    job's phases that MESH_STAGES does not name are meshing."""

    def on_event(event: dict[str, Any]) -> None:
        kind = event.get("event")
        if kind == "progress":
            phase = str(event.get("phase"))
            stage = ENGINE_STAGES.get(phase) if stages is None else stages.get(phase, "meshing")
            if stage is not None:
                context.set_stage(stage)
            message = event.get("message")
            if message:
                context.log(f"[{float(event.get('progress', 0)):5.1f} %] {message}\n")
        elif kind == "log":
            level = str(event.get("level", "info"))
            prefix = "" if level == "info" else f"{level}: "
            context.log(f"{prefix}{event.get('text', '')}\n")
        elif kind == "error":
            context.log(f"error: {event.get('error', '')}\n")

    return on_event


def message_unit(reference: Any, scaling: float) -> str:
    """The length unit of a mesh's messages when fineness gives its size (M20.4c), so that no size
    was entered in a unit: the unit the user confirmed for the file, whose metres per file unit are
    the import's reading factor times ``scaling`` (``geometry.importer.scaling_for``); else the
    unit the file declares; else millimetres. The topology's ``unit`` is what the import read
    about the file, not a unit, and passing it as one failed every such mesh (M20.10f)."""
    from .units import default_table

    confirmed = reference.unit.reading_factor * scaling
    for symbol, definition in default_table().kinds["length"].units.items():
        if abs(definition.factor - confirmed) <= 1e-9 * confirmed:
            return symbol
    detected = reference.unit.detected_unit
    return detected if detected is not None else "mm"


def mesh_controls(params: Any) -> dict[str, Any]:
    """The mesh settings of MeshParams in metres, as `prep.meshing.mesh_preparation` takes them:
    the global size (None for the maximum fineness gives), its unit for messages, the local sizes
    and the sizing set (M20.4c), and the method set (M20.8a)."""
    from .meshing.mesher import LocalSize
    from .prep.repairing import OFF, TARGET_SICN, Repair
    from .prep.sizing import Divisions, Gap, Region, Sizing
    from .prep.sweeping import DEFAULT_THROUGH_THICKNESS, BodyChoice, Methods
    from .units import to_si

    def metres(q: Any) -> float:
        return to_si(q.value, q.unit, "length")

    def point(p: Any) -> tuple[float, float, float]:
        return (metres(p.x), metres(p.y), metres(p.z))

    size = None if params.size is None else metres(params.size)
    if size is None and params.sizing is None:
        raise ValueError("a mesh without the sizing set needs a size")
    local = tuple(
        LocalSize(
            scope=item.scope,
            tags=tuple(item.tags),
            size=metres(item.size),
            text=f"{item.size.value:g} {item.size.unit}",
            points=tuple(point(p) for p in item.points or []),
            hard=item.behaviour == "hard",
        )
        for item in params.local or []
    )
    sizing = params.sizing
    unit = params.size.unit if params.size is not None else None
    return {
        "size": size,
        # None when fineness gives the size: messages then use the geometry's unit.
        "unit": unit,
        "local": local,
        "sizing": None
        if sizing is None
        else Sizing(
            preset=sizing.preset,
            fineness=sizing.fineness,
            min_size=None if sizing.min_size is None else metres(sizing.min_size),
            curvature=sizing.curvature,
            curvature_angle=sizing.curvature_angle,
            growth=sizing.growth,
            proximity=sizing.proximity,
            cells_across=sizing.cells_across,
            algorithm=sizing.algorithm,
        ),
        "divisions": tuple(Divisions(tuple(d.tags), d.count) for d in params.divisions or []),
        "regions": tuple(
            Region(
                shape=r.shape,
                centre=point(r.centre),
                size=metres(r.size),
                radius=None if r.radius is None else metres(r.radius),
                extents=None if r.extents is None else point(r.extents),
            )
            for r in params.regions or []
        ),
        "gaps": tuple(Gap((g.faces[0], g.faces[1]), g.cells_across) for g in params.gaps or []),
        "methods": None
        if params.method is None and not params.body_methods
        else Methods(
            automatic=params.method == "automatic",
            bodies=tuple(
                BodyChoice(tuple(m.tags), _value(m.method), m.source, m.target)
                for m in params.body_methods or []
            ),
            through_thickness=params.through_thickness or DEFAULT_THROUGH_THICKNESS,
            # Blocks (M20.8c, ADR-309): on unless the setup turns it off.
            blocks=params.blocks is not False,
        ),
        # Automatic repair (M20.9b); a mesh asked for without it, as before M20.9b, has none.
        "repair": OFF
        if params.repair is None
        else Repair(
            automatic=True,
            target_sicn=params.repair.target_sicn or TARGET_SICN,
            target_edge_ratio=params.repair.target_edge_ratio,
        ),
    }


def _value(item: Any) -> str:
    """An enum member's value, or the string itself."""
    return str(getattr(item, "value", item))


def run_mesh(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Meshes a preparation through the engine, behind the adapter (SPEC 4.9, 3.8 rule 5; M20.4b,
    ADR-223) with a global size (M1.6) and local sizes (M2.8): mesh.bin and the mesh's
    display.bin. The preparation's model is its model.brep when the API offers one (a preparation
    a recipe made), and otherwise the geometry's STEP file, read as its import read it."""
    from .meshing.mesher import MeshFailure
    from .prep import allow, child
    from .prep.importing import PlatformFault
    from .prep.meshing import mesh_preparation
    from .spec.geometry_schema import Topology
    from .spec.simulation_schema import MeshParams
    from .units import UnitError

    try:
        params = MeshParams.model_validate(job.params or {})
        controls = mesh_controls(params)
    except (ValidationError, UnitError, ValueError) as error:
        raise JobFailure("platform_fault", "bad_params", f"Mesh parameters: {error}") from None
    files = context.require_files()
    context.set_stage("downloading")
    prepared = files.offers(PREPARED_MODEL)
    if params.preparation_folder is not None and not prepared:
        raise JobFailure(
            "platform_fault",
            "bad_params",
            f"The mesh job names preparation {params.preparation_id} of a recipe "
            f"but offers no {PREPARED_MODEL}.",
        )
    model = files.download(PREPARED_MODEL if prepared else "model.step")
    try:
        reference = Topology.model_validate_json(files.download("topology.json").read_bytes())
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_topology", f"topology.json: {error}") from None
    context.set_stage("meshing")
    if controls["unit"] is None:
        controls["unit"] = message_unit(reference, params.scaling)
    try:
        output = mesh_preparation(
            model,
            reference,
            files.workdir / "out",
            prepared=prepared,
            scaling=params.scaling,
            order=params.order,
            **controls,
            on_event=engine_events(context, MESH_STAGES),
            stopped=context.cancelled.is_set,
        )
    except MeshFailure as failure:
        raise JobFailure(
            failure.category, failure.cause, failure.message, _evidence(failure)
        ) from None
    except PlatformFault as fault:
        raise JobFailure("platform_fault", fault.cause, fault.message, _evidence(fault)) from None
    except allow.Refused as refused:
        raise JobFailure("platform_fault", "held_back", refused.message) from None
    except child.Stopped:
        raise JobStopped() from None
    context.set_stage("uploading")
    files.upload("mesh.bin", output.mesh_path)
    files.upload("display.bin", output.display_path)
    # Each element's quality (M20.9c, ADR-245), only where the API takes it: an API from before
    # offers no URL for it, and the mesh is whole without it.
    if output.quality_path is not None and files.offers("quality.bin", "upload"):
        files.upload("quality.bin", output.quality_path)
    return mesh_result_json(output.result)


def _evidence(failure: Exception) -> dict[str, Any] | None:
    """A mesh failure's evidence as the completion sends it (SPEC 4.5, M20.9d), or None."""
    found = getattr(failure, "evidence", None)
    return None if found is None else found.as_json()


def bond_nodes(tied: list["Tie"]) -> list["BondNodes"]:
    """How each bond's nodes were tied (SPEC 7.1, M20.13a): the run's result lists them, and the
    unmatched ones are a Warning. A bond whose side the setup chose (M20.27, ADR-255) also names
    the face whose mesh is finer by the rule's margin, where the two meshes differ by it; a bond
    left to the rule, or one whose faces are meshed alike, names nothing more."""
    from .spec.simulation_schema import BondNodes as Nodes

    return [
        Nodes(
            faces=[tie.bond[0], tie.bond[1]],
            slave=tie.slave,
            nodes=tie.nodes,
            tied=tie.tied,
            held=tie.held,
            shared=tie.shared,
            unmatched=tie.off,
            finer=tie.finer_by_mesh if tie.chosen else None,
        )
        for tie in tied
    ]


def chosen_side_notes(tied: list["Tie"]) -> list[str]:
    """A line of the run's log for each bond whose slave face the setup names though the mesh
    is finer on the other face (SPEC 7.1 UX item 3: the slave is the finer face; M20.27,
    ADR-255): the user swapped the pair, the deck follows the choice, and the log says what it
    costs. Nothing for a bond left to the rule, one whose chosen face is the finer, or one whose
    two faces are meshed alike, where the rule names a face by area or tag and either side gives
    the same accuracy."""
    return [
        f"[ClearFEA] Warning: bond of faces {tie.bond[0]} and {tie.bond[1]}: face {tie.slave} "
        f"follows face {tie.master} by the setup's choice. The mesh is finer on face "
        f"{tie.master}, which the automatic rule would have made follow. With the coarser face "
        "following, the bond is softer than it should be and carries less heat: displacements "
        "beyond the bond, the heat through it and the stresses near it are less accurate.\n"
        for tie in tied
        if tie.chosen and tie.finer_by_mesh == tie.master
    ]


def hourglass_notes(spec: "SimulationSpec", mesh: "VolumeMesh") -> list[str]:
    """A line of the run's log for each Warning the deck writes about 20-node hexahedra with
    reduced integration held or loaded on edges (ADR-214, M21.3, ADR-296): the deck's comment
    alone reaches no one, and a line load on a body one element across in two directions can
    solve to displacements of no meaning. The report lists them (its Warnings section)."""
    from .deck import solved_setup
    from .deck.elements import full_integration, hourglass_warnings

    solved = solved_setup(spec)  # suppressed items are not solved (M21.9)
    return [
        f"[ClearFEA] Warning: {warning}\n"
        for warning in hourglass_warnings(solved, mesh, full_integration(solved))
    ]


def run_solve(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Solves a run: deck from the frozen spec and the mesh, CalculiX, results (M1.8), and the
    viewer's surface and field files (M1.9) and the fields at every node for cut planes (M3.4)."""
    from .deck import DeckError, generate_deck, solved_setup
    from .deck.cases import has_load_cases
    from .deck.generator import DEFAULT_SOLVER, SOLVER_NAMES, frequency_range
    from .meshing.volume import UnsupportedElements, read_volume_mesh
    from .report.labels import SOLVER_LABELS
    from .results import DatError, FrdError, read_results, write_viewer_files
    from .results.modal import NoModesInRange, rigid_modes_found
    from .solver import run_calculix, slot_threads, solver_threads
    from .spec.simulation_schema import RigidModes, SolveParams
    from .versions import calculix_version

    try:
        params = SolveParams.model_validate(job.params or {})
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_params", f"Solve parameters: {error}") from None
    calculix = calculix_version()
    if calculix is None:
        raise JobFailure("platform_fault", "solver_missing", "CalculiX (ccx) is not installed.")
    files = context.require_files()
    context.set_stage("downloading")
    try:
        mesh = read_volume_mesh(files.download("mesh.bin"))
    except ValueError as error:
        raise JobFailure("platform_fault", "bad_mesh", f"mesh.bin: {error}") from None
    context.check_stopped()
    context.set_stage("writing input")
    tied: list[Tie] = []
    rigid: list[int] = []
    try:
        deck_text = generate_deck(params.spec, mesh, ties_out=tied, rigid_out=rigid)
    except DeckError as error:
        raise JobFailure("user_fault", "setup_invalid", str(error)) from None
    except UnsupportedElements as error:
        # The deck (M20.5a to M20.6a) and the result reader (M20.7a) take 20-node hexahedra
        # beside tetrahedra; what they do not take (an 8-node hexahedron) is refused here, before
        # anything runs, as no fault of the user's (the mesh job writes 20-node hexahedra only,
        # M20.8a).
        raise JobFailure("platform_fault", "unsupported_elements", str(error)) from None
    bonds = bond_nodes(tied)
    for note in hourglass_notes(params.spec, mesh):
        context.log(note)
    for note in chosen_side_notes(tied):
        context.log(note)
    for bond in bonds:
        if bond.unmatched:
            # SPEC 7.1: the count of unmatched slave nodes, reported as a Warning (M20.13a).
            context.log(
                f"[ClearFEA] Warning: bond of faces {bond.faces[0]} and {bond.faces[1]}: "
                f"{bond.unmatched} of the {bond.nodes} nodes of face {bond.slave} are farther "
                "from the other face than the detection tolerance and are not tied.\n"
            )
    work = files.workdir / "solve"
    work.mkdir()
    deck = work / "job.inp"
    deck.write_text(deck_text, encoding="utf-8")
    context.check_stopped()
    context.set_stage("solving")
    solver = params.spec.solver or DEFAULT_SOLVER
    # PaStiX runs on its slot's threads, or on the run's own count where it names one (the
    # verification account's host benchmark, M23.4a); every other solver on one (M23.5b, ADR-378).
    slot = slot_threads()
    threads = solver_threads(solver, params.threads, slot, params.machine)
    if threads > 1:
        context.log(f"[ClearFEA] {SOLVER_LABELS[solver]} runs on {threads} threads.\n")
    started = time.monotonic_ns()
    run = run_calculix(
        deck,
        context.log,
        context.cancelled,
        machine=params.machine,
        solver=solver,
        threads=threads,
        on_progress=context.set_progress,
    )
    context.peak_memory_bytes = run.peak_memory_bytes
    fallback = params.fallback_solver
    if run.crashed and fallback is not None and fallback != solver:
        # A crash, not the setup: solved again with the fallback solver, which gives the same
        # answers (ADR-048), in a folder of its own; the crashed solve's time is not charged
        # (M12.2, ADR-108). The run record names the solver that solved it.
        context.uncharged_ns += time.monotonic_ns() - started
        context.log(
            f"\n[ClearFEA] {SOLVER_LABELS[solver]} stopped with signal {-(run.returncode or 0)}, "
            f"a crash in the solver, not a problem in your setup. Solving again with "
            f"{SOLVER_LABELS[fallback]}, which gives the same results; the time of the crashed "
            "solve is not charged.\n"
        )
        try:
            deck_text = generate_deck(params.spec, mesh, solver=SOLVER_NAMES[fallback])
        except DeckError as error:
            raise JobFailure("user_fault", "setup_invalid", str(error)) from None
        except UnsupportedElements as error:
            raise JobFailure("platform_fault", "unsupported_elements", str(error)) from None
        work = files.workdir / f"solve-{fallback}"
        work.mkdir()
        deck = work / "job.inp"
        deck.write_text(deck_text, encoding="utf-8")
        context.check_stopped()
        solver = fallback
        threads = solver_threads(solver, params.threads, slot, params.machine)
        run = run_calculix(
            deck,
            context.log,
            context.cancelled,
            machine=params.machine,
            solver=solver,
            threads=threads,
            on_progress=context.set_progress,
        )
        context.peak_memory_bytes = max(
            (m for m in (context.peak_memory_bytes, run.peak_memory_bytes) if m is not None),
            default=None,
        )
    if run.cancelled:
        # The deck and the log so far stay with the cancelled run, for its owner to look at.
        context.set_stage("uploading")
        try:
            files.upload("deck.inp", deck)
            files.upload("solver.log", run.log_path)
        except ApiError:
            pass  # The run ends cancelled either way; it just has no files to show.
        raise JobStopped()
    context.set_stage("uploading")
    files.upload("deck.inp", deck)
    files.upload("solver.log", run.log_path)
    if run.out_of_memory:
        # Who pays is the API's call: it knows whether the size was chosen against the
        # recommendation (ADR-082). The message is replaced there.
        limit = params.machine.memory_limit_bytes if params.machine else None
        raise JobFailure(
            "platform_fault",
            "out_of_memory",
            "CalculiX ran out of memory" + (f" (limit {limit / 2**30:.1f} GiB)." if limit else "."),
        )
    if run.singular():
        # The user's setup, so the time is charged (docs/ARCHITECTURE.md, failure classification).
        raise JobFailure(
            "user_fault",
            "singular_matrix",
            "The solver found the model free to move: its stiffness matrix is singular, so part of "
            "it is held by no support and no bond. Check that every body is held or bonded to a "
            "held body, and that each bond is large enough to stop it turning, then run again.",
        )
    errors = run.errors()
    if run.returncode != 0 or errors:
        detail = errors[0] if errors else f"exit status {run.returncode}"
        raise JobFailure(
            "platform_fault", "solver_error", f"CalculiX stopped on the deck: {detail}"
        )
    context.set_stage("reading results")
    frd, dat = work / "job.frd", work / "job.dat"
    try:
        if has_load_cases(solved_setup(params.spec)):
            # One step per load case (M21.4, ADR-317): each read as a run of its own, then the
            # combinations, each set's viewer files written as it is read.
            result, viewer_files = read_load_cases(params.spec, mesh, frd, dat, calculix, work)
        else:
            fields, result = read_results(params.spec, mesh, frd, dat, calculix)
            context.set_stage("writing result files")
            viewer = write_viewer_files(mesh, fields, work)
            viewer_files = [
                ("surface.bin", viewer.surface_path),
                ("fields.bin", viewer.fields_path),
                ("nodes.bin", viewer.nodes_path),
            ]
    except NoModesInRange as error:
        # The setup's frequency range held none of the modes the solver found (M21.9, ADR-312):
        # the owner's choice, so the time counts.
        raise JobFailure("user_fault", "no_frequencies_in_range", str(error)) from None
    except (OSError, FrdError, DatError) as error:
        raise JobFailure("platform_fault", "results_unreadable", str(error)) from None
    context.set_stage("uploading")
    files.upload("results.frd", frd)
    files.upload("results.dat", dat)
    for name, path in viewer_files:
        files.upload(name, path)
    result.solver = solver
    result.threads = threads
    if bonds:
        result.bonds = bonds
    # A frequency range with a lower bound above zero leaves the rigid-body modes out by design,
    # so they cannot be counted against the supports (M21.9, ADR-312).
    lower = frequency_range(params.spec)[0] if params.spec.analysis == "modal" else None
    if rigid and result.frequencies is not None and not (lower is not None and lower > 0.0):
        # The rigid-body modes the supports leave, against those the solve found (SPEC 2.2.2,
        # 11.1; M21.8, ADR-310).
        result.rigid_modes = RigidModes(
            expected=rigid[0], found=rigid_modes_found(result.frequencies, rigid[0])
        )
    # Optional parts of the summary (the safety factor) are left out when absent, not null.
    return result.model_dump(mode="json", by_alias=True, exclude_none=True)


def read_load_cases(
    spec: "SimulationSpec", mesh: "VolumeMesh", frd: Path, dat: Path, calculix: str, work: Path
) -> tuple["SolveResult", list[tuple[str, Path]]]:
    """A run of load cases' summary and viewer files (M21.4, ADR-317): its summary is its first
    load case's, with every set's (``resultSets``); surface.bin once, and each set's fields
    (results.surface.write_set_files) written as the set is read, so that only one set's fields
    are held. Raises what results.cases.read_result_sets raises."""
    from .geometry.display import write_display
    from .results.cases import read_result_sets
    from .results.surface import extract_surface, write_set_files
    from .spec.simulation_schema import ResultSet

    surface = extract_surface(mesh)
    surface_path = work / "surface.bin"
    write_display(surface_path, surface.patches)
    out: list[tuple[str, Path]] = [("surface.bin", surface_path)]
    sets: list[ResultSet] = []
    for found in read_result_sets(spec, mesh, frd, dat, calculix, work / "sets"):
        fields_path, nodes_path = write_set_files(surface, found.fields, work, found.number)
        out += [(fields_path.name, fields_path), (nodes_path.name, nodes_path)]
        sets.append(
            ResultSet(
                set=found.number, kind=found.kind, id=found.id, name=found.name, result=found.result
            )
        )
    first = sets[0].result.model_copy(update={"result_sets": sets})
    return first, out


#: Why the report lists a raw output file it was offered but could not download (M21.12).
UNREADABLE_RUN_FILE = "Could not be read from storage when the report was made"


def report_run_files(
    files: Files, run: dict[str, Any]
) -> tuple["RunFiles", "DeckSummary | None", str | None]:
    """The run's stored files for its report (M21.12, ADR-305): each one the API offers is
    downloaded and hashed, the solver input is read for its keywords and the log kept for its
    warnings; a large result file or mesh is deleted once hashed. A file the run never stored, or
    raw output removed after its keeping time, or raw output the store no longer gives, is
    listed with why it was not read."""
    from .report.content import report_date
    from .report.sections import RUN_FILES, RunFiles, StoredFile, hash_file, read_deck_file

    stored = run.get("files") or []
    removed = (run.get("rawOutput") or {}).get("removedAt")
    listed: list[StoredFile] = []
    deck = None
    log = None
    for name in RUN_FILES:
        on_run = name == "mesh.bin" or name in stored
        if not on_run:
            listed.append(StoredFile(name, missing="Not stored for this run"))
            continue
        if not files.offers(name):
            if name in ("results.frd", "results.dat") and removed:
                missing = f"Removed on {report_date(removed)}, after the raw output's keeping time"
            else:
                missing = "Not offered to the report job"
            listed.append(StoredFile(name, missing=missing))
            continue
        try:
            path = files.download(name)
        except AccessBlocked:
            raise
        except ApiError:
            # The sweep may take the raw output away after the report was asked for; the reason
            # is said without the error's text, which holds the signed address.
            if name not in ("results.frd", "results.dat"):
                raise
            (files.workdir / name).unlink(missing_ok=True)
            listed.append(StoredFile(name, missing=UNREADABLE_RUN_FILE))
            continue
        size, digest = hash_file(path)
        listed.append(StoredFile(name, size=size, sha256=digest))
        if name == "deck.inp":
            deck = read_deck_file(path)
        elif name == "solver.log":
            log = path.read_text(encoding="utf-8", errors="replace")
        if name in ("results.frd", "mesh.bin", "results.dat"):
            path.unlink()
    return RunFiles(listed), deck, log


def run_report(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
    """Makes a run's Word report (M7.3) from the parameters the API built, the run's figures,
    the user's logo, the geometry's topology.json, the run's solver log and, since M21.12, its
    solver input and stored files, which it hashes: report.docx, and its PDF printed from it
    (M7.4): report.pdf."""
    from .report.content import build_report
    from .report.docx import printable, write_docx
    from .report.pdf import PdfError, PdfStopped, write_pdf
    from .spec.geometry_schema import Topology
    from .spec.report_schema import ReportJobParams, ReportJobResult
    from .units import UnitError

    try:
        # Text typed into the report options or the setup may hold a character a Word file cannot
        # (a vertical tab pasted from a word processor): it is taken out, never a reason to fail.
        params = ReportJobParams.model_validate(printable(job.params or {}))
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_params", f"Report parameters: {error}") from None
    files = context.require_files()
    context.set_stage("downloading")
    try:
        topology = Topology.model_validate_json(files.download("topology.json").read_bytes())
    except ValidationError as error:
        raise JobFailure("platform_fault", "bad_topology", f"topology.json: {error}") from None
    run_files, deck, log = report_run_files(files, (job.params or {}).get("run") or {})
    for figure in params.figures:
        files.download(figure.file)
    if params.logo is not None:
        files.download("logo")
    # A report is asked to stop at its time limit (M24.17): between its stages, and LibreOffice
    # while it runs.
    context.check_stopped()
    context.set_stage("writing the report")
    try:
        document = build_report(params, topology, log, deck, run_files)
    except (ValidationError, UnitError, ValueError) as error:
        raise JobFailure(
            "platform_fault", "bad_run", f"The run cannot be reported: {error}"
        ) from None
    path = files.workdir / "report.docx"
    placed = write_docx(document, files.workdir, path, params.generated_at)
    context.check_stopped()
    context.set_stage("printing the PDF")
    pdf = files.workdir / "report.pdf"
    try:
        write_pdf(path, pdf, stopped=context.cancelled.is_set)
    except PdfError as error:
        raise JobFailure("platform_fault", "pdf_failed", f"The PDF: {error}") from None
    except PdfStopped:
        raise JobStopped() from None
    context.set_stage("uploading")
    files.upload("report.docx", path)
    files.upload("report.pdf", pdf)
    result = ReportJobResult(
        size_bytes=path.stat().st_size, pdf_size_bytes=pdf.stat().st_size, figures=placed
    )
    return result.model_dump(mode="json", by_alias=True)


HANDLERS: dict[str, Handler] = {
    "noop": run_noop,
    "import": run_import,
    "prepare": run_prepare,
    "mesh": run_mesh,
    "solve": run_solve,
    "report": run_report,
}
