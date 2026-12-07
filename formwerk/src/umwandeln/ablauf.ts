// STL → echter Körper (0.96, Kegel und Abbruch 1.1): Netz → Kern-Körper. Rechnen im Netz-Worker (rechnen.ts), Einlesen und Prüfen im Kern:
// `importieren {format: "brep"}` prüft mit BRepCheck (WASM und fwkern gleich), dann `info` – gültig, Anzahl Solids,
// Volumen ≈ Netzvolumen innerhalb der Schranke aus brep.ts (Σ Fläche × größte Abweichung). Lehnt der Kern den Körper
// mit Zylindern ab, folgt einmal der Rückfall „nur eben“. Szene: der Körper ersetzt den Netzkörper (gleiche Id, Name,
// Lage, Gruppe, Farbe, Export-Felder) – ein Verlaufsschritt, Rückgängig bringt das Netz zurück.
// 1.1: Fortschritt (Analyse im Worker, dann Kern) an `fortschritt`; Abbruch wartet nicht auf den Kern – OpenCascade
// rechnet eine laufende Prüfung (importieren oder info) zu Ende, ihr Ergebnis wird verworfen, die Handles gibt der Kern
// gleich danach frei (die Freigabe steht in seiner Reihe dahinter).

import { type Handle, type Info, KernFehler, type KernV2, type Matrix4, type Vec3 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { aufbereiten } from "../netz/netz.ts";
import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import { neueId, type SzObjekt } from "../szene/szene.ts";
import { matMal, skalierung } from "../werkzeuge/mathe.ts";
import { sicherFreigeben } from "../werkzeuge/werkzeugbau.ts";
import type { UmwandelnOptionen } from "./analyse.ts";
import type { UmwandelnBericht, UmwandelnErgebnis } from "./rechnen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (Kern, Netz, BRepCheck), „Geführt“ sagt es in Alltagssprache
// (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese
// Konstante nicht.
const WERKSTATT_TEXTE = {
  liest: (flaechen: string) => tr`Kern liest und prüft ${flaechen}`,
  lehntAb: (grund: string) => tr`der Kern lehnt den Körper ab (BRepCheck: ${grund})`,
  misst: tr("Kern misst den Körper"),
  fertig: tr("Kern fertig"),
  ungueltig: tr("der Körper ist laut BRepCheck ungültig"),
  anzahl: (ist: number, soll: number) => tr`${ist} statt ${soll} Volumenkörper – nicht geschlossen`,
  volumen: (v: string, netz: string, toleranz: string) => tr`Volumen ${v} mm³ weicht vom Netz (${netz} mm³) um mehr als ${toleranz} mm³ ab`,
  skaliert: (name: string, spalten: string) => tr`„${name}“ ist ungleichmäßig skaliert (${spalten}) – so lässt sich das Netz nicht in einen Körper umwandeln`,
} as const;

type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;
type KoerperObjekt = Extract<SzObjekt, { art: "koerper" }>;

export interface UmwandelnKoerper {
  handles: Handle[];
  infos: Info[];
  bericht: UmwandelnBericht;
}

export type UmwandelnFortschritt = (anteil: number, text: string) => void;

export async function umwandelnAnalyse(netz: NetzDaten, o: UmwandelnOptionen & { vorschau?: boolean; signal?: AbortSignal; fortschritt?: UmwandelnFortschritt }): Promise<UmwandelnErgebnis> {
  const { signal, fortschritt, ...optionen } = o;
  return netzDienst().anfrage("umwandeln", { netz, optionen }, { signal, fortschritt });
}

// `fertig`: schon gerechnetes Ergebnis derselben Optionen (Vorschau) – spart den zweiten Lauf
export async function netzZuKoerper(
  kern: KernV2, netz: NetzDaten, o: UmwandelnOptionen & { signal?: AbortSignal; fertig?: UmwandelnErgebnis; fortschritt?: UmwandelnFortschritt } = {},
): Promise<UmwandelnKoerper> {
  const melden = o.fortschritt;
  const r = o.fertig ?? (await umwandelnAnalyse(netz, { toleranz: o.toleranz, nurEben: o.nurEben, maxDreiecke: o.maxDreiecke, signal: o.signal, fortschritt: melden }));
  try {
    return await bauen(kern, r, o.signal, melden);
  } catch (e) {
    // Jeder Fehler beim Einlesen/Prüfen (auch unerwartete) führt in den Rückfall – erst ohne die ungenauen Rundungen
    // (1.1: die genauen bleiben), dann „nur eben“; außer Abbruch
    if (r.bericht.nurEben || o.signal?.aborted || (e as { code?: string })?.code === "abgebrochen") throw e;
    const grund = e instanceof NetzFehler ? e.message : tr`unerwarteter Fehler (${e instanceof Error ? e.message : String(e)})`;
    let eben: UmwandelnErgebnis | null = null;
    if (!r.bericht.streng) {
      const streng = await umwandelnAnalyse(netz, { toleranz: o.toleranz, streng: true, maxDreiecke: o.maxDreiecke, signal: o.signal, fortschritt: melden && ((a, t) => melden(a, tr`ohne ungenaue Rundungen: ${t}`)) });
      // schon dort (beim BREP-Aufbau) „nur eben“ geworden: das ist der letzte Rückfall; nichts weggefallen: gleich dorthin
      if (streng.bericht.nurEben) eben = streng;
      else if (streng.bericht.flaechen !== r.bericht.flaechen)
        try {
          const k = await bauen(kern, streng, o.signal, melden);
          k.bericht.rueckfall ??= grund;
          return k;
        } catch (e2) {
          if (o.signal?.aborted || (e2 as { code?: string })?.code === "abgebrochen") throw e2;
        }
    }
    eben ??= await umwandelnAnalyse(netz, { toleranz: o.toleranz, nurEben: true, maxDreiecke: o.maxDreiecke, signal: o.signal, fortschritt: melden && ((a, t) => melden(a, tr`nur Ebenen: ${t}`)) });
    eben.bericht.rueckfall = grund;
    return bauen(kern, eben, o.signal, melden);
  }
}

// Auf den Kern warten, aber beim Abbruch sofort aufhören; kommt das Ergebnis später doch, gibt `danach` es frei
function abbrechbar<T>(p: Promise<T>, signal: AbortSignal | undefined, danach: (t: T) => void): Promise<T> {
  if (!signal) return p;
  return new Promise((erfuellen, verwerfen) => {
    const ab = () => {
      p.then(danach, () => {});
      verwerfen(new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false }));
    };
    if (signal.aborted) return ab();
    signal.addEventListener("abort", ab, { once: true });
    p.then(erfuellen, verwerfen).finally(() => signal.removeEventListener("abort", ab));
  });
}

