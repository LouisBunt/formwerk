// Referenzteile-Prüfung („Oracle“, Plan Ideen 1–10 §12): jeder Fall in tests/oracle/<nn-name>/ ist ein Teil in
// Formwerks eigenem Ablauf (rezept.json) mit analytischen Sollwerten (erwartet.json). Dieser Läufer spielt jeden Fall
// headless in beiden Kernen ab (je Kern ein Arbeiter-Prozess, scripts/oracle/arbeiter.ts), vergleicht Körperzahl,
// Volumen, Fläche, Schwerpunkt, Hülle und Flächenzahl, gleicht die Form gegen ein Referenznetz ab (manifold-3d aus dem
// Formbaum des Falls; mit OpenSCAD auch gegen dessen CGAL-Netz), prüft teil.scad in OpenSCAD gegen die Sollwerte und
// den Export-Roundtrip (STEP, BREP, STL, 3MF-Projekt) und schreibt einen Bericht. Vorbild: SolidCraft tests/oracle
// (MIT OR Apache-2.0, siehe NOTICE). Format der Fälle: tests/oracle/README.md.
//
//   node scripts/oracle.ts                     alle Fälle, beide Kerne (nativ nur mit Addon), OpenSCAD wenn vorhanden
//   node scripts/oracle.ts --nur=04,quader     nur Fälle mit dieser Nummer bzw. diesem Namensteil
//   node scripts/oracle.ts --kern=wasm|nativ   nur ein Kern
//   node scripts/oracle.ts --ohne-openscad     OpenSCAD auslassen (test:ci)    --ohne-roundtrip  ohne Export-Roundtrip
//   node scripts/oracle.ts --bericht[=pfad]    Bericht nach tests/oracle/BERICHT.md (bzw. pfad); sonst in den Temp-Ordner
//   node scripts/oracle.ts --scad-schreiben    teil.scad aller (gewählten) Fälle aus ihrer Form neu schreiben, dann Ende
//   node scripts/oracle.ts --json=pfad         alle Befunde zusätzlich als JSON
// Exit 0: alles grün (bekannte Befunde zählen getrennt) · 1: Abweichung, Fehler oder unstimmiger Fall · 2: Läufer kaputt.
// FORMWERK_OHNE_NATIV=1 oder ein fehlendes Addon lassen den nativen Kern aus (mit Hinweis), wie in test:ci.
// FORMWERK_OPENSCAD, FORMWERK_ORACLE_CACHE, FORMWERK_ORACLE_TEMP, FORMWERK_ORACLE_FAELLE: siehe tests/oracle/README.md.
// Ohne --bericht liegt der Bericht unter <tmp>/formwerk-oracle/<Worktree>/BERICHT.md (je Worktree ein eigener Ordner).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArbeiterAuftrag, ArbeiterErgebnis, KernLauf } from "./oracle/arbeiter.ts";
import { berichtPfad, type FallBefund, berichtText, fallBekannt, fallRot, type Lauf } from "./oracle/bericht.ts";
import { type Fall, FallFehler, faelleLesen, type Kern, KERNE } from "./oracle/fall.ts";
import { FormFehler, formNetz, groessterRadius, pfeilhoehe, SCAD_FN, scadText } from "./oracle/form.ts";
import { formabgleich, type Netz, netzBvh, netzMasse, stlNetz } from "./oracle/netzmass.ts";
import { openscadSuchen, scadRendern, type ScadErgebnis } from "./oracle/openscad.ts";
import { erklaert, type FormBefund, formFormelnPruefen, type KernBefund, kernListe, kernePruefen, messungPruefen, roundtripPruefen, scadPruefen, statusVon, vecKurz, zahlKurz } from "./oracle/vergleich.ts";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");
// FORMWERK_ORACLE_FAELLE: ein anderer Ordner mit Fällen (Selbsttest mit absichtlich falschen Sollwerten)
const FAELLE = process.env.FORMWERK_ORACLE_FAELLE ? resolve(process.env.FORMWERK_ORACLE_FAELLE) : join(FORMWERK, "tests", "oracle");
const SNAPSHOT = join(FAELLE, "BERICHT.md");
const REFERENZ_SEHNE = 0.002; // mm Pfeilhöhe des manifold-Referenznetzes
const ADDON = process.env.FW_ADDON_PATH ?? join(FORMWERK, "..", "native", "build", "Release", "formwerk_native.node");

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const wertVon = (n: string) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const unbekannt = args.filter((a) => !/^--(nur|kern|json)=.+$|^--bericht(=.+)?$|^--(ohne-openscad|ohne-roundtrip|scad-schreiben|hilfe)$/.test(a));
// Fristen je Schritt des Arbeiters, nicht für alle Fälle zusammen: das Laden des Kerns und jeder einzelne Fall (heute
// ≤ 1 s). Wer länger braucht, hängt – er wird beendet, der Fall ist rot, ein neuer Arbeiter macht weiter.
// FORMWERK_ORACLE_FRIST_MS setzt die Frist je Fall fest (Selbsttest), sonst zählt FORMWERK_ZEITFAKTOR (CI 3).
const ZEITFAKTOR = Math.max(1, Number(process.env.FORMWERK_ZEITFAKTOR) || 1);
const FALL_FRIST_MS = Number(process.env.FORMWERK_ORACLE_FRIST_MS) || 3 * 60_000 * ZEITFAKTOR;
const LADEN_FRIST_MS = 3 * 60_000 * ZEITFAKTOR; // heute 1–3 s
const NEUSTARTS_MAX = 5; // stürzt ein Arbeiter ab, macht ein neuer mit den übrigen Fällen weiter
// Dauer für Meldungen: „20 s“, „3 min“, „1,5 min“
const dauerText = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Number((ms / 60_000).toFixed(1))} min`.replace(".", ","));

function scadKopf(f: Fall): string[] {
  return [`Referenzteil ${f.name} – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.`, `Formwerk-Lage: Z oben, mm. ${f.erwartet.methode.slice(0, 160)}${f.erwartet.methode.length > 160 ? " …" : ""}`];
}
const scadSoll = (f: Fall) => scadText(f.erwartet.form!, scadKopf(f));

async function main(): Promise<number> {
  if (unbekannt.length) return console.error(`oracle: unbekanntes Argument ${unbekannt.join(" ")} – --hilfe zeigt alle`), 2;
  if (flag("hilfe")) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 18).map((z) => z.replace(/^\/\/ ?/, "")).join("\n"));
    return 0;
  }
  const t0 = performance.now();
  const nur = (wertVon("nur") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let faelle: Fall[];
  try {
    faelle = faelleLesen(FAELLE, nur);
  } catch (e) {
    if (e instanceof FallFehler || e instanceof FormFehler) return console.error(`oracle: ${e.message}`), 1;
    throw e;
  }
  if (!faelle.length) return console.error(`oracle: keine Fälle${nur.length ? ` für --nur=${nur.join(",")}` : ""} in ${FAELLE}`), 1;

  if (flag("scad-schreiben")) {
    for (const f of faelle) {
      const ziel = join(f.ordner, "teil.scad");
      if (f.erwartet.form) {
        writeFileSync(ziel, scadSoll(f));
        console.log(`✎ ${relative(FORMWERK, ziel)}`);
      } else if (existsSync(ziel)) console.log(`· ${f.name}: ohne form – teil.scad bleibt, wie es ist`);
    }
    return 0;
  }

  // ── Kerne ────────────────────────────────────────────────────────────────────────────────────────────
  const kernWahl = wertVon("kern");
  if (kernWahl && !(KERNE as readonly string[]).includes(kernWahl)) return console.error(`oracle: --kern=${kernWahl} – wasm oder nativ`), 2;
  const ohneKern: Lauf["ohneKern"] = [];
  const kerne: Kern[] = [];
  for (const k of kernWahl ? [kernWahl as Kern] : KERNE) {
    if (k === "nativ" && process.env.FORMWERK_OHNE_NATIV === "1") ohneKern.push({ kern: k, grund: "FORMWERK_OHNE_NATIV=1" });
    else if (k === "nativ" && !existsSync(ADDON)) ohneKern.push({ kern: k, grund: "Addon nicht gebaut (npm run build:kern)" });
    else kerne.push(k);
  }
  if (!kerne.length) return console.error(`oracle: kein Kern verfügbar (${ohneKern.map((o) => o.grund).join("; ")})`), 1;
  const roundtrip = !flag("ohne-roundtrip");
  const temp = mkdtempSync(join(process.env.FORMWERK_ORACLE_TEMP ?? tmpdir(), "formwerk-oracle-"));
  try {
    return await pruefen(t0, faelle, kerne, ohneKern, roundtrip, temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function pruefen(t0: number, faelle: Fall[], kerne: Kern[], ohneKern: Lauf["ohneKern"], roundtrip: boolean, temp: string): Promise<number> {

  // ── Fälle prüfen, Referenznetze und Eingaben bauen ─────────────────────────────────────────────────────
  const befunde: FallBefund[] = faelle.map((fall) => ({ fall, kerne: [], scad: { status: "uebersprungen", abweichungen: [], ms: 0 }, fallFehler: [], kernUnterschiede: [] }));
  const referenzen = new Map<string, { netz: Netz; bvh: ReturnType<typeof netzBvh>; pfeilhoehe: number }>();
  const eingaben = new Map<string, string>();
  for (const b of befunde) {
    const f = b.fall;
    if (f.erwartet.form) {
      if (!f.scad) b.fallFehler.push("teil.scad fehlt – node scripts/oracle.ts --scad-schreiben");
      else if (readFileSync(f.scad, "utf8") !== scadSoll(f)) b.fallFehler.push("teil.scad passt nicht mehr zur Form – node scripts/oracle.ts --scad-schreiben");
      try {
        const r = await formNetz(f.erwartet.form, f.erwartet.segmente ? { segmente: f.erwartet.segmente } : { sehne: REFERENZ_SEHNE });
        // Das Netz weicht höchstens um seine Schranke ab (eingeschriebene Vielecke: Spalt × gekrümmte Fläche je
        // Grundkörper; nur Ebenen: 0) – weiter weg heißt, der Fall selbst stimmt nicht
        const p = formFormelnPruefen(r, f.erwartet);
        b.referenz = { volumen: r.volumen, pfeilhoehe: r.pfeilhoehe, dreiecke: r.indizes.length / 3, schranke: r.schranke, schrankeScad: r.schrankeScad };
        if (!p.ok) b.fallFehler.push(`Form und Formeln passen nicht zusammen: Referenznetz ${r.volumen.toFixed(3)} mm³, Sollvolumen ${f.erwartet.volumen.toFixed(3)} mm³ (Unterschied ${zahlKurz(p.unterschied, 4)} mm³, das Netz darf höchstens ${zahlKurz(p.toleranz, 3)} mm³ abweichen)`);
        referenzen.set(f.name, { netz: r, bvh: netzBvh(r), pfeilhoehe: r.pfeilhoehe });
      } catch (e) {
        b.fallFehler.push(`Referenznetz: ${(e as Error).message}`);
      }
    }
    const ein = f.rezept.eingabe;
    if (ein) {
      try {
        const { tiefAuswerten, werteAuswerten } = await import("./oracle/ausdruck.ts");
        const w = { ...f.werte, ...werteAuswerten(ein.werte, "eingabe.werte") };
        const n = await formNetz(tiefAuswerten(ein.form, w, "eingabe.form", () => true) as Record<string, unknown>, { segmente: ein.segmente ?? 48 });
        const { stlBinaer } = await import("../src/daten/dreimf.ts");
        const pfad = join(temp, `${f.name}-eingabe.stl`);
        writeFileSync(pfad, stlBinaer([{ name: f.name, positionen: n.positionen, indizes: n.indizes }], `Formwerk Oracle ${f.name}`));
        eingaben.set(f.name, pfad);
      } catch (e) {
        b.fallFehler.push(`Eingabe-STL: ${(e as Error).message}`);
      }
    }
  }

  // ── OpenSCAD im Hintergrund (ein Prozess zur Zeit) ─────────────────────────────────────────────────────
  const os = flag("ohne-openscad") ? null : openscadSuchen();
  const openscadText = flag("ohne-openscad") ? "ausgelassen (--ohne-openscad)" : os ? `${os.version} (CGAL, $fn = ${SCAD_FN})` : "nicht gefunden – übersprungen";
  const scadErgebnisse = new Map<string, ScadErgebnis>();
  let scadKette: Promise<void> = Promise.resolve();
  if (os)
    for (const b of befunde) {
      if (!b.fall.scad || b.fallFehler.some((t) => t.startsWith("teil.scad"))) continue;
      const datei = b.fall.scad;
      scadKette = scadKette.then(async () => {
        const r = await scadRendern(os, datei).catch((e: unknown): ScadErgebnis => ({ stl: null, ms: 0, ausCache: false, fehler: (e as Error).message }));
        scadErgebnisse.set(b.fall.name, r);
      });
    }

  // ── Je Kern ein Arbeiter (stürzt er ab, macht ein neuer mit den übrigen Fällen weiter) ────────────────────
  const kernFehler = (fall: string, fehler: string): KernLauf => ({ fall, ok: false, fehler, absturz: true, ms: { spielen: 0, messen: 0, roundtrip: 0 }, roundtrip: [], warnungen: [] });
  const laeufe = new Map<Kern, ArbeiterErgebnis>();
  const kernZeiten: Lauf["kerne"] = [];
  // Der Arbeiter schreibt vor jedem Fall seinen Zwischenstand (laeuft); ändert sich die Datei länger nicht, hängt er
  const arbeiten = (kern: Kern, auftragDatei: string, ergebnisDatei: string) =>
    new Promise<{ code: number | null; signal: string | null; haengt?: string }>((fertig) => {
      rmSync(ergebnisDatei, { force: true });
      const p = spawn(process.execPath, ["--no-warnings", join(HIER, "oracle", "arbeiter.ts"), `--kern=${kern}`, `--auftrag=${auftragDatei}`, `--ergebnis=${ergebnisDatei}`], { cwd: FORMWERK, stdio: ["ignore", "inherit", "inherit"] });
      let stand: number | undefined;
      let seit = performance.now();
      let haengt: string | undefined;
      const wache = setInterval(() => {
        const t = statSync(ergebnisDatei, { throwIfNoEntry: false })?.mtimeMs;
        if (t !== stand) return void ((stand = t), (seit = performance.now()));
        const frist = stand === undefined ? LADEN_FRIST_MS : FALL_FRIST_MS;
        if (performance.now() - seit <= frist) return;
        haengt = stand === undefined ? `beim Laden des Kerns (Frist ${dauerText(frist)})` : `länger als ${dauerText(frist)} in einem Fall`;
        clearInterval(wache);
        p.kill("SIGKILL");
      }, Math.min(500, FALL_FRIST_MS / 4));
      p.on("close", (code, signal) => (clearInterval(wache), fertig({ code, signal, ...(haengt && { haengt }) })));
    });
  for (const kern of kerne) {
    let offen: ArbeiterAuftrag["faelle"] = befunde
      .filter((b) => !b.fallFehler.some((t) => t.startsWith("Eingabe")))
      .map((b) => {
        const fehler = b.fall.erwartet.kerne[kern]?.fehler;
        return { name: b.fall.name, rezept: b.fall.rezept, ...(eingaben.has(b.fall.name) && { eingabe: eingaben.get(b.fall.name)! }), roundtrip: roundtrip ? b.fall.erwartet.roundtrip : [], ...(fehler && { fehlerErwartet: fehler }) };
      });
    console.log(`▶ ${kern}: ${offen.length} Fälle`);
    const t = performance.now();
    const gesamt: ArbeiterErgebnis = { kern, kernVersion: "?", ladenMs: 0, faelle: [] };
    for (let start = 0; offen.length && start <= NEUSTARTS_MAX; start++) {
      const auftragDatei = join(temp, `auftrag-${kern}.json`);
      const ergebnisDatei = join(temp, `ergebnis-${kern}.json`);
      writeFileSync(auftragDatei, JSON.stringify({ kern, temp, faelle: offen } satisfies ArbeiterAuftrag));
      const ende = await arbeiten(kern, auftragDatei, ergebnisDatei);
      const e = existsSync(ergebnisDatei) ? (JSON.parse(readFileSync(ergebnisDatei, "utf8")) as ArbeiterErgebnis) : null;
      if (e) {
        if (gesamt.kernVersion === "?") Object.assign(gesamt, { kernVersion: e.kernVersion, ladenMs: e.ladenMs });
        gesamt.faelle.push(...e.faelle.filter((x) => x.fall !== e.laeuft));
      }
      // Code 0 mitten in einem Fall (laeuft noch gesetzt) ist auch ein Absturz: der Prozess lief leer, ohne fertig zu
      // werden – etwa weil ein Versprechen des Kerns nie aufgelöst wurde
      const absturz = ende.haengt
        ? `hängt (${ende.haengt})`
        : ende.code !== 0
          ? `abgestürzt (${ende.signal ?? `Code ${ende.code}`})`
          : e?.laeuft
            ? "endete mitten im Fall ohne Ergebnis (Code 0)"
            : null;
      if (!absturz) break;
      // Schon beim Laden gescheitert (kein Zwischenstand): der Kern selbst ist kaputt – kein Fall kann laufen
      if (!e) return console.error(`oracle: Arbeiter ${kern} ${absturz}, bevor ein Fall lief`), 2;
      if (!e.laeuft) {
        console.error(`  ⚠ Arbeiter ${kern} ${absturz} nach dem letzten Fall – die Ergebnisse gelten`);
        break;
      }
      // Der Fall, bei dem es geschah, ist ein Fehler dieses Kerns; die übrigen laufen in einem neuen Arbeiter
      console.error(`  ✗ Arbeiter ${kern} ${absturz} bei ${e.laeuft}`);
      gesamt.faelle.push(kernFehler(e.laeuft, `Arbeiter ${absturz} bei diesem Fall`));
      const fertig = new Set(gesamt.faelle.map((x) => x.fall));
      offen = offen.filter((x) => !fertig.has(x.name));
    }
    // Nach zu vielen Abstürzen bleiben Fälle offen – rot, nicht still übersprungen
    for (const x of offen.filter((o) => !gesamt.faelle.some((g) => g.fall === o.name))) gesamt.faelle.push(kernFehler(x.name, `nicht gelaufen – der Arbeiter stürzte ${NEUSTARTS_MAX + 1}-mal ab`));
    if (!gesamt.faelle.length) {
      console.error(`oracle: der Arbeiter für ${kern} lieferte nichts`);
      return 2;
    }
    laeufe.set(kern, gesamt);
    kernZeiten.push({ kern, version: gesamt.kernVersion, ladenMs: gesamt.ladenMs, ms: Math.round(performance.now() - t) });
  }
  await scadKette;

  // ── Auswerten ──────────────────────────────────────────────────────────────────────────────────────────
  const scadNetze = new Map<string, { netz: Netz; bvh: ReturnType<typeof netzBvh>; pfeil: number }>();
  for (const b of befunde) {
    const f = b.fall;
    const e = f.erwartet;
    // OpenSCAD gegen die Sollwerte
    const s = scadErgebnisse.get(f.name);
    if (!os) b.scad = { status: "uebersprungen", grund: openscadText, abweichungen: [], ms: 0 };
    else if (!f.scad) b.scad = { status: "uebersprungen", grund: "kein teil.scad", abweichungen: [], ms: 0 };
    else if (!s) b.scad = { status: "uebersprungen", grund: "teil.scad veraltet", abweichungen: [], ms: 0 };
    else if (!s.stl) b.scad = { status: "fehler", grund: s.fehler ?? "kein STL", abweichungen: [], ms: s.ms };
    else {
      try {
        const netz = stlNetz(s.stl);
        const m = netzMasse(netz);
        // Volumen mit der Schranke der Form für $fn (Spalt × gekrümmte Fläche); ohne Form (teil.scad von Hand) ist
        // unbekannt, was darin ist – dann gilt die Toleranz aus $fn
        const radius = e.form ? groessterRadius(e.form) : Infinity;
        const pfeil = Number.isFinite(radius) ? pfeilhoehe(radius, SCAD_FN) : 0;
        const p = scadPruefen(m, e, SCAD_FN, pfeil, b.referenz?.schrankeScad);
        b.scad = { status: p.abweichungen.length ? "abweichung" : "ok", volumen: m.volumen, toleranzRel: p.toleranzRel, abweichungen: p.abweichungen, ms: s.ms, ausCache: s.ausCache };
        scadNetze.set(f.name, { netz, bvh: netzBvh(netz), pfeil });
      } catch (x) {
        b.scad = { status: "fehler", grund: `STL lesen: ${(x as Error).message}`, abweichungen: [], ms: s.ms };
      }
    }
    for (const kern of kerne) {
      const lauf: KernLauf | undefined = laeufe.get(kern)!.faelle.find((x) => x.fall === f.name);
      const einschr = e.kerne[kern];
      const vergleich = einschr?.vergleich ?? e.vergleich;
      const kb: KernBefund = { kern, status: "uebersprungen", abweichungen: [], roundtrip: [], form: [], ms: 0, vergleich, ...(e.bekannt[kern] && { bekannt: e.bekannt[kern] }), ...(einschr && { notiz: einschr.notiz }) };
      b.kerne.push(kb);
      if (!lauf) continue;
      kb.ms = lauf.ms.spielen + lauf.ms.messen + lauf.ms.roundtrip;
      if (lauf.absturz) kb.absturz = true;
      if (einschr?.fehler) {
        // Dieser Kern kann es (noch) nicht: der erwartete Fehler ist grün, alles andere rot – auch ein Absturz
        if (!lauf.absturz && lauf.fehler?.includes(einschr.fehler)) kb.erwarteterFehler = einschr.fehler;
        else kb.abweichungen.push({ was: "erwarteter Fehler", ist: lauf.fehler ?? "gelungen – die Einschränkung in erwartet.json ist veraltet", soll: `Fehler mit „${einschr.fehler}“`, art: "erwartet" });
        Object.assign(kb, statusVon(undefined, kb.abweichungen, kb.bekannt));
        continue;
      }
      if (lauf.fehler) kb.fehler = lauf.fehler;
      if (lauf.mass) {
        kb.mass = lauf.mass;
        kb.abweichungen.push(...messungPruefen(lauf.mass, e, vergleich));
        const sehne = lauf.netz?.toleranz ?? 0.01;
        for (const r of lauf.roundtrip) {
          kb.roundtrip.push({ format: r.format, ok: r.ok, ms: r.ms, ...(r.bytes !== undefined && { bytes: r.bytes }) });
          kb.abweichungen.push(...roundtripPruefen(r, lauf.mass, e, sehne));
        }
        // Formabgleich: Export-Netz (STL „fein“) gegen das Referenznetz der Form bzw. von OpenSCAD
        if (lauf.netz && (referenzen.has(f.name) || scadNetze.has(f.name))) {
          try {
            const fw = stlNetz(lauf.netz.datei);
            const ziele: [FormBefund["gegen"], { bvh: ReturnType<typeof netzBvh> }, number][] = [];
            const ref = referenzen.get(f.name);
            if (ref) ziele.push(["form", ref, ref.pfeilhoehe]);
            const sc = scadNetze.get(f.name);
            if (sc) ziele.push(["openscad", sc, sc.pfeil]);
            for (const [gegen, ziel, pfeil] of ziele) {
              const a = formabgleich(fw, ziel.bvh);
              const toleranz = e.toleranz.oberflaeche ?? 2 * lauf.netz.toleranz + pfeil + 1e-3;
              const ok = a.max <= toleranz;
              kb.form.push({ gegen, max: a.max, mittel: a.mittel, wo: a.wo, toleranz, ok });
              if (!ok) kb.abweichungen.push({ was: `Formabgleich gegen ${gegen === "form" ? "die Form" : "OpenSCAD"}`, ist: `${a.max.toFixed(4)} mm bei ${vecKurz(a.wo)}`, soll: `≤ ${toleranz.toFixed(4)} mm`, art: "form" });
            }
          } catch (x) {
            kb.abweichungen.push({ was: "Formabgleich", ist: (x as Error).message, soll: "Netz lesbar", art: "form" });
          }
        }
      }
      Object.assign(kb, statusVon(kb.fehler, kb.abweichungen, kb.bekannt, kb.absturz));
    }
    // Beide Kerne gemessen: untereinander über alle gemessenen Größen vergleichen – auch ohne Sollwert (Kern-Vertrag);
    // ausgenommen, was eine Kern-Einschränkung oder ein bekannter Befund betrifft (ein erwarteter Fehler misst nichts)
    const [w, n] = [b.kerne.find((k) => k.kern === "wasm"), b.kerne.find((k) => k.kern === "nativ")];
    if (w?.mass && n?.mass) b.kernUnterschiede.push(...kernePruefen(w.mass, n.mass, kernListe(e, [w.bekannt, n.bekannt]), e.toleranz));
  }

  // ── Ausgabe ────────────────────────────────────────────────────────────────────────────────────────────
  const zeichen = (s: string) => (s === "ok" ? "✓" : s === "bekannt" ? "≈" : s === "uebersprungen" ? "–" : "✗");
  for (const b of befunde) {
    const rot = fallRot(b);
    const formMax = Math.max(0, ...b.kerne.flatMap((k) => k.form.map((x) => x.max)));
    console.log(`${rot ? "✗" : fallBekannt(b) ? "≈" : "✓"} ${b.fall.name.padEnd(34)} ${b.kerne.map((k) => `${k.kern} ${zeichen(k.status)}`).join("  ")}  scad ${zeichen(b.scad.status)}  form ${formMax.toFixed(3)} mm  ${(b.kerne.reduce((s, k) => s + k.ms, 0) / 1000).toFixed(1)} s`);
    if (rot || fallBekannt(b)) {
      for (const t of b.fallFehler) console.log(`    Fall: ${t}`);
      for (const a of b.kernUnterschiede) console.log(`    WASM ≠ nativ: ${a.was}: ${a.ist} gegen ${a.soll}`);
      for (const k of b.kerne) {
        if (k.fehler) console.log(`    ${k.kern}${!k.absturz && erklaert({ art: "fehler" }, k.bekannt) ? " (bekannt)" : ""}: ${k.fehler}`);
        for (const a of k.abweichungen.slice(0, 8)) console.log(`    ${k.kern}${erklaert(a, k.bekannt) ? " (bekannt)" : ""}: ${a.was}: ist ${a.ist}, soll ${a.soll}`);
      }
      if (b.scad.grund && b.scad.status === "fehler") console.log(`    OpenSCAD: ${b.scad.grund}`);
      for (const a of b.scad.abweichungen) console.log(`    OpenSCAD: ${a.was}: ist ${a.ist}, soll ${a.soll}`);
    }
  }
  const lauf: Lauf = {
    zeit: new Date().toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }),
    formwerk: JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8")).version,
    kerne: kernZeiten,
    ohneKern,
    openscad: openscadText,
    roundtrip,
    gesamtMs: Math.round(performance.now() - t0),
    befunde,
  };
  const berichtArg = args.find((a) => a === "--bericht" || a.startsWith("--bericht="));
  // ohne Schalter je Worktree ein eigener Ordner: Läufe in mehreren Worktrees überschreiben sich so nicht
  const ziel = berichtArg === undefined ? berichtPfad(FORMWERK) : berichtArg === "--bericht" ? SNAPSHOT : resolve(berichtArg.slice("--bericht=".length));
  mkdirSync(dirname(ziel), { recursive: true });
  writeFileSync(ziel, berichtText(lauf));
  const json = wertVon("json");
  if (json) writeFileSync(resolve(json), JSON.stringify(lauf, (k, v) => (k === "fall" && v && typeof v === "object" ? v.name : v), 1));
  const rot = befunde.filter(fallRot).length;
  const bekannt = befunde.filter(fallBekannt).length;
  const ok = befunde.length - rot - bekannt;
  const anzeige = ziel.startsWith(`${process.cwd()}/`) ? relative(process.cwd(), ziel) : ziel;
  console.log(`\noracle: ${ok}/${befunde.length} Fälle grün${bekannt ? `, ${bekannt} bekannt` : ""}${rot ? `, ${rot} rot` : ""} – ${kerne.join(" + ")}${ohneKern.length ? ` (ohne ${ohneKern.map((o) => `${o.kern}: ${o.grund}`).join("; ")})` : ""}, OpenSCAD ${openscadText}, ${(lauf.gesamtMs / 1000).toFixed(1)} s → ${anzeige}`);
  for (const b of befunde) for (const k of b.kerne) if (k.bekanntBestanden) console.log(`  Hinweis: ${b.fall.name} (${k.kern}) ist als bekannt eingetragen, aber jetzt grün – Eintrag in erwartet.json entfernen`);
  return rot ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`oracle: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exit(2);
  },
);
