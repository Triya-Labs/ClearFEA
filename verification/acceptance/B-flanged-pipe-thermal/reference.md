# B Thermal stress in a thick-walled flanged pipe: reference values

## Model

A quarter of one half of an 800 mm flanged pipe, cut at its mid-length: bore radius a = 100 mm, outside radius b = 150 mm, 400 mm long, with an integral flange of outside radius 230 mm over its last 60 mm. The two cut faces and the mid-length plane are frictionless supports (the pipe's symmetry); the flange's end face is free, so the pipe can grow along its axis. Hot fluid in the bore, 2000 W/(m²·K) to 280 °C; cooling on every outside face, 500 W/(m²·K) to 30 °C. Stress-free at 20 °C. Everything here is an original design made for this project, with round case values for the steel; the full design is in `model.md` beside this file.

The material's properties vary with temperature, each linear between 20 °C and 300 °C: E from 200 to 182 GPa, the mean expansion coefficient from 11.5 to 12.9 µm/(m·K), the conductivity from 50 to 44 W/(m·K); ν = 0.3.

The run is a thermal stress analysis: a steady heat step, then a static step on its temperatures. The case checks the temperatures and the thermal stresses through the wall away from the flange, where the pipe is a long thick cylinder.

## Reference

The flange's effect dies out within about 2.5 √(R t) ≈ 200 mm of it, so between z = 30 and 90 mm the wall is a long cylinder with free ends. `through_wall.py` beside this file solves it.

**Temperatures.** With the conductivity linear in temperature, the radial heat flow through the wall is exactly that of the conductivity at the mean wall temperature (the Kirchhoff transform). The bore's film, the wall and the outside film in series, 1 / (2π a hᵢ) + ln(b/a) / (2π k̄) + 1 / (2π b hₒ) per metre, give k̄ = 46.283 W/(m·K), T(a) = 233.864 °C at the bore and T(b) = 153.029 °C at the outside.

**Stresses.** The hollow cylinder with free ends of Timoshenko and Goodier (*Theory of Elasticity*, section 150), with the thermal strain α(T) (T − 20 °C) through the wall and E varying with the temperature, solved by integrating radial equilibrium and Hooke's law across the wall in generalised plane strain (σr = 0 at both surfaces and no net axial force). At the bore σθ = −164.51 MPa, σz = −164.36 MPa and von Mises 164.43 MPa; at the outside σθ = 123.87 MPa, σz = 123.76 MPa and von Mises 123.82 MPa. With E constant at its value at the mean wall temperature, the closed form is about 1 percent from these.

The hoop stress is read as σxx in a 3 mm band beside the cut x = 0, where the hoop direction is within 2° of x. The comparison with an independent FreeCAD model is in `hand_checks.md`; it is not graded here.

## Tolerances

- Temperatures: 0.2 percent of the absolute temperature, about 1 K.
- Stresses: 3 percent at both meshes, room for the bore's surface values, extrapolated from the integration points through the steepest gradient.
