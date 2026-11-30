// STL → echter Körper (0.96, Befehl „netz.umwandeln“): einen geschlossenen Netzkörper in einen B-Rep-Körper mit
// echten Ebenen und Zylindern umwandeln – danach gehen Push/Pull, Fasen, Rundungen, Bohrungen wie an jedem Körper.
// Netz vorher wählen oder im Befehl anklicken. Leiste: Toleranz (mm), Erkennen (e: Ebenen + Zylinder · nur Ebenen).
// Rechts: Dreiecks-Grenze. Vorschau (nur im Fenster des Nutzers): erkannte Flächen in den Hilfsfarben der Ansicht –
// eben = Vorschau (Akzent), zylindrisch, kegelig und gerundet (1.1) = Ziel, facettiert = Berührung; das Netz ist solange
// ausgeblendet.
// Enter: genau EIN Verlaufsschritt „<Name> in Körper umwandeln“ – Rückgängig bringt das Netz zurück.
// 1.1: Analyse und Kern-Prüfung melden ihren Fortschritt in der Meldungszeile (über Fern als $/fortschritt); Esc bricht
// jederzeit ab (der Netz-Worker wird beendet, eine laufende Kern-Prüfung verworfen).

import { vorschauErsetztListe, vorschauListe, type VorschauEintrag, type VorschauStil } from "../app/hilfen.ts";
import { infoMerken } from "../app/infos.ts";
import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { maengelMeldung, netzBerichtVon } from "../netz/objekte.ts";
import { mitObjekt, type SzObjekt } from "../szene/szene.ts";
import { sicherFreigeben } from "../werkzeuge/werkzeugbau.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { DREIECKE_MAX, REGION_ARTEN, type RegionArt, TOLERANZ_MAX, TOLERANZ_MIN, UMWANDELN_START } from "./analyse.ts";
import { anteilText, erkannt, flaechenText, koerperAusNetz, netzImWeltmass, netzZuKoerper, umwandelnAnalyse } from "./ablauf.ts";
import type { UmwandelnErgebnis } from "./rechnen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter („Netzkörper“), „Geführt“ sagt „STL-Teil“
// (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese
// Konstante nicht.
const WERKSTATT_TEXTE = {
  daneben: tr("Daneben – einen Netzkörper anklicken"),
  start: tr("Netzkörper anklicken (oder vorher wählen) – Enter wandelt ihn in einen Körper um"),
  gesperrt: (name: string) => tr`„${name}“ ist gesperrt – entsperren oder ein anderes Netz anklicken`,
  anklicken: tr("Netzkörper anklicken"),
  reparieren: tr("Erst „Netz reparieren“ (Leertaste: reparieren), dann umwandeln"),
  waehlen: tr("Erst einen Netzkörper wählen"),
  volumen: (dv: string) => tr`Volumen ${dv} mm³ gegenüber dem Netz`,
  zurueck: tr("Rückgängig bringt das Netz zurück"),
} as const;

export const UMWANDELN_BEFEHL = "netz.umwandeln";
type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;

interface Werte {
  toleranz: number;
  nurEben: boolean;
  maxDreiecke: number;
}
const VORGABE: Werte = { toleranz: UMWANDELN_START.toleranz, nurEben: false, maxDreiecke: UMWANDELN_START.maxDreiecke };
const STIL: Record<RegionArt, VorschauStil> = { eben: "vorschau", zylinder: "ziel", kegel: "ziel", torus: "ziel", facettiert: "beruehrung" };
const zahl = (x: number, n = 3) => x.toLocaleString(gebiet(), { maximumFractionDigits: n });
const FORTSCHRITT_MS = 250; // Meldung höchstens so oft neu
const prozent = (x: number) => `${Math.round(100 * x).toLocaleString(gebiet())} %`;

function werteAus(x: Record<string, unknown>): Werte {
  const w = { ...VORGABE };
  if (typeof x.toleranz === "number" && x.toleranz >= TOLERANZ_MIN && x.toleranz <= TOLERANZ_MAX) w.toleranz = x.toleranz;
  if (typeof x.nurEben === "boolean") w.nurEben = x.nurEben;
  if (typeof x.maxDreiecke === "number" && x.maxDreiecke >= 1000 && x.maxDreiecke <= DREIECKE_MAX) w.maxDreiecke = Math.round(x.maxDreiecke);
  return w;
}

