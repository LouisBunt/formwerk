// Atomares 1-Undo-Nachrechnen globaler Parameter (Voll-CAD Etappe 2a):
// - parameter.setzen     prüft & löst alle Variablen auf, rechnet gebundene Skizzenmaße und Erzeuger-Körper
//                        (inkl. Sätze & Merkmale) neu und übernimmt alles in EINEM Verlaufsschritt;
//                        bei Fehler oder Abbruch werden alle gebauten Handles verworfen (0 Lecks, 0 Teilzustand).
// - parameter.umbenennen benennt eine Variable um und schreibt alle Referenzen (Variablen, Erzeuger, Skizzen) um.
// - parameter.loeschen   entfernt eine Variable (gesperrt bei Abhängigkeit durch andere Variable; Bindungen an
//                        Körpern/Skizzen werden sauber gelöst, Zahlenwerte bleiben erhalten).

import { type Kontext, meldung } from "../befehle/rahmen.ts";
import { befehlAnmelden } from "../befehle/register.ts";
import { erzeugerTeilNeubauen } from "../erzeuger/ablauf.ts";
import { bearbeitbar } from "../erzeuger/registry.ts";
import type { Parameter } from "../erzeuger/typen.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { massWertFehler } from "../skizze/bedingungen.ts";
import { entartet, loesenMitBefund, loeserBereit, type SkizzenModell } from "../skizze/modell.ts";
import { tr } from "../sprache/sprache.ts";
import { handlesVon, mitObjekt, type Szene, type SzObjekt } from "../szene/szene.ts";
import { koerperMassNachrechnen } from "../werkzeuge/koerpermass.ts";
import { werkzeugbauFuer } from "../werkzeuge/werkzeugbau.ts";
import {
  formelAuswerten,
  formelNamen,
  formelUmbenennen,
  type VariableDaten,
  variableNamePruefen,
  variablenAufloesen,
} from "./parameter.ts";

export const PARAMETER_SETZEN = "parameter.setzen";
export const PARAMETER_UMBENENNEN = "parameter.umbenennen";
export const PARAMETER_LOESCHEN = "parameter.loeschen";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

function skizzeNachrechnen(o: Extract<SzObjekt, { art: "skizze" }>, werte: Readonly<Record<string, number>>): { geaendert: boolean; modell: SkizzenModell } {
  let geaendert = false;
  const neueMasse = o.modell.masse.map((m) => {
    if (m.getrieben || !m.formel) return m;
    const erg = formelAuswerten(m.formel, werte);
    if (!erg.ok) throw fehler(tr`Skizze „${o.name}“: ${erg.fehler}`);
    const ung = massWertFehler(m.art, erg.wert);
    if (ung) throw fehler(tr`Skizze „${o.name}“: ${ung}`);
    if (Math.abs(erg.wert - m.wert) <= 1e-9) return m;
    geaendert = true;
    return { ...m, wert: erg.wert };
  });
  if (!geaendert) return { geaendert: false, modell: o.modell };
  const neu: SkizzenModell = { ...o.modell, masse: neueMasse };
  if (!loeserBereit()) return { geaendert: true, modell: neu };
  const e = loesenMitBefund(neu)!;
  if (!e.ok || e.widerspruechlich.length) {
    throw fehler(tr`Skizze „${o.name}“: mit den neuen Parametern nicht lösbar${e.fehler ? ` (${e.fehler})` : ""}`);
  }
  if (entartet(o.modell, e.modell).length) {
    throw fehler(tr`Skizze „${o.name}“: Geometrie würde zusammenfallen`);
  }
  return { geaendert: true, modell: e.modell };
}

