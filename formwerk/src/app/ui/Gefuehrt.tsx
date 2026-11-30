// Geführt: Werkzeuge in Alltagssprache, ein großes Suchfeld, „Fertige Teile“ und Hinweise direkt am
// Modell. Hier stehen die Elemente, die es nur in dieser Anordnung gibt (Kopf mit großer Suche, Nächster Schritt, „Was
// möchtest du tun?“, Fertige Teile, Dein Teil, Hinweise, Pins, Status); Szenenbaum, Regler-Panel, Exportieren, Modus und
// Ansichten sind die gemeinsamen Elemente. Die Hinweise (app/hinweise.ts) kommen aus vorhandenen Prüfungen ohne Drucker.
// Texte dieser Datei tragen kein Fachwort (befehle/woerter.ts ist der Maßstab, scripts/alltagssprache-test.ts prüft es).

import { SkizzenStatus } from "./Skizze.tsx";
import { signal } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { aktiv, zuletzt } from "../../befehle/rahmen.ts";
import { alleBefehle, type Befehl, befehl, beschreibungIn } from "../../befehle/register.ts";
import { auswahlLage, kontextWerkzeuge } from "../../befehle/kontext.ts";
import { erzeugerZeile, merkmalLoeschen, merkmalNeuPlatzieren, merkmalZeilen } from "../../erzeuger/bearbeiten.ts";
import type { Handle, Vec3 } from "../../kern2/protokoll.ts";
import { netzBerichtVon } from "../../netz/objekte.ts";
import { netzDienst } from "../../netz/dienst.ts";
import type { NetzDaten, NetzPruefung } from "../../netz/typen.ts";
import { plattform } from "../../plattform.ts";
import { ebeneStarten } from "../../werkzeuge/ebenen.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { PRESET_NAMEN } from "../ansicht/navigation.ts";
import { ebenenAnzeige } from "../ebenen.ts";
import { kameraTakt } from "../hilfen.ts";
import { type Hinweis, hinweiseSammeln, naechsterSchritt, pinsAuswahl, type Quellen } from "../hinweise.ts";
import { exportBeobachten, geschlossenFuer, geschlossenMerken, karteFuer, sichtbareTeile, szenenStand, vorschlagSchluessel, weggeklickt } from "../naechster.ts";
import { regionen, regionenRechnen } from "../regionen.ts";
import { exportGeschrieben } from "../../export/befehl.ts";
import { infoFertig, infoGueltig, infoVon } from "../infos.ts";
import { uebungStand } from "../hilfe/uebung.ts";
import { projektName, ungespeichert } from "../projekt.ts";
import { nutzerStarten } from "../tastatur.ts";
import { hilfeOffen, hilfeSchliessen, hilfeZeigen } from "../hilfe/zustand.ts";
import { kannZurueck, kernBereit, rueckgaengig, schrittName, sucheOffen, zustand } from "../zustand.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { sucheNurBausteine, sucheVorgabe } from "./Befehlssuche.tsx";
import { FernStatus } from "./FernStatus.tsx";
import { Fensterknoepfe, useFlaechenArt } from "./Kopf.tsx";
import { huelleVon } from "./masshuelle.ts";
import { kuerzel, Menueleiste } from "./Menue.tsx";
import { menueUmschalten, useMenueAuf } from "./menueinsel.tsx";
import { hatPanel, ReglerPanel } from "./ReglerPanel.tsx";
import { ART_NAME, objektWaehlen, panelAnforderung, useAuswahlObjekt, useGesamtGroesse, zahl } from "./Seiten.tsx";
import { Wortmarke } from "./Wortmarke.tsx";
import { AlltagZeile } from "./werkzeugzeile.tsx";
import { tr } from "../../sprache/sprache.ts";

const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");
const fern = () => aktiv.value?.quelle === "fern";
// Beschreibung eines Befehls in Alltagssprache (befehle/alltag.ts), undefined ohne Befehl
const beschreibungDa = (b: Befehl | undefined) => (b ? beschreibungIn(b, "gefuehrt") : undefined);

