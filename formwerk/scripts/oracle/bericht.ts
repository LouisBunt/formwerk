// Bericht der Referenzteile-Prüfung als Markdown (tests/oracle/BERICHT.md bzw. --bericht=…): je Fall × Kern das
// Ergebnis, OpenSCAD, Formabgleich, Roundtrip und Laufzeit, danach alle Abweichungen, die bekannten Befunde und die
// Methoden (Formeln) der Fälle. Rein.

import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type Fall, GROESSEN, type Kern } from "./fall.ts";
import { type Abweichung, erklaert, type KernBefund, type ScadBefund, type Status, zahlKurz } from "./vergleich.ts";

export interface FallBefund {
  fall: Fall;
  kerne: KernBefund[];
  scad: ScadBefund;
  referenz?: { volumen: number; pfeilhoehe: number; dreiecke: number; schranke: number; schrankeScad: number };
  fallFehler: string[]; // der Fall selbst stimmt nicht (Form ≠ Formeln, teil.scad veraltet)
  kernUnterschiede: Abweichung[]; // WASM und nativ rechnen verschieden (über toleranz.kerne)
}

export interface Lauf {
  zeit: string;
  formwerk: string;
  kerne: { kern: Kern; version: string; ladenMs: number; ms: number }[];
  ohneKern: { kern: Kern; grund: string }[];
  openscad: string | null; // Version oder Grund, warum nicht
  roundtrip: boolean;
  gesamtMs: number;
  befunde: FallBefund[];
}

const ZEICHEN: Record<Status, string> = { ok: "✓", abweichung: "✗", fehler: "✗ Fehler", bekannt: "bekannt", uebersprungen: "–" };
const KERN_NAME: Record<Kern, string> = { wasm: "WASM", nativ: "nativ" };
const sek = (ms: number) => (ms / 1000).toFixed(1).replace(".", ",");
const mm = (x: number) => x.toFixed(3).replace(".", ",");
const zelle = (t: string) => t.replaceAll("|", "\\|").replaceAll("\n", " ");
const exp = (x: number) => (x === 0 ? "0" : x.toExponential(0).replace("e-", "e−"));

// Größte Abweichung von den Sollwerten über die Kerne: Volumen und Fläche relativ, Schwerpunkt in mm – je Größe nur, wo
// ein Kern sie verglichen hat (sonst „–“: ohne Sollwert gibt es keine Abweichung)
function abweichungText(b: FallBefund): string {
  const e = b.fall.erwartet;
  const groesste = (g: "volumen" | "flaeche" | "schwerpunkt") => {
    const werte = b.kerne.flatMap((k) => {
      if (!k.mass || !k.vergleich.includes(g)) return [];
      if (g !== "schwerpunkt") return [Math.abs(k.mass[g] - e[g]) / Math.abs(e[g])];
      return [k.mass.schwerpunkt && e.schwerpunkt ? Math.max(...k.mass.schwerpunkt.map((v, i) => Math.abs(v - e.schwerpunkt![i]!))) : Infinity];
    });
    return werte.length ? Math.max(...werte) : null;
  };
  const [rv, ra, sp] = [groesste("volumen"), groesste("flaeche"), groesste("schwerpunkt")];
  if (rv === null && ra === null && sp === null) return "–";
  return `${rv === null ? "–" : exp(rv)} / ${ra === null ? "–" : exp(ra)} / ${sp === null || !Number.isFinite(sp) ? "–" : mm(sp)}`;
}
// Unterschied der Kerne untereinander: Volumen relativ
function kerneText(b: FallBefund): string {
  const [a, c] = b.kerne.map((k) => k.mass);
  if (!a || !c || b.kerne.length < 2) return "–";
  return exp(Math.abs(a.volumen - c.volumen) / Math.max(Math.abs(a.volumen), 1e-12));
}

/** Ort des Berichts ohne --bericht: je Worktree ein eigener Ordner im Temp-Ordner (Name und Kurzschlüssel des Pfads) –
 *  Läufe in mehreren Worktrees zugleich überschreiben sich so nicht. */
export function berichtPfad(formwerk: string): string {
  const ordner = resolve(formwerk);
  return join(tmpdir(), "formwerk-oracle", `${basename(dirname(ordner))}-${createHash("sha256").update(ordner).digest("hex").slice(0, 8)}`, "BERICHT.md");
}

export function fallRot(b: FallBefund): boolean {
  return b.fallFehler.length > 0 || b.kernUnterschiede.length > 0 || b.kerne.some((k) => k.status === "abweichung" || k.status === "fehler") || b.scad.status === "abweichung" || b.scad.status === "fehler";
}
export const fallBekannt = (b: FallBefund) => !fallRot(b) && b.kerne.some((k) => k.status === "bekannt");