async function parameterSetzenAusfuehrung(k: Kontext): Promise<void> {
  const param = k.parameter as { variablen?: unknown; titel?: unknown } | undefined;
  if (!Array.isArray(param?.variablen)) throw fehler(tr("Parameterliste fehlt"));
  const liste: VariableDaten[] = [];
  const gesehen: string[] = [];
  for (const raw of param.variablen) {
    if (!raw || typeof raw !== "object") throw fehler(tr("Ungültiger Parameter-Eintrag"));
    const name = String((raw as { name?: unknown }).name ?? "").trim();
    const ausdruck = String((raw as { ausdruck?: unknown }).ausdruck ?? "").trim();
    const nameFehler = variableNamePruefen(name, gesehen);
    if (nameFehler) throw fehler(nameFehler);
    gesehen.push(name);
    liste.push({ name, ausdruck });
  }
  const stand = variablenAufloesen(liste);
  const ersterFehler = Object.entries(stand.fehler)[0];
  if (ersterFehler) throw fehler(`${ersterFehler[0]}: ${ersterFehler[1]}`);

  const z0 = k.zustand();
  let szeneNeu: Szene = { ...z0.szene, variablen: liste };
  let auswahl = z0.auswahl;
  const hinweise: string[] = [];
  let skizzenGeaendert = 0;
  let teileGeaendert = 0;

  // 1. Gebundene Skizzenmaße nachrechnen
  for (const o of z0.szene.objekte.values()) {
    if (o.art !== "skizze") continue;
    if (!o.modell.masse.some((m) => !m.getrieben && m.formel)) continue;
    if (o.gesperrt) {
      hinweise.push(tr`Skizze „${o.name}“ ist gesperrt – bleibt unverändert`);
      continue;
    }
    const r = skizzeNachrechnen(o, stand.werte);
    if (r.geaendert) {
      szeneNeu = mitObjekt(szeneNeu, { ...o, modell: r.modell });
      skizzenGeaendert++;
    }
  }

  // 2. Gebundene Erzeuger-Körper nachrechnen (Sätze nur einmal)
  const wb = werkzeugbauFuer(k);
  const gebaut: { verwerfen: () => void; uebernehmenHandles: (inSzene: ReadonlySet<Handle>) => void }[] = [];
  const erledigteSaetze = new Set<string>();

  try {
    for (const o of z0.szene.objekte.values()) {
      if (o.art !== "koerper" || !o.erzeuger?.formeln || Object.keys(o.erzeuger.formeln).length === 0) continue;
      const satzSchluessel = o.erzeuger.satz?.id ?? o.id;
      if (erledigteSaetze.has(satzSchluessel)) continue;

      const aktuell = szeneNeu.objekte.get(o.id);
      if (aktuell?.art !== "koerper" || !aktuell.erzeuger?.formeln) continue;
      const pruef = bearbeitbar(aktuell);
      if (!pruef.ok) {
        hinweise.push(tr`„${aktuell.name}“: ${pruef.grund} – bleibt unverändert`);
        continue;
      }
      erledigteSaetze.add(satzSchluessel);

      const neuP: Parameter = { ...pruef.p };
      let hatAenderung = false;
      for (const [feld, formel] of Object.entries(aktuell.erzeuger.formeln)) {
        if (!Object.hasOwn(neuP, feld)) continue;
        const erg = formelAuswerten(formel, stand.werte);
        if (!erg.ok) throw fehler(tr`„${aktuell.name}“ (${feld}): ${erg.fehler}`);
        const alt = neuP[feld];
        if (typeof alt !== "number" || Math.abs(erg.wert - alt) > 1e-9) {
          neuP[feld] = erg.wert;
          hatAenderung = true;
        }
      }
      if (!hatAenderung) continue;

      const res = await erzeugerTeilNeubauen(k, wb, { szene: szeneNeu, auswahl }, aktuell, neuP, aktuell.erzeuger.formeln);
      gebaut.push({ verwerfen: res.verwerfen, uebernehmenHandles: res.uebernehmenHandles });
      szeneNeu = res.uebernahme.zustand.szene;
      auswahl = res.uebernahme.zustand.auswahl;
      hinweise.push(...res.uebernahme.hinweise);
      teileGeaendert += res.uebernahme.geaendert.length;
    }

    // 3. Gebundene 3D-Körpermaße (Smart Dimensions) nachrechnen
    for (const o of z0.szene.objekte.values()) {
      if (o.art !== "mass" || !o.formel) continue;
      const erg = formelAuswerten(o.formel, stand.werte);
      if (!erg.ok) throw fehler(tr`Körpermaß „${o.name}“: ${erg.fehler}`);
      const r = await koerperMassNachrechnen(k.kern, szeneNeu, o.id, erg.wert, k.signal);
      if (r.belegt.length) {
        for (const h of r.belegt) k.belegen(h);
        gebaut.push({
          verwerfen: () => {
            for (const h of r.belegt) k.freigeben(h);
          },
          uebernehmenHandles: (inSzene) => {
            for (const h of r.belegt) if (!inSzene.has(h)) k.freigeben(h);
          },
        });
      }
      hinweise.push(...r.hinweise);
      if (r.geaendert) {
        szeneNeu = r.szene;
        teileGeaendert++;
      }
    }

    const titel = typeof param.titel === "string" && param.titel.trim() ? param.titel.trim() : tr("Parameter geändert");
    k.uebernehmen(titel, { szene: szeneNeu, auswahl });
    const inSzene = new Set<Handle>(handlesVon(szeneNeu));
    for (const b of gebaut) b.uebernehmenHandles(inSzene);
  } catch (e) {
    for (const b of gebaut) b.verwerfen();
    throw e;
  }

  if (hinweise.length) meldung.value = { text: hinweise.join(" · "), art: "info" };
  else if (teileGeaendert > 0 || skizzenGeaendert > 0) {
    const teile: string[] = [];
    if (teileGeaendert > 0) teile.push(teileGeaendert === 1 ? tr("1 Teil") : tr`${teileGeaendert} Teile`);
    if (skizzenGeaendert > 0) teile.push(skizzenGeaendert === 1 ? tr("1 Skizze") : tr`${skizzenGeaendert} Skizzen`);
    meldung.value = { text: tr`${teile.join(" und ")} nachgerechnet`, art: "info" };
  }
}

