# SPDX-License-Identifier: AGPL-3.0-or-later
"""CalculiX 2.21's reading of a deck's lines, for the deck tests (M24.26, ADR-385).

A port of the part of readinput.c that stores the lines and of splitline.f, buffer and all: the
solver reads each line into one buffer of 1,320 bytes and takes its blanks out in place, so what
earlier lines left behind the end of the present one is still there. Two things follow that the
text of a deck does not show, and the deck tests hold every deck to them:

- a line longer than 1,319 bytes is read as two, and the second part of a comment is then a data
  line of the keyword above it;
- *INITIAL CONDITIONS is split at its commas while still in the buffer, with no blank put after
  it, so the split reads on into the rest of earlier lines up to the first blank.
"""

BUFFER = 1320
ENTRIES = 16


class ReadError(ValueError):
    """CalculiX stops at the line: "there should not be more than 16 entries in a line"."""


def split(text: bytes) -> list[bytes]:
    """splitline.f: the comma-separated entries of ``text`` up to its first blank."""
    end = text.find(b" ")
    entries = (text if end < 0 else text[:end]).split(b",")
    # After the sixteenth comma only commas may follow before the blank.
    if any(entries[ENTRIES:]) and end >= 0:
        raise ReadError(text[:end].decode("utf-8", errors="replace"))
    return entries[:ENTRIES]


def read(deck: str) -> list[bytes]:
    """The lines CalculiX keeps of ``deck``: no comments, no blanks (but in the heading)."""
    raw = deck.encode("utf-8")
    buffer = bytearray(BUFFER)
    kept: list[bytes] = []
    at = 0
    heading = False
    while at < len(raw):
        # fgets(buff, 1320, file): up to and with the line's end, at most 1,319 bytes, then a zero.
        end = raw.find(b"\n", at, at + BUFFER - 1)
        got = raw[at : at + BUFFER - 1 if end < 0 else end + 1]
        at += len(got)
        buffer[: len(got) + 1] = got + b"\0"
        if heading and got[:1] == b"*" and got[1:2] != b"*":
            heading = False
        line = got.split(b"\0")[0].rstrip(b"\r\n")
        if not heading:
            line = line.replace(b" ", b"").replace(b"\t", b"")
        buffer[: len(line)] = line
        if not line or line.startswith(b"**"):
            continue
        if not heading:
            line = line.upper()
            buffer[: len(line)] = line
        heading = heading or line.startswith(b"*HEADING")
        kept.append(line)
        if line.startswith(b"*INITIALCONDITIONS"):
            split(bytes(buffer))
        elif not heading:
            split(line + b" ")
    return kept
