# T-shirt drapes simulated in CLO3D

Five sizes (S to XXL, flat chest 52, 56, 60, 64, 68 cm) on 45 male bodies: chest
84 to 116 cm, height 162, 175 and 188 cm, and a normal, +8 cm or +16 cm waist.
225 simulations in all, put on one shared mesh of 4,953 points.

- `template.npz`: size L on the middle body (100 cm chest, 175 cm tall)
- `ref_body.npz`: that body
- `delta_library.npz`: simulated shirt minus `PhysicsDraper.kinematic_fit()`, in
  metres, with the grid's axes stored next to it

Set `MANIKAN_TEE_LIBRARY=tshirt_physics` to go back to the earlier Blender bakes.
