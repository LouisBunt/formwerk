# Reference-part check (oracle)

Each folder `nn-name/` is a case: a part, described in Formwerk's own workflow, and what it has to measure.
`npm run test:oracle` (or `node scripts/oracle.ts`) replays every case headless in both kernels (WASM and
fwkern, each kernel in its own process) – through the real remote layer, like `formwerk_stapel` from the MCP – and writes
a report ([BERICHT.md](BERICHT.md) is the state of the last full run). The model is the check of the same name in
SolidCraft (`tests/oracle`, MIT OR Apache-2.0, see `formwerk/NOTICE`).

For each case and kernel, the following is checked:

- **Measurement against the target values:** body count, volume, and area (relative, default ± 1e-6), centroid and bounding box
  (absolute per coordinate, default ± 0.01 mm), the face count where the geometry determines it, and that every body is
  valid (BRepCheck). The kernel computes volume and area to ≤ 1e-8, the centroid on the fine mesh to
  ≤ 0.003 mm – 0.1 mm on a wrench size or a missing sacrificial layer are caught this way.
- **Kernels against each other:** WASM and fwkern must compute the same (kernel contract) – across all measured quantities, even
  where the case has no target value: body and face count exactly, volume and area relative ± 1e-6, centroid
  ± `toleranz.abs`, bounding box ± 0.0001 mm.
- **Shape against formulas** (cases with `form`): the reference mesh from manifold-3d must hit the target volume to within its
  error bound – for each curved primitive the largest gap between polygon and surface × curved surface
  (copies individually, a hull via its surface), planes only: exact. Otherwise the case itself is wrong, not Formwerk.
- **Shape comparison** (cases with `form`): Formwerk's export mesh (STL, "fine" resolution) against the reference mesh (sagitta
  ≤ 0.002 mm) and, if OpenSCAD is present, against its mesh – two-sided surface distance (Hausdorff, sampled
  with three-mesh-bvh). Tolerance: 2 × chord error of the export + sagitta of the reference + 0.001 mm.
- **Export round trip:** write STEP, BREP, STL, and a 3MF project (like `export.datei` and `projekt.speichern`), load them into
  an empty scene (`datei.importieren` with the position from the file, or `projekt.oeffnen`) and compare:
  body count, volume, bounding box, face count (B-rep formats exactly, STL with chord tolerance).
- **OpenSCAD** (2021.01, CGAL) as a second, independent kernel (cases with `form`): `teil.scad` is rendered
  (cache in the temp folder) and its mesh is checked against the target values – volume with the same error bound
  for `$fn = 96` plus 1e-5 (OpenSCAD writes six digits into the STL), bounding box with the sagitta. Without OpenSCAD (CI)
  this is skipped.

Each kernel computes in its own worker process. If it crashes, hangs (deadline per case 3 min × `FORMWERK_ZEITFAKTOR`),
or ends in the middle of a case, exactly that case is red and a new worker continues with the rest.

## Files of a case

### rezept.json

The steps as in `formwerk_stapel` / `stapel.ausfuehren` – commands with `parameter` (world parameters) or
`antworten` (script help of the commands: `formwerk_befehle {ids}`), `auswahl`, `als` for aliases, plus `pruefe`:

```json
{
  "notiz": "Box 60 × 40 × 20 minus cylinder r = 6 through the center",
  "schritte": [
    { "befehl": "koerper.quader", "parameter": { "ecke": [0, 0, 0], "groesse": [60, 40, 20] }, "als": "$q" },
    { "befehl": "koerper.zylinder", "parameter": { "mitte": [30, 20, -1], "radius": 6, "hoehe": 22 }, "als": "$z" },
    { "befehl": "koerper.abziehen", "auswahl": { "objekte": ["$q", "$z"] } }
  ]
}
```

Afterwards, all bodies and mesh bodies of the scene are measured (not curves, planes, and dimensions). With `name`,
`parameter`, and `ergebnis` it is a **recipe** and runs via `rezept.anlegen` (expressions `${…}`, see case 36);
`danach` (afterwards) holds batch steps that follow, for example `{"setzen": {"id": "<recipe name>", "parameter": {…}}}` – the recipe
replays with the new values, and measuring happens only afterwards (case 69).
`eingabe: {form, segmente?, werte?}` first generates an STL from a form tree (below) and imports it (position from the
file) – the mesh body is called `$eingabe` in the steps (cases 33, 34).

### erwartet.json

