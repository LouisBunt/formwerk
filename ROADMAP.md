# Roadmap

To be upfront: Formwerk is built and tested **for Linux first**. Everything else is help-wanted territory.
What is already in a version is listed in the [CHANGELOG](CHANGELOG.md).

## Works today

- Direct modeling on real solids (OpenCascade): extrude, revolve, loft, sweep, split, draft, ribs, 3D ISO threads,
  variable fillets, asymmetric/angle chamfers, direct face editing & healing, splines/3D helix/cylindrical wrap, sheet
  metal flanges & 1:1 flat-pattern DXF/SVG unfold, shell, booleans, sketches with constraints and global parameters (`fx`).
- Freeform & organic 3D modeling: Catmull-Clark SubD cages with edge creases, elastic 3D FFD lattices, 60-FPS live BVH
  sculpting brushes (including Bevel Edge & Freeze mask), target-form conforming with padding shield, isotropic
  remeshing, seam smoothing, QEM decimation and watertight CAD ↔ Freeform booleans.
- Assemblies: linked components and instances, DIN/ISO & mechanical standard parts, kinematic joints, motion links and
  exploded views.
- Technical 2D drawings (vector PDF, SVG, DXF with 4 views, hatched section `A–A`, `Detail Z`, BOM balloons and ISO
  fits/tolerances), material mass, 3D center of gravity, moments of inertia and CSV/Markdown bill of materials.
- Parametric generators as plugins (enclosures, Gridfinity, stacking boxes, pegboard, decor, Cosplay, vase, knob …).
- Mesh workshop: check STL files, thicken open shells, split them, STL → body.
- Import and export: 3MF (also as the project format), STL, STEP, OBJ, DXF, SVG, PDF and more.
- Remote control with `formwerk-cli` and the MCP server ([docs/remote-control.md](docs/remote-control.md)).
- Packages for Linux: AppImage, pacman package and the setup `Formwerk-Setup-<version>.run`.

## Planned

- **Update notice via GitHub Releases:** the app reports by itself when a new version has been released.
- **Release workflow in GitHub Actions:** packages are built automatically on a version tag and attached to the
  release.
- More is collected as issues with the label `wunsch` (feature request).

## Help wanted

Any help is welcome here (see [CONTRIBUTING.md](CONTRIBUTING.md); please discuss it in the issue first):

- **Windows package:** `npm run paket:win` is prepared but not tested. Needed: testing on real Windows, bug reports,
  adjustments (paths, isolation of the computation kernel, remote control).
- **English texts:** since 1.3 the app and the manuals are also in English. The translation was made by AI agents;
  corrections of wording and terms are welcome.
- **macOS:** neither built nor tested so far.
- Bug reports with steps to reproduce, and tests that pin down a bug.

## Known limits

- Linux first: development and testing happen on Linux (CI: Ubuntu 24.04). Windows and macOS have not been tried.
- The isolation of the computation kernel for third-party files exists only on Linux.
- The Windows setup would not be signed (SmartScreen would warn).
- Update notices only come through a folder you choose yourself, not through GitHub.
- German is the source language; the English UI and manuals were translated by AI agents and may contain rough spots.
- Releases are not signed; `SHA256SUMS` only protects against corrupted downloads (see [SECURITY.md](SECURITY.md)).
