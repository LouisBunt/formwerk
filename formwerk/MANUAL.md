# Formwerk – User Manual

CAD for 3D printing: direct modeling with free building blocks – Electron + Preact + three.js, with OpenCascade as the
calculation kernel (native as fwkern, otherwise WASM). Formwerk does not know your printer: dimensions apply as entered,
fits and allowances are fields with initial values, and the part goes to the slicer as 3MF, STL and more.
Further manuals: [Plugins](../docs/plugin-guide.md) and [Remote control: terminal and MCP](../docs/remote-control.md).

## Operation

| Key | Effect |
|---|---|
| Space · Ctrl+K | Command search (German/English: “hochziehen“, “fillet“, “countersink“ …); in “Guided” only Ctrl+K and the search field at the top |
| F1 · “?” in the header | Help – with a tool running (or over a tool button) it opens that tool's entry directly (see “New in 1.0 – Help, tooltips, introduction”) |
| 1 / 2 / 3 / 4 | Selection: body / face / edge / curve |
| E · B · C · G | Extrude · Fillet · Chamfer · Move (then x/y/z locks the axis) |
| M · Shift+M | Measure · click a dimension on the body and change it |
| R · S | Rotate · Scale (type a value, x/y/z axis, b pivot – see “New in 0.8.5”) |
| L | Hole (screws, nuts, heat-set inserts – see below) |
| P · D · F | Extract · put the selection on the floor · frame the selection in the view (see “New in 0.8.6”) |
| H · Alt+H · Ctrl+5 | Hide selection · show everything · ortho/perspective (since 0.8.6) |
| O · M (in Box/Rectangle) | Pull a wall · draw from the center (since 0.8.6) |
| K · ⇧G · T · J | Knob · Gridfinity bin · Text · Hinge (see “New in 0.8.0”) |
| ⇧E | Edit generator (housing, Eurorack, Gridfinity, knob, text, magnet, bayonet, hinge, vase, stamp …) |
| Ctrl+I · Ctrl+E | Import · Export (all formats, see “New in 0.6.0”) |
| Ctrl+N · Ctrl+O · Ctrl+S | Start window (New) · Open · Save |
| Ctrl+, | Settings |
| Type a number | goes into the field of the running command; Tab = next field, Enter = OK, Esc = cancel |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Mouse | middle button rotates, ⇧+middle pans, wheel zooms to the cursor, left selects (⇧ adds, Ctrl removes, rectangle) |
| Gizmo on the selected body | drag an arrow (X red, Y green, Z blue) or a plane square = move; ⇧ = fine (0.1 mm), Ctrl = no grid. **Type a number while dragging = exact distance** (“12,5“), Enter or release applies it, ⌫ corrects, Esc cancels; for planes the first number = first axis, Tab = second, x/y/z locks to one axis. One drag = one undo step. Rotation ring = rotate, cube = scale (click without dragging: type a value) |
| Ctrl while pointing/dragging | Snap off (corner, midpoint, intersection, edge, guide line …) – see “New in 0.8.5” |
| A · X (sketch) | Arc (a switches 3-point / center / tangent) · Trim (scissors, sketch mode only) – see “New in 0.9 (Part 1)” |
| Shift+M · B/C/O (sketch) | Dimension – in a sketch the sketch dimension, otherwise the body dimension · in sketch mode: round / chamfer corner, curve offset – see “New in 0.9 (Part 2)” |

### New in 1.7 – Sculpting & Free-Deformation Workshop

- **60-FPS Live Sculpting & New Armor Brushes:** Brush strokes deform the 3D surface live while dragging, including **Grab** and **Snake Hook** pulled freely out into empty space. Adds **Bevel Edge** (`kante`, crisp forged armor ridges with flat flanks; `Ctrl` for V-grooves), **Freeze** (`maskieren`, protects finished details), and direct radius sizing via `Alt + Wheel` or `[` / `]`.
- **Elastic 3D Lattice (`freiform.gitter`):** Wraps any high-detail mesh (STL/OBJ/FBX/CAD) in a `2×2×2` to `5×5×5` Bernstein FFD control lattice – flare, taper, pinch, or pull whole silhouettes while keeping fine runes and sharp edges intact. Direct 3D handle dragging and marquee box-selection work for both Elastic Lattice and SubD cages.
- **Target Form Shield & Conform (`freiform.anschmiegen`):** Keeps vertices clear of the mannequin or any target body by a configurable **padding clearance** (e.g. `4 mm`) live while deforming, and conforms armor shells in one click while preserving outer wall thickness and surface relief.
- **Clean Boolean Seams & Instant Entry:** Local boolean seam smoothing (`nahtGlaettenMm` / **Smooth seams**) removes sliver triangles along intersections watertight. Double-clicking any mesh opens modeling directly; selected CAD solids offer a one-click **Free deform** entry.

### New in 1.6 – Freeform & organic 3D modeling

- **JSON bill of materials.** In `messen.stueckliste`, choose JSON to save `stueckliste.json`. CSV is still the default.
  Dimensions (mm), volumes (cm³) and masses (g) are numbers. An unknown mass is `null`. The total adds the known
  masses and is `null` when none are known.
- **SubD Control Cages & Box Modeling:** Quad primitives (`freiform.grundform`: quad sphere, box, cylinder, torus, armor shell, skull blank) with exact Catmull-Clark subdivision (levels 0–4) and continuous **edge crease sharpness (0–100 %)** (`freiform.schaerfe`) for smooth transitions and crisp ridges. Includes extrude (`freiform.extrudieren`), inset (`freiform.innenversatz`), loop cut (`freiform.schleife`), edge bevel (`freiform.fase`), bridge/tunnel (`freiform.bruecke`), proportional editing plus bend/taper/twist (`freiform.verformen`).
- **3D Sculpting Brushes & Remeshing:** Six BVH-accelerated sculpting brushes (`freiform.pinsel`: Grab, Snake Hook, Clay Strips, Crease, Flatten, Inflate) plus Smooth (hold `Shift`, invert with `Ctrl`), live X/Y/Z symmetry, 3D brush cursor ring, compact delta undo steps, watertight isotropic **Remesh** (`freiform.neuVernetzen`) and shape-preserving **QEM Simplify** (`freiform.vereinfachen`).
- **CAD ↔ Freeform Bridge & Remote Scripting:** Convert any CAD solid into an editable freeform mesh (`freiform.ausKoerper`), thicken shells (`freiform.verdicken`) and run watertight booleans (`freiform.boolesch`: union, subtract, intersect, including clearance cutouts `spielraumMm`) between freeform and CAD bodies. All 17 `freiform.*` commands work headlessly via `befehl.ausfuehren`, `stapel.ausfuehren` and MCP help topic `freiform`.
- **Bundled plugin:** **Cable clip** (`kabelclip`, `erzeuger.kabelclip.kabelclip`) – parametric snap-in cable clip for adhesive or screw mounting, lying flat on Z = 0 without overhangs.

### New in 1.5 – Full-CAD completion: sheet metal, direct editing, freeform, workshop drawings & motion links

- **Sheet Metal:** **Base Flange** (`blech.basis`) with metal material presets, **Edge Flange** (`blech.flansch`) with
  exact bend radius, angle (`−180°…+180°`), flange position (`biegungAussen`/`innen`/`aussen`), partial width and bend
  reliefs, plus analytical **1:1 Unfold / Flat Pattern** (`blech.abwickeln`) using K-factor into a 3D flat solid and
  1:1 multi-layer DXF (`AUSSENKONTUR`, `INNENKONTUR` with `CIRCLE`, `BIEGELINIE_OBEN`/`UNTEN`) & millimeter SVG –
  preserving holes drilled through bent flanges.
- **Direct Editing & Surface Tools:** Remove and heal holes, pockets, fillets and chamfers (`bearbeiten.flaecheEntfernen`),
  edit existing fillet radii or chamfer widths directly (`bearbeiten.rundungAendern`), split faces along a plane without
  splitting the solid (`bearbeiten.flaecheTeilen`), and thicken planar or curved faces/shells (`bearbeiten.verdicken`).
- **Freeform Curves & Cylindrical Wrap:** Exact 2D **Ellipse** (`kurven.ellipse`), open and closed **Splines**
  (`kurven.spline`), **3D Helix** (`kurven.helix`) as a sweep path, and **Wrap onto Cylinder** (`koerper.aufwickeln`) to
  emboss or engrave text and 2D contours (including inner holes) onto cylindrical surfaces.
- **Assembly Pro & Mechanical Standard Parts 2.0:** Hole-to-hole and face-to-face alignment in `baugruppe.gelenk`,
  cycle-safe **Motion Links** (`baugruppe.koppeln`) for gear and leadscrew ratios, and 5 new mechanical standard parts
  in `normteil.einfuegen` (M2–M6 heat-set inserts, NEMA14/17/23 stepper motors, MGN9H–15H linear rails, GT2 16T–60T
  pulleys, and 2020–4040 T-slot nuts).
- **Technical 2D Drawings v4 & Mass Properties:** Automatic DIN ISO 128 centerlines, grouped hole callouts, `Detail Z`
  views, DIN BOM table with item balloons, custom distance/angular/radius/diameter dimensions with ISO fits & tolerances
  (e.g. `H7`, `±0,1`), plus general tolerance and surface finish in the title block (SVG, DXF & vector PDF). **Mass
  Properties** (`messen.eigenschaften`) computes volume, surface area, mass, 3D center of mass and moments of inertia
  (`Ixx`, `Iyy`, `Izz`) across full assemblies using the parallel-axis theorem.
- **Full-CAD UI Integration:** All new tools are directly accessible in the ribbon/toolbars of `Werkstatt`, `Werkbank`,
  and `Klassisch` (`Sheet Metal`, `Direct Editing`, `Assembly`, `Standard Parts`, `Measure`), while `Guided` stays clean
  and beginner-friendly.

### New in 1.4 – Full CAD, assemblies and cosplay

- **3D modeling tools:** **Revolve** (`koerper.drehen`), **Loft** (`koerper.loft`), **Sweep** (`koerper.sweep`),
  **Split body** (`koerper.teilen`), **Draft angle** (`bearbeiten.schraege`), modeled **3D ISO threads**
  (`koerper.gewinde`, M3–M30 external/internal with clearance and left-hand option) and **Ribs** (`koerper.rippe`,
  including sloped gussets). **Fillet** (`bearbeiten.rundung`) now supports variable radii (`End radius`), and
  **Chamfer** (`bearbeiten.fase`) supports asymmetric two-distance and distance-angle chamfers.
- **Sketcher expansion:** slots (`kurven.langloch`), regular polygons (`kurven.vieleck`), linear and circular sketch
  patterns (`skizze.muster`), mirroring (`skizze.spiegeln`), dashed construction geometry (`skizze.konstruktion`) and
  projecting 3D edges/faces into the active sketch (`skizze.projizieren`).
- **Global parameters (`fx`):** Edit → “Parameters …” opens the parameter window for project-wide variables and formulas
  (with units and decimal comma). Number fields in generators, sketch dimensions and 3D body dimensions can bind to
  formulas and recalculate atomically in a single undo step.
- **Assemblies, standard parts, joints & exploded views:**
  - **Components & instances:** group bodies into reusable components (`baugruppe.komponente`) and place linked
    instances (`baugruppe.instanz`) that share GPU buffers, snap points and 3MF build-item geometry; detach any instance
    with “Make independent” (`baugruppe.aufloesen`).
  - **DIN/ISO standard parts:** Edit → “Insert standard part …” (`normteil.einfuegen`) inserts dimensionally accurate
    ISO 4762/10642 screws, ISO 4032 nuts, ISO 7089 washers, DIN 625 ball bearings and 2020–4040 T-slot aluminum profiles
    as reusable components.
  - **Joints & exploded views:** connect parts with rigid, revolute, slider or cylindrical joints (`baugruppe.gelenk`)
    with live sliders in the properties panel, or pull assemblies apart non-destructively via Edit → “Exploded view …”
    (`baugruppe.explosion` – Radial, Stack Z, X/Y/Z) and reassemble at any time.
- **Technical 2D drawings, materials & bill of materials:** File → “2D Drawing” (`datei.zeichnung`) exports A4/A3
  drawings with 4 standard views, optional section `A–A` with 45° hatching, hidden edges, dashed explosion lines, outer
  dimensions and title block as vector **PDF**, **SVG** or **DXF**. Assign materials in the properties panel to compute
  live mass and 3D center of gravity, and export a **Bill of materials** (`messen.stueckliste`) as CSV, Markdown or JSON.
- **Cosplay & print-ready meshes:** bundled Cosplay mannequin and armor plugin from body measurements (including FBX
  skeleton pose import) and print-ready thickening of open shells and zero-volume double-sided mesh cards.
- **Remote control & MCP:** 27 MCP tools including `formwerk_parameter` and `formwerk_baugruppe`, help topic `vollcad`,
  and direct 2D PDF / BOM exports.

### New in 1.3 – English and transparency

- **English:** the whole interface is available in English and German. Formwerk starts in your system language;
  under Settings → “Language” you can switch, the change takes effect after restarting Formwerk. Help, tour, exercise,
  command names and prompts, generator and plugin parameters and messages are translated; the remote-control syntax
  (`formwerk-cli`, MCP) stays German so that scripts and agents keep working.
- **Manuals in English:** this manual, [remote control](../docs/remote-control.md) and the
  [plugin guide](../docs/plugin-guide.md); the German originals stay next to them.
- **Vibe-coded, said up front:** the README now states that Formwerk's code was written by AI agents.
- **Plugins without OS sandbox:** if Formwerk runs without the operating system's sandbox (the AppImage on systems
  without unprivileged user namespaces, e.g. Ubuntu 24.04), the plugin dialog says so plainly and installing a plugin
  you got elsewhere needs a second confirmation (“Install anyway”). Bundled plugins work as before.
- **Safer saving and OpenSCAD:** “save as new” checks target paths like “save”; OpenSCAD is only started from an
  absolute path. Electron 44.11.6.
- **Removed:** the donation links in the Help menu and the About window.

### New in 1.2 – Plugins

- **Plugins:** Generators come as plugins. Under Settings → Plugins you find the bundled ones and your own
  (folder `~/Formwerk/Plugins`, packages `.fwplugin`): switch on and off, install, remove, “New plugin”,
  “Copy to edit”, “Share …”. Saving `plugin.js` reloads the code in the running program; errors appear in the
  plugin's console. On first launch all bundled plugins are on; if an update brings new ones, you choose which are on.
  Each plugin runs sandboxed in its own cell (no network, no files).
- **Bundled:** Vase, Gridfinity and Knob (as before, now as plugins – old projects calculate unchanged),
  plus these new ones:
  - **Decor:** snowflake, star, Christmas ornament with cap (vase mode), lampshade and tealight lantern with honeycomb,
    diamond, slot or Voronoi cutouts, planter with saucer – all printable without supports.
  - **Stacking boxes:** stacking box and shelf bin (stacking rim, rest-on or sliding lid, finger holes, viewing opening,
    label field, compartments; free-form or in the Gridfinity interior grid) and the compartment divider (interior size of one
    compartment → matching boxes).
  - **Pegboard:** panels in a slot grid (fits IKEA SKÅDIS, no connection to IKEA), as 38 mm square-hole or
    1-inch pegboard and as a French cleat; hooks, cups and shelves with a matching mount or a flat back.