async function bauen(kern: KernV2, r: UmwandelnErgebnis, signal?: AbortSignal, melden?: UmwandelnFortschritt): Promise<UmwandelnKoerper> {
  let handles: Handle[];
  const flaechen = tr`${r.bericht.flaechen.toLocaleString(gebiet())} Flächen`;
  try {
    const liest = inGefuehrt() ? tr`Formwerk liest und prüft ${flaechen}` : WERKSTATT_TEXTE.liest(flaechen);
    melden?.(0, liest);
    const p = kern.anfrage("importieren", { format: "brep", daten: new TextEncoder().encode(r.brep) }, { signal, onFortschritt: (x) => melden?.(0.8 * x, liest) });
    handles = (await abbrechbar(p, signal, (x) => void sicherFreigeben(kern, x.koerper).catch(() => []))).koerper;
  } catch (e) {
    const code = e instanceof KernFehler ? e.code : (e as { code?: string })?.code;
    if (code === "geometrie_fehlgeschlagen" || code === "ungueltige_eingabe")
      throw new NetzFehler("unbekannt", inGefuehrt() ? tr`die Prüfung lehnt den Körper ab (${e instanceof Error ? e.message : String(e)})` : WERKSTATT_TEXTE.lehntAb(e instanceof Error ? e.message : String(e)), { reparierbar: false });
    throw e;
  }
  const infos: Info[] = [];
  try {
    melden?.(0.8, inGefuehrt() ? tr("Formwerk misst den Körper") : WERKSTATT_TEXTE.misst);
    for (const h of handles) infos.push(await abbrechbar(kern.anfrage("info", { handle: h }, { signal }), signal, () => {}));
    melden?.(1, inGefuehrt() ? tr("Körper fertig") : WERKSTATT_TEXTE.fertig);
    const v = infos.reduce((s, i) => s + i.volumen, 0), solids = infos.reduce((s, i) => s + i.koerper, 0);
    const b = r.bericht;
    if (!infos.every((i) => i.gueltig && i.art === "koerper")) throw new NetzFehler("unbekannt", inGefuehrt() ? tr("der Körper ist laut Prüfung ungültig") : WERKSTATT_TEXTE.ungueltig, { reparierbar: false });
    if (solids !== b.koerper) throw new NetzFehler("unbekannt", inGefuehrt() ? tr`${solids} statt ${b.koerper} Körper – nicht geschlossen` : WERKSTATT_TEXTE.anzahl(solids, b.koerper), { reparierbar: false });
    if (!(Math.abs(v - b.volumenNetz) <= b.volumenToleranz))
      throw new NetzFehler(
        "unbekannt",
        inGefuehrt() ? tr`Volumen ${v.toFixed(3)} mm³ weicht vom STL-Teil (${b.volumenNetz.toFixed(3)} mm³) um mehr als ${b.volumenToleranz.toPrecision(2)} mm³ ab` : WERKSTATT_TEXTE.volumen(v.toFixed(3), b.volumenNetz.toFixed(3), b.volumenToleranz.toPrecision(2)),
        { reparierbar: false },
      );
    return { handles, infos, bericht: r.bericht };
  } catch (e) {
    // Beim Abbruch nicht auf die Freigabe warten: sie steht in der Kern-Reihe hinter der laufenden info
    const frei = sicherFreigeben(kern, handles).catch(() => []);
    if (!signal?.aborted) await frei;
    throw e;
  }
}

