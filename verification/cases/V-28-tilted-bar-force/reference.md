# V-28 Tilted bar pulled along a local axis: reference values

## Model

V-26's quarter of a 20 mm × 20 mm aluminium bar, L = 200 mm long along its own x axis, its section 0 ≤ y ≤ 10 mm, 0 ≤ z ≤ 10 mm in its own axes, turned 30° about the global z axis and then 25° about the global x axis, both through the origin (`geometry.py`). Its own axes are the columns of R = Rx(25°) Rz(30°):

- e1 = (0.866025, 0.453154, 0.211309), along the bar
- e2 = (−0.5, 0.784886, 0.365998)
- e3 = (0, −0.422618, 0.906308)

so no face lies on a global plane. The spec's coordinate system "Bar axes" (M16.1, ADR-138) has its x direction along e1 and e2 as its direction in the x-y plane. The faces local y = 0 and z = 0 are on one frictionless support (the symmetry planes, each held along its own tilted normal). The start face (local x = 0) has a prescribed displacement x = 0 in the bar's axes, with y and z free; the end face carries a force of 1000 lbf along the bar's x axis, entered as (1000 lbf, 0 N, 0 kN) in the bar's axes. E = 10,000 ksi, ν = 0.33, entered in ksi, as in V-26.

The case checks that a force and a prescribed displacement given in a local coordinate system act along its axes: the same bar along the global x axis is V-26, whose closed form below is unchanged by the turn.

## Closed form

The supports hold only what a uniformly stretched bar does anyway, so the stress is uniaxial along e1 and uniform (any strength-of-materials text):

- σ = F / A = 4448.22 N / 100 mm² = 44.4822 MPa, the only principal stress other than zero, so von Mises and σ1 are 44.4822 MPa everywhere
- in global axes the stress tensor is σ e1 e1ᵀ: σxx = σ e1x² = 33.3617 MPa, σyy = σ e1y² = 9.13435 MPa, σzz = σ e1z² = 1.98620 MPa, σxy = σ e1x e1y = 17.4567 MPa, σyz = σ e1y e1z = 4.25942 MPa, σzx = σ e1z e1x = 8.14020 MPa
- the strain along the bar is ε = σ / E = 6.4516 × 10⁻⁴, so the end moves δ = ε L = 0.129032 mm along e1; its corner on the bar's axis (local y = z = 0, at 200 e1 mm = (173.2051, 90.6308, 42.2618) mm) does not move sideways, so it moves δ e1 = (0.111745, 0.0584714, 0.0272656) mm
- the start holds the bar along e1 only and carries the whole pull: its reaction is −F e1 = (−866.025, −453.154, −211.309) lbf; the symmetry planes carry nothing

## Tolerances

0.1 percent everywhere. A uniform stress and a linear displacement field are reproduced exactly by quadratic tetrahedra, so the only error is the six significant digits CalculiX writes to its result file (ADR-030) and the six digits of the axes in `spec.json`. The corner is read through a 0.1 mm box around it, which holds that one surface vertex.