- **For plugin authors:** types in `plugins/formwerk.d.ts` – new `normalisieren(p)` (normalize values, e.g. presets)
  and numbers with `auswahl` (fixed values as a choice). New parameters may be added: saved parts get the
  initial value.

### New in 1.2 – Resilient to crashes and data loss

- **Saving survives a crash and a power failure:** Projects, autosave and backups are first written completely to
  disk and then swapped in one step – a half-written file no longer exists. If a backup copy fails, that is shown
  visibly. Autosave does not overwrite a pending recovery.
- **The calculation fails – you keep working:** If the calculation crashes or hangs, a banner says what is going on
  and, depending on the situation, offers ways out: “Restart”, “Open latest backup” or “Continue with built-in engine”
  (if it is merely taking long, there is “Restart”). After a restart your parts are back. Formwerk never terminates
  anything by itself. In command search: “Restart calculation”. If the calculation fails to start three times in a row,
  Formwerk stops restarting it by itself; “Restart” tries again.
- **Damaged session data:** A broken entry is set aside, the rest is restored.
- **The interface crashes:** The interface reloads and names the reason. If it crashes more than three times within a
  minute, Formwerk does not reload again but shows an error page with ways out. If drawing fails,
  a fallback view appears with “Save emergency backup”.
- **Built-in calculation:** also opens projects that were saved with the fast calculation, and recovers
  by itself from a failure.
- **Union, Subtract, Intersect – verified result:** Formwerk checks every result against the source bodies.
  If a tool had no effect although it cuts the body, a body was lost, or a piece is missing, you get
  an error message naming the tool concerned instead of a wrong part. The check does not catch every conceivable
  error: a lost partial cut of an otherwise effective tool goes unnoticed outside the known danger cases. Tools that Formwerk builds itself (holes, pockets, patterns) get nearly axis-parallel directions
  aligned beforehand – that was the most common cause.
- **Fillet and chamfer leave the body intact:** If a fillet or chamfer did not fit, the source body could previously be
  damaged unnoticed (wrong volume, a twisted face). Both now work on a copy – if the
  fillet is rejected, the body stays as it was.
- **Sandboxed calculation kernel (Linux):** The kernel that reads foreign STEP, BREP and IGES files does not start any
  programs, reaches neither the network nor other services, writes only to its own folders and otherwise reads only system
  and program files. A crafted file that crashes it therefore cannot reach your documents or the
  rest of the computer.
- **Damaged project file:** If a body cannot be read, the message names it (“Shape … cannot be
  read“), and the previous scene stays in place.
- **Plugins need less memory:** The bundled plugins share one process (about 140 MB instead of about
  600 MB). Your own plugins each stay sandboxed on their own.
- **Updates:** Formwerk looks only in a folder that you chose yourself (Settings → General → Updates). There is no
  default anymore.

### New in 1.2 – Easier to get started

- **Workshop stays as it was:** The everyday language applies only on the beginner path and in “Guided”; Workshop,
  Workbench and Classic keep their technical terms (such as “mesh body”, “Kernel starting …”).
- **Extrude only when it works:** In all layouts Formwerk offers “Extrude” only once a closed
  drawing exists – before, the command led into a dead end.
- **First launch:** On first launch Formwerk asks “I'm new” or “I know CAD”: new = Guided layout, mouse
  Simple and the exercise “Your first part”; CAD = Workshop as usual. The bundled plugins are on in both
  cases. The question replaces the introduction there (continue via Help → Introduction); if you already use Formwerk, you do not see
  it.
- **Exercise “Your first part”:** shows step by step a box, a hole and saving for the slicer and waits for
  your clicks; can be started after “I'm new” and in Help. A click before the calculation is ready is not
  lost: Formwerk shows that it is waiting and then starts the command by itself.
- **Help with steps:** For 16 tools, Help shows step by step how it works in “Guided”, with a verified
  example.
- **Hole:** Click a face, type the diameter, “Drill hole” – it goes through to the opposite side. In “Guided” it is
  under “What would you like to make?”, in the other layouts search finds it. Side holes
  get a peak at the top so that they print without support. For screws with standard and allowance, the Hole command (L) remains.
  A hole larger than the part is rejected by Formwerk while you type the diameter, and it names the reason.
- **Save for the slicer:** In the “Guided” layout the big button creates a 3MF file with everything visible;
  the other settings are under “More”. Workshop and Ctrl+E export as before.
- **Next step:** “Guided” suggests what makes sense next – first part, click a part, hole,
  save – with “Not now” to dismiss it.
- **Mouse “Simple”:** Dragging in empty space rotates the view, the middle button pans; a selection rectangle is available
  with Shift or Ctrl. On the touchpad two fingers rotate, pinching zooms. In “Guided” a cube with
  labeled faces replaces the axis balls. The other mouse presets stay as they are.
- **Everyday language:** On the beginner path – start window, introduction, exercise, help for beginners, layout
  “Guided” – no CAD jargon appears in the texts anymore; the only exception is the tagline under the wordmark in the
  start window. The names of the tools that appear small under the everyday name (such as “Fillet”) stay.
  Imported meshes are called “STL part” in “Guided” (also in the tools and buttons for them). A part that
  knows its dimensions is no longer called “Generator” in the part list of “Guided” but shows “Dimensions”; Help explains how to change
  them and what the letters next to the settings in the cards are for. Hints about command search
  name the key that applies in the layout: in “Guided” Ctrl+K, otherwise Space and Ctrl+K. The guard `node
  scripts/alltagssprache-test.ts` checks all texts of this path against the word list `src/befehle/woerter.ts`.
- **Start from the source tree:** If the native kernel does not match the sources, Formwerk shows this as a message and under
  Help → About Formwerk (it does not exist in the packaged program).
- **Acceptance as a test:** `e2e/anfaenger.spec.ts` goes from a fresh start (“I'm new”) to the saved box with
  hole in ten clicks and checks the result three ways: body in the scene, written 3MF file, and the texts on
  the screen after every click; `e2e/anleitungen.spec.ts` replays all 16 tutorials (“How it works in Guided”) in the
  interface step by step. For how to run it, see “Starting”.
- **Subtract asks:** If a part is missing, Formwerk asks for it; if nothing would remain, it offers “Swap” (key T).
  The context menu shows the matching tools – in “Guided” at the top, in the other layouts below the usual
  entries –, and with two parts both directions of subtracting.
- **Commands in steps:** A command can show “Step 1 of 2” and give its OK button its own name;
  rarely used settings are behind “More” in “Guided”.

### New in 1.2 – Follow-ups

- **Dimensions in one go:** Several dimensions in one field fill that field and the following ones – “40 20” or “40x20” and Enter
  gives width 40 and depth 20, as in the terminal. Anything that is a calculation on its own (“40 + 20“, “40×20“ = 800) stays one.
- **Perforated shells:** A cylinder with very many holes (such as a tealight lantern with 300 cutouts) appears about
  ten times faster – in 2 to 3 seconds instead of 20 to 30.
- **Kernel build:** Help → About Formwerk names the build of the native kernel (“Build …”) – useful for bug reports.
- **STL splitter:** a mesh of shells that interpenetrate (STL models plugged together) is united into one body
  by itself before planning – instead of the “unite first” error from 1.1. The info line and the final message
  report it as a note with the double-counted volume; dowel and rod then also go through the former
  overlap. Shells that only touch or lie apart, and cavities, stay unchanged.
- **STL → Body:** large flat faces far from the origin (plate 400 × 300 at 100 m) no longer break up into
  several planes.
- **Color themes:** the dark themes with orange and red accent are now called “Black & orange” and “Black & red”;
  a theme that was already chosen stays chosen.

### New in 1.1 – Large assemblies
- **STEP assemblies with structure:** Formwerk reads products, assembly references including placement, and the unit itself from the
  STEP plain text (`src/import/step-struktur.ts`) and assigns the bodies of the kernel to them (`src/import/baugruppe.ts`, verified at
  the corners of each part). Bodies are named like their product (“R0805 3“), each sub-assembly becomes a collapsed group,
  and **identical parts share their geometry** (one kernel shape per definition, per instance only the placement) – less
  memory, smaller projects, kernel info only per definition. Flat files and single parts are named after the file as before.
  Corners may lie as far from the kernel's edges as the file is uncertain (at least 0.01 mm, at most
  0.05 mm – Fusion exports are off by up to 0.01 mm); if the kernel delivers a different order, each instance gets
  the best-fitting part (fewest extra corners – a cube flush in its pocket is not the plate).
- **Assemblies as reference:** imported bodies carry their origin (file, assembly path). Parts of a STEP assembly
  come in **without “Include in export”**: not in the slicer mesh of the project file (large assemblies blew the memory there) and
  without a selection not in the export – switch on in the properties what is to be printed (remote: `objekt.aendern
  {imExport: true}`). Single parts and flat multi-body files come in as in 1.0 with “Include in export”.
- **Fluid view:** bodies with the same mesh share the graphics buffers (released with the last body –
  undo/redo leaves nothing behind); unedited imports are meshed more coarsely, edited ones (Boolean,
  inlay pocket …) fine again; bodies under 10 px draw a coarse level, under 6 px without edges, under one pixel
  not at all (hovered ones and up to 100 selected ones stay complete). E2E with 300 spheres (fine 3 million triangles): fitted
  0.2 million.
- **Show bounding shapes** (View menu, search “Hüllkörper”): the selection as a bounding box (Enter) or a coarse convex hull,
  “normal” goes back; one step, saved in the project, display only – also right after a large import, while the
  meshes are still calculating. Remote: `objekt.aendern {ids, darstellung: "quader" | "konvex" | null}` (capability
  `objekt.aendern.darstellung`). Selecting a group in the scene tree selects its parts.
- **Many bodies, few kernel queries:** the location search of “@x,y,z” (drawing, hole, planes, hinge) now queries only
  bodies whose remembered hull contains the point; the info cache is limited by size instead of to 256 entries.
- **Foreign STEP files:** Formwerk reads the structure with fixed limits (entity numbers, references, nesting depth,
  480 MB, cycles in the assembly). If one is exceeded or an instance is stored as a transformation instead of a placement
  in the file (mirrored, scaled), there is no structure and the import runs flat as in 1.0 – never a hang.
- Tests: `npm run test:baugruppe` (WASM and native, test assemblies from `scripts/step-baugruppe.ts`), `e2e/baugruppe.spec.ts`.

### New in 1.1 – Checking collisions
- **“Check collisions” command** (search “kollision”, Measure tab, context bar with several bodies): finds
  penetrations and places below a **minimum distance** in the whole scene – everything against everything, the selection
  among itself, or the selection against the rest (u). **Tolerance** = how far parts may touch or overlap
  (contact surfaces, fits; default 0.01 mm). If the minimum distance is above that (clearance check, e.g. print-in-place), even
  a touch is **too close** (distance 0) – the verdict never gets “better” the closer the parts come. On the right: confirm exactly
  in the kernel (default on), skip parts of a group among themselves, skip two locked ones (default
  on), also check hidden ones. Values are remembered.
- **Result:** list on the right, worst first (collision with volume and depth, “too close” with distance); the selected
  pair appears selected, the camera moves there; in the view collisions are red (region as a box, deepest point),
  “too close” blue (point pair). n / Shift+N page through, a click on a part or in the list jumps there, a shows all,
  t saves the report as text, k copies it, p checks again. Nothing changes, no history step.
- **How it calculates:** broad phase sweep-and-prune over the hulls of the parts in scope (without mesh; own memory per
  part, in the app from the display mesh – a second run no longer asks the kernel), fine meshes only for nearby pairs,
  narrow phase with three-mesh-bvh in a dedicated worker (Esc cancels immediately, progress in the message):
  triangle intersection or containment, overlap volume and depth from a ray grid – refined at the intersection curves and the deepest point
  sharpened afterwards, so obliquely crossed parts are also caught –, otherwise the shortest
  distance with a point pair. Exact: distance (`messen`) as well as volume, thickness (2·volume/surface area) and region of the
  kernel intersection (`boolean schneiden`) for at most 200 pairs – first those whose verdict could flip; surface contacts
  without a finding cost nothing. 350 bodies all against all (test scene, 1.4 million triangles, ≈ 1000 nearby pairs) in about 2 s.
- **Remote:** `kollisionen.pruefen` · MCP `formwerk_kollisionen {a?, b?, mindestabstand?, toleranz?}` · CLI
  `formwerk-cli kollisionen [a…] [--gegen b,c|--gegen-rest] [--abstand 0,2] [--text]` – a single a checks like the
  interface against the rest; the text report follows `max`, and its header counts only what was checked.
- **Improved:** Paging with `ab` (list and text show the same findings, MCP names `weiter.ab`); a mesh made of
  several separate pieces, one of which lies entirely inside the other body, is a collision; far from the origin
  the kernel instead of the Float32 mesh decides for thin overlaps; if narrow pairs remain without kernel confirmation
  (over 200, kernel error), the summary says so (“n narrow pairs without kernel confirmation”, remote `unsicher`).
- Code `src/analyse/kollision.ts` (pure), `src/werkzeuge/kollision-szene.ts`, `src/werkzeuge/kollision.ts`; tests
  `npm run test:kollision` (WASM and native), `e2e/kollision.spec.ts`.

### New in 1.1 – STL splitter: Ø steps, midplane, staggered joints, rod
For long, flat parts (blade, strip, plate) – now in the splitter (Space “zerleger”):
- **Ø steps** (on the right under Dowel, default auto): if a cut face is too narrow for the chosen dowel (or every
  hole too shallow), it takes the next smaller rod from the stock catalog – beech Ø8 → beech Ø6 → CFRP Ø4 → CFRP Ø3,
  same material first. If even the smallest does not fit, it stays without a dowel (warning). The info counts “Ø per
  face”, notes name which face got which Ø and why the chosen one failed (too narrow, next to the
  rod channel, hole too shallow, too close to another dowel; many identical ones as one summary line, counted by faces).
  New in the catalog: CFRP Ø3/Ø4, beech Ø6. Upright holes up to Ø 5 end flat (the printer bridges the small ceiling).
  The info names the actual hole depths (“7 mm deep each”), not the default.
- **Midplane** `m` (off · auto · across X/Y/Z): additionally split in the middle – auto across the thinnest
  extent. Each half lies with the flat cut face on the bed – also for plates whose outer side is equally
  large (only a larger flat outer side takes precedence); locating pins (with Ø steps) on every overlap of the halves.
  The grid calculates with half the thickness.
- **Joints** `v` (staggered · continuous, only with midplane): staggered = brick bond, the half above the midplane
  is cut at the cell centers of the lower one (end pieces half as long) – no joint goes all the way through.
