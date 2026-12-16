// Fern-Methoden für Voll-CAD (1.4): Globale Parameter & Baugruppen-Übersicht/Stückliste.
// DOM-frei: läuft in der Oberfläche und in Node-Tests gegen den WASM-Kern.

import { meldung, starten } from "../befehle/rahmen.ts";
import { befehl } from "../befehle/register.ts";
import { k, mitHerkunft, stand, zustand } from "../app/zustand.ts";
import { PARAMETER_LOESCHEN, PARAMETER_SETZEN, parameterBefehleAnmelden } from "../parameter/nachrechnen.ts";
import { formelNamen, type VariableDaten, variablenAufloesen } from "../parameter/parameter.ts";
import { type Szene, unterschied } from "../szene/szene.ts";
import { stuecklisteBerechnen } from "../werkzeuge/stueckliste.ts";
import { fernHerkunft } from "./marken.ts";
import { befehlFrei, kernNoetig, standPruefen } from "./methoden-szene.ts";
import { FernFehler, methodeAnmelden } from "./verteiler.ts";

function bezuegeZaehlen(szene: Szene): Map<string, number> {
  const n = new Map<string, number>();
  const dazu = (formel: string | undefined) => {
    if (!formel) return;
    for (const name of new Set(formelNamen(formel))) n.set(name, (n.get(name) ?? 0) + 1);
  };
  for (const v of szene.variablen) dazu(v.ausdruck);
  for (const o of szene.objekte.values()) {
    if ("erzeuger" in o && o.erzeuger?.formeln) {
      for (const f of Object.values(o.erzeuger.formeln)) dazu(f);
    }
    if (o.art === "skizze") {
      for (const m of o.modell.masse) dazu(m.formel);
    }
    if (o.art === "mass") dazu(o.formel);
  }
  return n;
}

export function variablenBild(szene: Szene) {
  const auf = variablenAufloesen(szene.variablen);
  const bez = bezuegeZaehlen(szene);
  return szene.variablen.map((v) => ({
    name: v.name,
    ausdruck: v.ausdruck,
    ...(auf.werte[v.name] !== undefined && { wert: auf.werte[v.name] }),
    ...(auf.fehler[v.name] !== undefined && { fehler: auf.fehler[v.name] }),
    bezuege: bez.get(v.name) ?? 0,
  }));
}