// ── Hinweise: die echten Prüfungen als Quellen für hinweise.ts ────────────────────────────────────────────────────
const netzPruefungen = new WeakMap<NetzDaten, NetzPruefung | null>(); // null = wird geprüft
// Zahl der losen Stücke je Handle (Info.koerper): klein und länger gemerkt als die volle Info, wie die Gültigkeit
const stueckeJeHandle = new Map<Handle, number>();
const STUECKE_MAX = 200_000;
function stueckeMerken(h: Handle, n: number) {
  if (stueckeJeHandle.has(h)) return;
  if (stueckeJeHandle.size >= STUECKE_MAX) stueckeJeHandle.delete(stueckeJeHandle.keys().next().value!);
  stueckeJeHandle.set(h, n);
}
const netzTakt = signal(0); // zählt fertige Prüfungen – unabhängig vom Effekt der Komponente, damit ein Ergebnis nie ohne Render bleibt

export function useHinweise(): Hinweis[] {
  const z = zustand.value;
  const anzeige = ebenenAnzeige.value;
  const nTakt = netzTakt.value;
  const [takt, neu] = useState(0);
  const objekte = [...z.szene.objekte.values()];
  // nur die Gültigkeit je Handle (infos.ts infoGueltig) – sie bleibt, auch wenn der Info-Speicher die
  // volle Info verdrängt; sonst fragte eine große Szene ihre Infos im Kreis
  const ohneInfo = [...new Set(objekte.flatMap((o) => (o.art === "koerper" && infoGueltig(o.handle) === undefined ? [o.handle] : [])))];
  const ohneNetzBericht = objekte.flatMap((o) => (o.art === "netz" && !netzBerichtVon(o.id, z.szene) && !netzPruefungen.has(o.netz) ? [o] : []));
  useEffect(() => {
    if (!kernBereit.value) return;
    let aktuell = true;
    if (ohneInfo.length)
      void Promise.all(ohneInfo.map((h) => infoVon(h).then((i) => stueckeMerken(h, i.koerper), () => null))).then(() => aktuell && neu((n) => n + 1));
    for (const o of ohneNetzBericht) {
      netzPruefungen.set(o.netz, null);
      void netzDienst()
        .anfrage("pruefen", { netz: o.netz })
        .then(
          (w) => (netzPruefungen.set(o.netz, w), void (netzTakt.value += 1)),
          () => {},
        );
    }
    return () => void (aktuell = false);
  }, [ohneInfo.join(","), ohneNetzBericht.map((o) => o.id).join(","), kernBereit.value]);
  return useMemo(() => {
    const q: Quellen = {
      merkmale: merkmalZeilen,
      erzeuger: (s, o) => {
        try {
          return erzeugerZeile(s, o);
        } catch {
          return null;
        }
      },
      info: (h) => {
        const g = infoGueltig(h);
        const voll = infoFertig(h);
        if (voll) stueckeMerken(h, voll.koerper);
        return g === undefined ? undefined : { gueltig: g, stuecke: stueckeJeHandle.get(h) };
      },
      netz: (o) => netzBerichtVon(o.id, z.szene) ?? netzPruefungen.get(o.netz) ?? undefined,
      ebene: (id) => anzeige.get(id),
    };
    return hinweiseSammeln(z.szene, q);
  }, [z.szene, anzeige, takt, nTakt]);
}

export function hinweisBeheben(h: Hinweis) {
  const a = h.aktion;
  if (!a || fern()) return;
  const z = zustand.peek();
  switch (a.art) {
    case "neuPlatzieren":
      return merkmalNeuPlatzieren(h.objekt, a.merkmal!);
    case "loeschen":
      return void merkmalLoeschen(h.objekt, a.merkmal!);
    case "neuAnhaengen": {
      const o = z.szene.objekte.get(h.objekt);
      return o?.art === "ebene" ? void ebeneStarten(o, true) : undefined;
    }
    case "reparieren":
      objektWaehlen(z, h.objekt, new MouseEvent("click"), false);
      return void nutzerStarten("netz.reparieren");
    case "rueckgaengig":
      return void rueckgaengig();
  }
}