// „Skalieren“ ändert bei Netzkörpern nur die Platzierung, die Punkte bleiben lokal. Die Umwandlung soll aber im
// Weltmaß rechnen – Toleranz, Ø, Volumen und alle festen Schwellen der Analyse sind mm in der Welt, sonst wiche der
// Körper um Faktor × Toleranz vom Netz ab (Zoll-STL nach „Skalieren × 25,4“: 0,25 mm bei Toleranz 0,01). Darum den
// gleichmäßigen Maßstab s = ∛|det| aus der Platzierung in die Punkte legen: Netz · s, Platzierung · 1/s (starr, eine
// Spiegelung bleibt). s = 1: alles unverändert. Ungleichmäßig skaliert (nur per Fern setzbar) → Text mit dem Grund.
export interface NetzImWeltmass {
  netz: NetzDaten;
  platzierung: Matrix4;
  massstab: number;
}
const weltNetze = new WeakMap<Float32Array, { s: number; netz: NetzDaten }>();
export function netzImWeltmass(o: Pick<NetzObjekt, "netz" | "platzierung" | "name">): NetzImWeltmass | string {
  const m = o.platzierung;
  const spalten = [0, 4, 8].map((i) => Math.hypot(m[i], m[i + 1], m[i + 2]));
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  const s = Math.cbrt(Math.abs(det));
  if (!(s > 1e-9) || !Number.isFinite(s)) return tr`„${o.name}“ hat eine entartete Platzierung`;
  if (spalten.some((l) => Math.abs(l - s) > 1e-6 * s)) {
    const masse = spalten.map((l) => l.toLocaleString(gebiet(), { maximumFractionDigits: 4 })).join(" × ");
    return inGefuehrt() ? tr`„${o.name}“ ist ungleichmäßig skaliert (${masse}) – so lässt sich das STL-Teil nicht in einen Körper umwandeln` : WERKSTATT_TEXTE.skaliert(o.name, masse);
  }
  if (Math.abs(s - 1) <= 1e-9) return { netz: o.netz, platzierung: m, massstab: 1 };
  let w = weltNetze.get(o.netz.positionen);
  if (w?.s !== s) {
    const p = new Float32Array(o.netz.positionen.length);
    for (let i = 0; i < p.length; i++) p[i] = o.netz.positionen[i] * s;
    // neu verschweißen: gerundet können zwei fast gleiche Punkte zusammenfallen; aufgetrennte Kanten eines reparierten
    // Netzes bleiben getrennt (bitgleiche Kopien bleiben bitgleich, netz.ts aufbereiten hält sie auseinander)
    w = { s, netz: aufbereiten(p, o.netz.indizes).netz };
    weltNetze.set(o.netz.positionen, w);
  }
  return { netz: w.netz, platzierung: matMal(m, skalierung(1 / s)), massstab: s };
}

