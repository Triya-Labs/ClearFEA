# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tier D of SPEC 19.1 (M24.10, ADR-282): CalculiX's own test decks, run on the pinned solver
build the way CalculiX's `compare` script runs them, and held to the record of that build. The
decks are fetched at run time by their pinned SHA-256 and never committed."""