- **Rod** `a` (none · auto · catalog): a reinforcing rod lengthwise through all joints, planned with the reinforcement planner.
  Auto = largest CFRP rod with 3 mm wall over at least half the length; channel octagonal, 5 mm end wall. With a midplane
  it lies in it (groove in both halves, insert when gluing), otherwise closed through the cross joints. If a
  cut parallel to the axis comes closer than 3 mm wall (e.g. the auto grid with an even cell count across the rod), it lies
  as a groove in this lengthwise joint; if that is not possible, it is an error. Grooves get a lengthwise chamfer of 0.8 at the mouth against
  elephant's foot. Dowels keep their distance – if the space next to the channel is not enough, the warning says so; the
  balance includes the channel. The rod probe calculates the axis once per mesh and cuts each line only once
  (before, about twice as long); inputs without effect on the plan (placement `l`) do not re-plan.
- Example blade 1400 × 60 × 12 (diamond cross-section), bed 250 × 210: before 6 parts on edge (60 high) without dowels; now
  without midplane 6 parts with one CFRP Ø3 each in the cross joint, with midplane + staggered + rod 13 flat parts (6 high)
  and one CFRP rod Ø4 × 1253 mm in the midplane. Via remote: `"mittelebene=auto"`, `"fugen=versetzt"`, `"stab=auto"`,
  `"stufen=fest"` – in any order (joints, dowels and Ø steps are always in the bar, gray as long as they
  have no effect); bare values like `"auto"` have been ambiguous since 1.1, so always `group=value`. Code
  `src/zerleger/plan.ts`, `src/zerleger/stab.ts`; tests `npm run test:zerleger`, `e2e/zerleger.spec.ts`.

### New in 1.1 – STL → Body: cones, tori, progress and cancel
**Convert to body** now also recognizes **cones** and **tori** and can be canceled at any time:
- **Cones:** Chamfers on round edges, countersinks and truncated cones become real conical faces (axis from the small circle of the
  normals, opening angle and apex by least-squares fit; 0.5° … 85° half opening angle, apex outside the face).
  Cylinders and cones with the same axis meet across a circle (hole → countersink, bolt → chamfer) and
  both stay; they get a common axis. Pointed cones stay faceted.
- **Tori:** Fillets on round edges (bolt head, hole rim, concave fillet at the bolt foot) become real tori if they lie as a
  full ring between two circles. Spheres stay faceted (the pole would need degenerate edges). Limit: the
  fillet needs about 8 facet rows per quarter circle (this is how Formwerk meshes itself); coarser fillets stay
  faceted, together with the bolt or hole next to them – the note then says “Fillet next to it not recognized”.
- **Scaled meshes:** calculation happens in world size. A mesh enlarged with “Scale” (only the placement changes there)
  is converted with the tolerance in mm of the world, Ø and volume of the info are world sizes; the body then carries
  the scale in its geometry (placement without scale). Non-uniformly scaled meshes are rejected.
- **Axis perpendicular to the cap:** if a hole borders a plane that is at most 1° skewed, it takes its
  normal as its axis – short holes in STL meshes then stand exactly perpendicular, their circle edges lie in the plane.
- **Info:** share “… % conical · … % rounded”, faces “1 cone (1 countersink), 1 torus”, under “Round” e.g.
  “Countersink 90° Ø6–12” or “Fillet R1 (torus Ø6)”; preview of the cones and tori in the target tone like the cylinders.
- **Progress and Esc:** The message line shows the step (“Finding cylinders … 40 % – Esc cancels”, then “Kernel reads
  and checks …”), via remote it arrives as `$/fortschritt`; every new step appears immediately, the same one at most every 100 ms
  (worker) or 250 ms (message). **Esc** ends the analysis immediately (the mesh worker is terminated) and during
  checking and measuring does not wait for the kernel either – its running calculation is discarded, and it releases the handles afterwards.
- **Fallback in stages:** if the kernel rejects the body, it is first calculated without the imprecise fillets (deviation above
  ¼ of the tolerance), only then “planes only” – precise holes are thus kept even with a large tolerance.
- **More robust:** narrow chamfers also become cones at tolerance 0.02 … 0.1 (if a cone fits much more precisely, the
  band is not an oblique cylinder); two coaxial cones with a shallow kink (truncated cone with chamfer, two-stage taper)
  both stay (collecting happens first all around, then across the kink); chamfered rounded corners keep partial cones and corner cylinders;
  long holes with a small chamfer and countersinks in thick plates get their common axis even if the
  axis point lies beyond the cone apex.
- **Faster:** fit with analytic derivative, the WASM kernel checks the body once instead of three times, `info` calculates area
  and center of mass like fwkern from one integral, the info of the new body is not fetched again. Sphere with
  49,612 triangles (without surface, same load): WASM 22 s → 14 s, native 21 s → 19 s. The cone search counts a
  failed set as fully attempted: analysis on smooth freeforms with ~50,000 triangles (load ~2.5) sphere
  4 s, ellipsoid 15 s (before 49 s, 1.0: 38 s; of which cone search 0.7 s instead of 33 s), vase 12 s, donut 5 s, height field 3 s.
- Logic: `src/umwandeln/kegel.ts`, `torus.ts`, `geometrie.ts` (surfaces of revolution, fit); tests `npm run test:netzkoerper`
  (sections 9g, 10–13), `e2e/netzkoerper.spec.ts` (counterbored hole, Esc on the 50,000-triangle sphere in analysis and kernel).

### New in 1.1 – Leftovers: Measure, “Measure” panel, small things
- **Measure point + face:** Measure (`M`), first click a point (corner, center …), then a face – or
  the other way around: distance perpendicular to the flat face, to the cylinder wall, to a straight edge or to the center of a
  circular edge (“Distance 40 mm · point–face”). `a` keeps it as a dimension.
- **Point dimensions follow the shape:** A dimension on corners, centers or edge midpoints remembers the edges there and moves along with
  push/pull, Boolean etc. – also at the seam of a cylinder and at apexes with many edges (cone or pyramid
  from STEP/mesh). If the corner no longer exists (e.g. rounded, even only on two of its edges), the dimension stays at the
  last location, the message says so and the label shows “⚠” with a dashed border – it never silently jumps elsewhere.
- **“Measure” panel** (Workshop, Classic, Guided; default on the right below the properties, freely arrangeable via
  View → Panels): the most recently measured value (also measurements via remote, with the client's name: “· Claude”,
  “· Codex”, “· Terminal”) and all dimensions with their current value; a click
  selects, “Change” opens an editable dimension. With no measurement and no dimension it takes up no space.
- **Corner at an offset:** If you round (`B` in sketch mode) a corner directly at the offset, Formwerk rounds the source
  so that the offset gets exactly your radius (outside R − distance, inside R + distance) – the offset stays; further
  corners in the same run get your radius. If that is not possible (outside R smaller than the distance, or a second offset
  of the same source could not follow) or with chamfers, only the offset of this chain is released; the message says so.
- **Classic with small windows:** The “Matches selection” bar stays one line; what does not fit is behind
  “+N ▾”. The 3D surface no longer jumps when a command starts.
- **Esc closes Help** even if focus is elsewhere – as long as no tool is running (otherwise Esc first cancels
  the tool).
- **Inside = 0:** A point, a face, an edge or a body inside a body measures distance 0 – also after
  push/pull, Boolean, fillet or chamfer (the kernel reported the distance to the edge there; in 1.1 worked around in TS, since 1.2
  the kernel calculates it itself – `messen` answers with `innen: true`). Affects `formwerk_messen` (collision, overlap) and
  extruding from a plane in the middle of a body.
- **Measuring in the sketch:** first a body corner, then a sketch point again measures point–point.
- **MCP:** The tool list (tools/list) is shorter (texts shortened, details in `formwerk_hilfe`): the 25 tools
  of 1.0 under 22 KB, with the new `formwerk_kollisionen` 22.9 KB (test limit provisionally 23 KB).
  `app.beenden` respects stop and pause of the live bar (since 0.9.1, checked in `npm run test:fern-server`).
- Tests: Build-time limits (housing, knob) measure compute time instead of wall time (load allowance
  at most ×1.5, so that a real slowdown is noticed), the wait deadlines in `greifen` count only their own waiting time –
  they no longer wobble under load (`npm run test:zeitbudget`). New: `e2e/reste.spec.ts`.
- WASM kernel: Fillet and chamfer leave the tag of every untouched edge and face in place (like the desktop kernel) –
  before, all point dimensions and edge references of the body counted as lost afterwards.

### New in 1.1 – Stability pass before the release
What has visibly changed (bug fixes, each with a regression test):
- **Saving stays possible:** a mesh Boolean with a body as target removes the dimensions on that body (with a
  note – the result is a mesh, and dimensions on its faces would no longer let the project be saved); “Cut
  mesh” keeps the group of a mesh that lies alone in it. If the **automatic backup** fails, this appears
  as a warning in the message line. Magnet pockets can still be changed even after opening + undo.
- **STL splitter:** the rod channel ends with a 5 mm end wall before a step (instead of breaking through the skin half a station
  behind it); a mesh of shells that interpenetrate is an error (“unite first”) instead of overlapping
  parts; locating pins avoid dowel holes already placed (every overlap of the halves gets its pin);
  plan messages name “cells a/b” – the parts are named after their running number.
- **Assemblies:** obliquely lying multi-instance parts (wheels, screws) have their exact hull on import – the assembly
  really lies on Z = 0, the dialog writes “yields at most …” for such parts. From 401 different parts,
  identical parts keep sharing their meshes, moving re-meshes nothing.
- **Remote/MCP:** `formwerk_szene` stays readable with large assemblies (selection: the first 20 ids + `anzahl`; from 17
  groups only those of the shown objects plus `eltern` + `gruppenAnzahl`); objects show `imExport: false` and
  `darstellung`, `formwerk_objekt_info` the `herkunft`; `formwerk_objekt {gruppe: name}` reports groups of the same name
  as ambiguous; `formwerk_kollisionen` with a named hidden part is an error pointing to
  `ausgeblendete: true` instead of “No collision”; progress lines no longer appear in the message log.
- **Also fixed:** the **reinforcement** (auto axis) also ends with an end wall and cone before a step; a
  loose part in a closed cavity no longer counts as “shells interpenetrate” in the splitter; identically
  rotated multi-instance parts share one hull calculation on import (60 lying wheels: one instead of 60); if a
  remote call names a group name where objects are meant, the error says “is a group”.
- **Known, open:** Fillets (torus) in coarsely meshed STL files are not recognized on conversion; the
  reported rod wall calculates without the lengthwise chamfer (up to 0.8 mm too large); meshes far from the file origin (from about 30 m)
  cannot be converted – the message names the reason.

### New in 1.1 – Reference-part verification (oracle)
- **`npm run test:oracle`** replays the reference parts in `tests/oracle/` (77 cases: primitives, Booleans, holes with
  countersink, nut trap, heat-set insert, teardrop shape and sacrificial layer, fillet, chamfer, shell, pattern, mirror,
  push/pull flat, round and oblique, sketches with arc, corner fillet, corner chamfer, offset and sketch dimension, sketch on a
  body face, construction planes, rotate and scale, generator parameters, magnet pockets, inlay, extract, vase,
  STL → body, mesh body with placement and hole, recipe including replay)
  headless in **both kernels** via the remote layer and compares body count, volume and area (± 1e-6),
  center of mass and hull (± 0.01 mm) and face count against analytic expected values – the formulas are in
  `erwartet.json`, nothing is copied. Even 0.1 mm on a wrench size or a missing
  sacrificial layer is thus noticed. The kernels must calculate the same as each other, across all measured quantities; if one cannot do something
  by contract, the case expects the error there and measures nothing (case 59: offsetting a spherical surface only in fwkern).
- **Shape comparison and OpenSCAD** for the 74 cases with a shape tree: Formwerk's export mesh against a reference mesh
  (manifold-3d) or against OpenSCAD 2021.01 (`teil.scad`, generated from the shape: `node scripts/oracle.ts
  --scad-schreiben`) – two-sided surface distance, tolerance from the chord error; volume of the reference meshes against
  the formulas with the error bound of the polygons (gap × curved surface). Without a shape, i.e. with only the measurement:
  46 and 60 (touching parts) and 67 (the position of the extract is dictated by the tool). Skipped without OpenSCAD.
- **Export round trip:** save and reload STEP, BREP, STL and 3MF project – body count, volume, hull and
  faces remain (STL with chord tolerance); the mesh cases 35, 71 and 72 only STL and 3MF, 46 only 3MF, 60 without STL.
- **Report** `tests/oracle/BERICHT.md` (last full run, `npm run oracle:bericht`), otherwise in the temp folder per
  working copy. Options `--nur=04,quader`, `--kern=wasm|nativ`, `--ohne-openscad`, `--ohne-roundtrip`, `--json=…`. Runs
  in `test:alle`, in `test:ci` without OpenSCAD (with `FORMWERK_OHNE_NATIV=1` only WASM) and before building in
  `npm run release` (`--ohne-oracle` skips it). A crash or hang (deadline per case) turns exactly that case
  red, the rest keeps running. New case: `tests/oracle/README.md`.

### New in 1.0 – Help, tooltips, introduction
- **Tooltips:** one bubble for all buttons instead of the browser `title` bubbles – after 400 ms of rest, below the button (above
  at the edge), never outside the window. Tools show name · key (effective binding) · short description from the
  command catalog (`data-befehl`), plus the reason for a lock where applicable. `title` stays in the DOM and moves to
  `data-tip-titel` only on hover. Code `src/app/hilfe/tipp.ts` (content, position) and `src/app/ui/Tooltip.tsx`.
- **Help window** (F1, “?” in the header of all four layouts, Help menu, search “Hilfe”): at the right edge, non-modal,
  searchable across all sections – Getting started, Tools (from the catalog), Keyboard shortcuts (from the effective
  binding), Printing, Remote control/MCP. Keys in texts are written as `{befehl.id}` and always show the bound key.
  F1 with a tool running jumps to its entry. Content `src/app/hilfe/inhalt.ts`, window `src/app/ui/Hilfe.tsx`.
- **Introduction:** six steps on first launch (search, drawing, push/pull, scene tree, export, help), each highlights
  the real element of the chosen layout; Enter/→ next, ← back, Esc skips. Finishing or skipping
  saves “don't show again” (Settings → General → Introduction, where there is also “Start now”); at any time via
  Help, menu or search “Einführung”. Off in the E2E test mode – only with `localStorage["formwerk.test.einfuehrung"] = "an"`.
- **Empty scene:** names the bound keys (“Space / Ctrl+K Find command … · F1 Help”). Newly bound: Ctrl+K searches.
- Tests: `npm run test:hilfe` (tooltip coverage of all buttons in the four layouts, shortcut table from the bindings,
  search, F1 context, tour targets), `e2e/hilfe.spec.ts`.

### New in 1.0 – Polish, themes, small things
- **Right-click** on an object (scene tree, view) or a recipe opens a context menu: change parameters, **Add to shelf**
  (recipe parts), Lock/Unlock, show/hide, Duplicate, Delete. Esc closes it, ↑/↓ and Enter operate it.
- **Object lock:** lock icon in the scene tree, context menu or command “Lock/Unlock”. Locked things can be neither deleted
  nor moved, rotated or scaled – not even via remote/MCP (error `verboten`). Remote may lock, only you may unlock.
