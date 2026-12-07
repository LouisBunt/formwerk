// Befehl „Kollisionen prüfen“ (messen.kollisionen, 1.1): ganze Szenen auf Durchdringungen und zu kleine Abstände
// prüfen – alles gegen alles, die Auswahl untereinander oder die Auswahl gegen den Rest. Rechnet in kollision-szene.ts
// (Breitphase über Hüllen, Netz-BVH im Worker, wahlweise exakt im Kern); nichts wird geändert, kein Verlaufsschritt.
//
// Frage 1: Mindestabstand und Berührtoleranz in der Leiste, Umfang (u), rechts die Schalter (exakt, Gruppen
// auslassen, Gesperrte auslassen, Ausgeblendete mitprüfen). Enter startet; Esc bricht auch die laufende Rechnung ab
// (Worker beendet), der Fortschritt steht in der Meldung.
// Frage 2 (Ergebnis): Liste der Befunde rechts, das gewählte Paar wirkt gewählt, die Kamera fährt hin (n / Umschalt+n
// blättern, Klick auf ein Teil springt zu seinem ersten Befund, a zeigt alle). In der Ansicht: Kollisionen rot (Bereich
// als Kasten, tiefste Stelle als Strich), zu nah blau (Punktpaar). t speichert den Bericht als Text, k kopiert ihn,
// p prüft neu; Enter/Esc beendet. Per Fern endet der Befehl nach dem Ergebnis (Meldung, Daten) – strukturiert liefert
// es kollisionen.pruefen.

import { type HilfsLinie, hilfslinienFarbig, hilfspunkte, vorschauAuswahl } from "../app/hilfen.ts";
import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { KollisionsUmfang } from "../analyse/kollision.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { plattform } from "../plattform.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { befundZeile, berichtText, istPruefbar, KOLLISION_START, type KollisionsAuftrag, type KollisionsBefund, type KollisionsBericht, kollisionenSzene, zusammenfassung } from "./kollision-szene.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const KOLLISION_BEFEHL = "messen.kollisionen";
type Umfang = "alle" | "auswahl" | "rest";
interface Werte {
  mindestabstand: number;
  toleranz: number;
  umfang: Umfang;
  exakt: boolean;
  gruppenAuslassen: boolean;
  gesperrteAuslassen: boolean;
  ausgeblendete: boolean;
}
const SCHALTER = ["exakt", "gruppenAuslassen", "gesperrteAuslassen", "ausgeblendete"] as const;
const SCHALTER_NAME: Record<(typeof SCHALTER)[number], string> = {
  exakt: tr("Exakt mit dem Kern bestätigen"),
  gruppenAuslassen: tr("Teile einer Gruppe untereinander auslassen"),
  gesperrteAuslassen: tr("Gesperrte untereinander auslassen"),
  ausgeblendete: tr("Ausgeblendete mitprüfen"),
};
const LISTE_MAX = 9; // Zeilen der Befundliste rechts
const zahl = (v: number) => (Math.round(v * 1000) / 1000 || 0).toLocaleString(gebiet(), { maximumFractionDigits: 3 }); // ohne „-0“

function gemerkt(): Partial<Werte> {
  const g = vorgabenLesen(KOLLISION_BEFEHL);
  const aus: Partial<Werte> = {};
  if (typeof g.mindestabstand === "number" && g.mindestabstand >= 0) aus.mindestabstand = g.mindestabstand;
  if (typeof g.toleranz === "number" && g.toleranz >= 0) aus.toleranz = g.toleranz;
  for (const s of SCHALTER) if (typeof g[s] === "boolean") aus[s] = g[s] as boolean;
  return aus;
}

/** Umfang aus der Auswahl: zwei und mehr → untereinander, eins → gegen den Rest, keins → alle. */
export function umfangVon(w: Umfang, auswahl: readonly string[]): KollisionsUmfang {
  if (w === "auswahl") return { art: "liste", ids: auswahl };
  if (w === "rest") return { art: "gegen", a: auswahl, b: [] }; // b füllt kollisionenStarten mit allen anderen
  return { art: "alle" };
}

