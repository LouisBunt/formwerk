# Changelog

One short entry per version. The detailed descriptions are in [formwerk/MANUAL.md](formwerk/MANUAL.md), for each
version under "New in …". Ready-made packages: [Releases](https://github.com/LouisBunt/formwerk/releases).

## 1.7.0

Focus: **60-FPS live sculpting**, **elastic 3D FFD lattices**, **target-form padding shield & conforming** and **clean boolean seams**.
In detail: [New in 1.7](formwerk/MANUAL.md#new-in-17--sculpting--free-deformation-workshop).

- **60-FPS live sculpting & armor brushes:** Brush strokes update the 3D mesh live while dragging, including **Grab** and **Snake Hook** pulled freely into empty space; new **Bevel Edge** (`kante`, forged ridges with flat flanks or `Ctrl` V-grooves) and **Freeze** (`maskieren`) brushes; quick radius sizing via `Alt + Wheel` or `[` / `]`.
- **Elastic 3D FFD lattice (`freiform.gitter`):** Wrap any high-detail STL/OBJ/FBX/CAD mesh in a `2×2×2`–`5×5×5` Bernstein deformation lattice to flare, taper, pinch or pull silhouettes while keeping fine runes and crisp edges sharp; direct 3D handle dragging and box selection for both lattices and SubD cages.
- **Target-form shield & one-click conform (`freiform.anschmiegen`):** Live collision shield keeps deformed vertices at a configurable padding clearance (e.g. `4 mm`) around the mannequin or any target solid/mesh, and one-click shell conforming transfers curvature while preserving outer wall thickness and surface relief.
- **Clean boolean seams & instant entry:** Local boolean seam smoothing (`nahtGlaettenMm` / `nurNaehte`) collapses sliver triangles along intersection curves watertight; double-clicking any mesh opens modeling directly, and selected CAD solids offer a single-undo **Free deform** entry.

## 1.6.0

Focus: **freeform & organic 3D modeling**, **sheet metal & 1:1 flat patterns**, **direct editing**, **2D workshop drawings v4** and **motion-coupled assemblies**.
In detail: [New in 1.6](formwerk/MANUAL.md#new-in-16--freeform--organic-3d-modeling) and [New in 1.5](formwerk/MANUAL.md#new-in-15--full-cad-completion-sheet-metal-direct-editing-freeform-workshop-drawings--motion-links).

- **Freeform SubD & 3D sculpting:** Catmull-Clark quad cages (levels 0–4) with continuous edge crease sharpness (0–100 %), extrude, inset, loop cut, bevel, bridge, proportional editing and bend/taper/twist deformers; six BVH-accelerated sculpting brushes plus smooth, live symmetry, compact delta undo, isotropic remeshing, QEM decimation and watertight CAD ↔ Freeform booleans with clearance cutouts (`spielraumMm`).
- **Sheet metal & 1:1 unfold:** Base flange, edge flanges with bend radius/angle/reliefs, and analytical K-factor 1:1 flat patterns as 3D solids and multi-layer DXF (`AUSSENKONTUR`, `INNENKONTUR`, `BIEGELINIE_OBEN`/`UNTEN`) & millimeter SVG.
- **Direct editing & freeform curves:** Remove & heal holes/fillets/chamfers, edit existing fillet/chamfer radii directly, split faces along a plane, thicken faces/shells, exact 2D ellipses, open/closed splines, 3D helix paths and cylindrical wrap embossing/engraving.
- **2D drawings v4 & mass properties:** DIN centerlines, grouped hole callouts, `Detail Z` views, DIN BOM table with item balloons, angular/radius/diameter dimensions with ISO fits & tolerances, general tolerance and surface finish in the title block (PDF/SVG/DXF), plus assembly mass properties & moments of inertia (`Ixx`, `Iyy`, `Izz`).
- **Assemblies & standard parts 2.0:** Hole-to-hole/face-to-face alignment, cycle-safe gear/leadscrew motion links, and 5 new standard part families (M2–M6 heat-set inserts, NEMA stepper motors, MGN linear rails, GT2 pulleys and T-slot nuts).

## 1.4.0

Focus: **full CAD**, **assemblies & drawings** and **cosplay**.
In detail: [New in 1.4](formwerk/MANUAL.md#new-in-14--full-cad-assemblies-and-cosplay).

- **3D tools & sketches:** Revolve, Loft, Sweep, Split body, Draft angle, modeled 3D ISO threads (external and internal
  with clearance), ribs (including sloped gussets), variable-radius fillets (`radius` → `radius2`) and asymmetric /
  angle chamfers (`breite2` / `winkel`). Sketches gain slots, regular polygons, linear and circular patterns, mirroring,
  construction lines and 3D edge projection.
- **Global parameters (`fx`):** project-wide variables and formulas with units and decimal comma; changing a parameter
  recalculates linked generators, sketch dimensions and 3D body dimensions in a single undo step.
- **Assemblies, standard parts & kinematics:** linked components and instances (shared GPU buffers, snapping and
  3MF build-item instancing), DIN/ISO standard parts (screws, nuts, washers, ball bearings, T-slot profiles 2020–4040),
  rigid/revolute/slider/cylindrical joints with live motion sliders, and non-destructive exploded views (`Radial`,
  `Stack (Z)`, `X/Y/Z`) with one-click reassembly.
- **2D drawings, materials & bill of materials:** technical 2D drawings (4 standard views, section `A–A` with 45°
  hatching, dashed hidden and explosion lines, outer dimensions, title block) as vector PDF, SVG and DXF; material
  catalog with mass and 3D center of gravity; automatic bill of materials as CSV and Markdown.
- **Cosplay & print-ready meshes:** bundled Cosplay mannequin and armor generator from body measurements (with FBX
  skeleton pose import) and print-ready thickening of open shells and zero-volume double-sided mesh cards.
- **Remote control & MCP:** 27 MCP tools (`formwerk_parameter`, `formwerk_baugruppe`, help topic `vollcad`, 2D PDF and
  BOM exports).

## 1.3.0

Focus: **English** and **transparency**.
In detail: [New in 1.3](formwerk/MANUAL.md#new-in-13--english-and-transparency).

- **English:** the whole app is available in English and German – it follows the system language and can be switched
  in the settings. README, manuals, contributor guides, issue forms and bot replies are now in English; the German
  manuals are kept ([Bedienung](formwerk/LIESMICH.md), [Fernsteuerung](docs/fernsteuerung.md), [Plugins](docs/plugins.md)).
- **Transparency:** the README now says up front that Formwerk is vibe-coded – its code was written by AI agents.
- **Security:** if Formwerk has to run without the operating system's sandbox (e.g. the AppImage on Ubuntu 24.04),
  the plugin dialog says so and installing third-party plugins needs an extra confirmation; "save as new" checks paths
  like "save"; OpenSCAD is only started from absolute paths; Electron updated to 44.11.6.
- **Fixed:** `formwerk-cli` inside another project's npm run used that run's folder as its working folder.
- **Removed:** donation links (menu, About window, repository).

## 1.2.0

Focus: **plugins**, **robustness** and **an easier start**.
In detail: [Plugins](formwerk/MANUAL.md#new-in-12--plugins),
[Resilient to crashes and data loss](formwerk/MANUAL.md#new-in-12--resilient-to-crashes-and-data-loss),
[Easier to get started](formwerk/MANUAL.md#new-in-12--easier-to-get-started),
[Follow-ups](formwerk/MANUAL.md#new-in-12--follow-ups).

- **Plugins:** generators come as sandboxed plugins (Settings → Plugins; share your own as `.fwplugin`).
  Bundled: Vase, Gridfinity, Knob and, new, Decor, Stacking boxes, Pegboard. Guide:
  [docs/plugin-guide.md](docs/plugin-guide.md).
- **Robust:** saving survives a crash or power failure; if the computation fails, you keep working (restart, last
  backup, built-in kernel). Boolean results, fillets and chamfers are checked; the computation kernel for third-party
  files runs isolated (Linux).
- **Easier to get started:** "I'm new / I know CAD" on first start, the exercise "Your first part", hole tool,
  "Save for the slicer" button, everyday language on the beginner path.
- **Follow-ups:** several dimensions in one field ("40 20"), perforated shells about ten times faster, the STL splitter
  merges intersecting shells by itself.
- **Changed:** Formwerk only looks for updates in a folder you choose yourself.

## 1.1.1

Bug fixes (follow-ups to 1.1): saving no longer fails on dimensions without a reference, rod wall and lengthwise joints
in the STL splitter, meshes far from the origin are converted.
See [New in 1.1](formwerk/MANUAL.md#new-in-11--large-assemblies) and the "Follow-ups" section above.

## 1.1.0

In detail: [Large assemblies](formwerk/MANUAL.md#new-in-11--large-assemblies),
[Checking collisions](formwerk/MANUAL.md#new-in-11--checking-collisions),
[STL splitter](formwerk/MANUAL.md#new-in-11--stl-splitter-ø-steps-midplane-staggered-joints-rod),
[Stability pass](formwerk/MANUAL.md#new-in-11--stability-pass-before-the-release).

- Large assemblies, collision checking, STL splitter with Ø steps, midplane, staggered joints and rod,
  STL → body with cones and tori, measuring, verification against reference parts.

## 1.0.0

In detail: [Help, tooltips, introduction](formwerk/MANUAL.md#new-in-10--help-tooltips-introduction),
[Polish, themes, small things](formwerk/MANUAL.md#new-in-10--polish-themes-small-things).

- First stable version: help window, tooltips and introduction, freely arrangeable panels, themes, setup installer
  (`Formwerk-Setup-<version>.run`), open a project by double-clicking, license overview.

## 0.x – Early history

From 0.4 to 0.96, Formwerk grew from the foundation (0.4–0.6) through the toolbox, precision and direct manipulation
(0.8.x), sketches with constraints (0.9) and the mesh workshop (0.95) to "STL → real body" (0.96). Each stage is
described under "New in 0.…" in [formwerk/MANUAL.md](formwerk/MANUAL.md).