- **Stop recording:** while Claude is recording a recipe, “Stop recording” appears in the status bar and in the shelf – “Save as
  recipe” (the most recently created object) or “Discard”.
- **Deleting a recipe part** says what is lost (the values), that the recipe stays and that Ctrl+Z brings it back.
- **live.freigeben asks:** after a stop, the bar shows “Claude wants to continue – allow?”; No or no
  answer (2 min) leaves Claude stopped.
- **Open in slicer** (File menu, search): the selection, or everything with “Include in export”, as 3MF – default OrcaSlicer (PATH, Flatpak,
  AppImage only from ~/Applications, ~/.local/bin, ~/.local/opt – never from ~/Downloads), changeable under Settings → General → Slicer (other slicers, custom program, default program).
- **Number fields calculate with `min max abs round sqrt pi`:** a comma separates the arguments in functions (as in recipes), with `;`
  it is a decimal comma; if it looks ambiguous, the field says “max(1,5) = max(1; 5) – for 1.5 write 1.5”.
- **Themes:** custom color themes (base tone + accent, live, deletable; text is kept at ≥ 4.5:1), “Light/dark follows
  the system” with one theme each, UI scaling 90–150 %, font size. All five color themes pass the contrast check
  (WCAG AA, `test:farbwelten`); adjusted: lavender error red, Light (muted text, error red), violet button, button text on orange.
- **Consistency:** spacing, radii and font sizes of the stylesheets from tokens (`node scripts/stil-tokens.ts`), focus ring on
  every operable element, Esc in the prompts (shelf “Replace?”, recording, bar).

### New in 0.96 – STL → real body
**Convert to body** (Space “STL zu Körper”, “in Körper umwandeln”, “mesh to solid”; category Mesh, also in the
context bar of a selected mesh): a closed mesh body (STL, 3MF …) becomes a real B-rep body – afterwards
push/pull, chamfers, fillets, holes and body dimensions work as on any body (idea after
SolidCraft, see `NOTICE`).
- **Detection:** flat regions → **planar faces** (normals ≤ 1°, all points at most the tolerance from the plane);
  holes, bolts, fillets, slot ends → **real cylinders** (axis and radius by least-squares fit, at least
  an eighth of a circle, facet kink ≤ 30° = from 12 facets per revolution); the rest stays **faceted** (one face per triangle or per exactly
  planar facet piece). A cylinder is kept only if generator lines or circles on planes transverse to the axis
  bound it – at **chamfers, countersinks (cones), oblique cuts and cross holes** it stays faceted (note in the info).
- **Bar:** Tolerance (initial value 0.01 mm, 0.0001 … 0.5), Detect `e` (**Planes + cylinders** · **planes only**). On the right:
  triangle limit (initial value 50,000, up to 200,000 – above that the command refuses with this number; simplify or
  split first). The info names the detected share (by area), faces, hole/cylinder Ø, notes and the volume bound.
- **Preview:** the detected faces instead of the mesh – planar in the accent, cylindrical in the target tone (blue), faceted in the
  contact tone (orange).
- **Enter:** ONE step “Convert <name> to body”; the body keeps id, name, placement, group and color, undo brings
  the mesh back. Several parts in the mesh become several bodies (“<name> 2 …”), cavities stay cavities.
- **Check:** Both kernels read the body as BREP and check it with BRepCheck (valid, closed); the volume must lie
  within the bound Σ area × largest deviation (points, chord error of the facets, snapping distance) of the mesh volume.
  Holes become round again in the process – the body is lighter than the mesh by the polygon excess. If
  the build with cylinders fails, **“planes only”** follows once as a fallback (warning with reason).
- **Limits:** open or non-manifold mesh → “not closed … first “Repair mesh””; turned inside out →
  likewise; too many triangles → limit with initial value. Cones, spheres, tori and freeforms are not (yet) recognized
  (cones and tori since 1.1, see above).
- **Via remote/MCP:** `befehl.ausfuehren {id: "netz.umwandeln", auswahl: {objekte: [id]}, antworten: ["toleranz=0.02",
  "erkennen=zylinder", "fertig"]}` – three examples in the script help. Logic without interface: `src/umwandeln/analyse.ts`
  (regions), `brep.ts` (snapping, edges, BREP text), `ablauf.ts` (kernel, check); test `npm run test:netzkoerper`
  (with `FORMWERK_NETZKOERPER_STL=<path>` also on real STL), `e2e/netzkoerper.spec.ts`.

### New in 0.95 – Mesh workshop
Three tools for large props, meshes and stamps:
**Reinforcement** (rod channel through several parts, Space “armierung”), **Stamp maker** (Space “Stempel”) and
**STL splitter** (Space “zerleger”). The splitter plans its dowels via the reinforcement's planner and keeps its distance
from its rod channels; its preview shows cut contours in green like the joints of the reinforcement. Placeholder rods of the
reinforcement **never** go into the export – not even when explicitly selected; the export then reports “n placeholders not
exported”. Details in the three sections:

#### 0.95 – Reinforcement (rod channel)
A shared channel for a CFRP rod, aluminum tube, beech dowel or threaded rod through several parts of a large prop –
bodies and mesh bodies (STL) mixed.
- **Call:** select parts (e.g. Ctrl+A), Space “armierung” (also “stabkanal”, “cfk”, “rod”). No dedicated shortcut.
  A click on a part adds it to or removes it from the command.
- **Auto axis:** Formwerk immediately places an axis (main axis + center of the cross-sections, two rounds; if two halves lie
  against each other lengthwise, the axis goes exactly into their joint). `a` switches to **2 points** (channel exactly from P1 to P2).
- **Bar:** Rod `d` (CFRP Ø6/8/10, CFRP tube 10×8/12×10, aluminum Ø8/10, aluminum tube 10×1/12×1, GFRP Ø8, beech Ø8/10/12,
  M6/M8/M10, Custom), print orientation `p` (**open** = octagon, printable in any orientation · **lying** = teardrop, tip up or
  away from the cut · **upright** = round with cone at ceilings · **as scene**), fields Ø (measured), glue gap, minimum wall,
  end wall. On the right: chamfer `f`, air groove `l`, cone end `k` and the info (channel Ø with derivation, channel and rod length with
  stock length, joints, minimum wall with location, largest rod, how far which catalog rod reaches, mass/EI, epoxy in ml).
- **Channel Ø = d + allowance + 2 × glue gap** – initial values: upright/open 0.2, lying 0.1, glue gap 0.2 (thread 0.3):
  Ø8 → 8.6 or 8.5. Not calibrated – when in doubt, print a short piece first (Extract `P`).
- **Preview:** channel tube semi-transparent, axis, cross joints green, lengthwise joints blue, red rings where the wall is below
  the minimum wall, a gray “top” arrow per part (print this way up).
- **Enter:** Errors block with location (breakthrough – also at the teardrop tip –, “channel in part … closed”, “axis
  leaves the material at t = …”); warnings do not. One step “Reinforcement (n parts)”: parts with channel, one
  placeholder “Rod CFRP Ø8 × 1244 mm” (never in the export – not even when selected, the export reports “n placeholders not exported”; group “Reinforcement n”), message with cut list, epoxy and
  assembly sequence. To change: Ctrl+Z and call again – the command starts with the most recently used values, or, if the
  placeholder is selected, with its values.
- **Via remote/MCP:** `befehl.ausfuehren {id: "druck.armierung", auswahl: {objekte}, antworten: ["lage=liegend",
  "8 0.2 3 5", "fertig"]}` – examples in the script help. Planner as a library (STL splitter):
  `src/werkzeuge/armierung-plan.ts` (`armierungVorbereiten`, `achseVorschlagen`, `armierungPlanen`, `sperrzone`),
  tools as mesh in `src/werkzeuge/werkzeugnetz.ts`, stock shapes in `src/daten/halbzeuge.ts`.

#### 0.95 – Stamp maker
**Stamp** (Space → “Stempel”, group Generator; edit with **⇧E**): text, image or SVG contour becomes a mirrored relief on a
base plate with a handle – one body in print orientation (handle down on the bed, stamp face up). The
top is mirror-reversed, so the **impression** reads correctly (mirrored exactly once).
- **Motif** (`q` switches): **Text** with any installed font (font height = cap height); **Image** (PNG, JPG, WebP –
  path or “Choose …”; dark areas become relief, threshold, invert, smoothing, resolution; `testbild:schachbrett`
  to try it out); **Contour** from an SVG file (closed shapes, even-odd: holes stay holes).
- **Dimensions:** Relief (initial value 2 mm – ink 1.5–2, wax/soap 2–3), plate thickness 3, margin 3 around the motif, plate rectangular
  with corner radius or round. **Handle:** knob (Ø 20 × 30 with 45° collar; automatically narrower on small plates) or none
  (flat plate, e.g. to glue onto a wooden block). With the knob, the plate corners need supports.
- **Check:** Strokes under **0.9 mm** (2 × line width 0.45 of the initial values) are “too fine” and drop out in print,
  under 1.2 mm they count as delicate; gaps under 0.9 mm (also to the plate edge) probably fill in. Both limits are
  fields (“Finest stroke”, “Narrowest gap”). The info names dimensions, height and findings; it is built anyway.
- **Via remote/MCP:** `befehl.ausfuehren {id: "erzeuger.stempel", antworten: ["quelle=bild", "bild=testbild:schachbrett", "griff=ohne", "50 2", "fertig"]}`,
  text with `text=…` and `schrift=…`; later `erzeuger.setzen`. The stamp reads your own images and SVG files via
  remote and in recipes only if you have chosen them yourself once in the stamp (typed or “Choose …”) – Formwerk
  remembers them on this computer, never in the project; otherwise the rejection names the full path and the way to it. The
  image relief reads any image via remote, but may not go into a recipe; recipes may contain the stamp, even ones
  from foreign files – hence the difference. Examples in the script help (`befehle.liste`).
- Details: `src/stempel/stempel.ts` (logic, target values), tests `npm run test:stempel`, `e2e/stempel.spec.ts`.

#### 0.95 – STL splitter
Cut a large mesh (STL, 3MF … or a body) into parts that fit on the bed – with dowel holes at the
cut faces, the parts already in print orientation.
- **Call:** select a mesh body, Space “zerleger” (also “zerlegen”, “split”, “zu groß”). No dedicated shortcut;
  a click on another mesh takes that one.
- **Bed size** in the bar (bed X/Y/Z, initial value 250 × 210 × 210 – Formwerk is printer-free, so a visible
  parameter), on the right the **margin** per side in X/Y (5 mm for skirt/purge line). Usable: 240 × 200 × 210.
- **Cuts** `s`: **Auto grid** = fewest equally sized cells that fit (also rotated) into the usable bed, 1 mm
  clearance; **by hand** = enter positions per axis on the right (“150; 300”, world coordinates), starts with the auto grid.
  If mesh points lie exactly in a cut plane, it moves by 0.05 mm (note in the info).
- **Channels** `k`: **Dowels** (default beech Ø8, `d` selects the rod) or none. On the right dowel Ø (measured), dowels per
  face (1–4, default 2: more would be over-constrained) and hole depth per side (0 = auto 2·d + 1.5 mm glue chamber). The dowels sit
  at the poles of the cut face (distance from the edge ≥ hole radius + 3 mm wall); the hole depth shortens the cell and the
  clearance behind it (steps, thin spots) – too shallow or too narrow → the dowel is dropped with a warning in the info.
  Hole Ø = d + allowance + 2 × glue gap: **8.6 upright (round, lead-in chamfer, cone tip up)** / **8.5 lying
  (teardrop, tip up)** – decided only in the part's print orientation. Initial values, not calibrated.
  Rod channels of a reinforcement (placeholder rod in the scene) are exclusion zones: no dowels go there.
- **Placement** `l`: **Print orientation** (each part on its largest flat bearing surface – usually the cut face –, flat
  side by side around the old center) or **together** (as cut).
- **Preview:** cut planes and dowel circles as guide lines, cut contours green (like the joints of the reinforcement); the info names mesh size, cuts,
  hole Ø, dowels with pin lengths, warnings.
- **Enter:** Errors block (cell larger than the bed, dowel hole breaks through, balance Σ parts + Σ channels ≠
  original ± 0.1 %); one step “Split <name> (n parts)” – the original gives way to n mesh bodies “<name> 1 … n” in the
  group “<name> split”; the message names the pins (e.g. “4 × 32 mm” = 2 × 17.5 − 2 × 1.5 chamber). Ctrl+Z
  brings the original back.
- **Via remote/MCP:** `befehl.ausfuehren {id: "druck.zerleger", auswahl: {objekte: [id]}, antworten: ["250 210 210",
  "schnitt=hand", "schnitteX=\"150; 300\"", "kanaele=duebel", "ablage=drucklage", "fertig"]}` – three examples in the
  script help. Logic without interface: `src/zerleger/plan.ts` (grid, dowels, depths via the reinforcement planner) and
  `src/zerleger/ausfuehren.ts` (manifold in the mesh worker), test `npm run test:zerleger`.

### New in 0.9.2 – Sketch leftovers
**Sketch controls:**
- **Trim by dragging:** In Trim (`X`), hold the mouse button and sweep across several lines – all segments you cross glow
  red and disappear in **one** step when you release. A click still deletes a single segment, and **Esc** while dragging
  discards only the stroke.
- **Ctrl+Z in Trim** undoes only your own trimming. If someone else (MCP) did something in between, the normal Undo
  applies, and a message says so.
- **Locked sketch:** If a sketch is locked, nothing about it changes – not even in sketch mode. Formwerk says
  "'Sketch 1' is locked …"; viewing, measuring (`m`, distance) and selecting still work ("Keep as dimension" does not).
- **Constraints show whom they affect:** Hover over a constraint symbol (or a dimension value) – the lines involved
  glow, and the tooltip names the type.
- **Dimensions with arrows:** Sketch dimensions now have a dimension line, extension lines and arrows (length, distance,
  radius, Ø, angle as an arc), in the dimension color of each color theme.
- **Guide-line intersection:** If you place a point exactly on the intersection of two guide lines, both constraints are
  created (e.g. "vertical" and "horizontal to point 3"), not just one.
- **Clicks while drawing** pass through symbols and dimension values into the view. **Extruding from a plane in the
  middle of a body** (midplane, then pull up) now also subtracts after Push/Pull instead of creating a second body.
- Step 3 of the 0.9.0 acceptance test (second sketch on the midplane, tangent arc, trim, extrude) now runs as an E2E test
  in `e2e/abnahme-090.spec.ts`.

**Corners on arcs, suggestions, safeguards:**
- **Corners on arcs:** `B`/`C` now also fillet or chamfer between a line and an arc or between two arcs – as before with
  constraints (tangent, radius dimension), so parametrically.
- **Chamfer with two legs:** The Chamfer command has "Leg" and "Leg 2" (empty = same length). The leg you click gets the
  first value.
- **Offset and corners together:** If you fillet or chamfer a corner on the original contour, the offset is kept and gets
  the matching corner too (also an offset of an offset). Corners directly on the offset are not supported yet.