async function kollisionenStarten(k: Kontext, w: Werte, gewaehlt: readonly string[]): Promise<KollisionsBericht> {
  const s = k.zustand().szene;
  let umfang = umfangVon(w.umfang, gewaehlt);
  if (umfang.art === "gegen") {
    const a = new Set(umfang.a);
    umfang = { art: "gegen", a: umfang.a, b: [...s.objekte.keys()].filter((id) => !a.has(id)) };
  }
  const auftrag: KollisionsAuftrag = { umfang, mindestabstand: w.mindestabstand, toleranz: w.toleranz, exakt: w.exakt, gruppenAuslassen: w.gruppenAuslassen, gesperrteAuslassen: w.gesperrteAuslassen, ausgeblendete: w.ausgeblendete };
  let zuletzt = 0;
  return kollisionenSzene(s, auftrag, {
    signal: k.signal,
    fortschritt: (anteil, text) => {
      const jetzt = Date.now();
      if (jetzt - zuletzt < 150) return;
      zuletzt = jetzt;
      meldung.value = { text: tr`Kollisionen prüfen … ${Math.round(anteil * 100)} % · ${text}`, art: "info", fluechtig: true };
    },
  });
}

// ── Anzeige ──────────────────────────────────────────────────────────────────────────────────────────────

function kasten(min: Vec3, max: Vec3): Vec3[][] {
  const e = (i: number): Vec3 => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
  const kanten = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  return kanten.map(([a, b]) => [e(a), e(b)]);
}

/** Hilfslinien für alle Befunde: Kollision rot (Bereich als Kasten, tiefste Stelle), zu nah blau (Punktpaar). */
export function befundLinien(befunde: readonly KollisionsBefund[]): HilfsLinie[] {
  const aus: HilfsLinie[] = [];
  for (const b of befunde) {
    if (b.art === "kollision") {
      if (b.min && b.max) for (const l of kasten(b.min, b.max)) aus.push({ punkte: l, farbe: "fehler" });
      aus.push({ punkte: [b.von, b.nach], farbe: "fehler" });
    } else aus.push({ punkte: [b.von, b.nach], farbe: "laengsfuge" });
  }
  return aus;
}

/** Befundliste rechts (Optionen untereinander): ein Fenster um den gewählten Befund, Klick springt hin. */
export function befundGruppe(befunde: readonly KollisionsBefund[], gewaehlt: number): WahlGruppe {
  const von = Math.max(0, Math.min(gewaehlt - Math.floor(LISTE_MAX / 2), befunde.length - LISTE_MAX));
  const optionen = befunde.slice(von, von + LISTE_MAX).map((b, i) => ({ wert: String(von + i), name: `${von + i + 1}. ${befundZeile(b)}`, an: von + i === gewaehlt }));
  return { id: "befund", name: befunde.length > LISTE_MAX ? tr`Befunde ${von + 1}–${von + optionen.length} von ${befunde.length}` : tr`Befunde (${befunde.length})`, ort: "seite", abschnitt: tr("Ergebnis"), liste: true, optionen };
}

/** Rechts unter der Liste: der gewählte Befund im Einzelnen und was geprüft wurde. */
export function befundInfo(r: KollisionsBericht, gewaehlt: number): InfoZeile[] {
  const b = r.befunde[gewaehlt];
  const p = (v: Vec3) => `(${v.map((x) => zahl(x)).join("; ")})`;
  const zeilen: InfoZeile[] = [{ name: tr("Gewählt"), wert: `${gewaehlt + 1}. ${befundZeile(b)}` }];
  if (b.art === "kollision") {
    if (b.min && b.max) zeilen.push({ name: tr("Bereich"), wert: `${p(b.min)} … ${p(b.max)}` });
    zeilen.push({ name: tr("Tiefste Stelle"), wert: `${p(b.von)} → ${p(b.nach)}` });
  } else zeilen.push({ name: tr("Punktpaar"), wert: `${p(b.von)} → ${p(b.nach)}` });
  zeilen.push({ name: tr("Geprüft"), wert: `${r.koerper} ${r.koerper === 1 ? tr("Teil") : tr("Teile")}, ${r.paare} ${r.paare === 1 ? tr("nahes Paar") : tr("nahe Paare")}${r.beruehrungen ? tr` · ${r.beruehrungen} Berührung(en) ausgenommen` : ""}${r.exakt ? tr` · ${r.exakt} exakt im Kern` : ""}` });
  return zeilen;
}

async function kameraAufPaar(ids: string[]) {
  try {
    const { aktiveAnsicht2 } = await import("../app/ansicht/bindung2.ts");
    await aktiveAnsicht2()?.kameraSetzen({ einpassen: ids }, true);
  } catch {
    /* ohne Ansicht (Tests) nichts zu fahren */
  }
}

// ── Befehl ───────────────────────────────────────────────────────────────────────────────────────────────

