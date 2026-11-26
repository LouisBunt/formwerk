// Startfenster: beim Start und über Datei → Neu. Links Neu (leere Szene, Vorlagen) und Öffnen/
// Importieren, rechts zuletzt geöffnete Projekte mit Vorschaubild (aus dem Projekt-3MF, projekt.ts), oben – nach einem
// Absturz – die Wiederherstellung des Autosaves. Esc oder Klick daneben: beim Start einfach schließen (die Szene ist
// leer), über Datei → Neu eine leere Szene. Ändert sich die Szene oder startet ein Befehl (auch per Fern), geht es zu.
// Dazu die Ungespeichert-Nachfrage (Neu, Öffnen, Beenden) und die Rückfrage vor dem Überschreiben eines Projekts aus
// einer neueren Formwerk-Version.

import { useLayoutEffect, useRef } from "preact/hooks";
import { meldung } from "../../befehle/rahmen.ts";
import { befehl } from "../../befehle/register.ts";
import type { ZuletztEintrag } from "../../daten/schema.ts";
import { rahmenPlattform } from "../../plattform.ts";
import { VERSION } from "../../version.ts";
import { einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import {
  nachfrage, type NachfrageWahl, OeffnenAbgebrochen, projektName, projektOeffnenAus, ueberschreibenFrage, type UeberschreibenWahl, ungespeichertKlaeren, vorschaubilder, wiederherstellen,
  wiederherstellung, wiederherstellungVerwerfen, zuletztEntfernen, zuletztListe,
} from "../projekt.ts";
import { aktionAusfuehren, menueOffen, neuesProjekt, nutzerStarten, projektOeffnenFragen, startfensterOffen } from "../tastatur.ts";
import { ausEreignis, nachschlagen } from "../../befehle/tasten.ts";
import { belegung } from "../../zustand/einstellungen.ts";
import { kernBereit, zustand } from "../zustand.ts";
import { kuerzel } from "./Menue.tsx";
import { Wortmarke } from "./Wortmarke.tsx";

// Zuletzt geöffnetes Projekt öffnen (Startfenster, Datei → Zuletzt geöffnet). Fehlt die Datei, fliegt sie aus der Liste.
// true: geöffnet; false: der Nutzer hat abgebrochen oder die Datei ließ sich nicht öffnen (die Übergabe bleibt dann stehen)
export async function zuletztOeffnen(e: ZuletztEintrag): Promise<boolean> {
  startfensterOffen.value = null;
  menueOffen.value = null;
  if (!(await ungespeichertKlaeren("Öffnen"))) return false;
  const vorher = zustand.peek(); // ändert der Nutzer während des Lesens etwas, fragt projektOeffnenAus noch einmal
  try {
    const d = await rahmenPlattform.projektLesenPfad(e.pfad);
    // Die Meldung setzt projektOeffnenAus: dahinter stehen Migration und der Hinweis auf eine neuere Formwerk-Version
    await projektOeffnenAus(d, { vorher, text: (n) => `${d.name} geöffnet – ${n} Objekte` });
    setTimeout(() => aktiveAnsicht2()?.alles(), 300);
    return true;
  } catch (f) {
    if (f instanceof OeffnenAbgebrochen) return false;
    const text = f instanceof Error ? f.message.replace(/^Error invoking remote method '[^']+': (\w+: )?/, "") : String(f);
    const fehlt = /existiert nicht|nicht_gefunden|ENOENT/.test(text);
    if (fehlt) zuletztEntfernen(e.pfad);
    meldung.value = { text: fehlt ? `${e.name ?? e.pfad} gibt es nicht mehr – aus der Liste genommen` : `${e.name ?? e.pfad} lässt sich nicht öffnen: ${text}`, art: "fehler" };
    return false;
  }
}

export interface Vorlage {
  id: string; // Befehl, der nach „Neu“ startet; "" = leere Szene
  name: string;
  text: string;
  symbol: string;
}
export const VORLAGEN: readonly Vorlage[] = [
  { id: "", name: "Leere Szene", text: "Raster, sonst nichts", symbol: "＋" },
  { id: "erzeuger.gehaeuse", name: "Gehäuse", text: "Box mit Deckel, Wand und Schrauben", symbol: "▣" },
  { id: "druck.eurorack", name: "Eurorack-Panel", text: "Frontplatte nach HP und Höhe", symbol: "▤" },
  { id: "relief.bild", name: "Bild-Relief", text: "Bild als Höhenrelief oder Lithophanie", symbol: "◩" },
];

async function vorlageStarten(v: Vorlage) {
  startfensterOffen.value = null;
  if (!(await neuesProjekt())) return;
  if (v.id) await nutzerStarten(v.id);
}

// Esc / Klick daneben: über Datei → Neu die leere Szene, beim Start nur schließen
function schliessen() {
  const art = startfensterOffen.peek();
  startfensterOffen.value = null;
  if (art === "neu") void neuesProjekt();
}

const datum = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
};
const ordner = (pfad: string) => pfad.replace(/[\\/][^\\/]*$/, "").replace(/^\/home\/[^/]+/, "~");

