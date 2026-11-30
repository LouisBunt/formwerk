// Titelleiste (Wortmarke, Menüleiste, Fensterknöpfe) und Befehlsleiste (laufender Befehl, Hinweis mit Zusatzinfo,
// Eingabefelder, Optionen und Optionsgruppen, OK/Abbrechen – ohne Befehl: die Kontextleiste und der Weg zur Suche).
// Felder und Gruppen mit ort:"seite" zeigt die rechte Spalte (ReglerPanel.tsx).
// Kontextleiste (befehle/kontext.ts, erzeuger/bearbeiten.ts auswahlKnoepfe): höchstens 9 Werkzeuge zur Auswahl
// aus den Katalog-Daten, ab zwei Körpern Vereinen U, Abziehen von ‚Ziel‘, Schneiden vorn, bei einem Erzeuger
// „Parameter ändern“; ohne Auswahl Rechteck, Kreis, Polylinie, Ebene versetzt, Messen. Ein Klick startet das Werkzeug.
//
// Felder der Leiste: Zahlenfelder (.feld – tastatur.ts tippt hinein und schickt sie mit Enter als „werte“),
// das erste Textfeld (Enter schickt „text“, Gleichheitsregel im Rahmen) und alle übrigen Arten über die
// Bedienelemente des Panels (Regler, Schalter, Datei, weitere Textfelder: antworten ohne Enter mit „feld“).

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  abbrechen,
  aktiv,
  type Anforderung,
  anforderung,
  eingabeZuruecknehmen,
  erweitertTeilen,
  folgeFelder,
  type Feld,
  feldArt,
  feldId,
  feldSchluessel,
  infoZeilen,
  leistenText,
  leistenZahlen,
  kommaHinweis,
  zahlLesen,
  zahlenVerteilen,
} from "../../befehle/rahmen.ts";
import { befehl } from "../../befehle/register.ts";
import { auswahlKnoepfe } from "../../erzeuger/bearbeiten.ts";
import { fernSteuert } from "../../fern/verteiler.ts";
import { plattform } from "../../plattform.ts";
import { VERSION } from "../../version.ts";
import { nutzerStarten, offeneListe, tippPufferNehmen, VORSCHLAG_LISTE } from "../tastatur.ts";
import { projektName, ungespeichert } from "../projekt.ts";
import { kannVor, kannZurueck, kernBereit, rueckgaengig, schrittName, sucheOffen, wiederholen, zustand } from "../zustand.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { kuerzel, Menueleiste } from "./Menue.tsx";
import { vorschlaegePassend } from "./leisten.ts";
import { Wortmarke } from "./Wortmarke.tsx";
import { tasteFuer } from "./Befehlssuche.tsx";
import { infoFertig, infosHalten, infoVon } from "../infos.ts";
import type { FlaechenArt } from "../../befehle/kontext.ts";
import type { Zustand } from "../../szene/szene.ts";
import { HilfeKnopf } from "./Hilfe.tsx";
import { bereichText, FeldSteuerung, feldAnzeige, GruppeAuswahl, LeistenText, letzteFrage, mehrOffen, okDruecken, OptionKnopf, schrittWert, StartwertKnopf, sucheTaste, sucheTasten, zahlText } from "./ReglerPanel.tsx";
import { tr } from "../../sprache/sprache.ts";

// Bisher von hier geholt – die Bedienelemente wohnen jetzt bei den Feldern im Regler-Panel
export { GruppeAuswahl, tasteAnzeige } from "./ReglerPanel.tsx";

// Bedient die Fernsteuerung einen Befehl, sind Rückgängig/Wiederholen gesperrt – wie Strg+Z (tastatur.ts):
// rueckgaengig() bräche den Fernbefehl still ab und änderte den Verlauf unter ihm. Erst Esc, dann rückgängig.
const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");

