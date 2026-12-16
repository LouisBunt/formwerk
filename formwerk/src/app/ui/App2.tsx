// Gerüst der Oberfläche 2.0: Titelleiste · Befehlsleiste · (Werkzeuge+Outliner |
// Ansicht | Eigenschaften) · Statusleiste. Keine Schrittführung mehr – stattdessen Befehlssuche, Hinweiszeile
// je Befehlszustand und Vorschläge aus der Auswahl.

import { MessenPanel } from "./MessenPanel.tsx";
import { SkizzenChip, SkizzenStatus, SkizzenZeichen } from "./Skizze.tsx";
import { FreiformPanel } from "./Freiform.tsx";
import { type RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { aktiv, anforderung, meldung, MELDUNG_DAUER } from "../../befehle/rahmen.ts";
import { inGefuehrt } from "../../befehle/fassung.ts";
import { ansichtBinden2, aktiveAnsicht2, zeichnet, zeiger, type ZeigerFang } from "../ansicht/bindung2.ts";
import { fangHilfe } from "../ansicht/fang.ts";
import { Ansicht2 } from "../ansicht/ansicht2.ts";
import { ZAHLENMODUS_IDS } from "../ansicht/ziehen.ts";
import { rasterSchritt, zugAnzeige } from "../hilfen.ts";
import { rasterText } from "../ansicht/raster.ts";
import { Lineal } from "./Lineal.tsx";
import { LINEAL_LINKS } from "../ansicht/lineal.ts";
import { SPEED_LINES, weltVon } from "../../stil/farbwelten.ts";
import { Masse } from "./Masse.tsx";
import { KoerperMasse } from "./KoerperMasse.tsx";
import { aufEbeneProjizieren } from "../../werkzeuge/mathe.ts";
import { tasteGedrueckt } from "../tastatur.ts";
import { type AuswahlModus, auswahlModus, berechnung, kernBereit, zustand } from "../zustand.ts";
import { BerechnungsBand } from "./BerechnungsBand.tsx";
import { LeistungsHud } from "./LeistungsHud.tsx";
import { ReliefVorschau } from "../../relief/ReliefVorschau.tsx";
import { Befehlssuche } from "./Befehlssuche.tsx";
import { Befehlsleiste, Kopf, Titelleiste } from "./Kopf.tsx";
import { Outliner, RechteSpalte, Szenenbaum, Werkzeuge } from "./Seiten.tsx";
import { Band, Reiter } from "./Band.tsx";
import { FernStatus } from "./FernStatus.tsx";
import { RezeptRegal } from "./RezeptRegal.tsx";
export { FernStatus };
import { Verlauf } from "./Verlauf.tsx";
import { AgentLeiste } from "../live/Leiste.tsx";
import { AgentZeiger } from "../live/Zeiger.tsx";
import { BefehlPanel, DeinTeil, FertigeTeile, HinweiseListe, KopfGefuehrt, NaechsterSchritt, Pins, StatusGefuehrt, WasTun } from "./Gefuehrt.tsx";
import { NavigationsWuerfel } from "./Navigation.tsx";
import { FensterInsel, KontextInsel, KopfInsel, Maushilfe, Objektkarte, StatusChip, SucheInsel, Werkzeugleiste } from "./Werkbank.tsx";
import { SchnittEtikett, SchnittFrei, Schnittregler } from "./Schnitt.tsx";
import { schnitt } from "../ansicht/schnitt.ts";
import { nutzerStarten } from "../tastatur.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { ANORDNUNGEN, type Element, INSELORTE, RAHMENORTE } from "./leisten.ts";
import { Docks, fensterMessen, panelGroessen, Schwebende } from "./Panels.tsx";
import { RAND_ORT, rasterMitPanels } from "./panels.ts";
// App-Rahmen: Menü, Startfenster, Einstellungen, Autosave, Thema
import { effect } from "@preact/signals";
import { testmodus, willkommenTest } from "../../diagnose/testschnittstelle.ts";
import { einstellungen, massText, thema } from "../../zustand/einstellungen.ts";
import { rahmenStarten, vorschaubildQuelle, wiederherstellung } from "../projekt.ts";
import { startfensterOffen } from "../tastatur.ts";
import { EinstellungenFenster, groesseAnwenden, themaAnwenden } from "./Einstellungen.tsx";
import { ParameterFenster } from "./ParameterFenster.tsx";
import { UeberFenster } from "./Menue.tsx";
import { erstwahl } from "../../plugins/erstwahl-zustand.ts";
import { erstwahlAnbieten } from "../../plugins/regal.ts";
import { ErstwahlFenster } from "./Erstwahl.tsx";
import { WillkommenFenster, willkommenWeichtFernsteuerung } from "./Willkommen.tsx";
import { NachfrageFenster, Startfenster } from "./Startfenster.tsx";
import { KontextMenue } from "./Kontextmenue.tsx";
import { UpdateDialog, UpdateHinweis } from "./UpdateHinweis.tsx";
// 1.0 Hilfe: Tooltips, Hilfe-Fenster, Einführung, Leerzustand
import { Tooltip } from "./Tooltip.tsx";
import { HilfeFenster } from "./Hilfe.tsx";
import { Einfuehrung, LeerHinweis } from "./Einfuehrung.tsx";
import { Uebung } from "./Uebung.tsx";
import { einfuehrungBeimStart, tourSchritt, tourStarten, willkommenBeimStart, willkommenOffen } from "../hilfe/zustand.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { gebiet, tr } from "../../sprache/sprache.ts";

// Wortlaut der Werkstatt, Werkbank und Klassisch (befehle/fassung.ts) – „Geführt“ sagt es in Alltagssprache
const WERKSTATT_TEXTE = { start: tr("Kern startet …") } as const;

const MODI: [AuswahlModus, string, string][] = [
  ["koerper", tr("Körper"), "1"],
  ["flaeche", tr("Fläche"), "2"],
  ["kante", tr("Kante"), "3"],
  ["kurve", tr("Kurve"), "4"],
];

// Auswahl-Modus als Chips. Geführt: „Ganze Teile · Flächen · Kanten“ (Kurve nur über die Taste 4, solange sie nicht gewählt ist)
const MODI_ALLTAG: Record<AuswahlModus, string> = { koerper: tr("Ganze Teile"), flaeche: tr("Flächen"), kante: tr("Kanten"), kurve: tr("Kurven") };
function AuswahlLeiste() {
  const gefuehrt = anordnungAktiv.value === "gefuehrt";
  return (
    <div class="hud2 modi" role="toolbar" aria-label={tr("Auswahl-Modus")}>
      {MODI.filter(([m]) => !gefuehrt || m !== "kurve" || auswahlModus.value === "kurve").map(([m, name, taste]) => (
        <button key={m} class={`chip${auswahlModus.value === m ? " an" : ""}`} onClick={() => (auswahlModus.value = m)} title={tr`${name} wählen (${taste})`}>
          {gefuehrt ? (
            MODI_ALLTAG[m]
          ) : (
            <>
              {name} <kbd>{taste}</kbd>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

function Ansichten() {
  const gefuehrt = anordnungAktiv.value === "gefuehrt";
  const liste = gefuehrt
    ? ([[tr("Schräg"), "iso"], [tr("Vorne"), "vorne"], [tr("Oben"), "oben"]] as const)
    : ([[tr("Iso"), "iso"], [tr("Vorne"), "vorne"], [tr("Oben"), "oben"], [tr("Rechts"), "rechts"]] as const);
  const tip = (v: string, l: string) => {
    const t = tasteFuer(`ansicht.${v}`);
    return tr`Ansicht ${l}${t ? ` (${t.replace("⇧+", "⇧")})` : ""}`;
  };
  return (
    <div class="hud2 ansichten2">
      {liste.map(([l, v]) => (
        <button key={v} class="chip" data-tip={tip(v, l)} onClick={() => aktiveAnsicht2()?.ansicht(v)}>
          {l}
        </button>
      ))}
      {!gefuehrt && (
        <button class="chip" data-befehl="ansicht.alles" onClick={() => aktiveAnsicht2()?.alles()} title={tr("Alles zeigen (Pos1)")}>
          ⛶
        </button>
      )}
    </div>
  );
}

// Maß-HUD am Cursor: Fang und Werte relativ zum Bezugspunkt. Ferngesteuert nicht: die Maus des Zuschauers
// beantwortet dann nichts (bindung2.ts), Maße an ihr wären irreführend.
function MassHud() {
  const z = zeiger.value;
  const f = anforderung.value;
  if (!z || !f?.punkt || !z.p || f.zugEbene || aktiv.value?.quelle === "fern") return null; // Bewegung: ZugHud
  const b = f.basis;
  // In der Zeichenebene gemessen: ein Fang außerhalb (Ecke oben auf einem Körper) zählt mit seinem Lot – der
  // Befehl zeichnet ihn dort hin
  const p = f.zeichenEbene && b ? aufEbeneProjizieren(f.zeichenEbene, z.p) : z.p;
  const d = b ? [p[0] - b[0], p[1] - b[1], p[2] - b[2]] : null;
  const zahl = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 2, minimumFractionDigits: 1 });
  const zeilen = f.achse
    ? [`${zahl(Math.hypot(...(d ?? [0, 0, 0])) || ((z.p[0] - f.achse.ursprung[0]) * f.achse.richtung[0] + (z.p[1] - f.achse.ursprung[1]) * f.achse.richtung[1] + (z.p[2] - f.achse.ursprung[2]) * f.achse.richtung[2]))} mm`]
    : d
      ? [`Δ ${zahl(d[0])} · ${zahl(d[1])}${Math.abs(d[2]) > 1e-6 ? ` · ${zahl(d[2])}` : ""}`, `↔ ${zahl(Math.hypot(d[0], d[1], d[2]))} mm`]
      : [`${zahl(z.p[0])} · ${zahl(z.p[1])} · ${zahl(z.p[2])}`];
  return (
    <div class="mass-hud" style={{ left: `${z.x + 18}px`, top: `${z.y + 14}px` }}>
      {z.fang && <span class="fang" data-testid="fang-text">{z.fang.text}</span>}
      {zeilen.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
  );
}

// Fangsymbol im Bildschirmraum: 14 px am gefangenen Punkt, Farbe --ansicht-fang; Raster ohne Symbol. Dazu die
// Merkpunkte der Hilfslinien als kleine Kreuze. Ferngesteuert nicht (wie MassHud).
const SYMBOL: Record<string, string> = {
  Ecke: "M-5 -5H5V5H-5Z", // □
  Zentrum: "M-5.5 0A5.5 5.5 0 1 0 5.5 0A5.5 5.5 0 1 0 -5.5 0", // ○
  Mitte: "M0 -5.5L5.5 4.5H-5.5Z", // △
  Schnitt: "M-5 -5L5 5M-5 5L5 -5", // ×
  Kante: "M0 -6L6 0L0 6L-6 0Z", // ◇
  Fläche: "M-6 4L-3 -4H6L3 4Z", // ▱
  Hilfslinie: "M-7 0H-4M-1.5 0H1.5M4 0H7", // ┄
  HilfslinienSchnitt: "M-3 -6V6M3 -6V6M-6 -3H6M-6 3H6", // ⌗
};
const symbolFuer = (f: ZeigerFang) => (f.art === "Hilfslinie" && f.text.startsWith(tr("Schnitt")) ? "HilfslinienSchnitt" : f.art); // sprache: fest (Vergleich mit dem übersetzten Text)
function FangSymbol() {
  const z = zeiger.value;
  const merk = fangHilfe.value.merkpunkte;
  if (!z || aktiv.value?.quelle === "fern") return null;
  const a = aktiveAnsicht2();
  const kreuze = a ? merk.flatMap((p) => a.projizieren(p) ?? []) : [];
  const f = z.fang;
  const pfad = f ? SYMBOL[symbolFuer(f)] : undefined;
  if (!pfad && !kreuze.length) return null;
  return (
    <svg class="fang-symbol" aria-hidden="true">
      {kreuze.map((k, i) => (
        <path key={i} class="merkpunkt" d={`M${k.x - 4} ${k.y - 4}L${k.x + 4} ${k.y + 4}M${k.x - 4} ${k.y + 4}L${k.x + 4} ${k.y - 4}`} />
      ))}
      {f && pfad && <path class="symbol" data-testid="fang-symbol" data-art={f.art} transform={`translate(${f.x} ${f.y})`} d={pfad} />}
    </svg>
  );
}

// Zahl am Cursor beim Ziehen und Verschieben (ersetzt den Zug-HUD der Ansicht): „X +12,4 mm  · fein“, getippt
// hervorgehoben. Liegt in der Ansicht (position: absolute) und wandert mit ihr.
function ZugHud({ ansicht }: { ansicht: RefObject<HTMLElement | null> }) {
  const z = zeiger.value;
  const a = zugAnzeige.value;
  if (!a || !z || aktiv.value?.quelle === "fern") return null;
  const r = ansicht.current?.getBoundingClientRect();
  return (
    <div class={`zug-hud${a.getippt ? " getippt" : ""}`} data-testid="zug-hud" style={{ left: `${z.x - (r?.left ?? 0) + 18}px`, top: `${z.y - (r?.top ?? 0) + 14}px` }}>
      {a.text}
    </div>
  );
}

// Klick ohne Zug auf einen Gizmo-Griff: Zahlenmodus – das Feld bekommt gleich den Fokus („Pfeil Z klicken, 10 ⏎“)
function useZahlFokus() {
  const f = anforderung.value;
  const zahl = !!f && !f.punkt && f.felder.length > 0 && ZAHLENMODUS_IDS.has(aktiv.value?.id ?? "");
  useEffect(() => {
    if (!zahl) return;
    const r = requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".befehlsleiste .feld input")?.focus());
    return () => cancelAnimationFrame(r);
  }, [zahl, f]);
}

function Meldung() {
  const m = meldung.value;
  useEffect(() => {
    if (!m) return;
    const dauer = MELDUNG_DAUER[m.art];
    if (dauer === null) return; // Fehler und Warnungen bleiben, bis man weiterarbeitet (Befehl, Esc, Klick)
    const t = setTimeout(() => meldung.value === m && (meldung.value = null), dauer);
    return () => clearTimeout(t);
  }, [m]);
  if (!m) return null;
  return (
    <div class={`meldung2 ${m.art}`} role="status" onClick={() => (meldung.value = null)}>
      {m.text}
    </div>
  );
}

// „Exportieren“ unten in der rechten Spalte (Werkstatt, Geführt): erhabener Primärknopf, öffnet den Export-Befehl
function Exportieren() {
  const g = anordnungAktiv.value === "gefuehrt";
  return (
    <div class="export-block">
      <button class="knopf-primaer" data-testid="export-knopf" data-befehl="datei.exportieren"
        onClick={() => void nutzerStarten("datei.exportieren", g ? { slicer: true } : undefined)}
        title={g ? tr("Speichert alle sichtbaren Teile als 3MF – die Datei öffnet jeder Slicer") : tr("Exportieren (STL, 3MF, STEP …)")}>
        {g ? tr("Für den Slicer speichern") : tr("Exportieren")} <span aria-hidden="true">⇪</span>
      </button>
      <span class="export-unter">{tr("STL, 3MF, STEP …")}</span>
    </div>
  );
}

// Elemente der Anordnungen (leisten.ts): jedes ist einmal gebaut und steht in allen Anordnungen, die es nennen
function ElementAnsicht({ el }: { el: Element }) {
  switch (el) {
    case "titel":
      return <Titelleiste />;
    case "befehlsleiste":
      return <Befehlsleiste />;
    case "werkzeuge":
      return <Werkzeuge />;
    case "outliner":
      return <Outliner />;
    case "kopf":
      return <Kopf />;
    case "reiter":
      return <Reiter />;
    case "band":
      return <Band />;
    case "szene":
      return <Szenenbaum titel={anordnungAktiv.value === "gefuehrt" ? tr("DEINE TEILE") : tr("SZENE")} />;
    case "rechte-spalte":
      return <RechteSpalte form={anordnungAktiv.value === "werkstatt" ? "werkstatt" : "klassisch"} />;
    case "export":
      return <Exportieren />;
    case "rezepte":
      return <RezeptRegal form={anordnungAktiv.value === "gefuehrt" ? "gefuehrt" : anordnungAktiv.value === "werkbank" ? "karte" : "spalte"} />;
    case "messen":
      return <MessenPanel />;
    case "verlauf":
      return <Verlauf />;
    case "befehlskarte":
      return <Befehlsleiste form="karte" />;
    case "schnitt-etikett":
      return <SchnittEtikett />;
    case "schnittregler":
      return <Schnittregler />;
    case "status":
      return <Statusleiste werkstatt={anordnungAktiv.value === "werkstatt"} />;
    case "modus":
      return <AuswahlLeiste />;
    case "ansichten":
      return <Ansichten />;
    case "kopf-insel":
      return <KopfInsel />;
    case "suche":
      return <SucheInsel />;
    case "fenster-insel":
      return <FensterInsel />;
    case "werkzeugleiste":
      return <Werkzeugleiste />;
    case "objektkarte":
      return <Objektkarte />;
    case "kontext-insel":
      return <KontextInsel />;
    case "status-chip":
      return <StatusChip />;
    case "maushilfe":
      return <Maushilfe />;
    case "kopf-gefuehrt":
      return <KopfGefuehrt />;
    case "naechster-schritt":
      return <NaechsterSchritt />;
    case "tun":
      return <WasTun />;
    case "fertige-teile":
      return <FertigeTeile />;
    case "dein-teil":
      return <DeinTeil />;
    case "hinweise":
      return <HinweiseListe />;
    case "befehl-panel":
      return <BefehlPanel />;
    case "status-gefuehrt":
      return <StatusGefuehrt />;
    case "pins":
      // In „Geführt“ dazu der Würfel mit beschrifteten Seiten (statt der Achsen-Kugeln der Ansicht)
      return <><Pins />{anordnungAktiv.value === "gefuehrt" && <NavigationsWuerfel />}</>;
    default:
      return null;
  }
}

// Inseln: schweben über der 3D-Fläche (Orte ol … ur), Lage je Anordnung im Stil (anordnungen.css)
function Inseln() {
  const a = ANORDNUNGEN[anordnungAktiv.value];
  const eigenerSchnitt = Object.values(a.orte).some((l) => l?.includes("schnittregler")); // Werkstatt hat ihn fest, sonst schwebt er nur bei eingeschaltetem Schnitt
  return (
    <>
      {!eigenerSchnitt && schnitt.value.an && <SchnittFrei />}
      {INSELORTE.flatMap((ort) => {
        const els = a.orte[ort];
        return els
          ? [
              <div key={ort} class={`insel insel-${ort}`} data-ort={ort}>
                {els.map((el) => (
                  <ElementAnsicht key={el} el={el} />
                ))}
              </div>,
            ]
          : [];
      })}
    </>
  );
}

// Speed-Lines: Striche am Rand der 3D-Fläche, nur in Farbwelten, die welche haben (Schwarz & Lavendel), und nur, wenn
// eingeschaltet. Links beginnen sie am Lineal. Sie sind HTML und erscheinen darum nie im Vorschau- oder Fern-Bild.
function SpeedLinesAnsicht() {
  const t = thema.value;
  if (!weltVon(t).speedLines || !t.speedLines) return null;
  const links = einstellungen.value.linealZeigen ? LINEAL_LINKS + 1 : 0;
  return (
    <div class="speed-lines" data-testid="speed-lines" aria-hidden="true">
      {SPEED_LINES.map((s, i) => (
        <span
          key={i}
          class="speed-line"
          style={{ [s.seite === "links" ? "left" : "right"]: s.seite === "links" ? `${links}px` : 0, [s.von === "oben" ? "top" : "bottom"]: `${s.prozent}%`, width: `${s.laenge}px`, height: `${s.dicke}px`, background: s.farbe, opacity: s.deckkraft }}
        />
      ))}
    </div>
  );
}

function Ansichtsbereich2() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const a = new Ansicht2(ref.current);
    const los = ansichtBinden2(a);
    return () => (los(), a.beenden());
  }, []);
  const leer = zustand.value.szene.objekte.size === 0;
  useZahlFokus();
  return (
    <main class="ansicht2" ref={ref} data-testid="ansicht" data-lineal={einstellungen.value.linealZeigen ? "an" : "aus"} data-schnitt={schnitt.value.an ? "an" : "aus"}>
      <SpeedLinesAnsicht />
      <Lineal ansicht={ref} />
      <Masse ansicht={ref} />
      <SkizzenZeichen ansicht={ref} />
      <KoerperMasse ansicht={ref} />
      <Inseln />
      <AgentLeiste />
      <MassHud />
      <FangSymbol />
      <ZugHud ansicht={ref} />
      <Meldung />
      <BerechnungsBand />
      <SkizzenChip />
      <FreiformPanel />
      <LeistungsHud />
      <ReliefVorschau />
      {leer && !anforderung.value && kernBereit.value && <LeerHinweis />}
      {/* Scheitert schon der Start ganz, sagt das Band es (mit „Neu starten“) – dann nicht mehr „startet …“ */}
      {!kernBereit.value && berechnung.value.art !== "ausgefallen" && <div class="leer-start2">{inGefuehrt() ? tr("Formwerk startet …") : WERKSTATT_TEXTE.start}</div>}
    </main>
  );
}

function Statusleiste({ werkstatt = false }: { werkstatt?: boolean }) {
  const z = zustand.value;
  const w = z.auswahl;
  const anzahl = w.objekte.length + w.teile.length;
  const eins = w.objekte.length === 1 && w.teile.length === 0 ? z.szene.objekte.get(w.objekte[0])?.name : undefined;
  const modus = MODI.find((m) => m[0] === auswahlModus.value)?.[1];
  const wahl = eins ?? (anzahl > 0 ? tr`${anzahl} gewählt` : tr("Nichts gewählt"));
  // Die Lage der Berechnung auch hier (das Band über der Ansicht hat die Auswege)
  const lage = berechnung.value;
  const kernText = !kernBereit.value ? (lage.art === "ausgefallen" ? tr("Kern ausgefallen") : tr("Kern startet")) : lage.art === "startet" ? tr("Kern startet neu") : lage.art === "ausgefallen" ? tr("Kern ausgefallen") : lage.art === "rechnet" ? tr`Kern rechnet seit ${Math.floor(lage.seitMs / 1000)} s` : tr("Kern bereit");
  const ok = kernBereit.value && (lage.art === "bereit" || lage.art === "rechnet");
  return (
    <footer class={`status2${werkstatt ? " status-werkstatt" : ""}`}>
      {werkstatt ? (
        <span class="s-kern" data-testid="kern-status" data-lage={lage.art}>
          <span class={`s-punkt${ok ? " ok" : ""}`} />
          {kernText}
          {zeichnet.value > 0 ? " · zeichnet …" : ""}
        </span>
      ) : (
        <span data-lage={lage.art}>{kernText}{zeichnet.value > 0 ? " · zeichnet …" : ""}</span>
      )}
      <span>
        {tr`${wahl} · Modus ${modus}`}
      </span>
      <SkizzenStatus />
      <FernStatus />
      <span class="rechts" title={tr`Einheit ${einstellungen.value.einheit === "zoll" ? tr("Zoll") : "mm"} · Fangschritt ${massText(einstellungen.value.raster)}`}>
        {werkstatt && <>{tr("Einheit")} {einstellungen.value.einheit === "zoll" ? tr("Zoll") : "mm"} · </>}
        <span data-testid="raster-status">{tr("Raster")} {rasterText(rasterSchritt.value)}</span> ·{" "}
        <span data-testid="fang-status">{einstellungen.value.fangen ? tr("Fang an · Strg = aus") : tr("Fang aus")}</span>
      </span>
    </footer>
  );
}

// App-Rahmen beim Einhängen: Thema anwenden, Vorschaubild fürs Speichern, Autosave/Nachfrage beim Schließen,
// Startfenster beim Start (nicht im E2E-Testmodus – dort öffnet es nur Datei → Neu) und nach einem Absturz –
// beim allerersten Start statt dessen der Willkommensschritt.
// Das Startfenster geht von selbst zu, sobald die Szene etwas enthält oder ein Befehl startet (auch per Fern).
function useRahmen() {
  useEffect(() => {
    vorschaubildQuelle.holen = async (g) => (await aktiveAnsicht2()?.bildAufnehmen({ breite: g, hoehe: g, ansicht: "iso", einpassen: true }))?.png ?? null;
    const stop = rahmenStarten();
    const test = testmodus();
    // Startfenster (nicht im Testmodus) – beim ersten Start gar nicht: dort steht der Willkommensschritt (ui/Willkommen.tsx)
    const startfenster = () => {
      if (!test && startfensterOffen.peek() === null && ((einstellungen.peek().startfenster && zustand.peek().szene.objekte.size === 0) || wiederherstellung.peek())) startfensterOffen.value = "start";
    };
    // Erster Start: der Willkommensschritt ersetzt Einführung, Erstwahl und Startfenster. Sonst wie bisher: Einführung (falls an),
    // dann die Erstwahl neuer mitgelieferter Plugins, dann das Startfenster
    const danach = () => void erstwahlAnbieten().catch(() => {}).finally(startfenster);
    if (willkommenBeimStart(test, willkommenTest())) willkommenOffen.value = true;
    else if (einfuehrungBeimStart(test)) tourStarten({ danach });
    else danach();
    const los = [
      effect(() => themaAnwenden(thema.value)),
      effect(() => groesseAnwenden(einstellungen.value)), // 1.0 UI-Skalierung und Schriftgröße
      willkommenWeichtFernsteuerung(), // arbeitet ein Client der Fernsteuerung, geht der Willkommensschritt zu
      wiederherstellung.subscribe((w) => {
        // nicht über der Erstwahl (sie öffnet danach selbst das Startfenster)
        if (w && !test && startfensterOffen.peek() === null && tourSchritt.peek() === null && erstwahl.peek() === null && !willkommenOffen.peek()) startfensterOffen.value = "start";
      }),
      effect(() => {
        const z = zustand.value;
        const art = startfensterOffen.value;
        // „projekte“ (Datei → Meine Projekte …) bleibt auch bei offener Szene stehen und schließt nur, wenn ein Befehl startet
        if (art !== null && (aktiv.value || (art === "start" && z.szene.objekte.size > 0))) startfensterOffen.value = null;
      }),
    ];
    return () => {
      stop();
      for (const f of los) f();
      vorschaubildQuelle.holen = null;
    };
  }, []);
}

// Orte, die die Panels als Docks belegen (Panels.tsx); die übrigen Rahmen-Orte rendert App2 wie bisher
const DOCK_ORTE = new Set<string>(Object.values(RAND_ORT));
const elementRendern = (el: Element) => <ElementAnsicht el={el} />;

export function App2() {
  useEffect(() => {
    window.addEventListener("keydown", tasteGedrueckt);
    window.addEventListener("resize", fensterMessen);
    return () => {
      window.removeEventListener("keydown", tasteGedrueckt);
      window.removeEventListener("resize", fensterMessen);
    };
  }, []);
  useRahmen();
  const a = ANORDNUNGEN[anordnungAktiv.value];
  const r = a.raster;
  // Raster aus der Anordnung mit den Docks (Breiten/Höhe aus dem Panel-Layout, unter 1360 px schmaler: Raster.schmal)
  const w = panelGroessen.value;
  const rp = r && w ? rasterMitPanels(r, w) : null;
  const stil = rp ? { gridTemplateColumns: rp.spalten, gridTemplateRows: rp.zeilen, gridTemplateAreas: rp.flaechen.map((z) => `"${z}"`).join(" ") } : undefined;
  // Die Ansicht bleibt als erstes Kind eingehängt (Kamera und WebGL-Kontext überleben den Wechsel der Anordnung);
  // nur die Geschwister und die Inseln ändern sich
  return (
    <div class="app2" data-anordnung={a.id} data-raster={r ? "an" : "aus"} style={stil}>
      <Ansichtsbereich2 key="ansicht" />
      {RAHMENORTE.flatMap((ort) => {
        const els = a.orte[ort];
        return els && !DOCK_ORTE.has(ort)
          ? [
              <div key={ort} class={`ort ort-${ort}`} data-ort={ort}>
                {els.map((el) => (
                  <ElementAnsicht key={el} el={el} />
                ))}
              </div>,
            ]
          : [];
      })}
      <Docks rendern={elementRendern} />
      <Schwebende rendern={elementRendern} />
      <Befehlssuche />
      <EinstellungenFenster />
      <ParameterFenster />
      <Startfenster />
      <UeberFenster />
      <UpdateHinweis />
      <UpdateDialog />
      <NachfrageFenster />
      <ErstwahlFenster />
      <WillkommenFenster />
      <KontextMenue />
      <AgentZeiger />
      <HilfeFenster />
      <Einfuehrung />
      <Uebung />
      <Tooltip />
    </div>
  );
}