export function vollcadMethodenAnmelden(): void {
  if (!befehl(PARAMETER_SETZEN)) parameterBefehleAnmelden();

  methodeAnmelden("parameter.lesen", async () => {
    const szene = zustand.peek().szene;
    return { variablen: variablenBild(szene), stand: stand.peek() };
  });

  methodeAnmelden("parameter.setzen", async (p, kx) => {
    standPruefen(p.erwarteterStand);
    befehlFrei("Parameter setzen");
    await kernNoetig(kx);

    const vorher = zustand.peek().szene;
    const eintraege = new Map<string, string>(vorher.variablen.map((v) => [v.name, v.ausdruck]));
    const aenderungen: [string, string][] = [];
    if (p.werte) {
      for (const [name, ausdruck] of Object.entries(p.werte)) aenderungen.push([name.trim(), String(ausdruck).trim()]);
    }
    if (p.name !== undefined && p.ausdruck !== undefined) {
      aenderungen.push([p.name.trim(), String(p.ausdruck).trim()]);
    }
    for (const [name, ausdruck] of aenderungen) eintraege.set(name, ausdruck);
    const neueListe: VariableDaten[] = [...eintraege.entries()].map(([name, ausdruck]) => ({ name, ausdruck }));
    const titel = aenderungen.length === 1 ? `Parameter „${aenderungen[0]![0]}“ = ${aenderungen[0]![1]}` : `${aenderungen.length} Parameter geändert`;

    const mVorher = meldung.peek();
    const lauf = await mitHerkunft(fernHerkunft(kx), () => starten(PARAMETER_SETZEN, { quelle: "fern", parameter: { variablen: neueListe, titel } }));
    if (lauf.status === "fehler") {
      throw new FernFehler(lauf.code === "ungueltige_eingabe" ? "params" : "befehl_fehler", lauf.meldung ?? "Parameter setzen fehlgeschlagen", { text: lauf.meldung });
    }
    if (lauf.status !== "fertig") {
      throw new FernFehler("abgebrochen", lauf.meldung ?? "Parameter setzen abgebrochen");
    }
    const nachher = zustand.peek().szene;
    const diff = unterschied(vorher, nachher);
    const mNachher = meldung.peek();
    const warnungen = mNachher && mNachher !== mVorher && mNachher.art === "warnung" ? [mNachher.text] : undefined;
    return {
      ok: true as const,
      stand: stand.peek(),
      variablen: variablenBild(nachher),
      geaendert: diff.geaendert,
      ...(warnungen && { warnungen }),
    };
  });

  methodeAnmelden("parameter.entfernen", async (p, kx) => {
    standPruefen(p.erwarteterStand);
    befehlFrei("Parameter entfernen");
    const name = p.name.trim();
    const vorher = zustand.peek().szene;
    if (!vorher.variablen.some((v) => v.name === name)) {
      throw new FernFehler("nicht_gefunden", `Parameter „${name}“ gibt es nicht`, { was: "parameter", id: name });
    }
    const lauf = await mitHerkunft(fernHerkunft(kx), () => starten(PARAMETER_LOESCHEN, { quelle: "fern", parameter: { name } }));
    if (lauf.status === "fehler") {
      throw new FernFehler("verboten", lauf.meldung ?? "Parameter entfernen fehlgeschlagen", { text: lauf.meldung });
    }
    if (lauf.status !== "fertig") {
      throw new FernFehler("abgebrochen", lauf.meldung ?? "Parameter entfernen abgebrochen");
    }
    return {
      ok: true as const,
      stand: stand.peek(),
      entfernt: name,
      variablen: variablenBild(zustand.peek().szene),
    };
  });

  methodeAnmelden("baugruppe.lesen", async (p, kx) => {
    const z = zustand.peek();
    const szene = z.szene;
    const instanzZaehler = new Map<string, number>();
    for (const o of szene.objekte.values()) {
      if (o.art === "instanz") instanzZaehler.set(o.komponente, (instanzZaehler.get(o.komponente) ?? 0) + 1);
    }
    const komponenten = szene.komponenten.map((komp) => ({
      id: komp.id,
      name: komp.name,
      objekte: [...komp.objekte],
      instanzen: instanzZaehler.get(komp.id) ?? 0,
    }));
    const gelenke = (szene.gelenke ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      art: g.art,
      a: g.a,
      b: g.b,
      wert: g.wert,
      ...(g.versatz !== undefined && { versatz: g.versatz }),
      ...(g.min !== undefined && { min: g.min }),
      ...(g.max !== undefined && { max: g.max }),
      ...(g.kopplung && { kopplung: g.kopplung }),
    }));
    let stueckliste: Awaited<ReturnType<typeof stuecklisteBerechnen>> | undefined;
    if (p.mitStueckliste !== false) {
      const ziele =
        p.umfang === "auswahl"
          ? z.auswahl.objekte
          : p.umfang === "alle"
            ? [...szene.objekte.keys()]
            : undefined;
      const brauchtKern = [...szene.objekte.values()].some((o) => o.art === "koerper" || o.art === "instanz");
      if (brauchtKern) await kernNoetig(kx);
      stueckliste = await stuecklisteBerechnen(k(), szene, ziele, kx.signal);
    }
    return {
      stand: stand.peek(),
      komponenten,
      gelenke,
      ...(szene.explosion && { explosion: { art: szene.explosion.art, faktor: szene.explosion.faktor, teile: szene.explosion.eintraege.length } }),
      ...(stueckliste && { stueckliste }),
    };
  });
}
