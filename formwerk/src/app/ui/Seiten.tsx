// Linke Spalte (Klassisch): alle Werkzeuge nach Kategorien (app/ui/leisten.ts) + Outliner; die Werkstatt hat den
// Szenenbaum und das Menüband. Rechte Spalte: Eigenschaften der Auswahl und –
// solange ein Befehl Felder oder Gruppen mit ort:"seite" hat (Bohrung: Ende, Seite, Mutter, Tropfen …; Erzeuger:
// Maße, Regler, Schalter nach Abschnitten) – der Reiter „Befehl“ mit dem Regler-Panel (ReglerPanel.tsx).
// Bearbeiten (erzeuger/bearbeiten.ts): Eigenschaften „Erzeuger · Gehäuse · … · Parameter ändern“ (gesperrt mit
// Grund), Merkmale (verwaist: neu platzieren oder löschen); Outliner-Doppelklick öffnet den Erzeuger, Marken zeigen
// parametrisch/verwaist.
// Konstruktionsebenen – Bezug, Versatz bzw. Winkel, Zustand (folgt/verwaist/fixiert), „Neu anhängen“ und
// „Fixieren“; Doppelklick (Outliner wie Ansicht) öffnet ihren Befehl im Bearbeiten-Modus.

import { objektSymbol } from "./symbole.ts";
import { skizzeAktiv, skizzeBetreten, skizzenStand, skizzeVerlassen } from "../../skizze/modus.ts";
import { skizzenStatus, statusText } from "../../skizze/modell.ts";
import { signal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import { aktiv, type Anforderung, starten } from "../../befehle/rahmen.ts";
import { BEDINGUNG_SYMBOLE, bedingungText, MASS_NAMEN, zahlText } from "../../skizze/bedingungen.ts";
import { alleBefehle } from "../../befehle/register.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { inGefuehrt } from "../../befehle/fassung.ts";
import { kategorienInhalt } from "./leisten.ts";
import type { Info } from "../../kern2/protokoll.ts";
import { mitObjekt, type SzObjekt, type Zustand } from "../../szene/szene.ts";
import type { Vec3 } from "../../kern2/protokoll.ts";
import { weltHuelle } from "../../werkzeuge/masse.ts";
import { masseInGramm, masseText, netzVolumenUndSchwerpunkt, WERKSTOFFE, werkstoffVon } from "../../daten/werkstoffe.ts";
import { explosionAnwenden } from "../../baugruppe/explosion.ts";
import { gelenkeNachfuehren, objektGelenke } from "../../baugruppe/gelenke.ts";
import { infoVon } from "../infos.ts";
import { netzHuelle, useWeltGroesse } from "../ansicht/bindung2.ts";
import { netzBerichtVon, type NetzObjekt } from "../../netz/objekte.ts";
import { netzDienst } from "../../netz/dienst.ts";
import type { NetzPruefung } from "../../netz/typen.ts";
import { regionen } from "../regionen.ts";
import { einstellungenZeigen, nutzerStarten } from "../tastatur.ts";
import { paketWaehlen, pluginUmschalten, regalListe } from "../../plugins/regal.ts";
import { k, kernBereit, uebernehmen, zustand } from "../zustand.ts";
import { ebenenAnzeige } from "../ebenen.ts";
import { ebeneFixieren, ebeneStarten } from "../../werkzeuge/ebenen.ts";
import type { EbenenObjekt } from "../../szene/ebenen.ts";
import {
  type ErzeugerZeile,
  erzeugerWerte,
  erzeugerZeile,
  merkmalLoeschen,
  merkmalNeuPlatzieren,
  type MerkmalZeile,
  merkmalZeilen,
  outlinerDoppelklick,
  outlinerMarke,
  parameterAendern,
} from "../../erzeuger/bearbeiten.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { hatPanel, letzteFrage, ReglerPanel, sucheTaste } from "./ReglerPanel.tsx";
import { rezeptTeilInsRegal } from "../../rezepte/aktionen.ts";
import { istGesperrt, SPERRBAR } from "../../szene/sperre.ts";
import { sperreUmschalten } from "../../werkzeuge/sperre.ts";
import { objektKontext } from "./Kontextmenue.tsx";
import { gebiet, tr } from "../../sprache/sprache.ts";

export function Werkzeuge() {
  const laufend = aktiv.value?.id;
  const links = kategorienInhalt(alleBefehle(), undefined, anordnungAktiv.value);
  return (
    <section class="werkzeuge2" data-testid="werkzeuge" data-variante="klassisch">
      {links.map(({ kategorie, name, befehle: bs }) => {
        return (
          <div key={kategorie} class="w-gruppe" data-testid={`kategorie-${kategorie}`}>
            <div class="w-titel">{name.toUpperCase()}</div>
            <div class="w-knoepfe">
              {bs.map((b) => (
                <button
                  key={b.id}
                  data-befehl={b.id}
                  class={`w-knopf${laufend === b.id ? " an" : ""}${b.ausfuehren ? "" : " bald"}`}
                  title={`${b.name}${tasteFuer(b.id) ? ` (${tasteFuer(b.id)})` : ""} – ${b.beschreibung}${b.ausfuehren ? "" : tr(" · kommt bald")}`}
                  aria-label={b.name}
                  onClick={() => void nutzerStarten(b.id)}
                >
                  <span class="w-symbol">{b.symbol}</span>
                  <span class="w-name">{b.leistenName ?? b.name}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export { ICON } from "./symbole.ts";

// Auswahl und Sichtbarkeit aus den Listen (Outliner, Szenenbaum). Ferngesteuert ändern Klicks weder Auswahl noch
// Sichtbarkeit: der Fern-Befehl liest sie, und ein Verlaufsschritt mittendrin verschränkte sich mit seinem (wie
// bindung2.ts in der Ansicht)
export function objektWaehlen(z: Zustand, id: string, e: MouseEvent, fern: boolean) {
  if (fern) return;
  const alt = z.auswahl.objekte;
  const objekteNeu = e.shiftKey ? (alt.includes(id) ? alt.filter((x) => x !== id) : [...alt, id]) : [id];
  if (z.auswahl.teile.length === 0 && objekteNeu.length === alt.length && objekteNeu.every((x, i) => x === alt[i])) return; // gleiche Auswahl: kein leerer Schritt (sonst braucht Strg+Z zwei Drücke)
  uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte: objekteNeu, teile: [] } }, true);
}
function sichtbarUmschalten(z: Zustand, o: SzObjekt, fern: boolean) {
  if (fern) return;
  uebernehmen(o.sichtbar ? tr`${o.name} ausblenden` : tr`${o.name} einblenden`, { ...z, szene: mitObjekt(z.szene, { ...o, sichtbar: !o.sichtbar } as SzObjekt) });
}
// Einstieg (d): Erzeuger bzw. Ebene öffnen; Skizze: Skizzenmodus
const objektDoppelklick = (o: SzObjekt, e: MouseEvent, fern: boolean) => (e.preventDefault(), fern || void (o.art === "ebene" ? o.bezug && ebeneStarten(o) : o.art === "skizze" ? skizzeBetreten(o.id) : outlinerDoppelklick(o.id)));

// Schloss (Objekt-Sperre, szene/sperre.ts): gesperrt immer zu sehen, sonst erst beim Überfahren der Zeile bzw. mit Fokus
export function SchlossSymbol({ zu }: { zu: boolean }) {
  return (
    <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" focusable="false">
      <rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
      <path d={zu ? "M4 5.5V4a2 2 0 0 1 4 0v1.5" : "M4 5.5V4a2 2 0 0 1 3.9-.6"} fill="none" stroke="currentColor" stroke-width="1.3" />
    </svg>
  );
}
function Schloss({ o, fern }: { o: SzObjekt; fern: boolean }) {
  if (!SPERRBAR.has(o.art)) return null;
  const zu = istGesperrt(o);
  return (
    <button
      class={`o-schloss${zu ? " zu" : ""}`}
      title={fern ? FERN_GESPERRT : zu ? tr("Gesperrt – Klick entsperrt") : tr("Sperren (gegen Löschen und Bewegen)")}
      aria-label={zu ? tr`${o.name} entsperren` : tr`${o.name} sperren`}
      aria-pressed={zu}
      disabled={fern}
      onClick={(e) => (e.stopPropagation(), void sperreUmschalten([o.id], !zu))}
      onDblClick={(e) => e.stopPropagation()}
      data-testid={`schloss-${o.id}`}
    >
      <SchlossSymbol zu={zu} />
    </button>
  );
}
const kontext = (o: SzObjekt, e: MouseEvent, fern: boolean) => {
  e.preventDefault();
  if (!fern) objektKontext(o.id, e.clientX, e.clientY);
};

// Wort der Werkstatt für die gezeichneten Flächen (Zahl in der Titelzeile) – steht hier, damit der Wächter für
// „Geführt“ nur den eigenen Text liest
export const REGIONEN_WORT = tr("Regionen");
export function Outliner() {
  const z = zustand.value;
  const objekte = [...z.szene.objekte.values()];
  const fern = aktiv.value?.quelle === "fern";
  return (
    <section class="outliner" data-testid="outliner">
      <div class="w-titel">
        {tr("SZENE")} <span class="zahl">{objekte.length}</span>
        {regionen.value.length > 0 && <span class="zahl">· {regionen.value.length} {REGIONEN_WORT}</span>}
      </div>
      {objekte.length === 0 && <div class="leer-hinweis">{tr`Noch leer – ${sucheTaste()} drücken und „Rechteck“ oder „Quader“ wählen.`}</div>}
      <ul>
        {objekte.map((o) => {
          const marke = outlinerMarke(z.szene, o);
          return (
            <li
              key={o.id}
              class={`o-zeile${z.auswahl.objekte.includes(o.id) ? " gewaehlt" : ""}${o.sichtbar ? "" : " aus"}`}
              data-testid={`outliner-${o.id}`}
              onClick={(e) => objektWaehlen(z, o.id, e, fern)}
              onDblClick={(e) => objektDoppelklick(o, e, fern)}
              onContextMenu={(e) => kontext(o, e, fern)}
            >
              <span class="o-icon" title={objektSymbol(o).titel} data-testid={`symbol-${o.id}`}>{objektSymbol(o).zeichen}</span>
              <span class="o-name">{o.name}</span>
              {o.art === "koerper" && o.farbe && <span style={{ color: o.farbe }} title={tr`Farbe ${o.farbe}`} data-testid={`farbe-${o.id}`}>■</span>}
              {marke && (
                <span class={`o-marke${marke.warn ? " warn" : ""}${marke.gesperrt ? " gesperrt" : ""}`} title={marke.titel} data-testid={`marke-${o.id}`}>
                  {marke.zeichen}
                </span>
              )}
              <Schloss o={o} fern={fern} />
              <button
                class="o-auge"
                title={o.sichtbar ? tr("Ausblenden") : tr("Einblenden")}
                disabled={fern}
                onClick={(e) => (e.stopPropagation(), sichtbarUmschalten(z, o, fern))}
                onDblClick={(e) => e.stopPropagation()} // zweimal ein-/ausblenden ist kein Doppelklick auf die Zeile
                data-testid={`auge-${o.id}`}
              >
                {o.sichtbar ? "◉" : "○"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Das Wort der Werkstatt für das Teil, das die Maße eines Körpers führt – „Geführt“ sagt „Maße“ (der Wächter liest diese Konstante nicht)
const ERZEUGER_WORT = tr("Erzeuger");

// Szenenbaum der Werkstatt: je Objekt eine Zeile (▾ · Symbol · Name · Marke · Auge); das gewählte
// Objekt ist aufgeklappt (Klick auf ▾/▸ stellt um, gilt für die Sitzung) und zeigt seine Kinder: den Erzeuger („◈ Gehäuse
// · Erzeuger“) und die Merkmale (Symbol · Name · ×Orte). Klick wählt das Objekt, Doppelklick wie im Outliner.
const aufgeklappt = signal<ReadonlyMap<string, boolean>>(new Map());
export function Szenenbaum({ titel = tr("SZENE") }: { titel?: string } = {}) {
  const gefuehrt = anordnungAktiv.value === "gefuehrt";
  const z = zustand.value;
  const objekte = [...z.szene.objekte.values()];
  const fern = aktiv.value?.quelle === "fern";
  return (
    <section class="szenenbaum outliner" data-testid="outliner">
      <div class="sb-titel">
        {titel} <span class="zahl">{objekte.length}</span>
        {regionen.value.length > 0 && <span class="zahl">· {regionen.value.length} {gefuehrt ? tr("gezeichnete Flächen") : REGIONEN_WORT}</span>}
      </div>
      {objekte.length === 0 && <div class="leer-hinweis">{tr`Noch leer – ${sucheTaste()} drücken und „Rechteck“ oder „Quader“ wählen.`}</div>}
      <ul>
        {objekte.map((o) => {
          const marke = outlinerMarke(z.szene, o);
          const gewaehlt = z.auswahl.objekte.includes(o.id);
          const ez = o.art === "koerper" ? erzeugerZeile(z.szene, o) : null;
          const mz = merkmalZeilen(o);
          const kinder = !!ez || mz.length > 0;
          const offen = kinder && (aufgeklappt.value.get(o.id) ?? gewaehlt);
          return (
            <li key={o.id} class="sb-objekt" data-testid={`szenenbaum-${o.id}`}>
              <div
                class={`o-zeile sb-zeile${gewaehlt ? " gewaehlt" : ""}${o.sichtbar ? "" : " aus"}`}
                data-testid={`outliner-${o.id}`}
                onClick={(e) => objektWaehlen(z, o.id, e, fern)}
                onDblClick={(e) => objektDoppelklick(o, e, fern)}
                onContextMenu={(e) => kontext(o, e, fern)}
              >
                <button
                  class="sb-pfeil"
                  aria-label={offen ? tr("Zuklappen") : tr("Aufklappen")}
                  aria-expanded={kinder ? offen : undefined}
                  disabled={!kinder}
                  data-testid={`sb-pfeil-${o.id}`}
                  onClick={(e) => (e.stopPropagation(), (aufgeklappt.value = new Map(aufgeklappt.value).set(o.id, !offen)))}
                  onDblClick={(e) => e.stopPropagation()}
                >
                  {kinder ? (offen ? "▾" : "▸") : ""}
                </button>
                <span class="o-icon sb-symbol" title={objektSymbol(o).titel} data-testid={`symbol-${o.id}`}>{o.art === "koerper" ? "▣" : objektSymbol(o).zeichen}</span>
                <span class="o-name">{o.name}</span>
                {o.art === "koerper" && o.farbe && <span style={{ color: o.farbe }} title={tr`Farbe ${o.farbe}`} data-testid={`farbe-${o.id}`}>■</span>}
                {marke && (
                  <span class={`o-marke${marke.warn ? " warn" : ""}${marke.gesperrt ? " gesperrt" : ""}`} title={marke.titel} data-testid={`marke-${o.id}`}>
                    {marke.zeichen}
                  </span>
                )}
                <Schloss o={o} fern={fern} />
                <button
                  class="o-auge"
                  title={o.sichtbar ? tr("Ausblenden") : tr("Einblenden")}
                  disabled={fern}
                  onClick={(e) => (e.stopPropagation(), sichtbarUmschalten(z, o, fern))}
                  onDblClick={(e) => e.stopPropagation()}
                  data-testid={`auge-${o.id}`}
                >
                  {o.sichtbar ? "◉" : "○"}
                </button>
              </div>
              {offen && (
                <ul class="sb-kinder">
                  {ez && (
                    <li class="sb-kind" data-testid={`sb-erzeuger-${o.id}`} title={ez.grund ?? `${gefuehrt ? tr("Maße des Teils ändern") : ERZEUGER_WORT}: ${ez.kurz || ez.name}`} onClick={() => fern || void objektWaehlen(z, o.id, new MouseEvent("click"), fern)} onDblClick={(e) => objektDoppelklick(o, e, fern)}>
                      <span class="sb-kind-symbol">◈</span>
                      <span class="sb-kind-name">{ez.name}</span>
                      <span class="sb-kind-wert leise">{gefuehrt ? tr("Maße") : ERZEUGER_WORT}</span>
                    </li>
                  )}
                  {mz.map((m) => (
                    <li key={m.id} class={`sb-kind${m.verwaist ? " verwaist" : ""}`} data-testid={`sb-merkmal-${m.id}`} title={`${m.name} – ${m.text}`}>
                      <span class="sb-kind-symbol">⌀</span>
                      <span class="sb-kind-name">{m.name}{m.orte > 1 ? ` ×${m.orte}` : ""}</span>
                      {m.verwaist && <span class="sb-warn" title={m.text} />}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export const zahl = (v: number, s = 2) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });

const FERN_GESPERRT = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");

// „Im Export“ (Feld druckbar): aus = nur noch ausdrücklich gewählt im Export und nicht im Slicer-Netz des Projekts
function imExportUmschalten(o: Extract<SzObjekt, { art: "koerper" | "netz" }>) {
  const z = zustand.peek();
  const an = o.druckbar === false;
  uebernehmen(tr`${o.name}: Im Export ${an ? tr("an") : tr("aus")}`, { ...z, szene: mitObjekt(z.szene, { ...o, druckbar: an } as SzObjekt) });
}
function werkstoffWechseln(o: Extract<SzObjekt, { art: "koerper" | "netz" }>, id: string) {
  const z = zustand.peek();
  const w = werkstoffVon(id);
  const { werkstoff: _weg, ...rest } = o;
  void _weg;
  const neu = (w ? { ...rest, werkstoff: { id: w.id, name: w.name, dichte: w.dichte } } : rest) as SzObjekt;
  uebernehmen(w ? tr`Werkstoff ${w.name}` : tr("Werkstoff entfernt"), { ...z, szene: mitObjekt(z.szene, neu) });
}

function NetzEigenschaften({ o, fern }: { o: NetzObjekt; fern: boolean }) {
  const bericht = netzBerichtVon(o.id, zustand.value.szene);
  const [pruefung, setPruefung] = useState<{ netz: NetzObjekt["netz"]; wert: NetzPruefung } | null>(null);
  const [fehler, setFehler] = useState<NetzObjekt["netz"] | null>(null);
  // Geladene Projekte sowie Boolean-/Schnitt-Ergebnisse haben noch keinen Import-Bericht.
  useEffect(() => {
    if (bericht) return;
    let aktuell = true;
    netzDienst().anfrage("pruefen", { netz: o.netz }).then(
      (wert) => aktuell && setPruefung({ netz: o.netz, wert }),
      () => aktuell && setFehler(o.netz),
    );
    return () => void (aktuell = false);
  }, [o.netz, bericht]);
  const b = bericht ?? (pruefung?.netz === o.netz ? pruefung.wert : null);
  const h = useMemo(() => netzHuelle(o.netz.positionen, o.platzierung), [o.netz, o.platzierung]);
  const m = o.platzierung;
  // Volumen skaliert mit der Determinante; Spiegelung ändert nur die Windung.
  const faktor = Math.abs(m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]));
  return (
    <div class="e-abschnitt" data-testid="e-netz">
      <dl class="e-liste">
        {h && <><dt>{tr("Größe")}</dt><dd data-testid="netz-groesse">{h.max.map((v, i) => zahl(v - h.min[i])).join(" × ")} mm</dd></>}
        <dt>{tr("Dreiecke")}</dt><dd data-testid="netz-dreiecke">{zahl(b?.dreiecke ?? o.netz.indizes.length / 3, 0)}</dd>
        <dt>{tr("Volumen")}</dt><dd data-testid="netz-volumen">{b ? `${zahl(Math.abs(b.volumen) * faktor / 1000, 3)} cm³${b.geschlossen ? "" : tr(" (offen: Näherung)")}` : "–"}</dd>
        <dt>{tr("Zustand")}</dt>
        <dd data-testid="netz-zustand">{b ? tr`${b.geschlossen ? "dicht" : "offen"} · ${zahl(b.offeneKanten, 0)} offene Kanten · ${zahl(b.mehrfachKanten, 0)} Mehrfachkanten · ${zahl(b.falscheKanten, 0)} falsche Kanten` : fehler === o.netz ? tr("Prüfung fehlgeschlagen") : tr("wird geprüft …")}</dd>
      </dl>
      <div class="e-knoepfe">
        <button class="chip" data-testid="netz-reparieren" data-befehl="netz.reparieren" disabled={fern} title={fern ? FERN_GESPERRT : inGefuehrt() ? tr("STL-Teil reparieren") : WERKSTATT_TEXTE.reparieren} onClick={() => void nutzerStarten("netz.reparieren")}>{tr("Reparieren")}</button>
        <button class="chip" data-testid="netz-schneiden" data-befehl="netz.schneiden" disabled={fern} title={fern ? FERN_GESPERRT : inGefuehrt() ? tr("STL-Teil an einer Ebene schneiden") : WERKSTATT_TEXTE.schneiden} onClick={() => void nutzerStarten("netz.schneiden")}>{tr("Schneiden")}</button>
      </div>
    </div>
  );
}

// Gesperrt, weil das Plugin fehlt (docs/plugins.md#fehlende-plugins): ist es nur aus → „Einschalten“; nicht da → „Installieren …“;
// da, aber kaputt oder es startet nicht → Einstellungen → Plugins (dort steht der Grund). Kein automatischer Download.
function PluginFehlt({ p, fern }: { p: { id: string; name: string }; fern: boolean }) {
  const eintrag = regalListe.value?.find((x) => x.id === p.id);
  const knopf = (testid: string, text: string, tun: () => void) => (
    <button class="chip" data-testid={testid} disabled={fern} title={fern ? FERN_GESPERRT : text} onClick={tun}>
      {text}
    </button>
  );
  return (
    <div class="e-knoepfe">
      {eintrag && !eintrag.ungueltig && !eintrag.aktiv
        ? knopf("erzeuger-plugin-an", tr`„${eintrag.name}“ einschalten`, () => void pluginUmschalten(eintrag, true))
        : eintrag
          ? knopf("erzeuger-plugin-regal", tr("Plugins öffnen"), () => einstellungenZeigen("plugins"))
          : knopf("erzeuger-plugin-installieren", tr`„${p.name}“ installieren …`, () => void paketWaehlen())}
    </div>
  );
}

// „Erzeuger · Gehäuse · Breite 100 · … · Parameter ändern“ (Einstieg c); gesperrt: Knopf aus, Grund darunter
function ErzeugerAbschnitt({ id, e, fern }: { id: string; e: ErzeugerZeile; fern: boolean }) {
  return (
    <div class="e-abschnitt" data-testid="e-erzeuger">
      <div class="e-kopf">
        <span class="e-art">{tr("Erzeuger")}</span> · <span class="e-wert" data-testid="erzeuger-name">{e.name}</span>
        {e.kurz && (
          <>
            {" · "}
            <span class="e-kurz" data-testid="erzeuger-kurz">{e.kurz}</span>
          </>
        )}
      </div>
      {e.satz && (
        <div class="e-zeile" title={e.satz.hinweise.join("\n")} data-testid="erzeuger-satz">
          {tr("Satz:")} {e.satz.teile.map((t) => t.name).join(" + ")}
          {e.satz.hinweise.length > 0 && " · !"}
        </div>
      )}
      {e.grund && (
        <div class="e-sperre" role="note" data-testid="erzeuger-sperre">
          {e.grund}
        </div>
      )}
      {e.pluginFehlt && <PluginFehlt p={e.pluginFehlt} fern={fern} />}
      <div class="e-knoepfe">
        <button
          class="chip"
          data-testid="parameter-aendern"
          disabled={!e.bearbeitbar || fern}
          title={fern ? FERN_GESPERRT : (e.grund ?? tr("Parameter ändern – auch Umschalt+E oder Doppelklick im Outliner"))}
          onClick={() => void parameterAendern(id)}
        >
          {tr("✎ Parameter ändern")} <kbd>⇧E</kbd>
        </button>
        {e.art === "rezept" && (
          <button class="chip" data-testid="rezept-ins-regal" disabled={fern} title={fern ? FERN_GESPERRT : tr("Das Rezept dieses Teils ins Rezept-Regal legen (für alle Projekte)")} onClick={() => void rezeptTeilInsRegal(id)}>
            {tr("↥ Ins Regal legen")}
          </button>
        )}
      </div>
    </div>
  );
}

// Konstruktionsebene: Bezug, Wert, Zustand; „Neu anhängen“ fragt den Bezug neu, „Fixieren“ nimmt ihn weg
const BEZUG_NAME: Record<string, string> = { flaeche: tr("Fläche"), bett: tr("Boden"), ebene: tr("Ebene"), mitte: tr("mittig zwischen"), winkel: tr("Kante") };
// Skizze: Inhalt, Status (Löser), Bezug und „Skizze öffnen“
function SkizzenAbschnitt({ o, fern }: { o: Extract<SzObjekt, { art: "skizze" }>; fern: boolean }) {
  const s = zustand.value.szene;
  void skizzenStand.value;
  const m = o.modell;
  const b = o.bezug;
  const ziel = b?.ziele[0] ? s.objekte.get(b.ziele[0].objekt) : undefined;
  const bezug = !b ? "frei" : o.verwaist ? tr("verwaist – Bezug verloren") : b.art === "bett" ? tr("folgt dem Boden") : tr`folgt „${ziel?.name ?? "?"}“`;
  const offen = skizzeAktiv.value === o.id;
  return (
    <div class="e-abschnitt" data-testid="e-skizze">
      <dl class="e-liste">
        <dt>{tr("Inhalt")}</dt>
        <dd data-testid="skizze-inhalt">{tr`${m.elemente.length} Elemente · ${m.punkte.length} Punkte · ${m.bedingungen.length} Bedingungen`}</dd>
        <dt>{tr("Status")}</dt>
        <dd data-testid="skizze-status">{statusText(skizzenStatus(m))}</dd>
        <dt>{tr("Lage")}</dt>
        <dd data-testid="skizze-bezug">{bezug}</dd>
      </dl>
      {!fern && (
        <div class="e-knoepfe">
          <button type="button" class="chip" data-testid="skizze-oeffnen" title={offen ? tr("Skizzenmodus verlassen") : tr("Skizze zum Bearbeiten öffnen")} onClick={() => (offen ? skizzeVerlassen() : skizzeBetreten(o.id))}>
            {offen ? tr("Fertig (Esc)") : tr("Skizze öffnen")}
          </button>
          {offen && (
            <>
              <button type="button" class="chip" data-befehl="skizze.projizieren" title={tr("3D-Kanten in die aktive Skizze projizieren")} onClick={() => void starten("skizze.projizieren")}>
                {tr("Projizieren")}
              </button>
              <button type="button" class="chip" data-befehl="skizze.konstruktion" title={tr("Gewählte Elemente als Hilfslinie umschalten")} onClick={() => void starten("skizze.konstruktion")}>
                {tr("Hilfslinie")}
              </button>
              <button type="button" class="chip" data-befehl="skizze.spiegeln" title={tr("Gewählte Skizzenelemente spiegeln")} onClick={() => void starten("skizze.spiegeln")}>
                {tr("Spiegeln")}
              </button>
              <button type="button" class="chip" data-befehl="skizze.muster" title={tr("Gewählte Skizzenelemente linear oder im Kreis mustern")} onClick={() => void starten("skizze.muster")}>
                {tr("Muster")}
              </button>
            </>
          )}
        </div>
      )}
      <SkizzenRegeln o={o} fern={fern} />
    </div>
  );
}

// alle Bedingungen (Filter „nur automatische“) und Maße mit Löschknopf je Zeile; Maße getrieben umschaltbar
const nurAutomatische = signal(false);
function SkizzenRegeln({ o, fern }: { o: Extract<SzObjekt, { art: "skizze" }>; fern: boolean }) {
  const m = o.modell;
  const st = skizzenStatus(m);
  const konflikt = new Set([...st.widerspruechlich]);
  const bed = m.bedingungen.filter((b) => !nurAutomatische.value || b.auto);
  const weg = (n: number) => void nutzerStartenMit("skizze.regelLoeschen", { skizze: o.id, n });
  const ja = (n?: number) => void nutzerStartenMit("skizze.vorschlag", { skizze: o.id, ...(n !== undefined && { n }) });
  const vorschlaege = m.bedingungen.filter((b) => b.vorschlag).length;
  if (!m.bedingungen.length && !m.masse.length) return null;
  return (
    <div class="e-skizzenregeln" data-testid="skizze-regeln">
      <div class="e-zeile">
        <strong>{tr("Bedingungen")}</strong>
        <label class="e-klein">
          <input type="checkbox" data-testid="skizze-nur-auto" checked={nurAutomatische.value} onChange={(e) => (nurAutomatische.value = (e.target as HTMLInputElement).checked)} /> {tr("nur automatische")}
        </label>
      </div>
      {vorschlaege > 0 && (
        <div class="e-zeile" data-testid="skizze-vorschlaege">
          <span>{vorschlaege === 1 ? tr("1 Vorschlag (blass, noch unwirksam)") : tr`${vorschlaege} Vorschläge (blass, noch unwirksam)`}</span>
          {!fern && (
            <>
              <button type="button" class="e-klein" data-testid="vorschlaege-ja" onClick={() => ja()}>{tr("alle übernehmen")}</button>
              <button type="button" class="e-klein" data-testid="vorschlaege-weg" onClick={() => void nutzerStartenMit("skizze.vorschlag", { skizze: o.id, verwerfen: true })}>{tr("alle verwerfen")}</button>
            </>
          )}
        </div>
      )}
      <ul class="e-regeln">
        {bed.map((b) => (
          <li key={b.n} class={`${b.auto ? "auto" : ""}${b.vorschlag ? " vorschlag" : ""}${konflikt.has(b.n) ? " konflikt" : ""}`} data-testid={`skizze-regel-${b.n}`}>
            <span>{BEDINGUNG_SYMBOLE[b.art]} {bedingungText(m, b)}{b.vorschlag ? tr(" (Vorschlag)") : ""}</span>
            {!fern && b.vorschlag && <button type="button" class="e-klein" title={tr("Vorschlag übernehmen")} onClick={() => ja(b.n)}>✓</button>}
            {!fern && <button type="button" class="e-weg" title={b.vorschlag ? tr("Vorschlag verwerfen") : tr("Bedingung löschen")} onClick={() => weg(b.n)}>×</button>}
          </li>
        ))}
      </ul>
      {m.masse.length > 0 && <strong>{tr("Maße")}</strong>}
      <ul class="e-regeln">
        {m.masse.map((x) => (
          <li key={x.n} class={konflikt.has(x.n) ? "konflikt" : ""} data-testid={`skizze-mass-${x.n}`}>
            <span>{MASS_NAMEN[x.art]} {x.getrieben ? `(${zahlText(x.wert)})` : zahlText(x.wert)}{x.art === "winkel" ? "°" : " mm"}</span>
            {!fern && (
              <>
                {x.art !== "versatz" && <button type="button" class="e-klein" title={x.getrieben ? tr("Treibend machen (wenn widerspruchsfrei)") : tr("Getrieben (nur Anzeige)")} onClick={() => void nutzerStartenMit("skizze.getrieben", { skizze: o.id, n: x.n })}>
                  {x.getrieben ? "treibend" : "getrieben"}
                </button>}
                <button type="button" class="e-weg" title={tr("Maß löschen")} onClick={() => weg(x.n)}>×</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
const nutzerStartenMit = (id: string, parameter: unknown) => starten(id, { parameter });

function EbenenAbschnitt({ o, fern }: { o: EbenenObjekt; fern: boolean }) {
  const s = zustand.value.szene;
  const a = ebenenAnzeige.value.get(o.id);
  const b = o.bezug;
  const name = (id: string) => {
    const z = s.objekte.get(id);
    return z ? `„${z.name}“` : tr("(gelöscht)"); // verwaist: das Ziel gibt es nicht mehr
  };
  const bezug = !b ? tr("keiner (fixiert)") : b.art === "bett" ? tr("Boden") : `${BEZUG_NAME[b.art]} ${b.ziele.map((z) => name(z.objekt)).filter((x, i, l) => l.indexOf(x) === i).join(" und ")}${b.ziele.some((z) => z.rolle) ? ` (${b.ziele.flatMap((z) => (z.rolle ? [z.rolle] : [])).join(", ")})` : ""}`;
  const stand = !b ? tr("fixiert – das Gizmo bewegt sie") : o.verwaist || a?.verwaist ? tr`verwaist – ${a?.verwaist ?? tr("Bezug verloren")}` : tr`folgt ${b.art === "bett" ? tr("dem Boden") : name(b.ziele[0]?.objekt ?? "")}`;
  const fixieren = () => !fern && uebernehmen(tr`${o.name} fixieren`, { ...zustand.peek(), szene: ebeneFixieren(zustand.peek().szene, o.id) });
  return (
    <div class="e-abschnitt" data-testid="e-ebene">
      <dl class="e-liste">
        <dt>{tr("Bezug")}</dt>
        <dd data-testid="ebene-bezug">{bezug}</dd>
        {b && (b.art === "flaeche" || b.art === "bett" || b.art === "ebene") && (
          <>
            <dt>{tr("Versatz")}</dt>
            <dd data-testid="ebene-versatz">{zahl(b.versatz ?? 0, 3)} mm</dd>
          </>
        )}
        {b?.art === "winkel" && (
          <>
            <dt>{tr("Winkel")}</dt>
            <dd data-testid="ebene-winkel">{zahl(b.winkel ?? 90, 3)}°</dd>
          </>
        )}
        <dt>{tr("Zustand")}</dt>
        <dd class={o.verwaist || a?.verwaist ? "warn" : ""} data-testid="ebene-zustand">{stand}</dd>
      </dl>
      <div class="e-knoepfe">
        {b && (
          <button class="chip" data-testid="ebene-aendern" disabled={fern} title={fern ? FERN_GESPERRT : tr("Bezug und Wert ändern (auch Doppelklick)")} onClick={() => void ebeneStarten(o)}>
            {tr("✎ Ändern")}
          </button>
        )}
        <button class="chip" data-testid="ebene-anhaengen" disabled={fern} title={fern ? FERN_GESPERRT : tr("Einen neuen Bezug wählen – die Ebene folgt dann ihm")} onClick={() => void ebeneStarten(o, true)}>
          {tr("Neu anhängen")}
        </button>
        {b && (
          <button class="chip" data-testid="ebene-fixieren" disabled={fern} title={fern ? FERN_GESPERRT : tr("Bezug lösen – die Ebene bleibt, wo sie ist, und lässt sich mit dem Gizmo bewegen")} onClick={fixieren}>
            {tr("Fixieren")}
          </button>
        )}
      </div>
    </div>
  );
}

// Merkmale: verwaiste deaktiviert erhalten – „verwaist – neu platzieren oder löschen“
function MerkmalAbschnitt({ id, liste, fern }: { id: string; liste: MerkmalZeile[]; fern: boolean }) {
  return (
    <div class="e-abschnitt" data-testid="e-merkmale">
      <div class="e-kopf">
        <span class="e-art">{tr("Merkmale")}</span> <span class="zahl">{liste.length}</span>
      </div>
      <ul class="e-merkmale">
        {liste.map((m) => (
          <li key={m.id} class={`e-merkmal${m.verwaist ? " verwaist" : ""}`} data-testid={`merkmal-${m.id}`}>
            <span class="e-wert">{m.name}</span>
            <span class="e-art">
              {m.orte} {m.orte === 1 ? tr("Ort") : tr("Orte")}
            </span>
            <span class="e-mstand">{m.text}</span>
            {m.verwaist && (
              <span class="e-knoepfe">
                <button
                  class="chip"
                  data-testid={`merkmal-neu-${m.id}`}
                  disabled={!!m.neuPlatzieren || fern}
                  title={fern ? FERN_GESPERRT : (m.neuPlatzieren ?? tr("An einer neuen Stelle platzieren"))}
                  onClick={() => merkmalNeuPlatzieren(id, m.id)}
                >
                  {tr("Neu platzieren")}
                </button>
                <button
                  class="chip"
                  data-testid={`merkmal-loeschen-${m.id}`}
                  disabled={!!m.loeschen || fern}
                  title={fern ? FERN_GESPERRT : (m.loeschen ?? tr("Merkmal löschen (ein Schritt, Strg+Z stellt her)"))}
                  onClick={() => void merkmalLoeschen(id, m.id)}
                >
                  {tr("Löschen")}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Name der Objektart (Eigenschaften, Werkbank, „Dein Teil“ in „Geführt“). Ein importiertes Netz heißt in „Geführt“
// „STL-Teil“, in Werkstatt, Werkbank und Klassisch weiter „Netzkörper“ (befehle/fassung.ts) – artName wählt
export const ART_NAME: Record<string, string> = { koerper: tr("Körper"), kurve: tr("Kurve"), flaeche: tr("Fläche"), ebene: tr("Ebene"), instanz: tr("Instanz"), mass: tr("Maß"), netz: tr("STL-Teil"), skizze: tr("Skizze") };
// Werkstatt-Wörter für Netze (der Wächter für die Alltagssprache liest diese Konstante nicht)
const WERKSTATT_TEXTE = { netz: tr("Netzkörper"), reparieren: tr("Netzkörper reparieren"), schneiden: tr("Netzkörper an einer Ebene schneiden") } as const;
export const artName = (art: string): string => (art !== "netz" ? ART_NAME[art] : inGefuehrt() ? ART_NAME.netz : WERKSTATT_TEXTE.netz);

function InstanzAbschnitt({ o, fern }: { o: Extract<SzObjekt, { art: "instanz" }>; fern: boolean }) {
  const s = zustand.value.szene;
  const komp = s.komponenten.find((x) => x.id === o.komponente);
  const anzahlInst = [...s.objekte.values()].filter((x) => x.art === "instanz" && x.komponente === o.komponente).length;
  return (
    <div class="e-abschnitt" data-testid="e-instanz">
      <dl class="e-liste">
        <dt>{tr("Komponente")}</dt>
        <dd data-testid="instanz-komponente">{komp?.name ?? tr("(fehlt)")}</dd>
        <dt>{tr("Instanzen")}</dt>
        <dd>{anzahlInst}</dd>
      </dl>
      <div class="e-knoepfe">
        <button class="chip" data-testid="instanz-neu" disabled={fern} onClick={() => void starten("baugruppe.instanz", { parameter: { komponente: o.komponente } })}>
          {tr("Weitere Instanz")}
        </button>
        <button class="chip" data-testid="instanz-aufloesen" disabled={fern || o.gesperrt} onClick={() => void nutzerStarten("baugruppe.aufloesen")}>
          {tr("Eigenständig machen")}
        </button>
      </div>
    </div>
  );
}

function ExplosionAbschnitt({ fern }: { fern: boolean }) {
  const z = zustand.value;
  const exp = z.szene.explosion;
  let teile = 0;
  for (const o of z.szene.objekte.values()) {
    if ((o.art === "koerper" || o.art === "netz" || o.art === "instanz") && o.sichtbar && !o.gesperrt) teile++;
  }
  if (!exp && teile < 2) return null;
  return (
    <div class="e-abschnitt" data-testid="e-explosion">
      <div class="eig-titel">{tr("EXPLOSIONSANSICHT")}</div>
      {exp ? (
        <div class="e-gelenk">
          <div class="e-gelenk-kopf">
            <span>{exp.art === "stapel" ? tr("Stapel (Z)") : exp.art === "radial" ? tr("Radial") : exp.art.toUpperCase()}</span>
            <strong>{Math.round(exp.faktor * 100)} %</strong>
          </div>
          <input
            type="range"
            min={0}
            max={2.5}
            step={0.05}
            value={exp.faktor}
            disabled={fern}
            data-testid="explosion-regler"
            onInput={(ev) => {
              const w = Number((ev.currentTarget as HTMLInputElement).value);
              const neuSzene = explosionAnwenden(zustand.peek().szene, new Map(), { faktor: w });
              uebernehmen(tr("Explosionsansicht"), { szene: neuSzene, auswahl: zustand.peek().auswahl });
            }}
          />
          <div class="e-knoepfe">
            <button
              class="chip"
              disabled={fern}
              onClick={() => void starten("baugruppe.explosion", { parameter: { zuruecksetzen: true } })}
            >
              {tr("Zusammenbauen")}
            </button>
          </div>
        </div>
      ) : (
        <div class="e-knoepfe">
          <button
            class="chip"
            disabled={fern}
            onClick={() => void starten("baugruppe.explosion", { parameter: { art: "radial", faktor: 1 } })}
          >
            {tr("Radial")}
          </button>
          <button
            class="chip"
            disabled={fern}
            onClick={() => void starten("baugruppe.explosion", { parameter: { art: "stapel", faktor: 1 } })}
          >
            {tr("Stapel (Z)")}
          </button>
        </div>
      )}
    </div>
  );
}

function GelenkeAbschnitt({ id, fern }: { id: string; fern: boolean }) {
  const z = zustand.value;
  const liste = objektGelenke(z.szene, id);
  if (!liste.length) return null;
  return (
    <div class="e-abschnitt" data-testid="e-gelenke">
      <div class="eig-titel">{tr("GELENKE")}</div>
      {liste.map((g) => {
        const einheit = g.art === "schiebe" ? "mm" : "°";
        const min = g.min ?? (g.art === "schiebe" ? -100 : -180);
        const max = g.max ?? (g.art === "schiebe" ? 100 : 180);
        return (
          <div key={g.id} class="e-gelenk" data-testid={`gelenk-${g.id}`}>
            <div class="e-gelenk-kopf">
              <span>{g.name}{g.kopplung ? ` · ⚙ ×${g.kopplung.faktor}${g.kopplung.versatz ? ` + ${g.kopplung.versatz}` : ""}` : ""}</span>
              {g.art !== "starr" && <strong>{Math.round(g.wert * 10) / 10} {einheit}</strong>}
            </div>
            {g.art !== "starr" && (
              <input
                type="range"
                min={min}
                max={max}
                step={g.art === "schiebe" ? 1 : 5}
                value={g.wert}
                disabled={fern}
                data-testid={`gelenk-regler-${g.id}`}
                onInput={(ev) => {
                  const w = Number((ev.currentTarget as HTMLInputElement).value);
                  const erg = gelenkeNachfuehren(zustand.peek().szene, g.id, w);
                  if (erg) uebernehmen(tr`Gelenk ${g.name}`, { szene: erg.szene, auswahl: zustand.peek().auswahl }, true);
                }}
              />
            )}
            <div class="e-knoepfe">
              <button class="chip" disabled={fern} onClick={() => void starten("messen.kollisionen")}>
                {tr("Kollisionen prüfen")}
              </button>
              <button class="chip" disabled={fern} onClick={() => void starten("baugruppe.gelenkLoeschen", { parameter: { gelenk: g.id } })}>
                {tr("Lösen")}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Maße, Volumen, Oberfläche, Topologie, Werkstoff/Masse/Schwerpunkt und „Im Export“ als Liste
function MasseListe({
  o,
  info,
  groesse,
  schwerpunkt,
  fern,
  mitArt,
}: {
  o: SzObjekt | undefined;
  info: Info | null;
  groesse: ReturnType<typeof useWeltGroesse>;
  schwerpunkt?: Vec3 | null;
  fern: boolean;
  mitArt: boolean;
}) {
  const faktor =
    o && "platzierung" in o
      ? Math.abs(
          o.platzierung[0] * (o.platzierung[5] * o.platzierung[10] - o.platzierung[9] * o.platzierung[6]) -
            o.platzierung[4] * (o.platzierung[1] * o.platzierung[10] - o.platzierung[9] * o.platzierung[2]) +
            o.platzierung[8] * (o.platzierung[1] * o.platzierung[6] - o.platzierung[5] * o.platzierung[2]),
        )
      : 1;
  const volMm3 = info && info.volumen > 0 ? info.volumen * faktor : o?.art === "netz" ? (netzVolumenUndSchwerpunkt(o.netz.positionen, o.netz.indizes, o.platzierung)?.volumenMm3 ?? 0) : 0;
  const werkstoff = o && (o.art === "koerper" || o.art === "netz") ? o.werkstoff : undefined;
  return (
    <dl class="e-liste">
      {mitArt && (
        <>
          <dt>{tr("Art")}</dt>
          <dd>{o ? artName(o.art) : tr("Region")}</dd>
        </>
      )}
      {groesse && (
        <>
          <dt>{tr("Größe")}</dt>
          <dd data-testid="groesse">
            {zahl(groesse[0])} × {zahl(groesse[1])} × {zahl(groesse[2])} mm
          </dd>
        </>
      )}
      {info && info.volumen > 0 && (
        <>
          <dt>{tr("Volumen")}</dt>
          <dd data-testid="volumen">{zahl(volMm3 / 1000, 3)} cm³</dd>
        </>
      )}
      {info && info.flaeche > 0 && (
        <>
          <dt>{tr("Oberfläche")}</dt>
          <dd>{zahl(info.flaeche / 100, 2)} cm²</dd>
        </>
      )}
      {info && (
        <>
          <dt>{tr("Topologie")}</dt>
          <dd>
            {tr`${info.flaechen.length} Flächen · ${info.kanten.length} Kanten`}{info.gueltig ? "" : tr(" · ungültig!")}
          </dd>
        </>
      )}
      {o && (o.art === "koerper" || o.art === "netz") && (
        <>
          <dt>{tr("Werkstoff")}</dt>
          <dd>
            <select
              class="e-wahl"
              data-testid="werkstoff-wahl"
              disabled={fern || o.gesperrt}
              value={werkstoff?.id ?? ""}
              onChange={(e) => werkstoffWechseln(o, (e.target as HTMLSelectElement).value)}
            >
              <option value="">{tr("Kein Werkstoff")}</option>
              {WERKSTOFFE.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.dichte} g/cm³)
                </option>
              ))}
            </select>
          </dd>
        </>
      )}
      {werkstoff && volMm3 > 0 && (
        <>
          <dt>{tr("Masse")}</dt>
          <dd data-testid="masse-gewicht">{masseText(masseInGramm(volMm3, werkstoff.dichte))}</dd>
        </>
      )}
      {schwerpunkt && (
        <>
          <dt>{tr("Schwerpunkt")}</dt>
          <dd data-testid="schwerpunkt">
            {zahl(schwerpunkt[0], 1)} · {zahl(schwerpunkt[1], 1)} · {zahl(schwerpunkt[2], 1)} mm
          </dd>
        </>
      )}
      {o && (o.art === "koerper" || o.art === "netz") && (
        <>
          <dt>{tr("Im Export")}</dt>
          <dd>
            <label class="e-schalter" title={fern ? FERN_GESPERRT : tr("Ohne Auswahl exportiert Strg+E alle sichtbaren Teile mit „Im Export“ – ausgewählt geht ein Teil immer mit")}>
              <input type="checkbox" data-testid="im-export" checked={o.druckbar !== false} disabled={fern} onChange={() => imExportUmschalten(o)} />
              <span class="e-schiene" />
              {o.druckbar !== false ? tr("ja") : tr("nein")}
            </label>
          </dd>
        </>
      )}
    </dl>
  );
}

// Eigenschaften der Auswahl. `form`: „klassisch“ (Liste) oder „werkstatt“ (Kopf mit Name und Unterzeile,
// Werte-Raster der Erzeugerfelder, Abschnitt MASSE, darunter Erzeuger, Merkmale, Netz/Ebene)
// Das eine gewählte Objekt mit seiner Kern-Info und der Größe in Weltlage (exakt auch bei gedrehten Körpern);
// Eigenschaften, Objektkarte (Werkbank) und „Dein Teil“ (Geführt) lesen dasselbe
export function useAuswahlObjekt() {
  const z = zustand.value;
  const [info, setInfo] = useState<Info | null>(null);
  const [schwerpunkt, setSchwerpunkt] = useState<Vec3 | null>(null);
  const id = z.auswahl.objekte.length === 1 ? z.auswahl.objekte[0] : null;
  const o = id ? z.szene.objekte.get(id) : undefined;
  const handle = o && "handle" in o ? o.handle : id?.startsWith("region:") ? regionen.value.find((r) => r.id === id)?.handle : undefined;
  useEffect(() => {
    setInfo(null);
    if (handle === undefined || !kernBereit.value) return;
    let aktuell = true;
    k().anfrage("info", { handle }).then((i) => aktuell && setInfo(i), () => {});
    return () => void (aktuell = false);
  }, [handle, kernBereit.value]);
  useEffect(() => {
    setSchwerpunkt(null);
    if (!o) return;
    if (o.art === "netz") {
      const s = netzVolumenUndSchwerpunkt(o.netz.positionen, o.netz.indizes, o.platzierung);
      if (s) setSchwerpunkt(s.schwerpunkt);
      return;
    }
    if (o.art !== "koerper" || !kernBereit.value) return;
    let aktuell = true;
    k()
      .anfrage("tessellieren", { handle: o.handle, qualitaet: "vorschau" })
      .then((n) => {
        if (!aktuell) return;
        const s = netzVolumenUndSchwerpunkt(n.positionen, n.indizes, o.platzierung);
        if (s) setSchwerpunkt(s.schwerpunkt);
      }, () => {});
    return () => void (aktuell = false);
  }, [o, kernBereit.value]);
  const weltGroesse = useWeltGroesse(o, info);
  // Netzkörper haben keine Kern-Info: ihre Größe kommt aus den Eckpunkten
  const netz = o?.art === "netz" ? o : null;
  const netzGroesse = useMemo((): Vec3 | null => {
    const h = netz ? netzHuelle(netz.netz.positionen, netz.platzierung) : null;
    return h ? [h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]] : null;
  }, [netz?.netz, netz?.platzierung]);
  const groesse = weltGroesse ?? netzGroesse;
  return { z, id, o, info, groesse, schwerpunkt };
}

// Gesamtmaße mehrerer gewählter Körper: die Vereinigung ihrer Welt-Hüllen (aus der Kern-Info je Handle)
export function useGesamtGroesse(): Vec3 | null {
  const z = zustand.value;
  const koerper = z.auswahl.teile.length === 0 && z.auswahl.objekte.length > 1 ? z.auswahl.objekte.flatMap((id) => { const o = z.szene.objekte.get(id); return o?.art === "koerper" ? [o] : []; }) : [];
  const schluessel = koerper.map((o) => `${o.handle}|${o.platzierung.join(",")}`).join(";");
  const [stand, setStand] = useState<{ schluessel: string; groesse: Vec3 } | null>(null);
  useEffect(() => {
    if (!koerper.length || !kernBereit.value) return;
    let aktuell = true;
    void Promise.all(koerper.map((o) => infoVon(o.handle).then((i) => weltHuelle(i, o.platzierung)))).then(
      (hs) => {
        const min: Vec3 = [Infinity, Infinity, Infinity];
        const max: Vec3 = [-Infinity, -Infinity, -Infinity];
        for (const h of hs) for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i], h.min[i])), (max[i] = Math.max(max[i], h.max[i]));
        if (aktuell) setStand({ schluessel, groesse: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] });
      },
      () => {},
    );
    return () => void (aktuell = false);
  }, [schluessel, kernBereit.value]);
  return koerper.length && stand?.schluessel === schluessel ? stand.groesse : null;
}

export function Eigenschaften({ form = "klassisch" }: { form?: "klassisch" | "werkstatt" } = {}) {
  const { z, id, o, info, groesse, schwerpunkt } = useAuswahlObjekt();
  const fern = aktiv.value?.quelle === "fern";

  if (!id) {
    const teile = z.auswahl.teile;
    return (
      <section class={`eigenschaften${form === "werkstatt" ? " eig-werkstatt" : ""}`}>
        <div class="w-titel">{tr("EIGENSCHAFTEN")}</div>
        <div class="leer-hinweis">
          {teile.length > 0
            ? tr`${teile.length} ${teile[0].art === "kante" ? "Kante(n)" : tr("Fläche(n)")} gewählt`
            : z.auswahl.objekte.length > 1
              ? tr`${z.auswahl.objekte.length} Objekte gewählt`
              : tr("Nichts gewählt. Klick wählt, ⇧ fügt hinzu, Strg entfernt; 1–4 wechselt Körper/Fläche/Kante/Kurve.")}
        </div>
      </section>
    );
  }
  const ez = erzeugerZeile(z.szene, o);
  const mz = merkmalZeilen(o);
  const unten = (
    <>
      {o?.art === "netz" && <NetzEigenschaften o={o} fern={fern} />}
      {o?.art === "ebene" && <EbenenAbschnitt o={o} fern={fern} />}
      {o?.art === "skizze" && <SkizzenAbschnitt o={o} fern={fern} />}
      {o?.art === "instanz" && <InstanzAbschnitt o={o} fern={fern} />}
      {o && <GelenkeAbschnitt id={o.id} fern={fern} />}
      <ExplosionAbschnitt fern={fern} />
      {o && ez && <ErzeugerAbschnitt id={o.id} e={ez} fern={fern} />}
      {o && mz.length > 0 && <MerkmalAbschnitt id={o.id} liste={mz} fern={fern} />}
    </>
  );
  if (form === "werkstatt") {
    const werte = erzeugerWerte(o);
    return (
      <section class="eigenschaften eig-werkstatt" data-testid="eigenschaften">
        <div class="eig-kopf">
          <span class="eig-name" data-testid="eig-name">{o?.name ?? tr("Region")}</span>
          <span class="eig-unter" data-testid="eig-unter">{ez ? tr`Erzeuger · ${ez.name}${ez.bearbeitbar ? tr(" · Werte ändern baut neu") : ""}` : o ? artName(o.art) : tr("Region")}</span>
        </div>
        {werte.length > 0 && (
          <div class="eig-werte" data-testid="eig-werte">
            {werte.map((w) => (
              <button key={w.name} class="eig-wert" disabled={!ez?.bearbeitbar || fern} title={fern ? FERN_GESPERRT : (ez?.grund ?? tr`${w.name} ändern (öffnet „Parameter ändern“)`)} onClick={() => o && void parameterAendern(o.id)}>
                <span class="eig-wert-name">{w.name}</span>
                <span class="eig-wert-feld">
                  {w.text}
                  {w.einheit && <span class="eig-wert-einheit">{w.einheit}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
        <div class="eig-abschnitt" data-testid="eig-masse">
          <span class="eig-titel">{tr("MASSE")}</span>
          <MasseListe o={o} info={info} groesse={groesse} schwerpunkt={schwerpunkt} fern={fern} mitArt={false} />
        </div>
        {unten}
      </section>
    );
  }
  return (
    <section class="eigenschaften" data-testid="eigenschaften">
      <div class="w-titel">{tr("EIGENSCHAFTEN")}</div>
      <div class="e-name">{o?.name ?? tr("Region")}</div>
      <MasseListe o={o} info={info} groesse={groesse} schwerpunkt={schwerpunkt} fern={fern} mitArt />
      {unten}
    </section>
  );
}

// Anforderung fürs Panel: zwischen zwei Fragen („rechnet …“) bleibt die letzte des Laufs stehen, sonst
// verschwände der Reiter bei jeder Kern-Rechnung kurz und die Spalte spränge
export const panelAnforderung = (): Anforderung | null => letzteFrage.value;

// Lauf, in dem der Nutzer den Befehls-Reiter weggeklickt hat: dann bleibt er bis zum nächsten Befehl zu
const befehlsReiterWeg = signal<object | null>(null);

export function RechteSpalte({ form = "klassisch" }: { form?: "klassisch" | "werkstatt" } = {}) {
  const lauf = aktiv.value;
  const pf = panelAnforderung();
  const panel = hatPanel(pf) ? pf : null;
  const reiter = panel && befehlsReiterWeg.value !== lauf ? "befehl" : "eigen";
  const weg = () => panel && (befehlsReiterWeg.value = lauf);
  return (
    <>
      <nav class="reiter2" role="tablist" hidden={form === "werkstatt" && !panel}>
        {panel && (
          <button role="tab" class={reiter === "befehl" ? "an" : ""} onClick={() => (befehlsReiterWeg.value = null)} data-testid="reiter-befehl">
            {tr("Befehl")}{panel.abgelehnt && <span class="badge">!</span>}
          </button>
        )}
        <button role="tab" class={reiter === "eigen" ? "an" : ""} onClick={weg} data-testid="reiter-eigen">
          {tr("Eigenschaften")}
        </button>
      </nav>
      {reiter === "befehl" && panel ? <ReglerPanel f={panel} /> : <Eigenschaften form={form} />}
    </>
  );
}
