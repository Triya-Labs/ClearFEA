# SPDX-License-Identifier: AGPL-3.0-or-later
"""Families of generated parts for the engine corpus tier (SPEC 19.5; M20.18a, ADR-239).

A family is a recipe and a list of steps along one difficulty; every part carries its truth and
its expected outcome. `python -m families` writes the parts; `python -m harness.families` runs
them through ClearFEA's import and mesh jobs and judges every row. See README.md.
"""