async function kollisionen(k: Kontext): Promise<void> {
  const z0 = k.zustand();
  const gewaehlt = z0.auswahl.objekte.filter((id) => istPruefbar(z0.szene.objekte.get(id)));
  const vorgabe: Umfang = gewaehlt.length >= 2 ? "auswahl" : gewaehlt.length === 1 ? "rest" : "alle";
  const w: Werte = { ...KOLLISION_START, umfang: vorgabe, ...(k.quelle === "nutzer" || k.vorgaben === "zuletzt" ? gemerkt() : {}) };
  k.amEnde(() => {
    hilfslinienFarbig.value = [];
    hilfspunkte.value = [];
    vorschauAuswahl.value = null;
  });

  for (;;) {
    // ── Frage 1: Einstellungen ──
    for (let start = false; !start; ) {
      const a = await k.frage(frage1(w, gewaehlt.length));
      switch (a.art) {
        case "werte": {
          const [m, t] = a.werte;
          if (!(Number.isFinite(m) && m >= 0 && Number.isFinite(t) && t >= 0)) {
            k.ablehnen(tr("Mindestabstand und Toleranz sind Zahlen ab 0 mm"));
            continue;
          }
          w.mindestabstand = m;
          w.toleranz = t;
          start = k.quelle === "nutzer"; // Skripte sagen „fertig“
          continue;
        }
        case "wahl":
          if (a.gruppe === "umfang" && (a.wert === "alle" || a.wert === "auswahl" || a.wert === "rest")) {
            if (a.wert === "auswahl" && gewaehlt.length < 2) k.ablehnen(tr("Für „Auswahl untereinander“ erst mindestens zwei Teile wählen"));
            else if (a.wert === "rest" && gewaehlt.length < 1) k.ablehnen(tr("Für „Auswahl gegen Rest“ erst Teile wählen"));
            else w.umfang = a.wert;
          } else k.ablehnen(tr`„${a.gruppe ?? ""}${a.gruppe ? "=" : ""}${a.wert}“ gibt es hier nicht`);
          continue;
        case "feld":
          if ((SCHALTER as readonly string[]).includes(a.feld) && typeof a.wert === "boolean") w[a.feld as (typeof SCHALTER)[number]] = a.wert;
          else k.ablehnen(tr`Feld „${a.feld}“ gibt es hier nicht`);
          continue;
        case "fertig":
          start = true;
          continue;
        default:
          k.ablehnen(tr("Enter startet die Prüfung"));
      }
    }
    if (k.quelle === "nutzer") {
      try {
        vorgabenMerken(KOLLISION_BEFEHL, { mindestabstand: w.mindestabstand, toleranz: w.toleranz, ...Object.fromEntries(SCHALTER.map((s) => [s, w[s]])) });
      } catch {
        /* Merken ist Bequemlichkeit */
      }
    }

    // ── Rechnen ──
    meldung.value = { text: tr("Kollisionen prüfen …"), art: "info" };
    const r = await kollisionenStarten(k, w, gewaehlt);
    const text = zusammenfassung(r);
    const kollisionenZahl = r.befunde.filter((b) => b.art === "kollision").length;
    k.daten?.({ kollisionen: kollisionenZahl, nah: r.befunde.length - kollisionenZahl, beruehrungen: r.beruehrungen, koerper: r.koerper, paare: r.paare, befunde: r.befunde.slice(0, 50).map((b) => ({ a: b.a, b: b.b, art: b.art, abstand: b.abstand, ...(b.volumen !== undefined && { volumen: b.volumen }) })) });
    meldung.value = { text, art: kollisionenZahl ? "warnung" : "info" };
    if (!r.befunde.length || k.quelle === "fern") return;

    // ── Frage 2: Ergebnis ──
    hilfslinienFarbig.value = befundLinien(r.befunde);
    let nr = 0;
    const zeigen = (fahren: boolean) => {
      const b = r.befunde[nr];
      vorschauAuswahl.value = [b.a, b.b];
      hilfspunkte.value = [b.von, b.nach];
      if (fahren) void kameraAufPaar([b.a, b.b]);
    };
    zeigen(true);
    let neu = false;
    while (!neu) {
      const a: Antwort = await k.frage(frage2(r, nr, text));
      if (a.art === "fertig") return;
      if (a.art === "punkt") {
        const o = a.punkt.objekt;
        const i = o ? r.befunde.findIndex((b) => b.a === o || b.b === o) : -1;
        if (i < 0) k.ablehnen(tr("Dieses Teil hat keinen Befund"));
        else (nr = i), zeigen(true);
        continue;
      }
      if (a.art !== "wahl") {
        k.ablehnen(tr("n / Umschalt+n blättern, Enter beendet"));
        continue;
      }
      if (a.gruppe === "befund") {
        const i = Number(a.wert);
        if (Number.isInteger(i) && i >= 0 && i < r.befunde.length) (nr = i), zeigen(true);
        else k.ablehnen(tr`Befund „${a.wert}“ gibt es nicht`);
        continue;
      }
      switch (a.wert) {
        case "naechstes":
          nr = (nr + 1) % r.befunde.length;
          zeigen(true);
          break;
        case "voriges":
          nr = (nr + r.befunde.length - 1) % r.befunde.length;
          zeigen(true);
          break;
        case "alle":
          void kameraAufPaar([...new Set(r.befunde.flatMap((b) => [b.a, b.b]))]);
          break;
        case "speichern": {
          const pfad = await plattform.speichern("Kollisionen.txt", new TextEncoder().encode(berichtText(r)), null);
          meldung.value = { text: pfad ? tr`Bericht gespeichert: ${pfad}` : tr("Bericht nicht gespeichert"), art: "info" };
          break;
        }
        case "kopieren":
          try {
            await navigator.clipboard.writeText(berichtText(r));
            meldung.value = { text: tr("Bericht in der Zwischenablage"), art: "info" };
          } catch {
            meldung.value = { text: tr("Zwischenablage nicht erreichbar – „Als Text speichern“ geht immer"), art: "warnung" };
          }
          break;
        case "neu":
          neu = true;
          hilfslinienFarbig.value = [];
          hilfspunkte.value = [];
          vorschauAuswahl.value = null;
          break;
        default:
          k.ablehnen(tr`Option „${a.wert}“ gibt es hier nicht`);
      }
    }
  }
}