// Titelleiste: Wortmarke · Menüleiste (Datei, Bearbeiten, Ansicht, Hilfe) · Rückgängig/Wiederholen als
// Schnellknöpfe · Projektname mit ● für ungespeichert · Fensterknöpfe (die Suche sitzt in der Befehlsleiste). Doppelklick maximiert.
export function Titelleiste() {
  const fern = aktiv.value?.quelle === "fern";
  return (
    <header class="titel2" onDblClick={(e) => (e.target as HTMLElement).closest?.("button, nav, .m-liste") === null && plattform.fenster("max")}>
      <span title={`Formwerk ${VERSION}`}>
        <Wortmarke />
      </span>
      <Menueleiste />
      <span class="schnell">
        <button
          data-testid="rueckgaengig"
          data-befehl="bearbeiten.rueckgaengig"
          disabled={!kannZurueck.value || fern}
          onClick={rueckgaengig}
          aria-label={tr("Rückgängig")}
          title={fern ? FERN_SPERRE : schrittName.value.zurueck ? tr`Rückgängig: ${schrittName.value.zurueck}` : ""}
        >
          ↶
        </button>
        <button data-testid="wiederholen" data-befehl="bearbeiten.wiederholen" disabled={!kannVor.value || fern} onClick={wiederholen} aria-label={tr("Wiederholen")} title={fern ? FERN_SPERRE : schrittName.value.vor ? tr`Wiederholen: ${schrittName.value.vor}` : ""}>
          ↷
        </button>
      </span>
      <span class="titel-mitte" data-testid="projektname">
        {projektName.value}
        {ungespeichert.value && <span class="ungespeichert" title={tr`Nicht gespeichert (${kuerzel("datei.speichern") || "Strg+S"})`}> ●</span>}
        <span class="version">{VERSION}</span>
      </span>
      <HilfeKnopf />
      <Fensterknoepfe />
    </header>
  );
}

export function Fensterknoepfe() {
  if (!plattform.istDesktop) return null;
  return (
    <span class="fensterknoepfe">
      <button onClick={() => plattform.fenster("min")} aria-label={tr("Minimieren")} data-tip={tr("Minimieren")}>–</button>
      <button onClick={() => plattform.fenster("max")} aria-label={tr("Maximieren")} data-tip={tr("Maximieren")}>▢</button>
      <button class="zu" onClick={() => plattform.fenster("zu")} aria-label={tr("Schließen")} data-tip={tr("Formwerk schließen")}>✕</button>
    </span>
  );
}

// Tooltip der Suchknöpfe: was sie tun und alle Tasten dafür (wirksame Belegung) – „Leertaste / Strg+K“
export function sucheTipp(): Record<string, string> {
  return { "data-tip-name": tr("Befehl suchen"), "data-tip-taste": sucheTasten().join(" / "), "data-tip": tr("Tippen, was du vorhast – auch englisch. Enter startet den Befehl.") };
}

// Kopf der Werkstatt: Wortmarke mit Version · Menü · „Projekt ●“ in der Mitte · Suchfeld ·
// Fensterknöpfe. Rückgängig/Wiederholen stehen im Verlauf unten (Verlauf.tsx), nicht hier.
export function Kopf() {
  return (
    <header class="titel2 kopf2" data-testid="kopf" onDblClick={(e) => (e.target as HTMLElement).closest?.("button, nav, .m-liste") === null && plattform.fenster("max")}>
      <span class="kopf-marke" title={`Formwerk ${VERSION}`}>
        <Wortmarke />
        <span class="version">{VERSION}</span>
      </span>
      <Menueleiste />
      <span class="titel-mitte" data-testid="projektname">
        {projektName.value}
        {ungespeichert.value && <span class="ungespeichert" title={tr`Nicht gespeichert (${kuerzel("datei.speichern") || "Strg+S"})`}> ●</span>}
      </span>
      <button class="kopf-suche" data-testid="kopf-suche" data-befehl-suche onClick={() => (sucheOffen.value = true)} {...sucheTipp()}>
        <span class="kopf-lupe">⌕</span>{tr("Suchen")}
        <span class="kopf-platz" />
        <kbd>{tr("Leertaste")}</kbd>
      </button>
      <HilfeKnopf />
      <Fensterknoepfe />
    </header>
  );
}