function ZuletztKarte({ e, i }: { e: ZuletztEintrag; i: number }) {
  const bild = vorschaubilder.value[e.pfad];
  const name = e.name || e.pfad.split(/[\\/]/).pop() || e.pfad;
  return (
    <div class="s-karte" data-testid={`start-zuletzt-${i}`}>
      <button type="button" class="s-karte-knopf" onClick={() => void zuletztOeffnen(e)} disabled={!kernBereit.value} title={e.pfad}>
        <span class="s-bild">{bild ? <img src={bild} alt="" /> : <span class="s-ohne-bild">◆</span>}</span>
        <span class="s-name">{name}</span>
        <span class="s-ort">
          {ordner(e.pfad)}
          {e.zeit && ` · ${datum(e.zeit)}`}
        </span>
      </button>
      <button type="button" class="s-entfernen" onClick={() => zuletztEntfernen(e.pfad)} title="Aus der Liste nehmen (die Datei bleibt)" aria-label={`${name} aus der Liste nehmen`}>
        ✕
      </button>
    </div>
  );
}

function Wiederherstellen() {
  const w = wiederherstellung.value;
  if (!w) return null;
  const zeit = new Date(w.info.zeit);
  const stand = Number.isNaN(zeit.getTime()) ? w.info.zeit : zeit.toLocaleString("de-DE");
  return (
    <div class="s-wieder" role="alert" data-testid="start-wiederherstellen">
      <span class="s-wieder-text">
        {/* der eigene Autosave dieser Sitzung, beiseitegelegt beim Wiederherstellen einer anderen Sicherung */}
        {w.beiseite ? (
          <>
            <b>Beim Wiederherstellen beiseitegelegt:</b> der vorige Stand von „{w.info.name}“ · {w.info.objekte} Objekte{stand && ` · Stand ${stand}`}
          </>
        ) : (
          <>
            <b>Die letzte Sitzung endete nicht sauber.</b> Autosave von „{w.info.name}“ · {w.info.objekte} Objekte{stand && ` · Stand ${stand}`}
          </>
        )}
        {/* die Projektdatei wurde nach der Sicherung gespeichert: Wiederherstellen bringt einen älteren Stand */}
        {w.dateiNeuer && w.info.pfad && (
          <span data-testid="start-wieder-datei-neuer">
            {" "}
            · die Datei „{w.info.pfad.split(/[\\/]/).pop()}“ wurde danach noch einmal gespeichert ({new Date(w.dateiNeuer).toLocaleString("de-DE")}) – die Sicherung ist älter
          </span>
        )}
        {/* info.json der Sicherung fehlte oder war unlesbar: sie bleibt und wird mit dem angeboten, was die Datei hergibt */}
        {w.info.unvollstaendig && <span data-testid="start-wieder-unvollstaendig"> · unvollständig: die Angaben zur Sicherung fehlen, Name und Stand stammen aus der Datei</span>}
        {!!w.weitere && <span data-testid="start-wieder-weitere"> · danach {w.weitere === 1 ? "wartet 1 weitere Sicherung" : `warten ${w.weitere} weitere Sicherungen`}</span>}
      </span>
      <button type="button" class="primaer" disabled={!kernBereit.value} onClick={() => void wiederherstellen().then((ja) => ja && (startfensterOffen.value = null)).catch((f) => (meldung.value = { text: `Wiederherstellen: ${f instanceof Error ? f.message : String(f)}`, art: "fehler" }))}>
        Wiederherstellen
      </button>
      <button type="button" onClick={wiederherstellungVerwerfen}>
        Verwerfen
      </button>
    </div>
  );
}