- **Suggestions when adopting old curves:** "Add to sketch" suggests nearly horizontal/vertical lines, nearly coincident
  points and so on as faint symbols. They only take effect once you confirm them: click the symbol → ✓ (or "accept all"
  in the properties); × discards. For very large imports (over 1,000 points) there are no suggestions, so that the window
  does not hang.
- **Safeguards:** Formwerk no longer loads broken or doctored project files with nonsensical sketch constraints. A huge
  sketch gets the message "Sketch too large for the solver …" instead of hanging the window.
- **Scaling:** A free sketch stays exact when scaled; non-uniform scaling (remote only) works without circles/arcs and
  otherwise is clearly rejected.

**Measuring and dimensions:**
- **Measure (M) can do more:** Click a hole or pin → Ø and radius; an edge → its length; two faces → distance or angle;
  two edges → angle (or distance if parallel). As before: two points (corner, center …) → distance with Δx/Δy/Δz. In an
  open sketch, M measures lines, circles and angles. **A = "Keep as dimension"**: the measurement becomes a permanent
  dimension (on the body or in the sketch).
- **Dimension between two points:** Shift+M, click two corners (or centers), Enter – the dimension shows the distance and
  moves with the part (display only; changing it works via faces; if the part's shape changes, it stays at the old
  points).
- **Preview for body dimensions:** While you type the new value, you already see the body as it will become; Esc
  discards, Enter applies.
- **Dimensions in the scene tree** have their own symbols: ⌀ diameter, R radius, ↔ distance, ⟷ length, ∠ angle, ⤢ two
  points.
- **Remote/MCP:** `messen.mass` takes `parameter {teile, wert}` (sketch or body), `skizze.getrieben {mass}` switches a
  sketch dimension between driven and driving, and `teile.suchen` with `typ: "bedingung"` or `"mass"` also finds
  constraints and dimensions of a sketch.
- The timing test "preview ≤ 150 ms native" now runs as well (median, skipped under high load).

### New in 0.9.1 – Live mode and recipes, follow-up
- **Stop means stop:** A stop in the middle of a batch or recipe rolls back (nothing is half-applied) and reports
  `gestoppt`; `app.beenden` respects a stop, and a pause makes it wait. Esc remains "you take over".
- **Bar:** Pause and Stop are also available between two calls; recipes appear as one batch with "Step i/n"; rolled-back
  steps are marked as such; the pre-roll never points at grayed-out buttons, and a click from you freezes the pointer.
- **Handover in chat:** Your choice in the chat runs the app the same way as from the bar (`live.uebergabe {wahl}`); a
  second handover cleanly ends the first.
- **Recipes:** an open recording can be discarded after a stop; Esc during playback, shelf IDs, lists, history and
  mapping of selections/dimensions improved; the trial run in `rezept.beenden` no longer merges with its own results.
- **Expressions:** Fuzz testing (Unicode minus, depth, long inputs, reserved names) – errors are now clear messages
  instead of "internal".
Left open, implemented in 1.0: confirmation prompt from the app on `live.freigeben`; comma in functions (`max(1,5)`);
right-click "Add to shelf"; button to end a recording; notice when deleting a recipe part.

### New in 0.9.0 – Sketches
Drawing is now called **sketching**: a sketch is a bundle of elements, constraints and dimensions, held together by a
solver (SolidCraft, see "Third-party software"). What you can do with it:
- **Create a sketch:** Draw a rectangle, circle, polyline or arc on the floor, a body face or a construction plane – the
  sketch opens automatically (chip at the top with degrees of freedom, **Esc** = done). Extruding does not consume it.
- **Constraints and dimensions:** While drawing, horizontal, vertical, coincident, tangent and so on are created
  automatically; by hand with "Constraint" (keys h v p r t …). **Shift+M** places dimensions (length, distance, Ø, angle);
  double-click the number to change it, and the sketch recalculates. "Fully constrained · 0 degrees of freedom" means
  nothing can move freely anymore.
- **Arcs, trim, corners, offset:** `A` arc (3-point, center, tangent), `X` trim, `B`/`C` fillet/chamfer corners,
  `O` curve offset – all with constraints, so parametric.
- **Round Push/Pull:** Widen or shrink holes and pins with `O` ("new Ø").
- **Body dimensions:** `Shift+M` outside a sketch measures the distance between two faces or the Ø of a hole; type a new
  value and the body follows.
- **Remote/MCP:** Sketch elements, constraints and dimensions can be addressed; the acceptance test
  (`e2e/abnahme-090.spec.ts`) plays through the holder plate completely.
Open in 0.9.0: corners on arcs, body dimension "two points", dimension for radius/length/angle on body faces
and edges (`messen.abstand`); details below.

### New in 0.9 (part 1) – Sketches
Drawings are now **sketches**: Rectangle, Circle,
Polyline and Arc write into the sketch of their plane – on the floor, on a body face or on a
construction plane. Sketches and free curves of the same plane form regions together; extruding does not consume the
sketch.
- **Sketch mode:** After drawing, the sketch is open (chip at the top "Sketch 1 · 4 degrees of freedom · Done (Esc)",
  the same line in the status bar). Elements are in front, underconstrained ones light blue, fully constrained ones
  light; a click selects an element, **Del** deletes it together with its constraints, **dragging** moves points or
  elements with the solver (the rectangle stays rectangular). **Esc**, "Done" or a command outside sketches closes it;
  double-clicking an element or the row in the scene tree reopens it.
- **Rectangle** = 4 lines with shared corners, automatically horizontal/vertical. **Polyline:** `a` switches the next
  segment to a tangent arc and back.
- **Arc (A):** 3-point (start, end, point on the arc; type a radius, ⇧ = large arc), center (center, start, end; type an
  angle, also above 180°), tangent (at a line or arc end of the sketch).
- **Trim (X):** The pointer shows in red what is removed up to the nearest intersection points; a click cuts (one step
  per click, Ctrl+Z in the command undoes the last one). A circle with two cuts becomes an arc.
- **Following:** A sketch on a face or plane follows it (elements stay in plane coordinates); a free sketch on the floor
  is moved and rotated like a part. "Add to sketch" (search) converts free curves (lines, circles, arcs; splines stay
  free). Hole also accepts sketch circles as locations.

### New in 0.9 (part 3) – Sketches by remote, one dimension command, acceptance test
- **One "Dimension" command (Shift+M) for both:** In an open sketch it dimensions the sketch, otherwise the body
  (distance between two faces, Ø of a hole).
- **Sketches via remote/MCP:** Points, elements, constraints and dimensions of a sketch have numbers. As a part:
  `{objekt: "Skizze 1", art: "element", tag: 5}` (also `tags` or `filter` with `typ` linie/kreis/bogen/punkt,
  `extrem`, `naechsteZu` …); as a click `@x,y,z|Skizze 1|5` or `@mitte|Skizze 1|5`. `formwerk_objekt_info` of a
  sketch gives the status ("fully constrained · 0 degrees of freedom"), elements in world coordinates and conflicts;
  `formwerk_teile_suchen {art: "element"}` finds elements. Constraint, Corner and Offset take `parameter`
  (`{art, elemente}`, `{punkte, radius|fase}`, `{element, abstand, seite}`); a dimension takes selected parts and then the
  value, a selected dimension gets a new value; `bearbeiten.loeschen` deletes a constraint by its number.
  Extruding by remote also accepts a point in the face as a region.
- **Acceptance 0.9 as a test:** `e2e/abnahme-090.spec.ts` plays through the acceptance test in the app against the
  desktop core (holder plate, extrude, Ø 6.4 → 6.6, thickness 5 → 6, second sketch on the midplane since 0.9.2,
  delete constraint); `scripts/daten/praxis/6.json` the
  holder plate over MCP in one batch.

### New in 0.9 (part 2) – Constraints, dimensions, corners, offset
The solver (SolidCraft, see "Third-party software") now drives the sketch:
- **Automatic constraints** while drawing: onto a sketch point → coincident, onto the middle of a line → midpoint, onto a
  sketch line/curve → point on curve, into the center of a circle/arc → coincident (a new circle → concentric),
  horizontal/vertical lines → horizontal/vertical, on the guide line of another sketch point → horizontal/vertical to
  it, 90° ± 2° to the neighboring line → perpendicular, smoothly onto an arc → tangent. Formwerk does not even create
  redundant ones; automatic constraints are fainter.
- **Constraint by hand** (search "constraint"): type by key (h horizontal, v vertical, p parallel, r perpendicular,
  t tangent, g equal, o concentric, m midpoint, s symmetric, f fixed, k coincident, l collinear), then click the
  parts. If it contradicts ("contradicts 'horizontal' on line 5") or no longer constrains anything
  ("already constrained"), it is not created; the parts involved briefly glow red.
- **Symbols** appear next to the elements; a click selects the constraint, **Del** or the × deletes it, and the
  degrees of freedom go up. The sketch's properties list all constraints (filter "automatic only") and dimensions.
- **Dimension (Shift+M):** line → length, two points → distance (the mouse side when placing chooses horizontal,
  vertical or slanted), point + line or two parallel lines → distance, circle → diameter / arc → radius
  (Tab switches), two lines → angle (quadrant by mouse position). The field shows the actual value, Enter creates the
  dimension and solves again. If it would overconstrain, it becomes **driven** (in parentheses, display only; switchable
  in the properties). **Double-click the number** to change it ("Dimension 40 → 50 mm"). Status bar: "3 degrees of
  freedom" or "fully constrained · 0 degrees of freedom"; underconstrained elements light blue, fully constrained ones
  light, conflicts red.
- **Corners (B, C in sketch mode):** Type a radius or leg, click corners between two lines. The first fillet gets a
  radius dimension, the others "equal"; the corner remains as a helper point, and length dimensions still apply between
  the (imaginary) corners – a 60×40 rectangle stays fully constrained after the fillets.
- **Curve offset (O in sketch mode):** Click an element of a chain, type a distance (Tab: outside/inside) or show the
  side with the mouse. The offset is a dimension and follows the chain.
- Not yet included: corners on arcs (waiting for the solver). For body dimensions, round Push/Pull and sketches by
  remote, see the two sections below and above respectively.

### New on the way to 0.9 – Round Push/Pull and body dimensions
- **Pull wall, also round (O):** Click holes and pins, type a distance or **"new Ø"**; + = add material, so a hole
  becomes smaller ("Hole Ø 6 → 5"). On round faces the wall arrow points radially at the pointer location; a point
  snap sets the radius up to it. Full cylinders work in both cores, countersinks/chamfers as neighbors, cones and
  spheres only in the desktop core (the WASM core says "only works in the desktop core" – no separate OCCT-WASM build).
- **Dimension on the body (Shift+M, search "Dimension"):** click two parallel faces (distance), a hole/pin or a circular
  edge (Ø, **W** = radius), type a new value – the body follows via Push/Pull, one step "Dimension 10 → 15 mm". **W**
  chooses for distance which face moves (second/first/both). Enter without a change only creates the dimension.
  Dimensions appear as a dimension line with a number on the body (measured live, View → Dimensions hides them); click
  the number = change. Angles and edge lengths are display only. The body becomes flat in the process (for generators:
  better ⇧E).

### New in 0.8.9 – Live mode and recipes
Claude now works visibly in your window, and parts can be changed as a recipe with named dimensions.
**Live mode:** You see a violet pointer "Claude" that moves to the tool (or to the search) and types the numbers into the fields.
A bar "Claude is working: …" shows the steps. There you pause Claude (Pause/Continue), stop it, set the speed,
and use ↶ "back to here". A click or a key from you pauses automatically; Esc aborts.
**Recipes:** A part knows its steps and dimensions. You change a value in the panel (Shift+E), and Formwerk replays.
The recipe shelf in the right column keeps templates.

- **Live mode (details):** When Claude works in your window, a violet pointer "Claude" moves to the tool (or to the search),
  points at the parts and types the numbers into the fields; at the bottom/top of the view is the bar "Claude is working: …" with
  Pause/Continue, Stop, Speed (Learning · Normal · Fast · Instant), pointer on/off and the list of steps (↶ "back to here" as a
  new history step, "Undo all" at the end). A click or a key from you stops Claude ("Paused – your turn") until you
  press "Continue"; Esc aborts. From the invisible instance, Claude hands over a part: The bar asks "Insert into my scene · Open
  as separate project · Later". Settings `live`, CLI `formwerk-cli live`, MCP `formwerk_live`; tests `npm run test:live`, `e2e/live.spec.ts`.
- **Recipes (details):** a part as a stored batch with named dimensions (`formwerk_rezept`, `formwerk-cli rezept`). Claude creates
  or adopts it; you change the values in the panel (Shift+E) or via MCP, and Formwerk replays the steps (ID,
  name, color, position stay; errors reset everything). The **recipe shelf** (right column or card, in all layouts) shows
  the project's recipes and the templates in the user folder (`<userData>/rezepte/`). If you edit a recipe part directly, the
  bar asks whether the step belongs in the recipe. Expressions in numbers: `${breite+2*wand}`. Help: `formwerk_hilfe {thema: "rezepte"}`.

### New in 0.8.8 – Remote protocol 2
Remote control (MCP for Claude/Codex) can now do geometry without clicks.
- **New remote tools:** Commands with `parameter` in world mm (box, cylinder, sphere, curves, hole, fillet/chamfer,
  move/rotate/scale/mirror with copy, pattern, shell, cutout), create/read/set generators with a schema,
  topology queries, measuring and check images (ortho, tiles, section).
- **History remotely:** Read the sequence of steps and jump to a step (with a state check; your inputs take precedence).
- **Roles/parameters:** stable face names (e.g. `deckel-aussen`, `bohrung-1.wand`) survive chamfer, Push/Pull,
  Boolean and saving; remote runs start with fixed default values instead of "last used".
- **Ruler/speed lines:** the edge ruler checks the minimum spacing in perspective too and hides itself if the
  graduation is too tight; the speed lines start next to the ruler edge.
- **Contrast:** muted labels ≥ 4.5:1 in all color themes. **Wordmark** as a vector image (no font file).

### New in 0.8.7 – "Formwerk Directions" design
Test version: the interface after the "Formwerk Directions" design. **Settings → Appearance & controls** selects
layout and color theme separately, without a restart. Default: **Workshop** in **Black & lavender**.
- **Layouts:** *Workshop* (ribbon with tabs, scene tree on the left, properties on the right, history at the bottom) ·
  *Workbench* (borderless model, everything floats as islands, toolbar with an expandable group) · *Guided* (tools in
  everyday language, large search "What would you like to make?", ready-made parts, hints on the model) · *Classic* (like 0.8).
- **Color themes:** Black & lavender (new, with speed lines and graffiti logo), Violet, Light, Black & orange, Black & red; 3D area
  and accent selectable.
- **History:** Drag the marker or click a step = rewind (like Ctrl+Z up to there); continuing to work discards the
  later steps. Marker with ←/→/Home/End.
- **Section:** Slider on the right (or search "Section"): the model is cut open at height Z in mm, interior view with
  cut face; export and project stay whole.
- **Hints** only from real checks (orphaned features, open mesh, invalid body); no printer words.
- The lettering is a vector image from a freely licensed font (`scripts/wortmarke-svg.py`); the font file
  is not shipped.