// Getipptes in der Leiste: nur Felder, in die wirklich getippt wurde – die übrigen zeigen den aktuellen Wert des
// Befehls (Maus, Fern-Antwort). Jede neue Frage nach dem Rechnen setzt die Felder auf ihre Vorgaben (wie früher das
// Neu-Einhängen der Felder); eine Ablehnung (neue Frage ohne Lücke) oder eine Mausbewegung lässt Getipptes stehen.
// Gilt nur für diesen Lauf und diesen Feldschlüssel (rahmen.ts feldSchluessel).
interface Getippt {
  schluessel: string;
  lauf: object | null;
  werte: Readonly<Record<string, string>>; // Feld-Id → Text
}

// `f`: die letzte Frage (bleibt beim Rechnen stehen: Felder behalten Fokus und Getipptes, ein Regler bleibt greifbar);
// `rechnet`: die Zahlenfelder sind dann schreibgeschützt – Ziffern, Tab und Enter puffert tastatur.ts für die nächste
// Frage, Enter im Feld bestätigt danach (okDruecken). Das erste Textfeld hält sein Getipptes im Panel-Stand.
function Felder({ f, fern, rechnet }: { f: Anforderung; fern: boolean; rechnet: boolean }) {
  const live = anforderung.value;
  const schluessel = feldSchluessel(f);
  const lauf = aktiv.value; // je Befehlslauf ein neues Objekt
  const [getippt, setGetippt] = useState<Getippt>({ schluessel, lauf, werte: {} });
  const zuvor = useRef<Anforderung | null>(null);
  // Neue Frage nach dem Rechnen (oder die erste) → Felder auf ihre Vorgaben (synchron, bevor die nächste Taste kommt)
  useLayoutEffect(() => {
    const war = zuvor.current;
    zuvor.current = live;
    if (!live || war !== null) return;
    const zahlen = leistenZahlen(live);
    const werte: Record<string, string> = {};
    // In der Lücke vor dieser Frage Getipptes (tastatur.ts) übernehmen: Tab = nächstes Feld, Enter = bestätigen
    const puffer = live.felder.length ? tippPufferNehmen() : "";
    let zeitgeber: ReturnType<typeof setTimeout> | undefined;
    if (puffer) {
      const enter = puffer.endsWith("\n");
      const eingabe = enter ? puffer.slice(0, -1) : puffer;
      eingabe.split("\t").forEach((t, i) => i < zahlen.length && t !== "" && (werte[feldId(zahlen[i])] = t));
      // ohne Enter zeigt die Vorschau gleich das Getippte („R 45“: der Körper steht schon bei 45°, nicht bei 0°)
      if (!enter && Object.keys(werte).length) {
        const texte = zahlen.map((z) => werte[feldId(z)] ?? feldAnzeige(z));
        const verteilt = zahlenVerteilen(texte, { danach: folgeFelder(live).length });
        live.beiEingabe?.((verteilt.ok ? verteilt.texte : texte).map((s) => (s.trim() ? zahlLesen(s) : null)));
      }
      zeitgeber = setTimeout(() => {
        if (aktiv.peek() !== lauf || anforderung.peek() !== live) return; // inzwischen andere Frage/anderer Befehl – kein Fokus, kein Enter
        const felder = [...document.querySelectorAll<HTMLInputElement>(".befehlsleiste .feld input")];
        felder[Math.min(eingabe.split("\t").length - 1, felder.length - 1)]?.focus();
        if (enter) okDruecken();
      }, 0);
    }
    // Ein Zahlenfeld mit Fokus gibt ihn ab (wie früher beim Neu-Einhängen): die nächste Ziffer springt wieder ins erste
    // Feld (tastatur.ts) statt an den alten Wert angehängt zu werden. Text, Regler und Schalter behalten ihn.
    const fokus = document.activeElement;
    if (!puffer && fokus instanceof HTMLInputElement && fokus.closest(".befehlsleiste .feld")) fokus.blur();
    setGetippt({ schluessel: feldSchluessel(live), lauf, werte });
    return () => clearTimeout(zeitgeber); // neue Frage oder Leiste weg, bevor er feuerte
  }, [live]);
  const leiste = f.felder.filter((x) => x.ort !== "seite");
  if (leiste.length === 0) return null;
  const werte = getippt.schluessel === schluessel && getippt.lauf === lauf ? getippt.werte : {};
  const zahlen = leistenZahlen(f);
  const text = leistenText(f);
  const anzeige = (x: Feld) => werte[feldId(x)] ?? feldAnzeige(x);
  const tippen = (x: Feld, t: string, el: HTMLInputElement) => {
    const neu = { ...werte, [feldId(x)]: t };
    setGetippt({ schluessel, lauf, werte: neu });
    el.classList.remove("falsch");
    eingabeZuruecknehmen(); // der Satz zur abgewiesenen Eingabe gilt nicht mehr, sobald weiter getippt wird
    // Vorschau während getippt wird: die Zahlenfelder der Leiste der Reihe nach (wie „werte“)
    // („40 20“ in einem Feld gilt schon hier für dieses und die folgenden – rahmen.ts zahlenVerteilen)
    const texte = zahlen.map((z) => neu[feldId(z)] ?? feldAnzeige(z));
    const verteilt = zahlenVerteilen(texte, { danach: folgeFelder(f).length });
    f.beiEingabe?.((verteilt.ok ? verteilt.texte : texte).map((s) => (s.trim() ? zahlLesen(s) : null)));
  };
  // Zahlenfeld: Enter = bestätigen (tastatur.ts liest alle Zahlenfelder), ↑/↓ mit `schritt`; der Rest gehört dem Feld
  const zahlTaste = (e: KeyboardEvent, x: Feld) => {
    if (fern || e.ctrlKey || e.altKey || e.metaKey) return;
    const el = e.currentTarget as HTMLInputElement;
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      okDruecken();
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && x.schritt && !rechnet) {
      e.preventDefault();
      const v = el.value.trim() ? zahlLesen(el.value) : null;
      const neu = zahlText(schrittWert(x, v ?? x.wert ?? x.leer ?? x.min ?? 0, e.key === "ArrowUp" ? 1 : -1, e.shiftKey ? 10 : 1));
      el.value = neu;
      tippen(x, neu, el);
    }
  };
  return (
    <span class="felder">
      {leiste.map((x) => {
        const id = feldId(x);
        const art = feldArt(x);
        const profil = x.startwert !== undefined && <StartwertKnopf x={x} fern={fern || rechnet} testid={`startwert-${id}`} klasse="feld-startwert" kurz />;
        if (art === "zahl")
          return (
            <label key={id} class="feld" data-feld={id} title={bereichText(x)}>
              <span class="feld-name">{x.name}</span>
              <input
                data-testid={`feld-${x.name}`}
                inputMode="decimal"
                aria-label={x.name}
                value={anzeige(x)}
                placeholder={x.platzhalter}
                readOnly={fern || rechnet}
                onInput={(e) => tippen(x, (e.target as HTMLInputElement).value, e.target as HTMLInputElement)}
                onKeyDown={(e) => zahlTaste(e, x)}
                // Mit Tab (tastatur.ts) ins Feld, das noch den Wert des Befehls zeigt: alles markieren, damit „110⇥70⇥40⏎“
                // die Werte ersetzt statt anzuhängen (sonst „6070“). Getipptes bleibt unmarkiert (Puffer, Rücksprung).
                onFocus={(e) => werte[id] === undefined && (e.currentTarget as HTMLInputElement).select()}
              />
              {x.einheit && <span class="feld-einheit">{x.einheit}</span>}
              {profil}
              {werte[id] && kommaHinweis(werte[id]) && (
                <span class="feld-hinweis" role="note" data-testid={`komma-${x.name}`}>
                  {kommaHinweis(werte[id])}
                </span>
              )}
            </label>
          );
        if (x === text)
          return (
            <label key={id} class="lfeld text" data-feld={id} title={bereichText(x)}>
              <span class="feld-name">{x.name}</span>
              <LeistenText x={x} fern={fern} />
              {profil}
            </label>
          );
        return (
          <span key={id} class={`lfeld ${art}`} data-feld={id} title={bereichText(x)}>
            <span class="feld-name">{x.name}</span>
            <FeldSteuerung x={x} fern={fern} />
            {x.einheit && <span class="feld-einheit">{x.einheit}</span>}
            {profil}
          </span>
        );
      })}
    </span>
  );
}

