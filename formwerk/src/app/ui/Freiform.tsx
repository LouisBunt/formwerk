// Einsteigerfreundliche Modellierleiste im „ModelViewer: Midnight“-Stil für Freiform & Organisches Modellieren.
// Klar getrennte Umschaltung zwischen „Käfig formen“ (SubD) und „Pinsel“ (Sculpt), ohne Überladung.

import { useEffect } from "preact/hooks";
import { starten } from "../../befehle/rahmen.ts";
import { tr } from "../../sprache/sprache.ts";
import { zustand } from "../zustand.ts";
import {
  freiformAktualisieren,
  freiformAktiv,
  freiformBetreten,
  freiformVerlassen,
} from "../../freiform/modus.ts";
import type { ElementArt, PinselArt, SubdStufe } from "../../freiform/typen.ts";

const pinselListe = (): readonly { id: PinselArt; name: string; symbol: string; hinweis: string }[] => [
  { id: "ziehen", name: tr("Ziehen"), symbol: "✥", hinweis: tr("Formen und Umrisse weich herausziehen") },
  { id: "haken", name: tr("Schlangenhaken"), symbol: "🪝", hinweis: tr("Hörner, Zacken und Spitzen ausziehen") },
  { id: "auftragen", name: tr("Auftragen"), symbol: "⬣", hinweis: tr("Volumen und Wülste schichtweise aufbauen") },
  { id: "falte", name: tr("Falte"), symbol: "⋁", hinweis: tr("Scharfe Kerben, Runen und Grate einziehen") },
  { id: "abflachen", name: tr("Abflachen"), symbol: "▬", hinweis: tr("Geschmiedete, kantige Flächen formen") },
  { id: "aufblasen", name: tr("Aufblasen"), symbol: "◉", hinweis: tr("Rundungen gleichmäßig nach außen wölben") },
  { id: "glaetten", name: tr("Glätten"), symbol: "≈", hinweis: tr("Übergänge beruhigen (auch per Umschalt-Taste)") },
];

const elementArten = (): readonly { id: ElementArt; name: string; taste: string }[] => [
  { id: "punkt", name: tr("Punkte"), taste: "1" },
  { id: "kante", name: tr("Kanten"), taste: "2" },
  { id: "flaeche", name: tr("Flächen"), taste: "3" },
];

const SUBD_STUFEN: readonly SubdStufe[] = [0, 1, 2, 3, 4];