// ── Kopf: Wortmarke + Projekt · große Suche · ☰ Menü · ↶ Rückgängig · ? Hilfe · Fenster ─────────────────────────────
export function KopfGefuehrt() {
  const auf = useMenueAuf(".gf-kopf");
  const f = fern();
  return (
    <header class={`gf-kopf${auf ? " menue-auf" : ""}`} data-testid="gf-kopf" onDblClick={(e) => (e.target as HTMLElement).closest?.("button, nav, input, .m-liste") === null && plattform.fenster("max")}>
      <span class="gf-marke">
        <Wortmarke />
        <span class="gf-projekt" data-testid="projektname">
          {projektName.value}
          {ungespeichert.value && <span class="ungespeichert" title={tr`Nicht gespeichert (${kuerzel("datei.speichern") || "Strg+S"})`}> ●</span>}
        </span>
      </span>
      <label class="gf-suche">
        <span class="gf-lupe">⌕</span>
        <input
          data-testid="gf-suche"
          data-befehl-suche
          placeholder={tr("Was möchtest du machen? Zum Beispiel „Loch für M3-Schraube“")}
          aria-label={tr("Was möchtest du machen?")}
          autocomplete="off"
          onClick={() => (sucheOffen.value = true)}
          onInput={(e) => {
            // Getipptes geht in die Suche (sie öffnet sich und holt sich den Text)
            sucheVorgabe.value += e.currentTarget.value;
            e.currentTarget.value = "";
            sucheOffen.value = true;
          }}
        />
      </label>
      <span class="gf-rechts">
        <span class="gf-menueleiste">
          <Menueleiste />
        </span>
        <button class={`gf-knopf${auf ? " an" : ""}`} data-testid="kopf-menue" aria-expanded={auf} title={tr("Menü (Datei, Bearbeiten, Ansicht, Hilfe)")} onClick={() => menueUmschalten(auf)}>
          {tr("☰ Menü")}
        </button>
        <button class="gf-knopf" data-testid="rueckgaengig" data-befehl="bearbeiten.rueckgaengig" disabled={!kannZurueck.value || f} onClick={rueckgaengig} title={f ? FERN_SPERRE : schrittName.value.zurueck ? tr`Rückgängig: ${schrittName.value.zurueck}` : tr("Rückgängig")}>
          {tr("↶ Rückgängig")}
        </button>
        <button class={`gf-knopf${hilfeOffen.value ? " an" : ""}`} data-testid="gf-hilfe" data-befehl="hilfe.zeigen" data-hilfe-knopf aria-expanded={!!hilfeOffen.value} onClick={() => (hilfeOffen.value ? hilfeSchliessen() : hilfeZeigen())}>
          {tr("? Hilfe")}
        </button>
        <Fensterknoepfe />
      </span>
    </header>
  );
}

// ── Links: Nächster Schritt · Was möchtest du tun? · Fertige Teile ───────────────────────────────────────────────
// Ein Doppelklick startet höchstens einmal: nach dem ersten Klick verschwindet die Karte und die Listen darunter rücken
// hoch – der zweite Klick träfe sonst das Werkzeug, das erst jetzt unter dem Zeiger liegt. Der zweite Klick (und jeder
// weitere) an derselben Stelle zählt darum nicht; ein einzelner Klick, auch kurz danach auf eine andere Stelle, wirkt wie immer.
const nurEinKlick = (e: MouseEvent) => {
  if (e.detail > 1) {
    e.stopPropagation();
    e.preventDefault();
  }
};

// Rollt die rollenden Spalten um die Karte so weit, dass ihre Oberkante zu sehen ist (die Karte steht oben in der Spalte,
// die Übung und das Hochscrollen der Liste rollen sie sonst aus dem Bild)
const KARTE_LUFT = 8; // px über der Karte
function karteZeigen(karte: HTMLElement | null) {
  if (!karte || typeof getComputedStyle === "undefined") return;
  for (let p = karte.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight <= p.clientHeight) continue;
    const rollt = getComputedStyle(p).overflowY;
    if (rollt !== "auto" && rollt !== "scroll") continue;
    const k = karte.getBoundingClientRect();
    const r = p.getBoundingClientRect();
    if (k.top < r.top || k.bottom > r.bottom) p.scrollTop += k.top - r.top - KARTE_LUFT;
  }
}