function frage1(w: Werte, gewaehlt: number): Omit<Anforderung, "beantworten"> {
  const felder: Feld[] = [
    { name: tr("Mindestabstand"), id: "mindestabstand", einheit: "mm", wert: w.mindestabstand, min: 0, max: 1000, startwert: KOLLISION_START.mindestabstand },
    { name: tr("Toleranz"), id: "toleranz", einheit: "mm", wert: w.toleranz, min: 0, max: 100, startwert: KOLLISION_START.toleranz },
    ...SCHALTER.map((s): Feld => ({ name: SCHALTER_NAME[s], id: s, art: "schalter", an: w[s], ort: "seite", abschnitt: tr("Prüfen") })),
  ];
  const opt = (wert: Umfang, name: string, gesperrt: boolean, hinweis: string) => ({ wert, name, an: w.umfang === wert, hinweis, ...(gesperrt && { gesperrt: true }) });
  const gruppen: WahlGruppe[] = [
    {
      id: "umfang",
      name: tr("Umfang"),
      taste: "u",
      optionen: [
        opt("alle", tr("Alles gegen alles"), false, tr("Jedes Teil gegen jedes")),
        opt("auswahl", tr("Auswahl untereinander"), gewaehlt < 2, tr("Nur die gewählten Teile gegeneinander")),
        opt("rest", tr("Auswahl gegen Rest"), gewaehlt < 1, tr("Die gewählten Teile gegen alle übrigen")),
      ],
    },
  ];
  return {
    hinweis: tr("Kollisionen prüfen: Mindestabstand und Berührtoleranz tippen, Umfang wählen (u) – Enter startet"),
    punkt: false,
    felder,
    gruppen,
    fertigErlaubt: true,
    info: [
      { wert: tr("Findet Durchdringungen und Stellen unter dem Mindestabstand; Berührungen bis zur Toleranz sind gewollt – mit einem Mindestabstand über der Toleranz sind auch sie zu nah") },
      { name: tr("Mindestabstand"), wert: w.mindestabstand > 0 ? `${zahl(w.mindestabstand)} mm` : tr("aus (nur Kollisionen)") },
    ],
  };
}

function frage2(r: KollisionsBericht, nr: number, text: string): Omit<Anforderung, "beantworten"> {
  return {
    hinweis: tr`${text} – n/Umschalt+n blättern, Teil anklicken springt hin, Enter beendet`,
    punkt: true,
    felder: [],
    fertigErlaubt: true,
    wahl: [
      { wert: "naechstes", name: tr("Nächstes"), taste: "n" },
      { wert: "voriges", name: tr("Voriges"), taste: "Umschalt+n" },
      { wert: "alle", name: tr("Alle zeigen"), taste: "a" },
      { wert: "speichern", name: tr("Als Text speichern …"), taste: "t" },
      { wert: "kopieren", name: tr("Text kopieren"), taste: "k" },
      { wert: "neu", name: tr("Neu prüfen"), taste: "p" },
    ],
    gruppen: [befundGruppe(r.befunde, nr)],
    info: befundInfo(r, nr),
  };
}

let angemeldet = false;
export function kollisionAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(KOLLISION_BEFEHL, kollisionen);
}