function istEingabeFokussiert(ev: KeyboardEvent): boolean {
  const el = ev.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function FreiformPanel() {
  const z = zustand.value;
  const sitzung = freiformAktiv.value;

  // Ist genau ein Freiform-Objekt gewählt, auch wenn der Modus noch nicht aktiv ist?
  const einzelId = z.auswahl.objekte.length === 1 ? z.auswahl.objekte[0] : undefined;
  const einzelObj = einzelId ? z.szene.objekte.get(einzelId) : undefined;
  const istFreiformAuswahl = einzelObj?.art === "netz" && Boolean(einzelObj.freiform);

  const aktivesObj = sitzung ? z.szene.objekte.get(sitzung.objektId) : undefined;
  const ff = aktivesObj?.art === "netz" ? aktivesObj.freiform : undefined;
  const hatKaefig = Boolean(ff?.kaefig);
  const subdStufe: SubdStufe = ff?.subdStufe ?? 0;

  // Modus-lokale Tastenkürzel (nur während der Freiform-Modus aktiv ist!)
  useEffect(() => {
    if (!sitzung || typeof window === "undefined") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (istEingabeFokussiert(ev)) return;
      const cur = freiformAktiv.peek();
      if (!cur) return;
      const k = ev.key.toLowerCase();

      if (ev.key === "Escape") {
        ev.preventDefault();
        freiformVerlassen();
        return;
      }

      if (cur.untermodus === "kaefig") {
        if (!ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          if (k === "1") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "punkt" }); return; }
          if (k === "2") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "kante" }); return; }
          if (k === "3") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "flaeche" }); return; }
          if (k === "e") { ev.preventDefault(); void starten("freiform.extrudieren"); return; }
          if (k === "i") { ev.preventDefault(); void starten("freiform.innenversatz"); return; }
          if (k === "o") { ev.preventDefault(); freiformAktualisieren({ weicherZugAktiv: !cur.weicherZugAktiv }); return; }
        } else if (ev.ctrlKey && !ev.shiftKey && k === "r") {
          ev.preventDefault();
          void starten("freiform.schleife");
        }
      } else {
        // Pinsel-Modus: F = Radius erhöhen/zyklisch anpassen, Umschalt+F = Stärke
        if (k === "f" && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          ev.preventDefault();
          if (ev.shiftKey) {
            const neu = cur.pinselStaerke >= 0.85 ? 0.2 : Math.round((cur.pinselStaerke + 0.15) * 100) / 100;
            freiformAktualisieren({ pinselStaerke: neu });
          } else {
            const neu = cur.pinselRadius >= 60 ? 8 : Math.round(cur.pinselRadius + 8);
            freiformAktualisieren({ pinselRadius: neu });
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [Boolean(sitzung)]);

  // Kompakter Einstiegs-Chip, wenn ein Freiform-Objekt gewählt ist, der Modus aber noch aus ist
  if (!sitzung) {
    if (!istFreiformAuswahl || !einzelId) return null;
    return (
      <div class="fw-freiform-einstieg" role="region" aria-label={tr("Freiform modellieren")}>
        <button
          type="button"
          class="chip an"
          data-testid="freiform-starten"
          onClick={() => freiformBetreten(einzelId)}
        >
          {tr("Modellieren öffnen")}
        </button>
      </div>
    );
  }

  return (
    <aside class="fw-freiform-panel" role="region" aria-label={tr("Freiform modellieren")} data-testid="freiform-panel">
      <div class="fw-freiform-kopf">
        <div class="fw-freiform-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={sitzung.untermodus === "kaefig"}
            class={`fw-freiform-tab${sitzung.untermodus === "kaefig" ? " an" : ""}`}
            disabled={!hatKaefig}
            title={hatKaefig ? tr("Kontrollkäfig mit glatter Unterteilung formen") : tr("Nur verfügbar, solange ein Kontrollkäfig vorhanden ist")}
            onClick={() => freiformAktualisieren({ untermodus: "kaefig" })}
          >
            {tr("Käfig formen")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sitzung.untermodus === "pinsel"}
            class={`fw-freiform-tab${sitzung.untermodus === "pinsel" ? " an" : ""}`}
            onClick={() => freiformAktualisieren({ untermodus: "pinsel" })}
          >
            {tr("Pinsel")}
          </button>
        </div>
        <button
          type="button"
          class="fw-freiform-fertig"
          onClick={() => freiformVerlassen()}
          title={tr("Modellieren beenden (Esc)")}
        >
          {tr("Fertig")}
        </button>
      </div>

      {sitzung.untermodus === "kaefig" ? (
        <div class="fw-freiform-inhalt" data-testid="freiform-kaefig">
          <div class="fw-freiform-zeile">
            <span class="fw-freiform-label">{tr("Auswahl")}</span>
            <div class="fw-freiform-gruppe">
              {elementArten().map((el) => (
                <button
                  key={el.id}
                  type="button"
                  class={`fw-freiform-knopf${sitzung.auswahlArt === el.id ? " an" : ""}`}
                  onClick={() => freiformAktualisieren({ auswahlArt: el.id })}
                >
                  {el.name} <kbd>{el.taste}</kbd>
                </button>
              ))}
            </div>
          </div>

          <div class="fw-freiform-zeile">
            <span class="fw-freiform-label">{tr("Werkzeuge")}</span>
            <div class="fw-freiform-gitter">
              <button type="button" class="fw-freiform-knopf" onClick={() => void starten("freiform.extrudieren")}>
                {tr("Herausziehen")} <kbd>E</kbd>
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => void starten("freiform.innenversatz")}>
                {tr("Innenrand")} <kbd>I</kbd>
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => void starten("freiform.schleife")}>
                {tr("Schleife")} <kbd>Strg+R</kbd>
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => void starten("freiform.bruecke")}>
                {tr("Brücke")}
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => void starten("freiform.fase")}>
                {tr("Kante abschrägen")}
              </button>
            </div>
          </div>

          <div class="fw-freiform-zeile">
            <label class="fw-freiform-label" for="fw-ff-schaerfe">
              {tr("Kantenschärfe")} <span>{Math.round(sitzung.schaerfeWert * 100)} %</span>
            </label>
            <input
              id="fw-ff-schaerfe"
              class="fw-freiform-regler"
              type="range"
              min="0"
              max="100"
              step="5"
              value={Math.round(sitzung.schaerfeWert * 100)}
              onInput={(ev) => {
                const v = Number((ev.currentTarget as HTMLInputElement).value) / 100;
                freiformAktualisieren({ schaerfeWert: v });
              }}
              onChange={(ev) => {
                const v = Number((ev.currentTarget as HTMLInputElement).value) / 100;
                void starten("freiform.schaerfe", { parameter: { ziel: sitzung.objektId, wert: v } });
              }}
            />
          </div>

          <div class="fw-freiform-zeile">
            <span class="fw-freiform-label">{tr("Glättungsstufe")}</span>
            <div class="fw-freiform-gruppe">
              {SUBD_STUFEN.map((st) => (
                <button
                  key={st}
                  type="button"
                  class={`fw-freiform-stufe${subdStufe === st ? " an" : ""}`}
                  onClick={() => void starten("freiform.unterteilen", { parameter: { ziel: sitzung.objektId, stufe: st } })}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div class="fw-freiform-zeile fw-freiform-schalter">
            <button
              type="button"
              class={`fw-freiform-knopf${sitzung.weicherZugAktiv ? " an" : ""}`}
              onClick={() => freiformAktualisieren({ weicherZugAktiv: !sitzung.weicherZugAktiv })}
            >
              {tr("Weicher Zug")} <kbd>O</kbd>
            </button>
            <button
              type="button"
              class={`fw-freiform-knopf${sitzung.symmetrieX ? " an" : ""}`}
              onClick={() => freiformAktualisieren({ symmetrieX: !sitzung.symmetrieX })}
            >
              {tr("Spiegeln X")}
            </button>
          </div>

          {sitzung.weicherZugAktiv && (
            <div class="fw-freiform-zeile">
              <label class="fw-freiform-label" for="fw-ff-zug-r">
                {tr("Einflussradius")} <span>{Math.round(sitzung.weicherZugRadius)} mm</span>
              </label>
              <input
                id="fw-ff-zug-r"
                class="fw-freiform-regler"
                type="range"
                min="4"
                max="120"
                step="2"
                value={Math.round(sitzung.weicherZugRadius)}
                onInput={(ev) => freiformAktualisieren({ weicherZugRadius: Number((ev.currentTarget as HTMLInputElement).value) })}
              />
            </div>
          )}
        </div>
      ) : (
        <div class="fw-freiform-inhalt" data-testid="freiform-pinsel">
          <div class="fw-freiform-pinsel-gitter">
            {pinselListe().map((p) => (
              <button
                key={p.id}
                type="button"
                class={`fw-freiform-pinsel-kachel${sitzung.pinselArt === p.id ? " an" : ""}`}
                title={p.hinweis}
                onClick={() => freiformAktualisieren({ pinselArt: p.id })}
              >
                <span class="fw-freiform-symbol" aria-hidden="true">{p.symbol}</span>
                <span>{p.name}</span>
              </button>
            ))}
          </div>

          <div class="fw-freiform-zeile">
            <label class="fw-freiform-label" for="fw-ff-radius">
              {tr("Radius")} <kbd>F</kbd> <span>{Math.round(sitzung.pinselRadius)} mm</span>
            </label>
            <input
              id="fw-ff-radius"
              class="fw-freiform-regler"
              type="range"
              min="2"
              max="100"
              step="1"
              value={Math.round(sitzung.pinselRadius)}
              onInput={(ev) => freiformAktualisieren({ pinselRadius: Number((ev.currentTarget as HTMLInputElement).value) })}
            />
          </div>

          <div class="fw-freiform-zeile">
            <label class="fw-freiform-label" for="fw-ff-staerke">
              {tr("Stärke")} <kbd>⇧F</kbd> <span>{Math.round(sitzung.pinselStaerke * 100)} %</span>
            </label>
            <input
              id="fw-ff-staerke"
              class="fw-freiform-regler"
              type="range"
              min="5"
              max="100"
              step="5"
              value={Math.round(sitzung.pinselStaerke * 100)}
              onInput={(ev) => freiformAktualisieren({ pinselStaerke: Number((ev.currentTarget as HTMLInputElement).value) / 100 })}
            />
          </div>

          <p class="fw-freiform-hinweis">{tr("Umschalt = Glätten · Strg = Umkehren")}</p>

          <div class="fw-freiform-zeile fw-freiform-schalter">
            <button
              type="button"
              class={`fw-freiform-knopf${sitzung.symmetrieX ? " an" : ""}`}
              onClick={() => freiformAktualisieren({ symmetrieX: !sitzung.symmetrieX })}
            >
              {tr("Spiegeln X")}
            </button>
            <button
              type="button"
              class="fw-freiform-knopf"
              onClick={() =>
                void starten("freiform.neuVernetzen", {
                  parameter: { ziel: sitzung.objektId, zielKantenLaengeMm: sitzung.neuVernetzenMm, symmetrieX: sitzung.symmetrieX },
                })
              }
            >
              {tr("Neu vernetzen")} ({sitzung.neuVernetzenMm} mm)
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