export function NaechsterSchritt() {
  const hinweise = useHinweise();
  const z = zustand.value;
  const art = useFlaechenArt(z);
  // Merkt sich den letzten wirklich geschriebenen Export (für „Fertig zum Drucken?“); läuft, solange Geführt gezeigt wird
  useEffect(() => exportBeobachten(exportGeschrieben), []);
  const wahl = auswahlLage(z, art);
  const { vorhanden, sichtbar, zeichnungen, exportierbar } = sichtbareTeile(z.szene.objekte.values());
  // Ebene Fläche am gewählten Teil: nur aus der schon vorhandenen Kern-Info (die Hinweise holen sie ohnehin) – ohne sie unbekannt
  const gewaehltesTeil = wahl.koerper.length === 1 ? z.szene.objekte.get(wahl.koerper[0]) : undefined;
  const info = gewaehltesTeil && "handle" in gewaehltesTeil ? infoFertig(gewaehltesTeil.handle) : undefined;
  // Geschlossen: aus den gezeichneten Flächen, die die App ohnehin bestimmt – keine eigene Anfrage beim Zeichnen. Wann
  // gefragt wird und was gilt, solange die Flächen neu bestimmt werden, sagt geschlossenFuer (app/naechster.ts)
  const geschlossenAus = useMemo(geschlossenMerken, []);
  const geschlossen = geschlossenFuer(geschlossenAus, z.szene.objekte.values(), { teile: sichtbar, zeichnungen }, { rechnet: regionenRechnen, flaechen: regionen });
  const lage = { teile: sichtbar, zeichnungen, vorhanden, druckbar: exportierbar, stand: szenenStand(z.szene), ebeneFlaeche: info ? info.flaechen.some((f) => f.typ === "eben") : undefined, geschlossen, gewaehlt: wahl.lage, zuletzt: zuletzt.value, laeuft: !!aktiv.value, uebung: uebungStand.value !== null, gebaut: (id: string) => !!befehl(id)?.ausfuehren };
  // Hinweise mit Knopf gehen vor; sonst der Vorschlag, wenn er nicht weggeklickt ist – während der Übung keins von beiden
  const { hinweis: h, vorschlag } = karteFuer(naechsterSchritt(hinweise), lage);
  const v = vorschlag && weggeklickt.value !== vorschlagSchluessel(vorschlag, lage) ? vorschlag : null;
  // Erscheint die Karte oder wechselt sie die Art (nicht bei jeder Änderung der Szene – wer weiter unten arbeitet, behält
  // seine Stelle), muss sie zu sehen sein – auch, wenn sie nach dem Ende der Übung wiederkommt (währenddessen gibt es keine).
  const karte = useRef<HTMLDivElement>(null);
  const kartenArt = h ? `hinweis:${h.id}` : v ? `vorschlag:${v.id}` : "";
  useEffect(() => {
    if (kartenArt) karteZeigen(karte.current);
  }, [kartenArt]);
  if (h)
    return (
      <div class="gf-schritt" data-testid="naechster-schritt" ref={karte} onClickCapture={nurEinKlick}>
        <span class="gf-label akzent">{tr("NÄCHSTER SCHRITT")}</span>
        <span class="gf-schritt-titel" data-testid="naechster-schritt-titel">{h.titel}</span>
        <span class="gf-schritt-text">{h.text}</span>
        <button class="knopf-primaer gf-schritt-knopf" data-testid="naechster-schritt-knopf" disabled={fern()} title={fern() ? FERN_SPERRE : undefined} onClick={() => hinweisBeheben(h)}>
          {h.aktion!.name}
        </button>
      </div>
    );
  if (!v) return null;
  const k = v.knopf;
  return (
    <div class="gf-schritt" data-testid="naechster-schritt" ref={karte} onClickCapture={nurEinKlick}>
      <span class="gf-label akzent">{tr("NÄCHSTER SCHRITT")}</span>
      <span class="gf-schritt-titel" data-testid="naechster-schritt-titel">{v.titel}</span>
      <span class="gf-schritt-text">{v.text}</span>
      {k && (
        <button class="knopf-primaer gf-schritt-knopf" data-testid="naechster-schritt-knopf" data-vorschlag={k.befehl} data-tip-name={k.name} data-tip={beschreibungDa(befehl(k.befehl)) ?? v.text} disabled={fern()} title={fern() ? FERN_SPERRE : undefined} onClick={() => void nutzerStarten(k.befehl, k.parameter)}>
          {k.name}
        </button>
      )}
      <button class="gf-knopf" data-testid="naechster-schritt-weg" title={tr("Diesen Vorschlag ausblenden, bis sich etwas ändert")} onClick={() => (weggeklickt.value = vorschlagSchluessel(v, lage))}>
        {tr("Nicht jetzt")}
      </button>
    </div>
  );
}

const TUN_MAX = 7;
export function WasTun() {
  const z = zustand.value;
  const art = useFlaechenArt(z);
  const liste = kontextWerkzeuge(auswahlLage(z, art), alleBefehle(), anordnungAktiv.value).slice(0, TUN_MAX);
  return (
    <div class="gf-block" data-testid="was-tun" onClickCapture={nurEinKlick}>
      <span class="gf-label">{tr("WAS MÖCHTEST DU TUN?")}</span>
      <div class="gf-liste">
        {liste.map((b) => (
          <AlltagZeile key={b.id} b={b} testid={`gf-${b.id}`} />
        ))}
      </div>
    </div>
  );
}