// Zusatzinfo in einer Zeile unter dem Hinweis; vollständig im Tooltip und (bei Seiten-Gruppen) rechts
function InfoZeile({ f }: { f: Anforderung }) {
  const zeilen = infoZeilen(f.info);
  if (zeilen.length === 0) return null;
  const text = (z: { name?: string; wert: string }) => (z.name ? `${z.name}: ${z.wert}` : z.wert);
  return (
    <span class="b-info" data-testid="info" title={zeilen.map(text).join("\n")}>
      {zeilen.map((z, i) => (
        <span key={i} class="i-zeile">
          {z.name && <span class="i-name">{z.name} </span>}
          <span class="i-wert">{z.wert}</span>
        </span>
      ))}
    </span>
  );
}

// Wer den Befehl bedient: „ferngesteuert von claude-code“ – der Nutzer sieht, wessen Befehl läuft, und dass Esc ihn beendet
function FernHinweis({ id }: { id: string }) {
  const s = fernSteuert.value;
  const client = s?.befehl === id ? s.client : null;
  return (
    <span
      class="b-fern"
      data-testid="ferngesteuert"
      title={tr`${client ? tr`${client} (Terminal/MCP)` : tr("Ein Terminal- oder MCP-Client")} bedient diesen Befehl. Esc bricht ihn ab, die Ansicht lässt sich weiter drehen.`}
    >
      ⌁ ferngesteuert{client && tr` von ${client}`}
    </span>
  );
}

