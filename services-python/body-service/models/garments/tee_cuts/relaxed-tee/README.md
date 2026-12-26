# relaxed-tee

A relaxed crew-neck tee simulated in CLO3D. Five sizes (S to XXL, flat chest 52,
56, 60, 64, 68 cm) on 45 male bodies: chest 84 to 116 cm, height 162, 175 and
188 cm, and a normal, +8 cm or +16 cm waist. 225 simulations in all, put on one
shared mesh of 4,953 points.

- `template.npz`: size L on the middle body (100 cm chest, 175 cm tall)
- `ref_body.npz`: that body
- `delta_library.npz`: simulated shirt minus `PhysicsDraper.kinematic_fit()`, in
  metres, with the grid's axes stored next to it
- `pattern.npz`: edge lengths of the flat pattern in every size, for the fit report
- `female/delta_library.npz`: the same tee simulated on 15 women in every size: chest
  80, 88, 97, 107, 118 cm and height 155, 165, 176 cm. On two women outside the grid
  the result was 3 to 4 mm from CLO3D's own simulation on average (20 mm with the
  men's bakes).
