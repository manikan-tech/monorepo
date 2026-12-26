# barrel-jeans

High-waisted barrel jeans simulated in CLO3D from their own graded pattern. Sizes
XS to XL (flat waist 32.75, 35.75, 39.25, 42.75, 46.75 cm) on women's bodies:
waist 62, 70, 78, 86, 95 cm and height 155, 165, 175 cm.

42 of the 75 combinations were simulated. The others are sizes far too small or far too
big for the body, and use the nearest simulated waist of the same size.

- `template.npz`: size S on the 70 cm waist, 165 cm body, and its flat pattern
- `ref_body.npz`: that body
- `delta_library.npz`: simulated jeans minus `PantsCutDraper.kinematic_fit()`, in
  metres, with the grid's axes and `filled` (which places were not simulated)
- `fabric_*.jpg`: dark indigo, washed black, light blue, ecru and mocha
- `pattern.npz`: edge lengths of the flat pattern in every size, for the fit report
- `male/delta_library.npz`: the same jeans simulated on men: waist 70, 78, 86, 95,
  104 cm and height 165, 176, 188 cm. 28 of the 75 combinations were simulated, the
  ones a man can wear; the others use the nearest one of the same size. On two men
  outside the grid the result was 10 to 11 mm from CLO3D's own simulation on average
  (53 mm with the women's bakes).