### New in 0.8.6 – Printer-free + direct manipulation
Test version on the way to 0.9: Formwerk no longer knows a printer – dimensions apply as entered, and the part goes to the
slicer as 3MF/STL. In return, you grab bodies directly.

| Key / handle | Effect |
|---|---|
| **M** (in Box/Rectangle) | drag from the center instead of from the corner (remembered) |
| **Arrow** over a face · **O** | Pull wall: neighboring faces and holes grow along; ⇧ 0.1 mm, Ctrl free, click = type value |
| Click the **dimension label** | type width/depth/height (also "40+5"); grows around the center, **Alt+Enter** = left/front stays, height upward |
| **3**, drag the diamond | fillet edge (grid 0.5); **C** = chamfer, **B** = fillet again |
| Mirror · Pattern · Shell | via the bar/search: Mirror makes a **copy** (**K** = in place, x/y/z or face); linear/circular pattern; Shell: click the open face, type the wall |
| **P** | Cutout: click a spot, Enter – piece 15 mm to the right, in installed orientation |
| **L** on a mesh body | hole into an imported STL |
| **H** · **Alt+H** · **Ctrl+5** | hide selection · show all · Ortho/Perspective |
| **Ctrl+E** | Export: **l** = lay flat (default off), **n** = fineness (normal/fine/very fine) |

- **View without a print bed:** infinite grid (1 square = 1 cm, further out 10 cm or 1 m), ruler at the top and on the
  left in cm, status bar "Grid 1 cm · Snap on · Ctrl = off".
- **Tools for the selection:** With no command running, the command bar shows what fits the selection, plus "⌕ Search";
  only the building blocks are on the left. Settings → Appearance → Layout: "Separate" (default) or "Classic" – the
  basis for the variants from "Formwerk Directions".
- **Primitives parametric:** Box, Cylinder and Sphere are changed with ⇧E or the dimension label.
- **Initial values instead of a profile:** Fits and allowances are normal fields under "Fit"/"Allowances" with the values of
  the 0.4 mm nozzle (hole +0.2, clearance 0.2, hinge 0.3 …); "◇ Initial value" resets. If the slicer already compensates for
  something (e.g. hole compensation), set the field to 0.
- **Old projects (0.8):** Generators adopt the values from back then (the geometry stays; shape dimensions of another
  profile, such as for a 1.0 mm nozzle, appear under "adopted from 0.8"), brim ears are deleted, test pieces become
  normal bodies. The message counts these. Saving uses project format 3 – 0.8 can no longer open it.
- **Export:** Mesh bodies go along without a selection, and it reports open meshes; pauses and color changes only appear as
  a note ("Pause at Z 7.6 mm") in the message. "In export" in the properties switches a part off.
- **From the 0.8 leftovers:** The hinge shows a stop as a point and warns; an orphaned inlay pocket
  can be repositioned in the properties; messages disappear with the next command or with Esc.
- **Removed:** printer selection, layer profiles, entering measured print values including the hole plate, test pieces
  (enclosure test, shaft test, hinge clearance test, inlay clearance series, bayonet test ring), brim ears, print check
  including marking, layer grid, pauses and slicer data in the 3MF, the old 0.1 interface (`FORMWERK_UI=1`).
- Known: Slanted neighbors when pulling a wall (e.g. a chamfer) only work in the desktop core; Shell "closed" and
  Pattern "merge" with mesh bodies do not exist yet.

### New in 0.8.5 – Precision, part 1
Test version on the way to 0.9: snap precisely, draw on helper planes, rotate and scale exactly. **Ctrl** switches
snapping off (also while dragging), **⇧** is fine.
- **Snapping:** corner □, edge midpoint △, circle/hole center ○, intersection of two edges or curves × (exact from the core; "≈" =
  approximation), on the edge ◇, on the face ▱, plus the grid in the drawing plane (from its origin). Hidden points
  do not snap. Icon and name appear at the pointer, e.g. "Midpoint · Edge of 'Plate'".
- **Alignment lines:** If the pointer rests on a snap point for ¼ s, Formwerk remembers it (small cross, at most
  four). Dashed lines in the axis color lead away from it and from the last point ("X from corner"); their intersection snaps too.
- **Dragging and G with snapping:** A body is grabbed at its corner and lands exactly on the target corner, also in height.
- **Construction planes** (Space → "plane"): **Offset plane** (click a face, plane or the bed, drag or type the offset),
  **Midplane** (two faces) and **Angled plane** (click a straight edge, drag or type the angle in 15° steps, **F** = the
  other face). A click on a plane draws on it. Planes follow their body; if the face disappears, they stay behind dashed
  ("orphaned"). Double-click edits; in the properties there are "Reattach" and "Fix" (after that the gizmo moves
  them). View → Planes hides all of them.
- **Rotate (R, rotation ring) and Scale (S, cube):** Dragging rotates in 15° steps, ⇧ fine in 1° steps, Ctrl free.
  Clicking the ring or cube opens the field ("45⏎", "90/4⏎"). x/y/z switches the axis, **b** chooses the pivot by
  snapping. A part on the bed stays on the bed when rotated about X/Y, even in the preview. Scaling only works
  uniformly about the center of the underside: factor ("2", "150%") or a dimension ("Width 80"). Generators are locked afterward.
- **Settings › Appearance & controls › Snap:** each type individually, radius 6–30 px, grid. The status bar shows
  "Snap: on · Ctrl = off".
- Not yet included (0.9.0): sketches with constraints, dimensions, arcs, trim, Push/Pull. H/Alt+H (hide) follows.

### New in 0.8.0 – Toolbox
New keys: **K** Knob · **⇧G** Gridfinity bin · **T** Text · **J** Hinge. Magnet pockets,
Bayonet and Vase come via the Space bar. All generators can be changed afterward with **⇧E**, pairs together
(also right after creating them, as long as the whole pair is selected). One Undo reverts the whole step each time,
Esc leaves nothing behind.
- **Gridfinity (⇧G):** Bins on the 42 mm grid: width × depth × height (in u or mm), compartments by slider, stacking lip,
  label bar, finger scoop and magnets, to spec and identical in print orientation. The **baseplate** comes via search,
  from cells or from the drawer size, and can be split into tiles (one part per tile). The
  preview builds natively up to 12 cells and 24 compartments instantly. Above that (and in the WASM core) it only shows the outline; **V**
  computes the body, Enter always builds.
- **Knob (K):** Knobs for pots and encoders (shaft D 6, knurl 18 T, knurl 24 T ¼ inch or measured) with ribs,
  pointer and nut pocket, in print orientation and also as a series; the bore allowance is a field (initial value 0.2).
- **Text (T):** Text as a body in any installed font (TTF, OTF, TTC, WOFF/WOFF2, also variable fonts),
  raised or engraved, freestanding with a base or on a chosen flat face. With kerning, multiple lines,
  alignment and italic.
- **Magnet pockets (search "Magnet"):** Place pockets into an existing body, by click or as four corners. Sizes
  6×2, 8×3, 10×3 (N52 or N42) or custom. Types: **enclosed** (print pause, insert magnet, continue printing), for
  **gluing** or for **press-fitting**, optionally with a counterpart on the second body (gap ≤ 5 mm). Info and
  export message give the pause height ("Pause at Z … mm"); you set the pause in the slicer.
- **Bayonet (search "Bayonet"):** Neck and lid as a pair with 2–4 lugs. Adjustable are Ø, height, rotation angle,
  fit tight/normal/loose, detent off/soft/firm, direction of rotation, flank 45° or flat, tube or solid neck. The lid lies
  upside down next to it.
- **Hinge (J):** connect two bodies via a pair of edges, as a print-in-place or pin hinge. Two edges
  give an open hinge, one coincident edge a closed hinge. With **B** the motion is checked in the
  background (angle range and minimum gap, about half a second). The gap is a field (initial value 0.3).
- **Vase (search "Vase"):** Body of revolution made of foot, belly, neck and lip (one slider each) plus height and Ø, as a solid for
  the spiral vase mode in the slicer. All sliders at 1 give a cylinder.
- **Fixes:** Ctrl+S remembers the state before writing (an Undo during saving remains visible as
  unsaved). Saving via CLI/MCP now also creates the configured backup copies. An inlay pocket
  in the enclosure follows the enclosure when its dimensions change; if it finds no support anymore, Formwerk reports it as
  orphaned instead of silently losing it.
- **OpenCascade in the package:** The Linux package ships the OpenCascade libraries (libTK*) itself. The native core
  thus also runs without OpenCascade installed.
- All fit dimensions are initial values – best verified with a test print and adjusted if needed.

### New in 0.7.0
- **Plug-in inlays (I):** Region on a horizontal face → pocket as a feature + matching insert in its own color,
  joint from the clearance (field), remaining floor checked; export the insert like any part (selected).
- **Show all** includes the floor in the view as soon as something lies on it (margin 1.4); **F** frames the selection more tightly.
- **Mesh bodies in the Properties panel:** dimensions, triangles, volume, watertight/open with counts, Repair/Cut buttons.
- **SVG/DXF export with true arcs** (DXF ARC/CIRCLE/bulge, SVG arcs); "per object" no longer silently overwrites anything.
- **Import via MCP/CLI:** tool `formwerk_import`, `formwerk-cli import <path> [--einheit …]`.
- Internal (no command yet): Gridfinity geometry, knob planner; the enclosure test needs < 1 GB.

### New in 0.6.0 – the foundation

Formwerk now feels like finished software: menu bar, start window, settings and import/export of all
common formats.

- **Menu bar** at the top: **File** (New, Open, Recent, Save, Save as, Import, Export,
  Settings, Quit) · **Edit** (Undo/Redo with step names, Duplicate, Delete, Selection,
  Command search) · **View** (standard views, Orthographic, Show all/selection, Grid, performance HUD,
  Full screen) · **Help** (Keyboard shortcuts, Open log, About Formwerk).
- **Start window** at startup and via File → New (Ctrl+N): on the left **New** (empty scene, templates Enclosure,
  Eurorack panel, Image relief) and **Open/Import**, on the right **Recent** with a thumbnail. After a
  crash it offers the autosave backup. Can be switched off in the settings.
- **Settings** as a separate window (File → Settings, Ctrl+,): **General** (display unit,
  snap and angle step, autosave and interval, backup copies on save, length of the recent list,
  start window) · **Appearance & controls** (color theme Midnight/Light/Orange/Red, accent color, 3D background,
  mouse navigation) · **Keyboard shortcuts** (freely assignable with conflict checking). Everything takes effect immediately.
- **Mesh bodies**: STL, OBJ, 3MF & co. enter the scene as their own object type "Mesh" (gizmo and dragging,
  Boolean operations, repair, cutting, export). On import, points are welded and broken spots are reported
  (degenerate triangles, internal duplicate faces, not watertight).
- **Importing** – by dragging onto the window (also several files), File → Import or Ctrl+I. For each file a
  short dialog like in Blender (unit, scale, up axis, to the floor, placement, parts individually/together; shows the
  resulting size, e.g. "Results in 10 × 10 × 10 mm"), Enter applies, and Formwerk remembers the choice per format.
  **One** Undo step per file; broken files get a message, and the rest is inserted anyway.

  | Type | Formats | becomes |
  |---|---|---|
  | CAD | STEP/STP, IGES/IGS (desktop only), BREP | bodies (one per solid, fully editable) |
  | Meshes | STL (binary/ASCII), OBJ, 3MF (also Bambu/Prusa), PLY, glTF/GLB, AMF, FBX | mesh bodies |
  | 2D | SVG (mm-accurate per CSS 96 dpi), DXF (lines, arcs, polylines with bulge, splines, blocks, unit) | curves on XY/XZ/YZ |
  | Images | PNG, JPG, WebP | reference image (semi-transparent, to scale) or image relief |
  | OpenSCAD | .scad | is rendered with OpenSCAD (3D → mesh body, 2D → curves) |

  Formwerk recognizes the format by extension **and** file header (an STL with the wrong extension still works, with a note).
  **OpenSCAD** must be installed (`sudo pacman -S openscad`); if it is missing, Formwerk says so on import. Rendering
  takes at most 5 minutes and can be aborted with Esc.
- **Exporting** (File → Export, Ctrl+E): one dialog with format, What (selection/visible/all), unit,
  lay flat, fineness and "one file per object" (since 0.8.6); Formwerk remembers the choice per format.

  | Type | Formats |
  |---|---|
  | Meshes for the slicer | 3MF, STL, OBJ, PLY, AMF, GLB/glTF |
  | CAD | STEP, IGES (desktop only), BREP |
  | 2D | SVG, DXF (selected curves, flat face, or section with a selected plane) |
- **Terminal & MCP**: `datei.importieren` and `export.datei` can handle all of the above formats
  (`formwerk-cli import ~/Downloads/teil.stl`, `formwerk-cli export teil.obj`); import options as in the dialog
  (`einheit`, `massstab`, `achse`, `aufsBett`, `ablage`, `teile`, `ebene`, `bildBreite`), export with `einheit`.

### New in 0.5.1

- **Fine-tuning right after creating**: Shift+E directly after a generator replaces its step (one
  Undo instead of two, like the "Last operation" field in Blender). Any other step in between ends this.
- Calm command bar while dragging, number fields select their content when clicked, an outliner click on the already
  selected row no longer creates an empty Undo step. The core frees its memory earlier.

### New in 0.5.0

- **Enclosure** (`Enclosure` in the search, generator type "gehaeuse"): Base and screw-on lid from internal dimensions, 4 bosses with
  heat-set insert or self-tapping, openings, vents and PCB standoffs. The parts are in print orientation, the lid
  upside down next to it. **Shift+E** (or "Change parameters") changes the dimensions later in one step; one Undo restores
  both parts. The clearance between lid ↔ base is a field (initial value 0.2 per side).
- **Eurorack panel** (`Eurorack panel`): 3U front panel (Eurorack), width in HP, jacks, pots, LEDs and switches by
  click, ribs, immediately in print orientation.
- **Image relief** (`relief.bild`): Photo or test image as a black-and-white or lithophane relief, export as 3MF and STL in
  print orientation. For two colors, the message gives the change height; preview at the bottom left of the view.
- **Dragging with preview**: Dragging a body or gizmo handle shows a preview; type a number, **G** follows the mouse,
  **Shift+D** duplicates while dragging, **c** makes a copy.
- **Show all** (Home, first part, after loading) keeps the viewing direction instead of snapping to 90°.
- **Edit:** Generator parts show name and short summary; orphaned features can be deleted.

### New in 0.4.1

- **Highlight and outline:** Hover and selection tint the whole body – in face/edge mode the part that a click
  would select –, plus an outline (red under the mouse, green when selected) that is also visible behind other bodies. The colors come
  from the theme. `F` shows the selection, `1` turns a face/edge selection into the selection of their
  bodies, `D` puts the selection on the floor. The size in the
  properties applies in world orientation (exact even for rotated bodies).
- **Slider panel** (right column, "Command" tab): Minor options of a command appear there in sections as sliders,
  switches, text and file fields and take effect without Enter. Typing in text fields does not trigger keys; Esc discards
  what was typed first, the second Esc cancels. While "calculating …" is shown, fields and options stay in place – a click
  waits for the next question instead of being lost.