export function Startfenster() {
  const art = startfensterOffen.value;
  const erster = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!art) return;
    erster.current?.focus();
    const taste = (e: KeyboardEvent) => {
      if (nachfrage.peek() || ueberschreibenFrage.peek()) return; // die Nachfrage liegt darüber und bedient ihre Tasten selbst
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return schliessen();
      }
      // Neu, Öffnen, Importieren gehen auch hier – mit ihren (frei belegbaren) Tasten; sonst gehören alle Tasten dem Startfenster
      let taste: string | null = null;
      try {
        taste = ausEreignis(e);
      } catch {
        taste = null;
      }
      const id = taste ? nachschlagen(belegung.peek(), taste, false) : null;
      if (id !== "datei.neu" && id !== "datei.oeffnen" && id !== "datei.importieren") return;
      e.preventDefault();
      e.stopPropagation();
      if (id === "datei.neu") return void vorlageStarten(VORLAGEN[0]);
      startfensterOffen.value = null;
      if (id === "datei.oeffnen") void projektOeffnenFragen();
      else aktionAusfuehren("datei.importieren");
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [art]);
  if (!art) return null;
  const liste = zuletztListe.value;
  const bereit = kernBereit.value;
  return (
    <div class="rahmen-hinter" onMouseDown={(e) => e.target === e.currentTarget && schliessen()} data-testid="start-hinter">
      <div class="rahmen-dialog startfenster" role="dialog" aria-modal="true" aria-label="Start" data-testid="startfenster">
        <header class="s-kopf">
          <span class="s-marke">
            <Wortmarke gross klasse="s-wortmarke" />
          </span>
          <span class="s-version">{VERSION}</span>
          <span class="s-unter">Direktmodellieren für den 3D-Druck</span>
        </header>
        <Wiederherstellen />
        <div class="s-spalten">
          <section class="s-links">
            <h3>Neu</h3>
            {VORLAGEN.map((v, i) => {
              const fehlt = v.id !== "" && !befehl(v.id);
              return (
                <button
                  key={v.name}
                  ref={i === 0 ? erster : undefined}
                  type="button"
                  class={`s-vorlage${i === 0 ? " erste" : ""}`}
                  data-testid={`start-vorlage-${v.id || "leer"}`}
                  disabled={fehlt || (v.id !== "" && !bereit)}
                  title={fehlt ? "Diese Vorlage fehlt gerade – kommt sie aus einem Plugin, ist es aus oder nicht installiert (Datei → Plugins …)" : v.text}
                  onClick={() => void vorlageStarten(v)}
                >
                  <span class="s-symbol">{v.symbol}</span>
                  <span class="s-v-name">{v.name}</span>
                  <span class="s-v-text">{v.text}</span>
                  {i === 0 && <kbd>{kuerzel("datei.neu") || "Strg+N"}</kbd>}
                </button>
              );
            })}
            <h3>Öffnen</h3>
            <button
              type="button"
              class="s-aktion"
              data-testid="start-oeffnen"
              disabled={!bereit}
              onClick={() => {
                startfensterOffen.value = null;
                void projektOeffnenFragen();
              }}
            >
              Projekt öffnen … <kbd>{kuerzel("datei.oeffnen")}</kbd>
            </button>
            <button
              type="button"
              class="s-aktion"
              data-testid="start-importieren"
              disabled={!bereit || !befehl("datei.importieren")}
              onClick={() => {
                startfensterOffen.value = null;
                aktionAusfuehren("datei.importieren");
              }}
            >
              Importieren … <kbd>{kuerzel("datei.importieren")}</kbd>
            </button>
          </section>
          <section class="s-rechts">
            <h3>Zuletzt geöffnet</h3>
            {liste.length === 0 ? (
              <div class="s-leer">{rahmenPlattform.zuletztMoeglich ? "Noch keine Projekte – gespeicherte und geöffnete erscheinen hier mit Vorschaubild." : "Zuletzt geöffnete Projekte gibt es in der Desktop-App."}</div>
            ) : (
              <div class="s-raster">
                {liste.map((e, i) => (
                  <ZuletztKarte key={e.pfad} e={e} i={i} />
                ))}
              </div>
            )}
          </section>
        </div>
        <footer class="s-fuss">
          <span class="s-tipp">⇩ Dateien einfach aufs Fenster ziehen – Projekte öffnen, STEP, STL, 3MF, SVG und Bilder importieren</span>
          <label class="s-schalter">
            <input type="checkbox" checked={einstellungen.value.startfenster} onChange={(e) => einstellen("startfenster", (e.currentTarget as HTMLInputElement).checked)} />
            Beim Start zeigen
          </label>
          <span class="s-esc">
            <kbd>Esc</kbd> {art === "neu" ? "leere Szene" : "schließen"}
          </span>
        </footer>
      </div>
    </div>
  );
}

