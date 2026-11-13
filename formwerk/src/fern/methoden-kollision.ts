// Fern-Methode kollisionen.pruefen (1.1): Kollisionen und zu kleine Abstände einer ganzen Szene – dieselbe Rechnung wie
// der Befehl „Kollisionen prüfen“ (werkzeuge/kollision-szene.ts). Lesend und frei wie messen: gerechnet wird mit
// Netzen und eingebackenen Kopien, die danach wieder frei werden; Szene, Verlauf und Louis' Auswahl bleiben. Der
// Fortschritt geht als $/fortschritt an den Client, ein Abbruch beendet auch den Worker. DOM-frei (Test:
// scripts/kollision-test.ts).

import { stand, zustand } from "../app/zustand.ts";
import type { KollisionsUmfang } from "../analyse/kollision.ts";
import { berichtText, istPruefbar, KOLLISION_START, type KollisionsBefund, kollisionenSzene } from "../werkzeuge/kollision-szene.ts";
import { mm, mm3, vecMm } from "./ergebnisse.ts";
import { kernNoetig, objektRef } from "./methoden-szene.ts";
import type { KollisionenBild, KollisionsPaarBild, Params } from "./protokoll.ts";
import { FernFehler, methodeAnmelden } from "./verteiler.ts";

export const BEFUNDE_START = 50;

function paarBild(b: KollisionsBefund, kurz: boolean): KollisionsPaarBild {
  const z = (v: number) => (kurz ? mm(v) : v);
  const v = (p: readonly number[]) => (kurz ? vecMm(p) : ([p[0], p[1], p[2]] as [number, number, number]));
  return {
    a: b.a,
    b: b.b,
    aName: b.aName,
    bName: b.bName,
    art: b.art === "kollision" ? "kollision" : "nah",
    abstand: z(b.abstand),
    von: v(b.von),
    nach: v(b.nach),
    ...(b.art === "kollision" && b.tiefe !== undefined && { tiefe: z(b.tiefe) }),
    ...(b.art === "kollision" && b.volumen !== undefined && { volumen: kurz ? mm3(b.volumen) : b.volumen }),
    ...(b.art === "kollision" && b.min && b.max && { min: v(b.min), max: v(b.max) }),
    ...(b.exakt && { exakt: true as const }),
  };
}

export async function kollisionenRechnen(p: Params<"kollisionen.pruefen">, kx: { signal: AbortSignal; fortschritt?: (anteil: number | undefined, text: string) => void }): Promise<KollisionenBild> {
  const s = zustand.peek().szene;
  const ids = (l: readonly string[]) => [...new Set(l.map((r) => objektRef(r).id))];
  let umfang: KollisionsUmfang = { art: "alle" };
  if (p.a) {
    const a = ids(p.a);
    // Beim Namen genannt heißt gemeint: ein ausgeblendetes Teil fiele sonst still aus dem Umfang (kollision-szene.ts
    // pruefTeile) und die Antwort wäre „Keine Kollision“ – ebenso, wenn a oder b nichts Prüfbares nennt. „rest“ und
    // der Umfang „alle“ lassen Ausgeblendete weiter still weg (wie die Oberfläche).
    const genannt = (feld: "a" | "b", l: readonly string[]) => {
      const teile = l.map((id) => s.objekte.get(id)).filter(istPruefbar);
      if (!teile.length) throw new FernFehler("params", `${feld} nennt keinen Körper oder Netzkörper – nur die lassen sich auf Kollisionen prüfen`, { probleme: [{ pfad: feld, text: "kein Körper oder Netzkörper" }] });
      const versteckt = teile.filter((o) => o.sichtbar === false);
      if (versteckt.length && !p.ausgeblendete)
        throw new FernFehler("params", `${versteckt.slice(0, 5).map((o) => `„${o.name}“`).join(", ")}${versteckt.length > 5 ? ` und ${versteckt.length - 5} weitere` : ""} ${versteckt.length === 1 ? "ist" : "sind"} ausgeblendet – mit ausgeblendete: true mitprüfen oder einblenden`, { probleme: [{ pfad: feld, text: "ausgeblendet – ausgeblendete: true" }] });
    };
    genannt("a", a);
    if (Array.isArray(p.b)) genannt("b", ids(p.b));
    const rest = () => [...s.objekte.keys()].filter((id) => !a.includes(id));
    // a allein: mehrere Teile untereinander, ein einzelnes (wie die Oberfläche mit einem gewählten Teil) gegen den Rest –
    // „untereinander“ hätte dort kein Paar und meldete stumm „Keine Kollision“
    if (p.b === undefined) umfang = a.filter((id) => istPruefbar(s.objekte.get(id))).length === 1 ? { art: "gegen", a, b: rest() } : { art: "liste", ids: a };
    else umfang = { art: "gegen", a, b: p.b === "rest" ? rest() : ids(p.b) };
  }
  const standJetzt = stand.peek();
  const r = await kollisionenSzene(
    s,
    {
      umfang,
      mindestabstand: p.mindestabstand ?? KOLLISION_START.mindestabstand,
      toleranz: p.toleranz ?? KOLLISION_START.toleranz,
      exakt: p.exakt ?? KOLLISION_START.exakt,
      gruppenAuslassen: p.gruppenAuslassen ?? KOLLISION_START.gruppenAuslassen,
      gesperrteAuslassen: p.gesperrteAuslassen ?? KOLLISION_START.gesperrteAuslassen,
      ausgeblendete: p.ausgeblendete ?? KOLLISION_START.ausgeblendete,
    },
    { signal: kx.signal, ...(kx.fortschritt && { fortschritt: kx.fortschritt }) },
  );
  const kurz = p.detail === "kurz";
  const max = p.max ?? BEFUNDE_START;
  const ab = p.ab ?? 0; // Blättern (Schluss-Review 1.1): die Rechnung läuft neu, die Reihenfolge der Befunde ist fest
  const kollisionen = r.befunde.filter((b) => b.art === "kollision").length;
  const aus = r.ausgelassen.gruppe + r.ausgelassen.gesperrt;
  return {
    kollisionen,
    nah: r.befunde.length - kollisionen,
    beruehrungen: r.beruehrungen,
    koerper: r.koerper,
    paare: r.paare,
    ...(aus > 0 && { ausgelassen: r.ausgelassen }),
    exakt: r.exakt,
    ...(r.unsicher > 0 && { unsicher: r.unsicher }),
    dauerMs: Math.round(r.dauerMs),
    befunde: r.befunde.slice(ab, ab + max).map((b) => paarBild(b, kurz)),
    ...(ab > 0 && { ab }),
    ...(r.befunde.length > ab + max && { weitere: r.befunde.length - ab - max }),
    ...(p.text && { text: berichtText(r, { ab, max }) }), // dieselben Befunde wie die Liste (MCP-Grenze 8 KB)
    stand: standJetzt,
  };
}

let angemeldet = false;
export function methodenKollisionAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("kollisionen.pruefen", async (p: Params<"kollisionen.pruefen">, kx) => {
    await kernNoetig(kx);
    return kollisionenRechnen(p, kx);
  });
}
