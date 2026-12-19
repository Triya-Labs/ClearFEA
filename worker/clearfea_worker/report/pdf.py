# SPDX-License-Identifier: AGPL-3.0-or-later
"""Turns the Word report into its PDF (M7.4, ADR-078).

The PDF is the DOCX printed by LibreOffice Writer, so its pages are the Word file's pages: the same
sections, tables, figures, headers and "Page n of N" footers, with nothing laid out twice. Pictures
are kept lossless, so a contour plot is not blurred by JPEG. Each conversion uses its own
LibreOffice profile in a temporary folder, so two jobs never share one.
"""

import contextlib
import os
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

#: The LibreOffice program; CLEARFEA_SOFFICE names another.
SOFFICE = "soffice"
#: Longest a conversion may take. A report of a hundred figures converts in well under a minute.
TIMEOUT_S = 300
#: Writer's PDF export with pictures kept as they are (PNG figures stay PNG, not JPEG).
EXPORT_FILTER = 'pdf:writer_pdf_Export:{"UseLosslessCompression":{"type":"boolean","value":"true"}}'


#: How often a conversion asks whether its job was asked to stop.
POLL_S = 0.5


class PdfError(Exception):
    """The PDF could not be made; the message says why."""


class PdfStopped(Exception):
    """The conversion was ended because its job was asked to stop (M24.17)."""


def soffice() -> str:
    return os.environ.get("CLEARFEA_SOFFICE") or SOFFICE


def write_pdf(
    docx: Path,
    path: Path,
    timeout_s: float = TIMEOUT_S,
    stopped: Callable[[], bool] = lambda: False,
) -> None:
    """Writes the PDF of the Word report `docx` to `path`. ``stopped`` is asked every POLL_S
    while LibreOffice runs; once it answers True, LibreOffice is killed and PdfStopped raised."""
    program = shutil.which(soffice())
    if program is None:
        raise PdfError(f"LibreOffice ({soffice()}) is not installed on this worker.")
    with tempfile.TemporaryDirectory(prefix="clearfea-pdf-") as tmp:
        work = Path(tmp)
        out = work / "out"
        command = [
            program,
            f"-env:UserInstallation={(work / 'profile').as_uri()}",
            "--headless",
            "--norestore",
            "--nolockcheck",
            "--convert-to",
            EXPORT_FILTER,
            "--outdir",
            str(out),
            str(docx),
        ]
        process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            text=True,
            env={**os.environ, "HOME": tmp},
            # A group of its own: `soffice` is a script that starts the program, which would
            # outlive a kill of the script alone and keep this call waiting on its output.
            start_new_session=True,
        )
        deadline = time.monotonic() + timeout_s
        while True:
            try:
                said_out, said_err = process.communicate(timeout=min(POLL_S, timeout_s))
                break
            except subprocess.TimeoutExpired:
                late = time.monotonic() >= deadline
                if not late and not stopped():
                    continue
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                process.communicate()
                if late:
                    raise PdfError(f"LibreOffice took longer than {timeout_s:g} s.") from None
                raise PdfStopped() from None
        made = out / f"{docx.stem}.pdf"
        if process.returncode != 0 or not made.is_file():
            said = (said_err or said_out).strip()[-500:]
            raise PdfError(
                f"LibreOffice made no PDF (exit {process.returncode})"
                + (f": {said}" if said else ".")
            )
        if made.read_bytes()[:5] != b"%PDF-":
            raise PdfError("LibreOffice wrote a file that is not a PDF.")
        shutil.move(made, path)