// Körper-Objekte, die den Netzkörper ersetzen: das erste behält die Id (Auswahl, Maße, Verweise bleiben), weitere
// Solids (mehrere Teile im Netz) heißen „<Name> 2 …“. Erzeuger des Netzes (z. B. Relief) fällt weg – es ist jetzt ein
// eigenständiger Körper.
// `welt` (netzImWeltmass): die Körper wurden aus dem auf Weltmaß gebrachten Netz gebaut – sie bekommen die starre
// Platzierung, körperlokale Druckdaten (Einlagen) wandern mit dem Maßstab mit.
export function koerperAusNetz(o: NetzObjekt, handles: readonly Handle[], welt?: Pick<NetzImWeltmass, "platzierung" | "massstab">): KoerperObjekt[] {
  const { id, name, gruppe, sichtbar, gesperrt, farbe, druckbar, druckOben, einheit } = o;
  const platzierung = welt?.platzierung ?? o.platzierung;
  const s = welt?.massstab ?? 1;
  const einlagen = o.einlagen && s !== 1
    ? o.einlagen.map((e) => ({ ...e, mitte: [e.mitte[0] * s, e.mitte[1] * s, e.mitte[2] * s] as Vec3, unten: e.unten * s, oben: e.oben * s, ...(e.radius !== undefined && { radius: e.radius * s }) }))
    : o.einlagen;
  return handles.map((handle, i) => ({
    id: i === 0 ? id : neueId(),
    name: i === 0 ? name : `${name} ${i + 1}`,
    art: "koerper" as const,
    handle, platzierung, sichtbar, gesperrt, druckbar, flaechenFarben: [],
    ...(gruppe !== undefined && { gruppe }),
    ...(farbe !== undefined && { farbe }),
    ...(druckOben !== undefined && { druckOben }),
    ...(einheit !== undefined && { einheit }),
    ...(einlagen !== undefined && { einlagen }),
  }));
}

// Kurztext für Meldung und Info: „82 % eben · 15 % zylindrisch · 3 % facettiert“, mit Kegeln und Tori (1.1)
// „… · 15 % zylindrisch · 2 % kegelig · 1 % gerundet · 1 % facettiert“ (diese Teile nur, wenn es sie gibt)
export function anteilText(b: Pick<UmwandelnBericht, "anteile">): string {
  const p = (x: number) => `${Math.round(100 * x).toLocaleString(gebiet())} %`;
  const kegel = b.anteile.kegel ? tr` · ${p(b.anteile.kegel)} kegelig` : "";
  const torus = b.anteile.torus ? tr` · ${p(b.anteile.torus)} gerundet` : "";
  return tr`${p(b.anteile.eben)} eben · ${p(b.anteile.zylinder)} zylindrisch${kegel}${torus} · ${p(b.anteile.facettiert)} facettiert`;
}
export const erkannt = (b: Pick<UmwandelnBericht, "anteile">) => b.anteile.eben + b.anteile.zylinder + (b.anteile.kegel ?? 0) + (b.anteile.torus ?? 0);
export function flaechenText(b: UmwandelnBericht): string {
  const z = b.zahlen;
  const teile = [tr`${z.eben} eben`, tr`${z.zylinder} Zylinder${z.bohrungen ? ` (${z.bohrungen} ${z.bohrungen === 1 ? tr("Bohrung") : tr("Bohrungen")})` : ""}`];
  if (z.kegel) teile.push(tr`${z.kegel} Kegel${z.senkungen ? ` (${z.senkungen} ${z.senkungen === 1 ? tr("Senkung") : tr("Senkungen")})` : ""}`);
  if (z.torus) teile.push(`${z.torus} ${z.torus === 1 ? tr("Torus") : tr("Tori")}`);
  teile.push(tr`${z.facettiert} facettiert`);
  return teile.join(", ");
}