// Unsichtbar, aber fokussierbar: die Felder eines Zugs bleiben im DOM, damit tastatur.ts Getipptes hineinschreibt
// (die Zahl steht dann am Cursor, App2.tsx ZugHud) – ohne die Leiste umzubauen
const VERSTECKT = { position: "absolute", width: "1px", height: "1px", overflow: "hidden", opacity: 0, pointerEvents: "none", clipPath: "inset(50%)" } as const;

// Leiste ohne Befehl: der Weg zur Suche und die Vorschläge zur Auswahl. Mit `kinder` ist es die ruhige Leiste eines
// internen Befehls (Zug, Klasse „ruhig“) – gleicher Aufbau, gleiche Höhe.
// Art der gewählten Flächen aus der Kern-Info (eben/rund); fehlt eine Info, wird sie geholt und die Leiste danach neu
// gezeichnet
export function useFlaechenArt(z: Zustand): FlaechenArt {
  const [, neu] = useState(0);
  const handles = [...new Set(z.auswahl.teile.filter((t) => t.art === "flaeche").map((t) => z.szene.objekte.get(t.objekt)).flatMap((o) => (o && "handle" in o ? [o.handle] : [])))];
  // alle zugleich halten – sonst verdrängten sich große Körper und die Leiste fragte im Kreis
  const [halter] = useState(() => ({}));
  useEffect(() => () => infosHalten(halter, []), []);
  infosHalten(halter, handles);
  const fehlen = handles.filter((h) => !infoFertig(h));
  useEffect(() => {
    let aktuell = true;
    if (fehlen.length && kernBereit.value) void Promise.all(fehlen.map((h) => infoVon(h).catch(() => null))).then(() => aktuell && neu((n) => n + 1));
    return () => void (aktuell = false);
  }, [fehlen.join(",")]);
  return (objekt, tag) => {
    const o = z.szene.objekte.get(objekt);
    const i = o && "handle" in o ? infoFertig(o.handle) : undefined;
    const f = i?.flaechen.find((x) => x.tag === tag);
    return f ? (f.typ === "eben" ? "eben" : "rund") : undefined;
  };
}