- **Memory restart of the WASM core** (Windows or WASM fallback): If its memory runs low (from 1 GiB),
  Formwerk restarts it fresh between two commands and takes all bodies along – the scene stays as it is. If that
  fails, "Low on memory – save and restart" appears.
- **Edit generators** (`⇧E`): Foundation for the generators from 0.5 (enclosure, knob …) – changes the parameters
  of a generated part in one step. In 0.4.1 there are no generators yet; for normal bodies the
  command merely reports that they are not generated.

### New in 0.4.0

- **STEP import** (`Ctrl+I` or Space → "import"/"step"): one body per solid in the file, named after the file
  ("halter" or "halter 1 … n"). The import lies as a group on the floor – centered in an empty
  scene, otherwise 15 mm to the right of what exists –, is selected and is **one** Undo step.
  Large assemblies show progress; Esc aborts. Broken files or STEPs consisting only of faces are rejected
  with a message without anything changing. Remote: `datei.importieren {pfad}` or `formwerk-cli import
  <pfad.step>`. Limits: Product names from the STEP are not carried over yet; faces the core cannot
  mesh are missing in the view (the body remains visible).

### Hole (L)

Standard-compliant holes whose dimensions should fit when printed: dimension = standard + allowance (field, initial value +0.2 on the Ø).

- **Operation** (all in the command bar): `L`, click a flat face – any number of locations,
  all in the same body; clicking a placed hole or `⌫` removes it. Typing a number = blind hole depth. `Enter`
  drills all holes as **one** Undo step ("Hole 4× M3 countersunk"). Previously selected circles become
  hole locations and disappear with it (option "Keep circles"). The "Center" snap on an existing hole starts
  there – so a countersink can be drilled afterward.
- **Options** (key = next option, ⇧+key = previous): `G` size M2 … M8 · `T` type · `P` fit Fine/Medium/Coarse
  (ISO 273) or `A` cut/self-tap thread · `D` end: through the wall / through everything / depth · right column:
  `U` side (head, nut or insert here or opposite) · `N` nut trap toward the head · `M` nut shape · `O` teardrop
  · `S` sacrificial layer · `K` circles. The last choice is remembered, the depth is not (every start drills through).
- **Types:**

| Type | Standard (dimensions in the info on the right) |
|---|---|
| Through | ISO 273 fine/medium/coarse |
| Cylinder head · Pan head | ISO 4762 · ISO 7380-1 (M2/M2.5 manufacturer value), countersink DIN 974-1 |
| Countersunk | ISO 10642, 90° conical countersink per DIN 74 |
| Nut trap | Hexagon for ISO 4032 or flat ISO 4035, here or opposite |
| Heat-set insert | ruthex Standard (M3: hole 4.0, pocket length + 0.8 mm), 45° lead-in chamfer |
| Thread | Core hole ISO 2306 for cutting, or self-tapping hole for screws directly into plastic |

- **Printing aids:** Teardrop shape for axes shallower than 45° (tip up), sacrificial layer over pockets that point to the
  floor (pierce through after printing). Print direction in v1 is the scene Z – if the part is rotated later,
  teardrop and sacrificial layer no longer match.
- **Allowances = initial values** of the 0.4 mm nozzle (`src/daten/startwerte.ts`), changeable in the slider panel under "Allowances";
  "◇ Initial value" resets. If the slicer compensates holes itself, set the allowance to 0.
- **Limits v1:** only flat faces, one body per pass, no non-uniformly scaled bodies, not
  editable afterward (Undo and drill again).

Architecture 2.0: `src/kern2/` (protocol v2, client, WASM adapter), `../native` (fwkern), `electron/kernprozess.cjs`
(core in the utilityProcess), `src/befehle/` (framework, registry, keys), `src/werkzeuge/`, `src/szene/` (scene DB,
snapshot undo), `src/app/` (state, regions, view 2.0, interface), `src/daten/` (initial values, migration of old
projects, placement, export units, standard parts, built-in parts), `src/export/` (formats, notes), `src/geometrie/`
(Contour2D: merge/offset outlines → extrude).
Tests: `npm run test:alle` (includes `typecheck`, the core contract directly and via the worker on WASM and fwkern),
`npm run vertrag:nativ`, `npm run e2e`.

## Terminal & MCP (Remote Control)

The detailed manual for this is [Remote control: terminal and MCP](../docs/remote-control.md); here is the overview.

Formwerk can be controlled from the terminal and by AI agents (Claude Code, Codex) – like Blender via MCP, but
without executing code: every command in the command search runs through the same questions as with mouse and
keyboard, plus reading the scene, finding faces/edges, undo, saving, export, and images of the view. For this, the app
opens a Unix socket for your account only (`$XDG_RUNTIME_DIR/formwerk/fern.sock`, permissions 0600, no network port);
`FORMWERK_FERN=0` turns it off.

**Where does it run?** The default is **docking**: Claude works in your open window, you watch live, Esc cancels,
and your own input takes priority. If no window is running, Formwerk starts visibly and stays open afterwards. On
request, **invisible**: a separate instance without a window (own user folder, own socket) that ends with the caller.
Unsaved work is lost in that case; only the MCP server saves it when its session ends, under
`~/.local/state/formwerk/unsichtbar-sicherung/` (the last ten). The instance also quits by itself 10 s after its last client has left.

```bash
# Repo (Node ≥ 23.6 runs TypeScript directly)
npm run fern -- status                      # = node scripts/formwerk-cli.ts status
npm run build:fern                          # bundle dist-fern/formwerk-cli.mjs (runs without node_modules)
# Package (pacman): runs with the Node inside the Formwerk program, no system Node needed
/opt/Formwerk/resources/fern/formwerk-cli status
ln -s /opt/Formwerk/resources/fern/formwerk-cli ~/.local/bin/formwerk-cli   # once; afterwards just "formwerk-cli"
```

```bash
formwerk-cli befehle quader                          # commands with answer sequence and examples
formwerk-cli befehl koerper.quader @0,0,0 "60 40" 5  # box 60 × 40 × 5 mm on the ground
formwerk-cli befehl koerper.quader --offen           # leave open, answers line by line (empty/Ctrl-D = cancel)
formwerk-cli teile o1 kante --z 5                    # find the top edges (does not select; names tags and ready-made references)
formwerk-cli befehl bearbeiten.rundung 2 --teil o1:kante:7,9   # … and fillet them with 2 mm
formwerk-cli bild pruefen.png --ansicht raster       # iso/front/top/right in one image
formwerk-cli export stl teil.stl                     # for the slicer
formwerk-cli import ~/teile/halter.step              # read a STEP file: one body per solid, to the right of the scene
formwerk-cli undo                                    # undo
formwerk-cli stapel halter.json                      # many steps as ONE history step (error → everything rolled back)
formwerk-cli objekt Platte --ausrichten z=min,x=mitte,y=mitte   # onto the ground plane, centered
formwerk-cli verlauf liste                           # history with source (you or remote) and revision
formwerk-cli szene --seit 1830                       # what has changed since revision 1830 – and who changed it
formwerk-cli warten --arten stand --max 30           # until you change something (instead of polling)
formwerk-cli --json szene | jq '.objekte[].name'     # raw result
formwerk-cli starten --unsichtbar                    # own instance until Ctrl-C (socket is shown)
formwerk-cli liste                                   # running instances (visible/invisible) with socket
formwerk-cli einrichten                              # show the MCP entry for Claude Code/Codex (changes nothing)
formwerk-cli hilfe                                   # all subcommands
```

**Commands via remote control** (`befehl.*`): `befehl.ausfuehren {id, antworten, auswahl?}` plays the answers in order
into the same command you operate with mouse and keyboard – all or nothing: if an answer does not fit or the command
rejects it (hole position beside the body), it is cancelled and nothing is changed. With `offenLassen` the command
stays at the open question; `befehl.anforderung` reads it (fields, groups with options, info with the finished
dimensions), `befehl.antworten` continues, `befehl.abbrechen` ends it; after the time limit (300 s) or when the
connection drops, it cancels itself. In the command bar you see “⌁ remote-controlled by claude-code”; you can keep
rotating the view and cancel with Esc; typing and clicks do not answer the remote command, and if a command of yours
is already running, you get `belegt` (busy). Each command brings its script help along in `befehle.liste`
(flow, notes, examples) – every example runs as a test (`npm run test:fern-befehle`).

```bash
# Hole via CLI: plate 20 × 20 × 10, then an M3 countersunk screw in the middle of the top face – "@x,y,z" without an object:
# Formwerk looks for the flat body face under the point (or exactly: "@10,10,10|<object>|<tag>" from teile.suchen)
formwerk-cli befehl koerper.quader @0,0,0 "20 20" 10
formwerk-cli befehl koerper.bohrung groesse=M3 typ=senkkopf @10,10,10 fertig
formwerk-cli befehl koerper.bohrung groesse=M3 typ=einschmelz @5,5,10 8   # heat-set insert, blind hole 8 mm
formwerk-cli befehle bohrung                                               # flow, groups, tested examples
formwerk-cli befehl koerper.bohrung --offen      # line by line; each answer shows the question with its dimensions
```

The hole command remembers the last choice (including your clicks) – so always set size and type (and anything else
that matters) explicitly. A position beside the body ends with `antwort_passt_nicht` and the reason (“Beside – …”),
never with a silently missing hole.

**Batch, object, history, events:** `stapel.ausfuehren {schritte}` runs commands, object changes, generators
(create/set), and checks (`pruefe {objekt, min, max, volumen}`) as **one** history step; `als: "$x"` assigns aliases
for later steps (in MCP for the whole session). If a step or a check fails, everything is rolled back exactly
(`stapel_fehler` with index, actual and expected) – never across your own steps. `pruefen: true` is a dry run (also on
`befehl.ausfuehren` and `erzeuger.setzen`). `objekt.aendern` sets name, visibility, lock, color, group, placement,
aligns, and offsets or removes features. For each step, the history knows source (you or client), time, and revision
(`verlauf.liste`), marks (`verlauf.marke`/`zuruecksetzen`), and `rueckgaengig {bis}`; the last 30 steps (≤ 64 MB) are
saved into the project when you save (`Formwerk/verlauf.json`, setting `verlaufImProjekt`). `ereignisse.warten` holds
a call until something happens (`szene.lesen {seit}` then shows the changes); long calls report progress
(`$/fortschritt`, in MCP `notifications/progress`). Also `projekt.einfuegen`, `projekt.zuletzt`,
`projekt.wiederherstellen`, and on export `umfang` and `jeObjekt` (one file per part next to the path).

Answers in shorthand: `@x,y,z` point (mm) · `"40 20"` numbers for the fields · `_` empty field · `x|y|z` axis ·
`group=value` or option name · `fertig` (done). If an answer is missing, the command is cancelled (nothing changed), and
the message names the open question together with the matching shorthand. An open command belongs to the connection
that started it and ends with it – so the CLI has no separate “answer” command, but `befehl … --offen`, which keeps
the connection open and reads further answers from stdin (also via pipe). Exit codes: 0 ok · 1 app error · 2 wrong
call · 3 no app · 4 timeout · 130 cancelled with Ctrl-C or left open.