// Nachfragen des App-Rahmens: ungespeicherte Änderungen und – darüber – das Überschreiben eines Projekts aus einer
// neueren Formwerk-Version (die zweite kann auf „Speichern“ der ersten folgen)
export function NachfrageFenster() {
  return (
    <>
      <UngespeichertFenster />
      <UeberschreibenFenster />
    </>
  );
}

// Projekt aus einer neueren Formwerk-Version oder Datei neuer als der wiederhergestellte Stand: Speichern unter … (Enter) ·
// Trotzdem überschreiben · Abbrechen (Esc)
function UeberschreibenFenster() {
  const f = ueberschreibenFrage.value;
  const unter = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!f) return;
    unter.current?.focus();
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      f.antworten("abbrechen");
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [f]);
  if (!f) return null;
  const w = (x: UeberschreibenWahl) => () => f.antworten(x);
  return (
    <div class="rahmen-hinter oben" onMouseDown={(e) => e.target === e.currentTarget && f.antworten("abbrechen")}>
      <div class="rahmen-dialog nachfrage" role="alertdialog" aria-modal="true" aria-label="Datei überschreiben?" data-testid="ueberschreiben-frage">
        <h3>„{projektName.value}“ überschreiben?</h3>
        <p>{f.text}</p>
        <div class="d-knoepfe">
          <button type="button" onClick={w("abbrechen")} data-testid="ueberschreiben-abbrechen">
            Abbrechen <kbd>Esc</kbd>
          </button>
          <button type="button" class="gefahr" onClick={w("ueberschreiben")} data-testid="ueberschreiben-trotzdem">
            Trotzdem überschreiben
          </button>
          <button type="button" class="primaer" ref={unter} onClick={w("unter")} data-testid="ueberschreiben-unter">
            Speichern unter …
          </button>
        </div>
      </div>
    </div>
  );
}

// Ungespeicherte Änderungen: Speichern (Enter) · Nicht speichern · Abbrechen (Esc)
function UngespeichertFenster() {
  const n = nachfrage.value;
  const speichern = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!n) return;
    speichern.current?.focus();
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      n.antworten("abbrechen");
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [n]);
  if (!n) return null;
  const w = (x: NachfrageWahl) => () => n.antworten(x);
  return (
    <div class="rahmen-hinter oben" onMouseDown={(e) => e.target === e.currentTarget && n.antworten("abbrechen")}>
      <div class="rahmen-dialog nachfrage" role="alertdialog" aria-modal="true" aria-label="Ungespeicherte Änderungen" data-testid="nachfrage">
        <h3>Änderungen an „{projektName.value}“ speichern?</h3>
        <p>{n.was === "Beenden" ? "Formwerk wird beendet." : `${n.was}: `}Ungespeicherte Änderungen gehen sonst verloren.</p>
        <div class="d-knoepfe">
          <button type="button" onClick={w("abbrechen")} data-testid="nachfrage-abbrechen">
            Abbrechen <kbd>Esc</kbd>
          </button>
          <button type="button" class="gefahr" onClick={w("verwerfen")} data-testid="nachfrage-verwerfen">
            Nicht speichern
          </button>
          <button type="button" class="primaer" ref={speichern} onClick={w("speichern")} data-testid="nachfrage-speichern">
            Speichern
          </button>
        </div>
      </div>
    </div>
  );
}