export function berichtText(l: Lauf): string {
  const z: string[] = [];
  const n = l.befunde.length;
  const gruen = l.befunde.filter((b) => !fallRot(b) && !fallBekannt(b)).length;
  const bekannt = l.befunde.filter(fallBekannt).length;
  const rot = l.befunde.filter(fallRot).length;
  const kerne = l.kerne.map((k) => `${KERN_NAME[k.kern]} (${k.version})`).join(", ");
  z.push("# Referenzteile-Prüfung (Oracle)", "");
  z.push(`Erzeugt von \`npm run test:oracle\` (scripts/oracle.ts) am ${l.zeit} – Formwerk ${l.formwerk}; Kerne: ${kerne || "keiner"}${l.ohneKern.length ? ` (ohne ${l.ohneKern.map((o) => `${KERN_NAME[o.kern]}: ${o.grund}`).join("; ")})` : ""}; OpenSCAD: ${l.openscad ?? "–"}.`, "");
  z.push(
    "Jeder Fall in [`tests/oracle/`](./) ist ein Teil in Formwerks eigenem Ablauf (`rezept.json`: Schritte wie `formwerk_stapel` bzw. ein Rezept für `rezept.anlegen`), headless über die echte Fern-Schicht abgespielt – in beiden Kernen. Verglichen werden Körperzahl, Volumen und Fläche (relativ, Standard 1e-6), Schwerpunkt und Hülle (absolut, Standard 0,01 mm) und die Flächenzahl, wo die Geometrie sie festlegt, mit den Sollwerten aus `erwartet.json` (Quelle „analytisch“: Formeln in „methode“, Zahlen als Formeln im Fall); „–“ heißt: ohne Sollwert, nicht verglichen. Die Kerne vergleichen sich untereinander über alle gemessenen Größen. Fälle mit Formbaum bekommen dazu den Formabgleich (beidseitiger Oberflächenabstand, abgetastet) zwischen Formwerks Export-Netz und einem Referenznetz aus dem Formbaum (manifold-3d) bzw. aus OpenSCAD und OpenSCAD selbst (CGAL, `teil.scad`) gegen die Sollwerte; alle Fälle mit Roundtrip den Export-Roundtrip STEP, BREP, STL und 3MF-Projekt (je Fall die genannten Formate).",
    "",
  );
  z.push(`**${gruen} / ${n} Fälle grün**${bekannt ? `, ${bekannt} mit bekanntem Befund` : ""}${rot ? `, **${rot} rot**` : ""}. Laufzeit ${sek(l.gesamtMs)} s${l.kerne.length ? ` (${l.kerne.map((k) => `${KERN_NAME[k.kern]} ${sek(k.ms)} s`).join(", ")})` : ""}${l.roundtrip ? "" : "; ohne Roundtrip"}.`, "");
  const kopf = ["Fall", "Quelle", ...l.kerne.map((k) => KERN_NAME[k.kern]), "OpenSCAD", "max. Abweichung V rel / A rel / Schwerpunkt mm", ...(l.kerne.length > 1 ? ["Δ Kerne V rel"] : []), "Formabgleich mm (Form / OpenSCAD)", "Roundtrip", `Zeit s (${l.kerne.map((k) => KERN_NAME[k.kern]).join(" / ")})`];
  z.push(`| ${kopf.join(" | ")} |`, `|${kopf.map(() => "---").join("|")}|`);
  for (const b of l.befunde) {
    const spalten = l.kerne.map((k) => {
      const kb = b.kerne.find((x) => x.kern === k.kern);
      return kb ? `${ZEICHEN[kb.status]}${kb.bekanntBestanden ? " (bekannt eingetragen)" : ""}${kb.erwarteterFehler ? " (Fehler erwartet)" : ""}` : "–";
    });
    // je Referenz das Größte über die Kerne: Form (manifold) / OpenSCAD
    const formTexte = (["form", "openscad"] as const).map((gegen) => {
      const alle = b.kerne.flatMap((k) => k.form.filter((f) => f.gegen === gegen));
      return alle.length ? `${alle.every((f) => f.ok) ? "" : "✗ "}${mm(Math.max(...alle.map((f) => f.max)))}` : "–";
    });
    // Formate des Kerns mit den meisten Roundtrips (ein Kern mit erwartetem Fehler hat keine)
    const rt = b.kerne.reduce<KernBefund["roundtrip"]>((a, k) => (k.roundtrip.length > a.length ? k.roundtrip : a), []);
    const rtText = rt.length ? (b.kerne.every((k) => k.roundtrip.every((r) => r.ok)) && !b.kerne.some((k) => k.abweichungen.some((a) => /^(STEP|BREP|STL|3MF)/.test(a.was))) ? `${rt.map((r) => r.format.toUpperCase()).join(" ")} ✓` : `${rt.map((r) => r.format.toUpperCase()).join(" ")} ✗`) : "–";
    const scad = b.scad.status === "uebersprungen" ? "–" : `${ZEICHEN[b.scad.status]}${b.scad.ausCache ? "" : b.scad.ms ? ` ${sek(b.scad.ms)} s` : ""}`;
    const zeit = b.kerne.map((k) => sek(k.ms)).join(" / ");
    z.push(`| ${[b.fall.name + (b.fallFehler.length ? " ✗" : ""), b.fall.erwartet.quelle, ...spalten, scad, abweichungText(b), ...(l.kerne.length > 1 ? [kerneText(b)] : []), formTexte.join(" / "), rtText, zeit].map(zelle).join(" | ")} |`);
  }
  z.push("");
  const abw = l.befunde.filter((b) => b.fallFehler.length || b.kernUnterschiede.length || b.kerne.some((k) => k.abweichungen.length || k.fehler) || b.scad.abweichungen.length || b.scad.status === "fehler");
  if (abw.length) {
    z.push("## Abweichungen", "");
    for (const b of abw) {
      z.push(`### ${b.fall.name}`, "");
      for (const t of b.fallFehler) z.push(`- **Fall:** ${t}`);
      for (const a of b.kernUnterschiede) z.push(`- **WASM ≠ nativ:** ${a.was}: ${a.ist} gegen ${a.soll}`);
      for (const k of b.kerne) {
        if (!k.fehler && !k.abweichungen.length) continue;
        // „(bekannt)“ nur an dem, was der Befund betrifft – alles andere ist rot
        if (k.fehler) z.push(`- **${KERN_NAME[k.kern]}${!k.absturz && erklaert({ art: "fehler" }, k.bekannt) ? " (bekannt)" : ""}:** ${zelle(k.fehler)}`);
        for (const a of k.abweichungen) z.push(`- **${KERN_NAME[k.kern]}${erklaert(a, k.bekannt) ? " (bekannt)" : ""}:** ${a.was}: ist ${a.ist}, soll ${a.soll}`);
      }
      if (b.scad.status === "fehler") z.push(`- **OpenSCAD:** ${zelle(b.scad.grund ?? "Fehler")}`);
      for (const a of b.scad.abweichungen) z.push(`- **OpenSCAD:** ${a.was}: ist ${a.ist}, soll ${a.soll}`);
      z.push("");
    }
  }
  const bek = l.befunde.filter((b) => b.kerne.some((k) => k.bekannt));
  if (bek.length) {
    z.push("## Bekannte Befunde", "", "Diese Fälle finden einen echten Fehler, der nicht hier behoben werden kann (C++/Kern oder größer). Der Läufer zählt die Abweichungen, die der Befund betrifft, getrennt und bricht an ihnen nicht ab – jede andere Abweichung und jeder Absturz bleibt rot. Ist ein Befund behoben, meldet er „bekannt eingetragen“ – dann den Eintrag in erwartet.json entfernen.", "");
    for (const b of bek) for (const k of b.kerne) if (k.bekannt) z.push(`- **${b.fall.name} (${KERN_NAME[k.kern]}):** ${zelle(k.bekannt.befund)} (betrifft ${k.bekannt.betrifft.join(", ")})${k.bekanntBestanden ? " – *jetzt grün*" : ""}`);
    z.push("");
  }
  const einschr = l.befunde.filter((b) => Object.keys(b.fall.erwartet.kerne).length);
  if (einschr.length) {
    z.push("## Eingeschränkte Vergleiche je Kern", "");
    for (const b of einschr)
      for (const [kern, e] of Object.entries(b.fall.erwartet.kerne))
        z.push(`- **${b.fall.name} (${KERN_NAME[kern as Kern]}):** ${e!.fehler ? `erwartet einen Fehler mit „${zelle(e!.fehler)}“` : `nur ${e!.vergleich?.join(", ") ?? "wie alle"}`} – ${zelle(e!.notiz)}`);
    z.push("");
  }
  z.push("## Methoden", "", "| Fall | Volumen mm³ | Methode |", "|---|---|---|");
  for (const b of l.befunde) {
    const e = b.fall.erwartet;
    const standard = GROESSEN.filter((g) => g !== "flaechen" || e.flaechen !== undefined);
    const eigen = e.vergleich.length !== standard.length || e.vergleich.some((g) => !standard.includes(g));
    z.push(`| ${b.fall.name} | ${zahlKurz(e.volumen)} | ${zelle(e.methode)}${eigen ? ` (verglichen: ${e.vergleich.join(", ")})` : ""} |`);
  }
  z.push("", "Kein Sollwert stammt aus einem Ergebnis von Formwerk oder einem kommerziellen CAD.", "");
  return z.join("\n");
}