**Setting up MCP** (`formwerk-cli mcp` is the MCP server over stdio; remote protocol 3, printer-free; all tools in
[MCP tools](../docs/remote-control.md#mcp-tools)). Tools: `formwerk_app` (connect/start,
quit, window), `_status`, `_hilfe`, `_befehle`, `_szene`, `_objekt_info`, `_teile_suchen`, `_bild`,
`_meldungen`, `_warten`, `_befehl`, `_befehl_antworten`, `_stapel`, `_objekt`, `_auswahl`, `_erzeuger`, `_verlauf`,
`_projekt`, `_import`, `_export`, `_ansicht`, `_messen`, `_kollisionen`, `_rezept`, `_live` (25 in total) – plus resources (`formwerk://anleitung`, `…/hilfe/{thema}`, `…/befehle`, `…/befehl/{id}`, `…/szene`,
`…/objekt/{id}`) and prompts (`bauen`, `aendern`, `vorfuehren`, `pruefen`). Answers are short (line 1 for
humans, then JSON and structuredContent; objects with envelope and volume, pages instead of long lists), errors come
in three parts with exactly one next step. Reading tools only connect, never start; the tool list
follows the methods of the running app (sidecar, `tools/list_changed`). `FORMWERK_MCP_PROTOKOLL=<file>` writes one
measurement line (JSONL) per call.
Not entered automatically – do it once by hand; `formwerk-cli einrichten [--unsichtbar] [--entwicklung]
[--erlauben]` shows the matching commands for exactly the installation it is called from (with
`--entwicklung` a second entry `formwerk-dev` from the repo, with `--erlauben` allow rules for the reading
tools):

```bash
# Claude Code (for all projects); long commands: MCP_TOOL_TIMEOUT=960000 in Claude Code's environment
claude mcp add formwerk --scope user -- /opt/Formwerk/resources/fern/formwerk-cli mcp
# … or from the repo:
claude mcp add formwerk --scope user -- node <repo>/formwerk/scripts/formwerk-cli.ts mcp
# invisible instead of docking: additionally  -e FORMWERK_START=unsichtbar
```

```toml
# Codex: ~/.codex/config.toml
[mcp_servers.formwerk]
command = "/opt/Formwerk/resources/fern/formwerk-cli"   # or "node" with args = [".../formwerk/scripts/formwerk-cli.ts", "mcp"]
args = ["mcp"]
# Codex only passes HOME, PATH, USER, LANG … to MCP servers – without these it would not find your window
# (socket under $XDG_RUNTIME_DIR) and could not start Formwerk visibly:
env_vars = ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_STATE_HOME", "DBUS_SESSION_BUS_ADDRESS"]
startup_timeout_sec = 60     # first start incl. geometry kernel
tool_timeout_sec = 960       # commands and batches may run up to 900 s

[mcp_servers.formwerk.env]
FORMWERK_START = "andocken"  # or "unsichtbar" or "nie" (connect only)
```

| Environment | Effect |
|---|---|
| `FORMWERK_START` | `andocken` (docking, default) · `unsichtbar` (invisible) · `nie` (never) – like CLI `--start`. With `nie` the MCP server starts nothing at all, not even when the model asks (`formwerk_app` then only connects) |
| `FORMWERK_APP` | Program to start: path, AppImage, repo folder `formwerk/` or `entwicklung` (otherwise: repo, package next to the bundle, `formwerk` in PATH) |
| `FORMWERK_FERN_SOCKET` | use exactly this socket (CLI `--socket`); the app binds there when started that way. For `unsichtbar` it must be free and must not be the default socket |
| `FORMWERK_DIST` | different build folder when starting from the repo |

The MCP server disconnects from your window after 60 s without a call (the app allows 8 connections and would
otherwise show “remote-controlled” permanently) and reconnects on the next call; its own invisible instance stays
connected. Every invisible start cleans up the user folder of such instances (`~/.local/state/formwerk/unsichtbar/`)
when the starting client was killed hard.

AppImage: the bundle is in `resources/fern/`. With system Node: `./Formwerk-*.AppImage --appimage-extract
'resources/fern/*'`, put the folder `squashfs-root/resources/fern` e.g. at `~/.local/share/formwerk/fern`,
and call `FORMWERK_APP=<path to the AppImage> node ~/.local/share/formwerk/fern/formwerk-cli.mjs …`.
Structure: `src/fern/protokoll.ts` (contract), `electron/fern/` (socket in the main process), `src/fern/client.ts`,
`starten.ts`, `mcp.ts`, `scripts/formwerk-cli.ts`, the remote commands in `src/fern/methoden-befehl.ts` with the
script help in `src/befehle/skript.ts`; tests `npm run test:fern-server`, `test:fern-client`, `test:fern-befehle`
(WASM, `:nativ` with fwkern) and `e2e/fern.spec.ts`.

## Starting

```bash
npm run dev        # desktop window with hot reload
npm run web        # browser only (http://localhost:5173), files via download, without cell plugins (all bundled ones)
npm run start      # build + Electron as shipped
npm run paket      # Linux: AppImage + pacman package into release/
npm run paket:win  # Windows installer (NSIS, via Wine) into release/
npm run pakete     # everything at once
npm run test:alle  # type check + all Node tests (contract, worker, commands, tools, generators, import, export, migration, remote control …)
npm run e2e        # build + Playwright against the real Electron app
```

Individual acceptance tests run through Playwright; after a change in `src/`, build first with `node node_modules/vite/bin/vite.js build`:
`node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.ts e2e/anfaenger.spec.ts` (fresh start through to the
saved box with a hole) and `… e2e/anleitungen.spec.ts` (all 16 tutorials). For the native kernel, the path
of the addon is in `FW_ADDON_PATH`.

## Installing

The easiest way (Arch Linux and derivatives, KDE or GNOME): **`Formwerk-Setup-<version>.run`** – a single, self-extracting file.

```bash
sh Formwerk-Setup-<version>.run          # dialogs (kdialog on KDE, otherwise zenity, in the terminal without a display)
sh Formwerk-Setup-<version>.run --still  # unattended "For me" (--art system for pacman, --starten)
formwerk-deinstallieren                  # or Start menu "Uninstall Formwerk" or Setup --deinstallieren
```

- Flow: Welcome (names an already installed version) → license notes → installation type → Done with
  “Start Formwerk now”. Before anything else, the setup copies its payload into a private file, checks size
  and SHA-256 and the list there (only regular files and folders under `nutzlast/`, no absolute paths, no `..`, no
  links/devices) and only then unpacks, without owner and permissions from the archive – a damaged or truncated
  file is rejected (return code 3), nothing is installed. `--pruefen` only verifies. Limit: the checksum is in the
  same header; it detects damage, not deliberate modification (that would require a signature). Space needed in the
  temp folder is briefly about twice the payload (~620 MB).
- `installation.txt` is written continuously during installation (each file before it is created): if
  the setup aborts midway (space, Ctrl+C), `formwerk-deinstallieren` still removes everything that was put in place.
- **For me** (default, no password): AppImage to `~/.local/opt/Formwerk/`, launcher `~/.local/bin/formwerk`,
  `formwerk-cli` (runs with the Node inside the AppImage) and `formwerk-deinstallieren`, Start menu entry, icons (hicolor),
  “Open with Formwerk” for projects (`.3mf`, `model/3mf`). `installation.txt` in the program folder lists every file;
  uninstalling removes exactly these and empty folders that the setup created. **Settings**
  (`~/.config/Formwerk`) and projects always stay. Without FUSE (libfuse2), the launcher starts the AppImage extracted.
- **System-wide:** the bundled pacman package to `/opt/Formwerk` – only after explicit confirmation does
  the setup call `pkexec pacman -U --noconfirm …`; Polkit asks for the password. A “For me” installation is
  removed afterwards (it would shadow the system-wide Start menu entry). Unattended only with `--art system`. Against
  swapping during the password prompt: pkexec starts a fixed script (`/bin/sh -c …`, package path and expected checksum as
  arguments) that, as root, copies the package into a fresh root-owned folder, checks SHA-256 there, and installs exactly this
  copy with `pacman -U` (same script in the updater). The release setup contains no test hooks
  (`FORMWERK_SETUP_*` only in test builds).
- **Upgrade:** just start the new setup – it detects the old version (from `installation.txt` or the
  pacman database), replaces the files, and removes what is no longer needed. An older version over a newer one only after
  confirmation or with `--erzwingen`.
- **Updates in the app** (Help → Check for updates): for “For me”, Formwerk replaces the AppImage itself, without a
  password (see below); for pacman as before via Polkit.
- Building: **`npm run release -- --neu "…" [--ersetzt 0.96]`** (`scripts/release.mjs`) builds AppImage + pacman (without
  `build:kern` if `../native/build` is a symlink), then **`npm run setup`**
  (`scripts/setup-bauen.mjs`, header `scripts/setup/formwerk-setup.sh` + tar payload) and puts everything with
  `SHA256SUMS` + `NEU.txt` into the archive folder (`--archiv <folder>`, `--ohne-bau`, `--ohne-archiv`). Tests:
  `npm run test:installer` (temporary HOME, dialog and pkexec dummies; `-- --echt` additionally with the built
  AppImage).

**Opening a project via command line or double-click:** `formwerk teil.3mf` opens the project at startup; if
Formwerk is already running, a second start (`formwerk andere.3mf`, double-click in the file manager) brings the window to the front and
opens the file there – with the usual prompt for unsaved work. The main process checks the path (exists,
regular file, extension `.3mf`, not a symlink; relative to the caller's working folder), and invalid input gives a message
(`electron/startdatei.cjs`, `src/app/startprojekt.ts`; tests `npm run test:startdatei`, `e2e/startprojekt.spec.ts`).
If the file is not a Formwerk project (a 3MF from the slicer, without `Metadata/formwerk.json`), Formwerk brings it in like
**File → Import** into a new project (likewise with a prompt for unsaved work).

**Default program for .3mf:** The setup's desktop entry offers Formwerk for `model/3mf` (`Exec=… %F`), but
does not set a default and does not change any `mimeapps.list`. With `InitialPreference=0`, Formwerk ranks behind the
slicers under KDE (they have 1) – double-click keeps opening the slicer, and Formwerk appears under “Open with”. Limitation: GTK/GLib
programs (GNOME, `gio open`) do not know `InitialPreference` and, without a set default, take the entry from
`~/.local/share/applications` first – Formwerk may end up first there; in that case set the slicer once
(`xdg-mime default <slicer>.desktop model/3mf`). To make Formwerk the default: KDE **System Settings →
Applications → File Associations → model → 3mf**, move Formwerk to the top; or in the file manager right-click → Open
with → Formwerk → “Always”; or `xdg-mime default formwerk.desktop model/3mf`.

Without the setup, directly with pacman:

```bash
sudo pacman -U release/formwerk-<version>-x86_64.pacman   # → /opt/Formwerk, Start menu, command "formwerk"
sudo pacman -R formwerk
```

Windows: `release/Formwerk-Setup-<version>.exe` (installer with folder selection, desktop and Start menu shortcut).
It is not signed – Windows SmartScreen warns; click “More info → Run anyway”. Untested on Windows.

Errors of the interface end up in `~/.config/Formwerk/formwerk.log` (Help → Open log).

## Updates and Project Format (0.96)

**Auto-updater** (`electron/updater.cjs`, interface `src/app/update.ts`, `src/app/ui/UpdateHinweis.tsx`):
- The **source** is a folder with one subfolder per version, e.g. `Formwerk 0.96/` with
  `formwerk-0.96-x86_64.pacman`, `Formwerk-0.96.AppImage`, `installieren.sh`, **`SHA256SUMS`**, and optionally `NEU.txt`
  (this is how `npm run archiv` creates it, see below). There is no default: under **Settings → General →
  Updates** it first says “No folder selected” with **Change …** (native folder dialog); once one is chosen,
  **Reset** leads back to “no folder”. Also “Check at startup” (on/off) and “Check now”. Only the
  main process holds the folder (`~/.config/Formwerk/updater.json`) – the interface cannot slip it a path.
- **Checking** only with a chosen folder: without one, Formwerk does not check, not even at startup, and **Check for updates**
  reports “No update folder selected”. At startup silently (after a few seconds; nothing new or an error shows
  nothing, errors go to the log), otherwise via **Help → Check for updates …** or the command search (“update”).
  Versions are compared like 0.9.2 < 0.95 < 0.95.1 < 0.96 < 1.0 (missing positions count as 0); the version comes from the
  package name, folders like “Formwerk 0.8.6 Raster-Fix” count, symlinks and folders without a package do not. If the running
  version is not comparable (suffix like “0.96.0-beta”), Formwerk offers nothing.
- The **notice** at the bottom right: “Formwerk X available – New: …” (text from `NEU.txt`, otherwise from the `Neu:` marker in the header of
  `installieren.sh`) with **Install …**, **Skip** (no notice at startup any more for exactly this version,
  reversible in the settings), and **×** (later).
- **Installing only on click** and after the confirmation dialog. Then: resolve unsaved work (Save / Don’t
  save / Cancel), copy the package into a fresh folder under `~/.config/Formwerk/update/` and **compute SHA-256 while
  copying** – if `SHA256SUMS` is missing, the entry is missing, or the sum differs: abort with a message, nothing
  is installed. Then `pacman -Qip` (without root) reads the package itself: name `formwerk`, version as expected and
  newer than the running one (no downgrade), otherwise abort. Next, a **native dialog of the main process** asks (version,
  folder, SHA-256; default “Cancel”) – a click in the interface alone is not enough. Only then
  `/usr/bin/pkexec /bin/sh -c <fixed script> formwerk-update <copy> <sha256> /usr/bin/pacman` as an argument list: as
  root the copy is copied into a fresh root-owned folder, checked there against the checksum, and exactly this
  file is installed with `pacman -U --noconfirm` – if swapped during the password prompt: abort, nothing installed. The
  password is requested by **Polkit** itself; Formwerk never sees it. No time limit (an abort would only hit pkexec, not pacman); 126
  (password prompt cancelled) and 127 (no Polkit agent) are reported separately. Afterwards “Restart Formwerk”
  (via the normal close). The interface tells the main process only version and folder name; it searches once more
  itself. Leftover copies (`update/paket-*`) are cleaned up by the next start, unless pacman is currently running.
- **Limits (deliberate):** `SHA256SUMS` sits next to the package and ensures integrity, not origin – Formwerk does not check a signature
  (such as GPG). The source is a folder the user chooses, not a server: whoever can write
  there can also rewrite `SHA256SUMS`. A folder only your own account writes to therefore has
  the same trust as that account; one that others may write to as well is not suitable as a source. For “For
  me”, the AppImage copy is hashed once more after the dialog and directly before it is put in place; in between remains a
  window of milliseconds in which a program of the user could swap the file in their own folder – it could
  just as well replace `Formwerk.AppImage` directly, so no gain in privileges.
- Installed automatically are the packaged app under `/opt/Formwerk` (pacman) and the **“For me” installation**
  from the setup (`~/.local/opt/Formwerk/Formwerk.AppImage` with `installation.txt` next to it): there without pkexec –
  copy `Formwerk-<v>.AppImage` from the version folder next to the running one, hashing against `SHA256SUMS` while doing so
  (the version from the file name must be newer), native confirmation dialog, then from the verified copy read
  `formwerk.desktop` (`X-AppImage-Version` must match) and the CLI bundle (`--appimage-extract`, without FUSE),
  replace the AppImage by `rename` (hashed again beforehand), only then the CLI bundle, update `installation.txt`;
  restart via the AppImage file – with switches only, without a project from the command line.
  Half-finished copies (`.Formwerk.AppImage.neu-*`) are cleaned up by the next start. Other AppImage or development start:
  the notice shows **Show folder** instead.
- Packaging with checksums: after `npm run paket`, **`npm run archiv -- --archiv <folder> --neu "…" --ersetzt 0.95`**
  (`scripts/archiv-paket.mjs`) creates the version folder in the archive folder – package, AppImage, `installieren.sh` (usual
  pattern, checks `sha256sum -c` itself), `NEU.txt`, `SHA256SUMS` – and verifies everything. The archive folder exists only
  explicitly: `--archiv <folder>` or the environment variable `FORMWERK_ARCHIV` (the switch wins). Without either,
  the script creates nothing, and `npm run release` skips archiving with a message (like `--ohne-archiv`).
  Further options: `--ordner "Formwerk 0.96"`, `--installieren eigenes.sh`, `--ueberschreiben`, `--hilfe`.
- Tests: `npm run test:updater` (versions, folder scan, SHA256SUMS, aborts, runner without shell, IPC without default
  and with reset, archive script including `--archiv`/`FORMWERK_ARCHIV`; never a real pkexec) and `e2e/updater.spec.ts`
  (temporary source folder and own user folder, so without a chosen folder the start does not search either; in test mode
  a test hook replaces pkexec, folder dialog and confirmation are hooks there in `app.formwerkUpdate`). Environment for
  tests only: `FORMWERK_TEST_UPDATE_CODE` (return value of the test hook), `FORMWERK_TEST_VERSION` (pretend a
  running version).

**Project format** (`src/daten/projektformat.ts`): Formwerk writes format 3 and reads 2 and 3 (2 is converted on
opening). A file with a **higher format number** is not treated as “damaged” but clearly rejected: “This
project is too new: project format 4 from Formwerk 1.2, Formwerk 0.96 reads projects up to format 3. Please update
Formwerk …” – the file stays unchanged. If a file in the same format fails validation and comes
from a newer Formwerk version (`manifest.app`), the message names this as the likely cause. Fields of newer
versions in the same format are kept as before (open schemas).

## Third-Party Components and Licenses

- **In the package:** `resources/lizenzen/` (AppImage; pacman under `/opt/Formwerk/resources/lizenzen/`; setup under
  `~/.local/opt/Formwerk/lizenzen/`) contains `NOTICE`, `solidcraft/`, `opencascade/` (LGPL-2.1, OCCT exception 1.0,
  provenance – texts in `../drittanbieter/opencascade/`) and `DRITTANBIETER.txt` with the full license text of every
  bundled npm component (`npm run lizenzen`, `scripts/lizenzen-sammeln.mjs`; runs along in `paket`/`release`).
  Electron/Chromium: `LICENSE.electron.txt`, `LICENSES.chromium.html` next to the program (gzip-packed in the setup).

- **Sketch solver (since 0.9):** `solidcraft-sketch` and `solidcraft-geom` from SolidCraft 0.23.1
  (github.com/tangency-labs/solidcraft), licensed under **MIT or Apache-2.0**, taken over unchanged.
  Source code, attribution, and license texts are in `../drittanbieter/solidcraft/` (`NOTICE`, `LICENSE-MIT`,
  `LICENSE-APACHE`), the JSON adapter in `../drittanbieter/skizzenloeser/`. The WASM binding is in
  `src/loeser/wasm/`; rebuild with `npm run build:loeser` (Rust target `wasm32-unknown-unknown` and
  `wasm-bindgen-cli` 0.2.105). The app and tests use the checked-in binding without Rust.