// Fertige Teile: Grundkörper und Vorlagen als Chips; die ersten sechs, der Rest über „+ N weitere“ in der Suche
const FERTIG_ZUERST = ["erzeuger.gehaeuse", "gridfinity.behaelter", "bauteile.drehknopf", "koerper.quader", "koerper.zylinder", "erzeuger.text"];
export const FERTIG_SICHTBAR = 6;
export function fertigeTeile() {
  const bausteine = alleBefehle().filter((b) => b.typ === "baustein" && (b.ausfuehren || b.direkt));
  const rang = (id: string) => (FERTIG_ZUERST.includes(id) ? FERTIG_ZUERST.indexOf(id) : FERTIG_ZUERST.length);
  return [...bausteine].sort((a, b) => rang(a.id) - rang(b.id));
}
export function FertigeTeile() {
  const alle = fertigeTeile();
  const sichtbar = alle.slice(0, FERTIG_SICHTBAR);
  const rest = alle.length - sichtbar.length;
  return (
    <div class="gf-block" data-testid="fertige-teile" onClickCapture={nurEinKlick}>
      <span class="gf-label">{tr("FERTIGE TEILE")}</span>
      <div class="gf-chips">
        {sichtbar.map((b) => (
          <button key={b.id} class="gf-chip" data-testid={`fertig-${b.id}`} data-befehl={b.id} title={beschreibungDa(b)} onClick={() => void nutzerStarten(b.id)}>
            {b.name}
          </button>
        ))}
        {rest > 0 && (
          <button
            class="gf-chip mehr"
            data-testid="fertige-mehr"
            onClick={() => ((sucheNurBausteine.value = true), (sucheOffen.value = true))}
          >
            {tr`+ ${rest} weitere`}
          </button>
        )}
      </div>
    </div>
  );
}

// ── Rechts: Dein Teil · Hinweise · Befehl-Panel (· Exportieren) ───────────────────────────────────────────────────
export function DeinTeil() {
  const { z, id, o, info, groesse } = useAuswahlObjekt();
  const gesamt = useGesamtGroesse();
  const teile = z.auswahl.teile.length;
  const n = z.auswahl.objekte.length;
  let name = "";
  let art = "";
  let masse: Vec3 | null = null;
  if (teile > 0) {
    name = `${teile} ${z.auswahl.teile[0].art === "kante" ? (teile === 1 ? tr("Kante") : tr("Kanten")) : teile === 1 ? tr("Fläche") : tr("Flächen")}`;
    art = tr("gewählt");
  } else if (id) {
    name = o?.name ?? tr("Gezeichnete Fläche"); // eine Region – so heißt sie nur in der Werkstatt (befehle/woerter.ts)
    art = o ? ART_NAME[o.art] : tr("Fläche");
    masse = groesse;
  } else if (n > 1) {
    name = tr`${n} Teile`;
    art = tr("gewählt");
    masse = gesamt;
  }
  return (
    <section class="gf-teil" data-testid="dein-teil">
      <span class="gf-label">{tr("DEIN TEIL")}</span>
      {name === "" ? (
        <span class="gf-leer" data-testid="dein-teil-leer">{tr("Noch nichts gewählt – klick ein Teil im Modell an.")}</span>
      ) : (
        <>
          <div class="gf-teil-kopf">
            <span class="gf-teil-name" data-testid="dein-teil-name">{name}</span>
            <span class="gf-teil-art">{art}</span>
          </div>
          {masse && (
            <div class="gf-kacheln" data-testid="dein-teil-masse">
              {([tr("Breite"), tr("Tiefe"), tr("Höhe")] as const).map((l, i) => (
                <span key={l} class="gf-kachel">
                  <span class="gf-kachel-name">{l}</span>
                  <span class="gf-kachel-wert">{zahl(masse![i])} mm</span>
                </span>
              ))}
            </div>
          )}
          {id && info && (info.volumen > 0 || info.flaeche > 0) && (
            <span class="gf-teil-zeile" data-testid="dein-teil-volumen">
              {info.volumen > 0 && tr`Volumen ${zahl(info.volumen / 1000, 1)} cm³`}
              {info.volumen > 0 && info.flaeche > 0 && " · "}
              {info.flaeche > 0 && tr`Oberfläche ${zahl(info.flaeche / 100, 0)} cm²`}
            </span>
          )}
        </>
      )}
    </section>
  );
}

