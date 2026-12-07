// Hilfe-Fenster (1.0): F1, „?“ im Kopf, Hilfe-Menü oder die Befehlssuche („Hilfe“). Rechts am Rand, nicht
// modal – man liest und arbeitet weiter. Oben die Suche über alle Abschnitte, darunter die Abschnitte Erste Schritte,
// Werkzeuge (aus dem Katalog), Tastenkürzel (aus der wirksamen Belegung), Drucken, Fernsteuerung/MCP (app/hilfe/inhalt.ts).
// Kontext: F1 bei laufendem Werkzeug (oder über einem Werkzeug-Knopf) springt auf dessen Eintrag und hebt ihn hervor.
// Tasten im Fenster gehören dem Fenster (.rahmen-fenster, tastatur.ts); Esc und F1 schließen es.

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import "../../stil/hilfe.css";
import { aktiv } from "../../befehle/rahmen.ts";
import { alleBefehle, befehl, beschreibungIn } from "../../befehle/register.ts";
import { tastenFuer } from "../../befehle/tasten.ts";
import { belegung, einstellungen } from "../../zustand/einstellungen.ts";
import { PRESET_NAMEN } from "../ansicht/navigation.ts";
import { ABSCHNITTE, type AbschnittId, type HilfeEintrag, hilfeEintraege, hilfeSuchen, platzhalterTaste, textFlach, textTeile } from "../hilfe/inhalt.ts";
import { hilfeOffen, hilfeSchliessen, hilfeZeigen, tourStarten } from "../hilfe/zustand.ts";
import { uebungStarten } from "../hilfe/uebung.ts";
import { einstellungenZeigen, nutzerStarten } from "../tastatur.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { tasteAnzeige } from "./ReglerPanel.tsx";
import { tr } from "../../sprache/sprache.ts";

// „?“-Knopf für die Köpfe der Anordnungen; Tooltip aus dem Katalog (hilfe.zeigen)
export function HilfeKnopf({ klasse = "", children = "?" }: { klasse?: string; children?: ComponentChildren }) {
  const offen = hilfeOffen.value !== null;
  return (
    <button
      type="button"
      class={`hilfe-knopf${klasse ? ` ${klasse}` : ""}${offen ? " an" : ""}`}
      data-testid="hilfe-knopf"
      data-befehl="hilfe.zeigen"
      data-hilfe-knopf
      aria-label={tr("Hilfe")}
      aria-expanded={offen}
      onClick={() => (offen ? hilfeSchliessen() : hilfeZeigen())}
    >
      {children}
    </button>
  );
}

// Taste in Anzeigeform je Befehl (für die {befehl.id}-Platzhalter), Name für „über die Suche“
function useTasten() {
  const bel = belegung.value;
  return useMemo(() => ({ taste: platzhalterTaste(bel, tasteAnzeige), name: (id: string) => befehl(id)?.name ?? id }), [bel]);
}

// Text mit Tasten-Platzhaltern: gebundene Tasten als <kbd>, ungebundene als „Name“ (über die Suche)
export function HilfeText({ text }: { text: string }) {
  const { taste, name } = useTasten();
  return (
    <>
      {textTeile(text, taste, name).map((t, i) => ("text" in t ? <span key={i}>{t.text}</span> : "taste" in t ? <kbd key={i}>{t.taste}</kbd> : <span key={i} class="h-ohne-taste">„{t.befehlName}“</span>))}
    </>
  );
}