export async function umwandelnBefehl(k: Kontext) {
  let werte = k.quelle === "nutzer" || k.vorgaben === "zuletzt" ? werteAus(vorgabenLesen(UMWANDELN_BEFEHL)) : { ...VORGABE };
  const z0 = k.zustand();
  let id: string | null = z0.auswahl.objekte.find((x) => z0.szene.objekte.get(x)?.art === "netz") ?? null;
  const zeigen = k.quelle === "nutzer"; // Vorschau-Körper nur im Fenster des Nutzers (Fern rechnet nur die Analyse)
  let stand: { schluessel: string; ergebnis: UmwandelnErgebnis } | null = null;
  let fehler: string | null = null, fehlerReparierbar = false, fehlerSchluessel = "";
  let vorschau: Handle[] = [];
  const vorschauWeg = async () => {
    const alt = vorschau;
    vorschau = [];
    vorschauListe.value = [];
    vorschauErsetztListe.value = [];
    for (const h of alt) k.freigeben(h);
    if (alt.length) await sicherFreigeben(k.kern, alt).catch(() => []);
  };
  // Fortschritt in der Meldungszeile; am Ende (fertig, Fehler, Esc) verschwindet sie wieder, falls noch unsere
  // (ein neuer Schritt sofort, derselbe höchstens alle FORTSCHRITT_MS)
  let fortschrittMeldung: { text: string; art: "info"; fluechtig: true } | null = null, zuletzt = 0, schritt = "";
  const esc = k.quelle === "nutzer" ? tr(" – Esc bricht ab") : ""; // per Fern gibt es kein Esc (dort: Abbruch der Anfrage)
  const fortschritt = (name: string) => (anteil: number, text: string) => {
    const jetzt = Date.now();
    if (text === schritt && anteil < 1 && jetzt - zuletzt < FORTSCHRITT_MS) return;
    zuletzt = jetzt;
    schritt = text;
    meldung.value = fortschrittMeldung = { text: tr`Umwandeln „${name}“: ${text} … ${prozent(anteil)}${esc}`, art: "info", fluechtig: true };
  };
  const fortschrittWeg = () => {
    if (fortschrittMeldung && meldung.peek() === fortschrittMeldung) meldung.value = null;
    fortschrittMeldung = null;
  };
  k.amEnde(() => {
    vorschauListe.value = [];
    vorschauErsetztListe.value = [];
    fortschrittWeg();
  });

  for (;;) {
    await rechnen();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "punkt": {
        const o = a.punkt.objekt ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
        if (o?.art !== "netz") {
          k.ablehnen(o?.art === "koerper" ? tr`„${o.name}“ ist schon ein Körper` : inGefuehrt() ? tr("Daneben – ein STL-Teil anklicken") : WERKSTATT_TEXTE.daneben);
          continue;
        }
        id = o.id;
        continue;
      }
      case "wahl":
        if (a.gruppe === "erkennen" && (a.wert === "zylinder" || a.wert === "eben")) werte = { ...werte, nurEben: a.wert === "eben" };
        else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const t = a.werte[0];
        if (t === undefined || Number.isNaN(t)) continue;
        const g = feldSetzen("toleranz", t);
        if (g) k.ablehnen(g);
        continue;
      }
      case "feld": {
        const g = feldSetzen(a.feld, a.wert);
        if (g) k.ablehnen(g);
        continue;
      }
      case "fertig":
        if (await fertig()) return;
        continue;
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }

  function feldSetzen(feld: string, wert: unknown): string | null {
    if (feld === "toleranz" && typeof wert === "number") {
      if (!(wert >= TOLERANZ_MIN && wert <= TOLERANZ_MAX)) return tr`Toleranz ${zahl(wert, 4)} mm geht nicht (${zahl(TOLERANZ_MIN, 4)} … ${zahl(TOLERANZ_MAX)})`;
      werte = { ...werte, toleranz: wert };
      return null;
    }
    if (feld === "maxDreiecke" && typeof wert === "number") {
      if (!(wert >= 1000 && wert <= DREIECKE_MAX)) return tr`Grenze ${zahl(wert, 0)} Dreiecke geht nicht (1 000 … ${zahl(DREIECKE_MAX, 0)})`;
      werte = { ...werte, maxDreiecke: Math.round(wert) };
      return null;
    }
    if (feld === "nurEben" && typeof wert === "boolean") {
      werte = { ...werte, nurEben: wert };
      return null;
    }
    return tr`Feld „${feld}“ passt hier nicht`;
  }

  // ── Analyse (Worker) und Vorschau (Kern) ──
  // Wofür die Vorschau gerechnet ist: Netz, Maßstab der Platzierung und die Werte
  function schluesselVon(o: NetzObjekt, welt: ReturnType<typeof netzImWeltmass>): string {
    return `${o.id}:${netzKennung(o)}:${typeof welt === "string" ? "x" : welt.massstab}:${werte.toleranz}:${werte.nurEben}:${werte.maxDreiecke}`;
  }

  async function rechnen() {
    const o = id ? k.zustand().szene.objekte.get(id) : undefined;
    if (o?.art !== "netz") {
      id = null;
      stand = null;
      fehler = null;
      await vorschauWeg();
      return;
    }
    // Gerechnet wird im Weltmaß (netzImWeltmass): eine skalierte Platzierung steckt danach in den Punkten
    const welt = netzImWeltmass(o);
    const schluessel = schluesselVon(o, welt);
    if (stand?.schluessel === schluessel || (fehler && fehlerSchluessel === schluessel)) return;
    await vorschauWeg();
    stand = null;
    fehler = null;
    fehlerSchluessel = schluessel;
    if (typeof welt === "string") {
      fehler = welt;
      fehlerReparierbar = false;
      return;
    }
    try {
      const ergebnis = await umwandelnAnalyse(welt.netz, { toleranz: werte.toleranz, nurEben: werte.nurEben, maxDreiecke: werte.maxDreiecke, vorschau: zeigen, signal: k.signal, fortschritt: fortschritt(o.name) });
      stand = { schluessel, ergebnis };
      fortschrittWeg();
    } catch (e) {
      fortschrittWeg();
      if (k.signal.aborted) throw e;
      fehler = e instanceof Error ? e.message : String(e);
      fehlerReparierbar = (e as { reparierbar?: boolean }).reparierbar === true;
      return;
    }
    if (!zeigen) return;
    const eintraege: VorschauEintrag[] = [];
    for (const art of REGION_ARTEN) {
      const text = stand.ergebnis.vorschau[art];
      if (!text) continue;
      try {
        const { handle } = await k.kern.anfrage("lesen", { daten: new TextEncoder().encode(text), format: "brep-text" }, { signal: k.signal });
        k.belegen(handle);
        vorschau.push(handle);
        eintraege.push({ handle, matrix: welt.platzierung, stil: STIL[art] });
      } catch (e) {
        if (k.signal.aborted) throw e;
      }
    }
    vorschauListe.value = eintraege;
    vorschauErsetztListe.value = eintraege.length ? [o.id] : [];
  }

  function frage(): Omit<Anforderung, "beantworten"> {
    const o = id ? (k.zustand().szene.objekte.get(id) as NetzObjekt | undefined) : undefined;
    const felder: Feld[] = [
      { id: "toleranz", name: tr("Toleranz"), einheit: "mm", wert: werte.toleranz, min: TOLERANZ_MIN, max: TOLERANZ_MAX, schritt: 0.005, startwert: UMWANDELN_START.toleranz },
      { id: "maxDreiecke", name: tr("Grenze Dreiecke"), wert: werte.maxDreiecke, min: 1000, max: DREIECKE_MAX, schritt: 1000, startwert: UMWANDELN_START.maxDreiecke, ort: "seite", abschnitt: tr("Grenzen") },
    ];
    const gruppen: WahlGruppe[] = [
      {
        id: "erkennen", name: tr("Erkennen"), taste: "e",
        optionen: [
          { wert: "zylinder", name: tr("Ebenen + Zylinder"), hinweis: tr("Bohrungen, Bolzen und Rundungen als echte Zylinder"), ...(!werte.nurEben && { an: true }) },
          { wert: "eben", name: tr("nur Ebenen"), hinweis: tr("Rundes bleibt facettiert"), ...(werte.nurEben && { an: true }) },
        ],
      },
    ];
    let hinweis: string;
    const b = stand?.ergebnis.bericht;
    if (!o) hinweis = inGefuehrt() ? tr("STL-Teil anklicken (oder vorher wählen) – Enter wandelt es in einen Körper um") : WERKSTATT_TEXTE.start;
    else if (o.gesperrt) hinweis = inGefuehrt() ? tr`„${o.name}“ ist gesperrt – entsperren oder ein anderes STL-Teil anklicken` : WERKSTATT_TEXTE.gesperrt(o.name);
    else if (fehler) hinweis = tr`Umwandeln geht so nicht: ${fehler}`;
    else if (b) hinweis = tr`${prozent(erkannt(b))} erkannt (${anteilText(b)}) – Enter wandelt um`;
    else hinweis = inGefuehrt() ? tr("STL-Teil anklicken") : WERKSTATT_TEXTE.anklicken;
    return { hinweis, punkt: true, felder, fertigErlaubt: !!o && !!b && !o.gesperrt, gruppen, info: info(o) };
  }

  function info(o: NetzObjekt | undefined): InfoZeile[] {
    const z: InfoZeile[] = [];
    const b = stand?.ergebnis.bericht;
    if (o && fehler) {
      z.push({ name: tr("Fehler"), wert: fehler });
      const nb = netzBerichtVon(o.id, k.zustand().szene);
      const m = nb && maengelMeldung(o.name, nb);
      if (fehlerReparierbar) z.push({ name: tr("Hinweis"), wert: m ?? (inGefuehrt() ? tr("Erst das STL-Teil reparieren (Leertaste: reparieren), dann umwandeln") : WERKSTATT_TEXTE.reparieren) });
    }
    if (!b) {
      z.push({ name: tr("Toleranz"), wert: tr`${zahl(werte.toleranz, 4)} mm (Startwert ${zahl(UMWANDELN_START.toleranz)})` });
      return z;
    }
    z.push({ name: tr("Erkannt"), wert: tr`${prozent(erkannt(b))} der Oberfläche – ${anteilText(b)}` });
    z.push({ name: tr("Flächen"), wert: flaechenText(b) });
    z.push({ name: tr("Dreiecke"), wert: tr`${zahl(b.dreiecke, 0)} (Grenze ${zahl(werte.maxDreiecke, 0)})` });
    if (b.koerper > 1) z.push({ name: tr("Körper"), wert: tr`${b.koerper} Teile – jedes wird ein eigener Körper` });
    const zyl = [
      ...new Map([
        ...b.zylinder.map((c) => [`${c.bohrung ? tr("Bohrung") : tr("Zylinder")} Ø${zahl(2 * c.radius, 3)}`, 0] as const),
        ...b.kegel.map((c) => [`${c.bohrung ? tr("Senkung") : tr("Kegel")} ${zahl(2 * c.winkel, 1)}° Ø${zahl(2 * c.rMin, 2)}–${zahl(2 * c.rMax, 2)}`, 0] as const),
        ...b.torus.map((c) => [tr`${c.bohrung ? tr("Hohlkehle") : tr("Rundung")} R${zahl(c.rohr, 3)} (Torus Ø${zahl(2 * c.radius, 2)})`, 0] as const),
      ]).keys(),
    ];
    if (zyl.length) z.push({ name: tr("Rund"), wert: zyl.slice(0, 6).join(", ") + (zyl.length > 6 ? " …" : "") });
    if (b.rueckfall) z.push({ name: tr("Rückfall"), wert: `${b.nurEben ? tr("nur Ebenen") : tr("ungenaue Rundungen facettiert")} – ${b.rueckfall}` });
    for (const m of b.meldungen) z.push({ name: tr("Hinweis"), wert: m });
    const schranke = b.volumenToleranz < 0.001 ? "unter 0,001" : zahl(b.volumenToleranz, 3);
    z.push({ name: tr("Volumen"), wert: tr`${zahl(b.volumenNetz, 1)} mm³ (Körper weicht höchstens ${schranke} mm³ ab)` });
    return z;
  }

  async function fertig(): Promise<boolean> {
    const z = k.zustand();
    const o = id ? z.szene.objekte.get(id) : undefined;
    if (o?.art !== "netz") return (k.ablehnen(inGefuehrt() ? tr("Erst ein STL-Teil wählen") : WERKSTATT_TEXTE.waehlen), false);
    if (o.gesperrt) return (k.ablehnen(tr`„${o.name}“ ist gesperrt – erst entsperren`), false);
    if (fehler || !stand) return (k.ablehnen(fehler ?? tr("Noch nicht gerechnet")), false);
    const welt = netzImWeltmass(o);
    if (typeof welt === "string") return (k.ablehnen(welt), false);
    // Die Analyse gehört zu genau diesem Netz, Maßstab und diesen Werten
    if (stand.schluessel !== schluesselVon(o, welt)) return (await rechnen(), fertig());
    meldung.value = fortschrittMeldung = { text: tr`Umwandeln „${o.name}“ …`, art: "info", fluechtig: true };
    let r;
    try {
      r = await netzZuKoerper(k.kern, welt.netz, { toleranz: werte.toleranz, nurEben: werte.nurEben, maxDreiecke: werte.maxDreiecke, signal: k.signal, fertig: stand.ergebnis, fortschritt: fortschritt(o.name) });
    } catch (e) {
      fortschrittWeg();
      if (k.signal.aborted) throw e;
      const text = e instanceof Error ? e.message : String(e);
      meldung.value = { text: tr`Umwandeln: ${text} – nichts geändert`, art: "fehler" };
      k.ablehnen(text);
      return false;
    }
    for (const h of r.handles) k.belegen(h);
    r.handles.forEach((h, i) => infoMerken(h, r.infos[i])); // die Ansicht fragt sonst gleich noch einmal
    await vorschauWeg();
    const neu = koerperAusNetz(o, r.handles, welt);
    let szene = k.zustand().szene;
    for (const x of neu) szene = mitObjekt(szene, x);
    k.uebernehmen(tr`${o.name} in Körper umwandeln`, { szene, auswahl: { objekte: neu.map((x) => x.id), teile: [] } });
    if (k.quelle === "nutzer") vorgabenMerken(UMWANDELN_BEFEHL, { toleranz: werte.toleranz, nurEben: werte.nurEben, maxDreiecke: werte.maxDreiecke });
    const b = r.bericht;
    const dv = r.infos.reduce((s, i) => s + i.volumen, 0) - b.volumenNetz;
    const teile = [
      tr`„${o.name}“ ist jetzt ein Körper – ${prozent(erkannt(b))} erkannt (${flaechenText(b)})`,
      inGefuehrt() ? tr`Volumen ${dv >= 0 ? "+" : "−"}${zahl(Math.abs(dv), 3)} mm³ gegenüber dem STL-Teil` : WERKSTATT_TEXTE.volumen(`${dv >= 0 ? "+" : "−"}${zahl(Math.abs(dv), 3)}`),
      b.rueckfall && tr`Rückfall ${b.nurEben ? tr("nur Ebenen") : tr("ohne ungenaue Rundungen")}: ${b.rueckfall}`,
      inGefuehrt() ? tr("Rückgängig bringt das STL-Teil zurück") : WERKSTATT_TEXTE.zurueck,
    ].filter(Boolean);
    meldung.value = { text: teile.join(" · "), art: b.rueckfall ? "warnung" : "info" };
    return true;
  }
}

// Kennung eines Netzes (gleiche Arrays → gleicher Schlüssel)
const kennungen = new WeakMap<object, number>();
let zaehler = 0;
function netzKennung(o: NetzObjekt): number {
  let n = kennungen.get(o.netz.positionen);
  if (n === undefined) kennungen.set(o.netz.positionen, (n = ++zaehler));
  return n;
}