| Field | Meaning |
|---|---|
| `quelle` | `"analytisch"` – target values by hand from closed-form formulas |
| `methode` | The formulas in words (required; ends up in the report) |
| `werte` | Named numbers or formulas, computed in order (`"V1": "a*b*c"`) |
| `koerper` | Number of solids (volume bodies; a mesh body counts its closed shells) |
| `volumen`, `flaeche` | mm³ and mm², sum over all bodies |
| `schwerpunkt` | Volume centroid of all bodies `[x, y, z]` – required if compared; otherwise omit it (a target value without comparison is rejected, no placeholder) |
| `huelle` | `{min, max}` – axis-aligned bounding box of all bodies; required like `schwerpunkt` |
| `flaechen` | Optional: B-rep faces, only where the geometry determines them |
| `vergleich` | Optional: compare only these quantities with a target value (`koerper`, `volumen`, `flaeche`, `schwerpunkt`, `huelle`, `flaechen`); the kernels still compare against each other across all |
| `toleranz` | Optional: `rel` (volume, area; default 1e-6), `abs` (mm, centroid and bounding box; default 0.01), `oberflaeche` (mm, shape comparison), `kerne` (WASM against native, volume and area relative; default 1e-6 as in the kernel contract). A custom tolerance is justified by the method, ideally as a formula (mesh body with polygon hole: 2 × chord × lateral surface / V, cases 71, 72) |
| `kerne` | Optional, for legitimate kernel differences: `{"wasm": {"vergleich": [...], "notiz": "reason"}}` (only quantities from `vergleich`) – or the kernel cannot do it by contract: `{"wasm": {"fehler": "Desktop-Kern", "notiz": "…"}}` expects an error containing this substring (if it succeeds, the case is red; case 59) |
| `bekannt` | Optional: a real Formwerk bug that cannot be fixed here – `{"befund": "… with plan", "betrifft": ["volumen", "form"]}` for both kernels or `{"nativ": {"befund", "betrifft"}}`. Only what `betrifft` names (quantities, `gueltig`, `form`, `roundtrip`, `fehler`) is counted separately and does not abort; every other deviation and every crash stays red |
| `roundtrip` | Optional: which formats (`step`, `brep`, `stl`, `3mf`; default all, `[]` none) |
| `form` | Optional: the same part as a form tree – reference mesh and `teil.scad` |
| `notiz` | Optional |

Every number may be a formula: `+ − * / ^ ( )`, `pi`, `e`, the `werte`, and `sqrt cbrt abs min max sin cos tan asin
acos atan atan2 rad` (angles in degrees). Target values **never** come from a result of Formwerk.

### Form tree (`form`) and teil.scad

CSG from primitives, described independently of Formwerk's commands (numbers may be formulas):
`{"quader": [x, y, z]}` (from the origin), `{"zylinder": {"r", "h", "r2"?}}` (along +Z, `r2` at the top),
`{"kugel": r}`, `{"torus": {"R", "r"}}`, `{"prisma": {"punkte": [[x, y], …], "h"}}` (counterclockwise),
`{"drehteil": {"punkte": [[r, z], …], "winkel"?}}`, `{"vereinen": […]}`, `{"abziehen": [a, b, …]}`,
`{"schneiden": […]}`, `{"huelle": […]}`, `{"reihe": {"n", "schritt", "teil"}}`, `{"kreismuster": {"n", "teil"}}` –
on every node optionally `spiegeln` (mirror), `drehen` (rotate; degrees, like OpenSCAD `rotate`), and `um` (translate), in this
order. The runner checks that the reference mesh hits the target volume (form and formulas must match).
`teil.scad` is generated from it and checked in: `node scripts/oracle.ts --scad-schreiben` (if it no longer matches the
form, the case is red).

## Creating a case

1. Folder `tests/oracle/nn-name/` (next free number, lowercase letters and hyphens).
2. `rezept.json`: first try the steps via `formwerk_stapel` (headless or `formwerk-cli`), then put them here.
3. `erwartet.json`: derive the target values as formulas from the geometry, `methode` explains them; where possible add `form`.
4. `node scripts/oracle.ts --scad-schreiben --nur=nn` and `node scripts/oracle.ts --nur=nn` – both kernels green.
5. If the case finds a real bug: do **not** soften the target values. Fix small things yourself (with a regression test),
   otherwise enter `bekannt` with finding, plan, and `betrifft` (only the quantities the bug actually shifts).

## Invocation

```
node scripts/oracle.ts [--nur=04,quader] [--kern=wasm|nativ] [--ohne-openscad] [--ohne-roundtrip]
                       [--bericht[=pfad]] [--json=pfad] [--scad-schreiben]
npm run test:oracle      # self-test of the building blocks (scripts/oracle-test.ts) and all cases
npm run oracle:bericht   # all cases, report to tests/oracle/BERICHT.md
```

Without `--bericht`, the report goes to the temp folder, with a separate folder per worktree
(`formwerk-oracle/<worktree>-<short key>/BERICHT.md`). `test:ci` calls the check with
`--ohne-openscad` (with `FORMWERK_OHNE_NATIV=1` only WASM), `npm run release` runs it as a check step before building
(report in `release/oracle-bericht.md`; `--ohne-oracle` skips it). The runner looks for OpenSCAD as
`openscad` in PATH or under `FORMWERK_OPENSCAD`; the cache is located under `FORMWERK_ORACLE_CACHE` or
`<tmp>/formwerk-oracle-openscad`.
