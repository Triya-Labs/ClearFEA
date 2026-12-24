# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the report calls each analysis, solver, support and load kind and section (M7.3).

The same names the setup shows, from packages/spec/src (simulation.ts, estimator.ts and
reportOptions.ts); tests/test_report_labels.py checks every one is still written there, so the
report and the app cannot drift apart.
"""

ANALYSIS_KINDS: dict[str, str] = {
    "linear_static": "Linear static",
    "steady_thermal": "Steady-state thermal",
    "thermal_stress": "Thermal stress",
    "modal": "Modal",
}

SOLVER_LABELS: dict[str, str] = {
    "pastix": "PaStiX",
    "spooles": "SPOOLES",
    "iterative_cholesky": "Iterative Cholesky",
    "iterative_scaling": "Iterative scaling",
}

SUPPORT_KINDS: dict[str, str] = {
    "fixed": "Fixed support",
    "displacement": "Prescribed displacement",
    "frictionless": "Frictionless support",
    "elastic": "Elastic support",
    "cylindrical": "Cylindrical support",
    "symmetry": "Symmetry",
}

LOAD_KINDS: dict[str, str] = {
    "pressure": "Pressure",
    "force": "Force",
    "remote": "Remote load",
    "hydrostatic": "Hydrostatic pressure",
    "pressure_formula": "Pressure by formula",
    "bearing": "Bearing load",
    "line": "Line load",
    "gravity": "Gravity",
    "acceleration": "Acceleration",
    "centrifugal": "Rotational velocity",
    "temperature": "Temperature change",
    "fixed_temperature": "Fixed temperature",
    "heat_flux": "Heat flux",
    "heat_flow": "Heat flow",
    "convection": "Convection",
    "radiation": "Radiation",
    "heat_generation": "Heat generation",
    "insulated": "Perfectly insulated",
}

#: Section headings, as reportSectionLabels names them, without the options' explanations, in
#: SPEC 12.2's order (M21.12, ADR-305), with the Summary's two (M25.9, ADR-356).
SECTION_TITLES: dict[str, str] = {
    "keyResults": "Key results",
    "project": "Project and revision",
    "revisions": "Revisions and sign-off",
    "scope": "Scope and objective",
    "assumptions": "Assumptions",
    "codes": "Codes and standards referenced",
    "model": "Model",
    "geometry": "Geometry and units",
    "materials": "Materials",
    "mesh": "Mesh statistics",
    "connections": "Connections",
    "loadsSupports": "Loads and supports",
    "analysisSettings": "Analysis settings",
    "solver": "Solver settings and versions",
    "warnings": "Run warnings",
    "reactions": "Reaction and balance check",
    "extremes": "Minimum and maximum tables",
    "results": "Result plots",
    "linearisation": "Linearisation tables",
    "conclusion": "Conclusion",
    "appendix": "Appendix",
}