export function HinweiseListe() {
  const liste = useHinweise();
  return (
    <section class="gf-hinweise" data-testid="hinweise">
      <span class="gf-label">{tr("HINWEISE")}</span>
      {liste.length === 0 ? (
        <span class="gf-keine" data-testid="keine-hinweise"><span class="gf-punkt ok" />{tr("Keine Hinweise")}</span>
      ) : (
        <div class="gf-liste-hinweise">
          {liste.map((h) => (
            <div key={h.id} class={`gf-hinweis ${h.schwere}`} data-testid={`hinweis-${h.id}`}>
              <span class={`gf-punkt ${h.schwere}`} />
              <span class="gf-hinweis-text">{h.text}</span>
              {h.aktion && (
                <button class="gf-beheben" data-testid={`beheben-${h.id}`} disabled={fern()} title={fern() ? FERN_SPERRE : h.aktion.name} onClick={() => hinweisBeheben(h)}>
                  {tr("Beheben")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// Das Regler-Panel des laufenden Befehls (Seitenfelder), in Geführt unter den Hinweisen statt in einem Reiter
export function BefehlPanel() {
  const pf = panelAnforderung();
  return hatPanel(pf) ? <ReglerPanel f={pf!} /> : null;
}

// ── Status: Maushilfe · Einheit ───────────────────────────────────────────────────────────────────────────────────
export function StatusGefuehrt() {
  return (
    <footer class="status2 gf-status" data-testid="gf-status">
      <span>{tr("Klick: auswählen")}</span>
      <span data-testid="maushilfe">{PRESET_NAMEN[einstellungen.value.maus].text}</span>
      <SkizzenStatus />
      <FernStatus />
      <span class="rechts">{einstellungen.value.einheit === "zoll" ? tr("Alles in Zoll") : tr("Alles in Millimetern")}</span>
    </footer>
  );
}

// ── Pins am Modell ─────────────────────────────────────────────────────────────────────────────────────────────────
// Geführt: höchstens 3 Warnungen immer. Werkbank: nur die Hinweise der gewählten Teile und nur nach „Ansehen ›“ (bis Esc
// oder Auswahlwechsel). Jeder Pin hängt oben an der Mitte der Welt-Hülle seines Objekts; ausgeblendete haben keinen.
export const pinsAn = signal(false);

export function Pins() {
  const istGefuehrt = anordnungAktiv.value === "gefuehrt";
  const z = zustand.value;
  const alle = useHinweise();
  const [, neu] = useState(0);
  void kameraTakt.value;
  const auswahl = z.auswahl.objekte.join("|");
  useEffect(() => {
    pinsAn.value = false;
  }, [auswahl]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !aktiv.peek() && (pinsAn.value = false);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      pinsAn.value = false;
    };
  }, []);
  const a = aktiveAnsicht2();
  const flaeche = typeof document === "undefined" ? undefined : document.querySelector(".ansicht2")?.getBoundingClientRect();
  if (!a || !flaeche) return null;
  const sichtbar = istGefuehrt ? alle : pinsAn.value ? alle.filter((h) => z.auswahl.objekte.includes(h.objekt)) : [];
  const pins = pinsAuswahl(sichtbar).flatMap((h) => {
    const o = z.szene.objekte.get(h.objekt);
    if (!o || !o.sichtbar || (o.art !== "koerper" && o.art !== "netz")) return [];
    const huelle = huelleVon(o, () => neu((n) => n + 1));
    if (!huelle) return [];
    const p = a.projizieren([(huelle.min[0] + huelle.max[0]) / 2, (huelle.min[1] + huelle.max[1]) / 2, huelle.max[2]]);
    if (!p || p.x < flaeche.left + 20 || p.x > flaeche.right - 20 || p.y < flaeche.top + 90 || p.y > flaeche.bottom - 12) return [];
    return [{ h, x: p.x, y: p.y }];
  });
  if (!pins.length) return null;
  return (
    <div class="pins" data-testid="pins">
      {pins.map(({ h, x, y }) => (
        <div key={h.id} class="pin" style={{ left: `${x}px`, top: `${y}px` }} data-testid={`pin-${h.id}`}>
          <span class="pin-punkt" />
          <span class="pin-linie" />
          <div class="pin-karte">
            <span class="pin-titel">{h.titel}</span>
            <span class="pin-text">{h.text}</span>
            {h.aktion && (
              <button class="pin-beheben" data-testid={`pin-beheben-${h.id}`} disabled={fern()} onClick={() => hinweisBeheben(h)}>
                {tr("Beheben ›")}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