async function parameterUmbenennenAusfuehrung(k: Kontext): Promise<void> {
  const param = k.parameter as { alt?: unknown; neu?: unknown } | undefined;
  const alt = typeof param?.alt === "string" ? param.alt.trim() : "";
  const neu = typeof param?.neu === "string" ? param.neu.trim() : "";
  if (!alt || !neu) throw fehler(tr("Alter und neuer Parametername erforderlich"));
  const z0 = k.zustand();
  if (!z0.szene.variablen.some((v) => v.name === alt)) throw fehler(tr`Parameter „${alt}“ gibt es nicht`);
  if (alt === neu) return;
  const nameFehler = variableNamePruefen(neu, z0.szene.variablen.map((v) => v.name), alt);
  if (nameFehler) throw fehler(nameFehler);

  const neueVariablen = z0.szene.variablen.map((v) => ({
    name: v.name === alt ? neu : v.name,
    ausdruck: formelUmbenennen(v.ausdruck, alt, neu),
  }));
  let szeneNeu: Szene = { ...z0.szene, variablen: neueVariablen };

  for (const o of z0.szene.objekte.values()) {
    if ("erzeuger" in o && o.erzeuger?.formeln) {
      let geaendert = false;
      const neuFormeln: Record<string, string> = {};
      for (const [feld, f] of Object.entries(o.erzeuger.formeln)) {
        const um = formelUmbenennen(f, alt, neu);
        if (um !== f) geaendert = true;
        neuFormeln[feld] = um;
      }
      if (geaendert) szeneNeu = mitObjekt(szeneNeu, { ...o, erzeuger: { ...o.erzeuger, formeln: neuFormeln } });
    }
    if (o.art === "skizze" && o.modell.masse.some((m) => m.formel)) {
      let geaendert = false;
      const neuMasse = o.modell.masse.map((m) => {
        if (!m.formel) return m;
        const um = formelUmbenennen(m.formel, alt, neu);
        if (um === m.formel) return m;
        geaendert = true;
        return { ...m, formel: um };
      });
      if (geaendert) szeneNeu = mitObjekt(szeneNeu, { ...o, modell: { ...o.modell, masse: neuMasse } });
    }
    if (o.art === "mass" && o.formel) {
      const um = formelUmbenennen(o.formel, alt, neu);
      if (um !== o.formel) szeneNeu = mitObjekt(szeneNeu, { ...o, formel: um });
    }
  }
  k.uebernehmen(tr`Parameter „${alt}“ → „${neu}“`, { szene: szeneNeu, auswahl: z0.auswahl });
}