function LeereLeiste({ kinder }: { kinder?: ComponentChildren }) {
  const z = zustand.value;
  const art = useFlaechenArt(z);
  const v = auswahlKnoepfe(z, art, undefined, anordnungAktiv.value);
  const gewaehlt = z.auswahl.objekte.length + z.auswahl.teile.length > 0;
  // 1.1: eine Zeile – was nicht passt, steht hinter „+N ▾“ (vorschlaegePassend). Gemessen wird mit allen Knöpfen
  // (passend = null), danach stehen nur die passenden da; neue Vorschläge oder eine neue Breite messen neu.
  const leiste = useRef<HTMLDivElement>(null);
  const [passend, setPassend] = useState<number | null>(null);
  const schluessel = v.map((b) => `${b.id}:${b.gesperrt ?? ""}`).join(",");
  useLayoutEffect(() => setPassend(null), [schluessel]);
  useLayoutEffect(() => {
    const el = leiste.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let breite = el.clientWidth;
    const ro = new ResizeObserver(() => el.clientWidth !== breite && ((breite = el.clientWidth), setPassend(null)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = leiste.current;
    if (passend !== null || !el || !v.length) return;
    const knoepfe = [...el.querySelectorAll<HTMLElement>(":scope > .vorschlag")];
    const s = getComputedStyle(el);
    const abstand = parseFloat(s.columnGap) || 0;
    const rand = el.getBoundingClientRect().right - (parseFloat(s.paddingRight) || 0);
    const start = knoepfe[0]?.getBoundingClientRect().left ?? rand;
    const nachher = [...el.children].filter((x) => !(x as HTMLElement).classList.contains("vorschlag")).filter((x) => (x as HTMLElement).getBoundingClientRect().left >= start).reduce((a, x) => a + (x as HTMLElement).offsetWidth + abstand, 0);
    const n = vorschlaegePassend(knoepfe.map((k) => k.offsetWidth), rand - start - nachher, abstand, MEHR_BREITE * (parseFloat(s.fontSize) || 12));
    setPassend(n);
  });
  const offen = offeneListe.value === VORSCHLAG_LISTE;
  useEffect(() => {
    if (!offen) return;
    const zu = (e: Event) => !(e.target as Element | null)?.closest?.(`[data-liste="${VORSCHLAG_LISTE}"]`) && (offeneListe.value = null);
    document.addEventListener("pointerdown", zu, true);
    return () => document.removeEventListener("pointerdown", zu, true);
  }, [offen]);
  const n = passend ?? v.length;
  const knopf = (b: (typeof v)[number], zeile = false) => (
    <button key={b.id} class={zeile ? "a-zeile" : "vorschlag"} {...(zeile && { role: "menuitem" })} data-testid={`vorschlag-${b.id}`} data-befehl={b.id} disabled={b.gesperrt !== undefined} onClick={() => ((offeneListe.value = null), void nutzerStarten(b.id))} title={b.gesperrt ?? b.beschreibung}>
      <span class="b-symbol">{b.symbol}</span> {zeile ? <span class="a-name">{b.name}</span> : b.name} {tasteFuer(b.id) && <kbd>{tasteFuer(b.id)}</kbd>}
    </button>
  );
  return (
    <div ref={leiste} class={`befehlsleiste leer${kinder ? " ruhig" : ""}`} data-testid="kontextleiste">
      <button class="suche-knopf" data-befehl-suche onClick={() => (sucheOffen.value = true)} {...sucheTipp()}>
        {tr("⌕ Suche")} {sucheTaste() && <kbd>{sucheTaste()}</kbd>}
      </button>
      {v.length > 0 && <span class="v-titel">{gewaehlt ? tr("Passt zur Auswahl:") : tr("Zeichnen:")}</span>}
      {v.slice(0, n).map((b) => knopf(b))}
      {n < v.length && (
        <span class="ausklapp vorschlaege-mehr" data-liste={VORSCHLAG_LISTE}>
          <button class="vorschlag mehr" data-testid="vorschlaege-mehr" aria-haspopup="menu" aria-expanded={offen} title={tr`${v.length - n} weitere Vorschläge`} onClick={() => (offeneListe.value = offen ? null : VORSCHLAG_LISTE)}>
            +{v.length - n} <span class="pfeil">▾</span>
          </button>
          {offen && (
            <ul class="ausklapp-liste" role="menu" aria-label={tr("Weitere Vorschläge")} data-testid="vorschlaege-liste">
              {v.slice(n).map((b) => (
                <li key={b.id} role="none">
                  {knopf(b, true)}
                </li>
              ))}
            </ul>
          )}
        </span>
      )}
      {kinder}
    </div>
  );
}
const MEHR_BREITE = 4.6; // em, Knopf „+N ▾“ (folgt Schriftgröße und UI-Skalierung; reicht für zweistellige N)

// Ruhige Leiste: ein interner Befehl mit einer Zug-Frage (transform.ziehen,
// Maustaste gedrückt bzw. der Zug rechnet noch) baut die Leiste nicht auf „Ziehen“ um und gleich wieder zurück – sonst
// flackert sie bei jedem Zug (mit Höhensprung durch die zweite Zeile). Eine Ablehnung steht dann in der ruhigen Leiste;
// der Zahlenmodus am Gizmo-Pfeil (zug: false) braucht das sichtbare Feld und zeigt die volle Leiste. Ferngesteuert gibt
// es keinen Zug (interne Befehle sind nicht per Fern startbar) – dann immer die volle Leiste.
export function leisteRuhig(intern: boolean | undefined, letzte: Anforderung | null, fern: boolean): boolean {
  return !!intern && !fern && letzte?.zug === true;
}

// `form`: „leiste“ = Zeile unter der Titelleiste (Klassisch, mit der Kontextleiste ohne Befehl); „karte“ = Karte über der
// Ansicht (Werkstatt: nur mit laufendem Befehl – die Werkzeuge hebt das Band hervor)
export function Befehlsleiste({ form = "leiste" }: { form?: "leiste" | "karte" } = {}) {
  const a = aktiv.value;
  const f = anforderung.value;
  // Felder, Optionen und OK der letzten Frage bleiben beim Rechnen stehen (Klicks warten auf die nächste Frage)
  const lf = letzteFrage.value;
  // Neuer Lauf → keine Ausklappliste vom vorigen Befehl offen (gleiche Gruppen-Id)
  useEffect(() => void (offeneListe.value = null), [a]);
  if (!a) return form === "karte" ? null : <LeereLeiste />;
  const b = befehl(a.id);
  // Bedient die Fernsteuerung, zeigt die Leiste nur mit: Antworten kommen vom Client, Esc bricht ab
  const fern = a.quelle === "fern";
  if (lf && leisteRuhig(b?.intern, lf, fern)) {
    const kinder = (
      <>
        <span class="zug-felder" style={VERSTECKT}>
          <Felder f={lf} fern={fern} rechnet={!f} />
        </span>
        {f?.abgelehnt && (
          <span class="b-abgelehnt" role="alert" title={f.abgelehnt.grund} data-testid="abgelehnt">
            ✕ {f.abgelehnt.grund}
          </span>
        )}
      </>
    );
    return form === "karte" ? <div class={`befehlsleiste karte ruhig${f?.abgelehnt ? " abgelehnt" : ""}`} data-testid="kontextleiste">{kinder}</div> : <LeereLeiste kinder={kinder} />;
  }
  // Gruppen mit `erweitert` stehen nur in „Geführt“ hinter „Mehr“ (Werkstatt und Klassisch zeigen alles)
  const { sofort: leiste, mehr } = erweitertTeilen((lf?.gruppen ?? []).filter((g) => g.ort !== "seite"), anordnungAktiv.value === "gefuehrt");
  const mehrAuf = mehrOffen.value;
  const wahl = lf?.wahl && (
    <span class="wahl">
      {lf.wahl.map((w) => (
        <OptionKnopf key={w.wert} o={w} fern={fern} testid={`wahl-${w.wert}`} />
      ))}
    </span>
  );
  return (
    <div class={`befehlsleiste${form === "karte" ? " karte" : ""}${f?.abgelehnt ? " abgelehnt" : ""}${fern ? " fern" : ""}${!f && lf ? " rechnet" : ""}`} data-testid="befehlsleiste">
      <span class="b-aktiv">
        <span class="b-symbol">{b?.symbol}</span> {a.name}
      </span>
      {fern && <FernHinweis id={a.id} />}
      <span class="b-text">
        {lf?.schritt && (
          <span class="b-schritt" data-testid="schritt">
            {tr`Schritt ${lf.schritt.nummer} von ${lf.schritt.von}`}
          </span>
        )}
        <span class="b-hinweis" data-testid="hinweis" title={f?.hinweis}>{f?.hinweis ?? "rechnet …"}</span>
        {f?.abgelehnt ? (
          <span class="b-abgelehnt" role="alert" title={f.abgelehnt.grund} data-testid="abgelehnt">
            ✕ {f.abgelehnt.grund}
          </span>
        ) : (
          f && <InfoZeile f={f} />
        )}
      </span>
      {lf && <Felder f={lf} fern={fern} rechnet={!f} />}
      {leiste.length > 0 || mehr.length > 0 ? (
        // Mit Gruppen eine eigene zweite Zeile (Bohrung: Größe, Typ, Passung …), damit der Hinweis Platz behält
        <span class="b-optionen">
          {leiste.map((g) => (
            <GruppeAuswahl key={g.id} g={g} fern={fern} />
          ))}
          {mehr.length > 0 && (
            <button type="button" class="mehr-knopf" data-testid="mehr" aria-expanded={mehrAuf} onClick={() => (mehrOffen.value = !mehrAuf)}>
              {mehrAuf ? tr("Weniger ▴") : tr("Mehr ▾")}
            </button>
          )}
          {mehrAuf &&
            mehr.map((g) => (
              <GruppeAuswahl key={g.id} g={g} fern={fern} />
            ))}
          {wahl}
        </span>
      ) : (
        wahl
      )}
      <span class="b-knoepfe">
        {lf && (lf.felder.length > 0 || lf.fertigErlaubt) && (
          <button class="ok" data-testid="befehl-ok" onClick={okDruecken} disabled={fern}>
            {lf.okText ?? (form === "karte" ? tr("Anwenden") : "OK")} <kbd>{tr("Enter")}</kbd>
          </button>
        )}
        <button class="abbrechen" data-testid="befehl-abbrechen" onClick={abbrechen}>
          {tr("Abbrechen")} <kbd>{tr("Esc")}</kbd>
        </button>
      </span>
    </div>
  );
}