function Eintrag({ e, an }: { e: HilfeEintrag; an: boolean }) {
  const b = e.befehl && e.abschnitt === "werkzeuge" ? befehl(e.befehl) : undefined;
  const startbar = !!b && !!(b.ausfuehren || b.direkt) && b.id !== "hilfe.zeigen";
  const laufend = !!b && aktiv.value?.id === b.id;
  return (
    <article class={`h-eintrag${an ? " an" : ""}${e.abschnitt === "tasten" ? " kurz" : ""}`} data-eintrag={e.id} data-testid={`hilfe-eintrag-${e.id}`}>
      <div class="h-kopf">
        {e.symbol && <span class="h-symbol">{e.symbol}</span>}
        <span class="h-titel">{e.titel}</span>
        {e.tasten && (
          <span class="h-tasten">
            {e.tasten.map((t) => (
              <kbd key={t}>{t}</kbd>
            ))}
          </span>
        )}
      </div>
      {e.unter && e.abschnitt !== "tasten" && <div class="h-unter">{e.unter}</div>}
      {e.text && (
        <p class="h-text">
          <HilfeText text={e.text} />
        </p>
      )}
      {e.schritte && (
        <div class="h-anleitung" data-testid={`hilfe-anleitung-${e.befehl}`}>
          <span class="h-anleitung-titel">{tr("So geht's in „Geführt“:")}</span>
          <ol class="h-schritte">
            {e.schritte.map((t, i) => (
              <li key={i}>
                <HilfeText text={t} />
              </li>
            ))}
          </ol>
          {e.beispiel && <p class="h-beispiel">{tr("Beispiel:")} {e.beispiel}</p>}
        </div>
      )}
      {(e.bald || startbar || e.aktion) && (
        <div class="h-aktionen">
          {e.bald && <span class="h-bald">{tr("kommt bald")}</span>}
          {startbar && !laufend && (
            <button type="button" class="h-klein" data-testid={`hilfe-starten-${b!.id}`} onClick={() => (hilfeSchliessen(), void nutzerStarten(b!.id))}>
              {tr("Starten")}
            </button>
          )}
          {laufend && <span class="h-laeuft">{tr("läuft gerade")}</span>}
          {e.aktion === "tour" && (
            <button type="button" class="primaer h-klein" data-testid="hilfe-tour" onClick={() => tourStarten()}>
              {tr("Einführung starten")}
            </button>
          )}
          {e.aktion === "uebung" && (
            <button type="button" class="primaer h-klein" data-testid="hilfe-uebung" onClick={() => (hilfeSchliessen(), uebungStarten())}>
              {tr("Übung starten")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

// Einträge mit Zwischenüberschriften (Kategorie, Ebene), wenn sie eine `gruppe` haben
function Liste({ eintraege, markiert, mitAbschnitt }: { eintraege: readonly HilfeEintrag[]; markiert: string | null; mitAbschnitt: boolean }) {
  const aus: JSX.Element[] = [];
  let zuletzt = "";
  for (const e of eintraege) {
    const kopf = mitAbschnitt ? (ABSCHNITTE.find((a) => a.id === e.abschnitt)?.name ?? "") + (e.gruppe ? ` · ${e.gruppe}` : "") : (e.gruppe ?? "");
    if (kopf && kopf !== zuletzt) aus.push(<h4 key={`k:${kopf}`} class="h-gruppe">{kopf}</h4>);
    zuletzt = kopf;
    aus.push(<Eintrag key={e.id} e={e} an={e.id === markiert} />);
  }
  return <>{aus}</>;
}

export function HilfeFenster() {
  const ziel = hilfeOffen.value;
  const [suche, setSuche] = useState(ziel?.suche ?? "");
  const [abschnitt, setAbschnitt] = useState<AbschnittId>(ziel?.abschnitt ?? "erste-schritte");
  const liste = useRef<HTMLDivElement>(null);
  const eingabe = useRef<HTMLInputElement>(null);
  const bel = belegung.value;
  const maus = PRESET_NAMEN[einstellungen.value.maus].text;
  // Die Schritte „So geht's in „Geführt““ nennen Knöpfe, die es nur dort gibt: die anderen Anordnungen zeigen sie weder noch finden sie sie.
  // „Geführt“ beschreibt die Werkzeuge in Alltagssprache (befehle/alltag.ts), die übrigen im Wortlaut des Katalogs.
  const mitAnleitung = anordnungAktiv.value === "gefuehrt";
  const alle = useMemo(() => {
    const befehle = mitAnleitung ? alleBefehle().map((b) => ({ ...b, beschreibung: beschreibungIn(b, "gefuehrt") })) : alleBefehle();
    const eintraege = hilfeEintraege({ befehle, belegung: bel, finden: befehl, anzeige: tasteAnzeige, maus });
    return mitAnleitung ? eintraege : eintraege.map(({ schritte: _s, beispiel: _b, ...rest }) => rest);
  }, [bel, maus, ziel?.mal, mitAnleitung]);
  const { taste, name } = useTasten();
  // Neues Ziel (F1, Knopf, Kontext): Abschnitt wählen, Suche leeren
  useLayoutEffect(() => {
    if (!ziel) return;
    setAbschnitt(ziel.abschnitt);
    setSuche(ziel.suche ?? "");
  }, [ziel?.mal]);
  // … dann zum Eintrag rollen (sonst nach oben) und die Suche fokussieren
  // (Der Effekt läuft verzögert. Ist die Hilfe bis dahin schon wieder zu oder woanders, nichts tun: sonst nähme er den
  // Fokus, den hilfeSchliessen gerade zurückgegeben hat, mit ins verschwindende Fenster – er landete auf <body>.)
  useEffect(() => {
    if (!ziel || hilfeOffen.peek()?.mal !== ziel.mal) return;
    const el = ziel.eintrag ? liste.current?.querySelector(`[data-eintrag="${ziel.eintrag.replace(/"/g, '\\"')}"]`) : null;
    if (el) el.scrollIntoView({ block: "center" });
    else if (liste.current) liste.current.scrollTop = 0;
    eingabe.current?.focus({ preventScroll: true });
  }, [ziel?.mal, abschnitt]);
  if (!ziel) return null;
  const q = suche.trim();
  const sichtbar = q ? hilfeSuchen(alle, q, (t) => textFlach(t, taste, name)) : alle.filter((e) => e.abschnitt === abschnitt);
  const markiert = q ? null : ziel.eintrag;
  return (
    <div
      class="rahmen-fenster hilfe-fenster"
      role="dialog"
      aria-label={tr("Hilfe")}
      tabIndex={-1}
      data-testid="hilfe-fenster"
      data-abschnitt={abschnitt}
      onKeyDown={(e) => {
        if (e.key !== "Escape" && e.key !== "F1") return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape" && suche) return setSuche("");
        hilfeSchliessen();
      }}
    >
      <header class="h-fenster-kopf">
        <span class="h-fenster-titel">{tr("Hilfe")}</span>
        <button type="button" class="e-zu" onClick={hilfeSchliessen} aria-label={tr("Hilfe schließen")} data-tip={tr("Schließen (Esc)")} data-testid="hilfe-zu">
          ✕
        </button>
      </header>
      <label class="h-suche">
        <span class="h-lupe" aria-hidden="true">⌕</span>
        <input
          ref={eingabe}
          type="search"
          placeholder={tr("Hilfe durchsuchen … (z. B. Loch, exportieren, Strg)")}
          aria-label={tr("Hilfe durchsuchen")}
          data-testid="hilfe-suche"
          value={suche}
          onInput={(e) => setSuche((e.currentTarget as HTMLInputElement).value)}
        />
      </label>
      <nav class="h-abschnitte" role="tablist" aria-label={tr("Abschnitte")}>
        {ABSCHNITTE.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={!q && a.id === abschnitt}
            class={!q && a.id === abschnitt ? "an" : ""}
            data-testid={`hilfe-abschnitt-${a.id}`}
            onClick={() => (setSuche(""), setAbschnitt(a.id))}
          >
            {a.name}
          </button>
        ))}
      </nav>
      <div class="h-liste" ref={liste} data-testid="hilfe-liste">
        {q && <div class="h-treffer" data-testid="hilfe-treffer">{sichtbar.length === 0 ? tr`Nichts zu „${q}“ gefunden – andere Worte oder die Befehlssuche probieren.` : tr`${sichtbar.length} Treffer`}</div>}
        {!q && abschnitt === "tasten" && (
          <p class="h-hinweis">
            {tr("So sind die Tasten gerade belegt.")}{" "}
            <button type="button" class="h-link" data-testid="hilfe-tasten-aendern" onClick={() => (hilfeSchliessen(), einstellungenZeigen("tasten"))}>
              {tr("In den Einstellungen ändern …")}
            </button>
          </p>
        )}
        <Liste eintraege={sichtbar} markiert={markiert} mitAbschnitt={!!q} />
      </div>
      <footer class="h-fuss">
        {(() => {
          const t = tastenFuer(bel, "hilfe.zeigen")[0];
          return t ? <><kbd>{tasteAnzeige(t)}</kbd> {tr("öffnet die Hilfe zum laufenden Werkzeug ·")} </> : null;
        })()}
        <kbd>{tr("Esc")}</kbd> {tr("schließt")}
      </footer>
    </div>
  );
}