async function parameterLoeschenAusfuehrung(k: Kontext): Promise<void> {
  const param = k.parameter as { name?: unknown } | undefined;
  const name = typeof param?.name === "string" ? param.name.trim() : "";
  if (!name) throw fehler(tr("Parametername fehlt"));
  const z0 = k.zustand();
  if (!z0.szene.variablen.some((v) => v.name === name)) throw fehler(tr`Parameter „${name}“ gibt es nicht`);
  const abhaengig = z0.szene.variablen.find((v) => v.name !== name && formelNamen(v.ausdruck).includes(name));
  if (abhaengig) throw fehler(tr`Parameter „${name}“ wird noch von „${abhaengig.name}“ verwendet`);

  let szeneNeu: Szene = { ...z0.szene, variablen: z0.szene.variablen.filter((v) => v.name !== name) };
  let geloest = 0;

  for (const o of z0.szene.objekte.values()) {
    if ("erzeuger" in o && o.erzeuger?.formeln) {
      const rest: Record<string, string> = {};
      let weg = false;
      for (const [feld, f] of Object.entries(o.erzeuger.formeln)) {
        if (formelNamen(f).includes(name)) {
          weg = true;
          geloest++;
        } else rest[feld] = f;
      }
      if (weg) {
        const { formeln: _alt, ...erzRest } = o.erzeuger;
        void _alt;
        szeneNeu = mitObjekt(szeneNeu, { ...o, erzeuger: Object.keys(rest).length ? { ...erzRest, formeln: rest } : erzRest });
      }
    }
    if (o.art === "skizze" && o.modell.masse.some((m) => m.formel && formelNamen(m.formel).includes(name))) {
      const neuMasse = o.modell.masse.map((m) => {
        if (!m.formel || !formelNamen(m.formel).includes(name)) return m;
        geloest++;
        const { formel: _weg, ...rest } = m;
        void _weg;
        return rest;
      });
      szeneNeu = mitObjekt(szeneNeu, { ...o, modell: { ...o.modell, masse: neuMasse } });
    }
    if (o.art === "mass" && o.formel && formelNamen(o.formel).includes(name)) {
      geloest++;
      const { formel: _weg, ...rest } = o;
      void _weg;
      szeneNeu = mitObjekt(szeneNeu, rest);
    }
  }
  k.uebernehmen(tr`Parameter „${name}“ gelöscht`, { szene: szeneNeu, auswahl: z0.auswahl });
  if (geloest > 0) meldung.value = { text: tr`Parameter „${name}“ gelöscht – ${geloest === 1 ? tr("1 Formelbindung") : tr`${geloest} Formelbindungen`} auf festen Wert gelöst`, art: "info" };
}

export function parameterBefehleAnmelden(): void {
  const basis = { typ: "werkzeug" as const, kategorie: "bearbeiten" as const, gruppe: "bearbeiten" as const, suchbegriffe: [] as string[], symbol: "fx", intern: true as const };
  befehlAnmelden({ ...basis, id: PARAMETER_SETZEN, name: tr("Parameter setzen"), beschreibung: tr("Projekt-Parameter setzen und verknüpfte Objekte nachrechnen"), ausfuehren: parameterSetzenAusfuehrung });
  befehlAnmelden({ ...basis, id: PARAMETER_UMBENENNEN, name: tr("Parameter umbenennen"), beschreibung: tr("Projekt-Parameter samt Referenzen umbenennen"), ausfuehren: parameterUmbenennenAusfuehrung });
  befehlAnmelden({ ...basis, id: PARAMETER_LOESCHEN, name: tr("Parameter löschen"), beschreibung: tr("Projekt-Parameter entfernen"), ausfuehren: parameterLoeschenAusfuehrung });
}
