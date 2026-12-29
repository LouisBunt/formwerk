// Einsteigerfreundliche Modellierleiste im „ModelViewer: Midnight“-Stil für Freiform & Organisches Modellieren (v1.7).
// Motto: „Verforme ganz nach kreativem Einfall ohne große Komplikationen“
// Drei klare Modi: Käfig formen (SubD), Gummi-Gitter (3D-FFD für beliebige STLs/Teile) und Pinsel (60-FPS-Sculpt)
// + direkter Formkern-Schutz & 1-Klick-Anschmiegen.

import { useEffect } from "preact/hooks";
import { aktiv as aktiverBefehl, starten } from "../../befehle/rahmen.ts";
import { tr } from "../../sprache/sprache.ts";
import { zustand } from "../zustand.ts";
import {
  freiformAktualisieren,
  freiformAktiv,
  freiformBetreten,
  freiformVerlassen,
  freiformZugAbbrechen,
  hindernisIdsFuerSitzung,
  maskeHatSchutz,
  maskeLeeren,
  maskeUmkehren,
  puppenIdsInSzene,
} from "../../freiform/modus.ts";
import type { ElementArt, PinselArt, SubdStufe } from "../../freiform/typen.ts";

const pinselListe = (): readonly { id: PinselArt; name: string; symbol: string; hinweis: string }[] => [
  { id: "ziehen", name: tr("Ziehen"), symbol: "✥", hinweis: tr("Formen und Umrisse frei ins Leere hinausziehen") },
  { id: "haken", name: tr("Schlangenhaken"), symbol: "🪝", hinweis: tr("Hörner, Zacken und Spitzen geschwungen ausziehen") },
  { id: "auftragen", name: tr("Auftragen"), symbol: "⬣", hinweis: tr("Volumen und Wülste schichtweise aufbauen") },
  { id: "falte", name: tr("Falte"), symbol: "⋁", hinweis: tr("Scharfe Kerben, Runen und Grate einziehen") },
  { id: "abflachen", name: tr("Abflachen"), symbol: "▬", hinweis: tr("Geschmiedete, kantige Flächen formen") },
  { id: "kante", name: tr("Kanten-Schliff"), symbol: "◆", hinweis: tr("Scharfe Rüstungsgrate mit Flanken schmieden (Strg = V-Fuge)") },
  { id: "aufblasen", name: tr("Aufblasen"), symbol: "◉", hinweis: tr("Rundungen gleichmäßig nach außen wölben") },
  { id: "glaetten", name: tr("Glätten"), symbol: "≈", hinweis: tr("Übergänge beruhigen (auch per Umschalt-Taste)") },
  { id: "maskieren", name: tr("Schützen"), symbol: "❄", hinweis: tr("Fertige Details einfrieren (Strg = Schutz radieren)") },
];

const elementArten = (): readonly { id: ElementArt; name: string; taste: string }[] => [
  { id: "punkt", name: tr("Punkte"), taste: "1" },
  { id: "kante", name: tr("Kanten"), taste: "2" },
  { id: "flaeche", name: tr("Flächen"), taste: "3" },
];

const SUBD_STUFEN: readonly SubdStufe[] = [0, 1, 2, 3, 4];
const GITTER_STUFEN: readonly [number, number, number][] = [
  [2, 2, 2],
  [3, 3, 3],
  [4, 4, 4],
  [5, 5, 5],
];

function istEingabeFokussiert(ev: KeyboardEvent): boolean {
  const el = ev.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function FreiformPanel() {
  const z = zustand.value;
  const sitzung = freiformAktiv.value;

  const einzelId = z.auswahl.objekte.length === 1 ? z.auswahl.objekte[0] : undefined;
  const einzelObj = einzelId ? z.szene.objekte.get(einzelId) : undefined;
  const istNetzAuswahl = einzelObj?.art === "netz";
  const istKoerperAuswahl = einzelObj?.art === "koerper" && !einzelObj.gesperrt;

  const aktivesObj = sitzung ? z.szene.objekte.get(sitzung.objektId) : undefined;
  const ff = aktivesObj?.art === "netz" ? aktivesObj.freiform : undefined;
  const hatKaefig = Boolean(ff?.kaefig);
  const hatGitter = Boolean(ff?.gitter);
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
        if (freiformZugAbbrechen()) return;
        freiformVerlassen();
        return;
      }

      if (!ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        // Radius schnell per [ / ] anpassen (gilt für Pinsel und Weichen Zug)
        if (ev.key === "[" || ev.key === "-") {
          ev.preventDefault();
          if (cur.untermodus === "pinsel") {
            freiformAktualisieren({ pinselRadius: Math.max(2, Math.round(cur.pinselRadius * 0.85)) });
          } else {
            freiformAktualisieren({ weicherZugAktiv: true, weicherZugRadius: Math.max(4, Math.round(cur.weicherZugRadius * 0.85)) });
          }
          return;
        }
        if (ev.key === "]" || ev.key === "+") {
          ev.preventDefault();
          if (cur.untermodus === "pinsel") {
            freiformAktualisieren({ pinselRadius: Math.min(200, Math.round(cur.pinselRadius * 1.18 + 1)) });
          } else {
            freiformAktualisieren({ weicherZugAktiv: true, weicherZugRadius: Math.min(200, Math.round(cur.weicherZugRadius * 1.18 + 1)) });
          }
          return;
        }
        if (k === "o" && cur.untermodus !== "pinsel") {
          ev.preventDefault();
          freiformAktualisieren({ weicherZugAktiv: !cur.weicherZugAktiv });
          return;
        }
      }

      if (cur.untermodus === "kaefig") {
        if (!ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          if (k === "1") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "punkt" }); return; }
          if (k === "2") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "kante" }); return; }
          if (k === "3") { ev.preventDefault(); freiformAktualisieren({ auswahlArt: "flaeche" }); return; }
          if (k === "e") { ev.preventDefault(); void starten("freiform.extrudieren"); return; }
          if (k === "i") { ev.preventDefault(); void starten("freiform.innenversatz"); return; }
        } else if (ev.ctrlKey && !ev.shiftKey && k === "r") {
          ev.preventDefault();
          void starten("freiform.schleife");
        }
      } else if (cur.untermodus === "pinsel") {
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

  // Kompakter Einstiegs-Chip: für JEDES Netz-Objekt (auch frisch importierte STLs) UND 1-Klick-Start für CAD-Körper
  if (!sitzung) {
    if (aktiverBefehl.value) return null;
    if (istNetzAuswahl && einzelId) {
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
    if (istKoerperAuswahl && einzelId) {
      return (
        <div class="fw-freiform-einstieg" role="region" aria-label={tr("Freiform modellieren")}>
          <button
            type="button"
            class="chip"
            data-testid="freiform-koerper-starten"
            onClick={() => {
              void starten("freiform.ausKoerper", {
                parameter: { ziel: einzelId, mitGitter: true, gitterAufloesung: [3, 3, 3] },
              }).then(() => {
                const nachher = zustand.peek().szene.objekte.get(einzelId);
                if (nachher?.art === "netz") freiformBetreten(einzelId, "gitter");
              });
            }}
          >
            {tr("Frei verformen")}
          </button>
        </div>
      );
    }
    return null;
  }

  const puppenTeile = puppenIdsInSzene(z.szene, sitzung.objektId);
  const andereObjekte = [...z.szene.objekte.values()].filter(
    (o) =>
      o.id !== sitzung.objektId &&
      o.sichtbar &&
      (o.art === "koerper" || o.art === "netz") &&
      o.erzeuger?.art !== "cosplay--figur",
  );
  const aktiveHindernisse = hindernisIdsFuerSitzung(z.szene, sitzung);
  const punktAnzahl = aktivesObj?.art === "netz" ? Math.floor(aktivesObj.netz.positionen.length / 3) : undefined;
  const hatMaske = maskeHatSchutz(sitzung.objektId, punktAnzahl);
  const gitterRes = ff?.gitter?.aufloesung ?? sitzung.gitterAufloesung;

  const zuGitterWechseln = () => {
    freiformAktualisieren({ untermodus: "gitter" });
    if (!hatGitter) {
      void starten("freiform.gitter", {
        parameter: { ziel: sitzung.objektId, aktion: "anlegen", aufloesung: sitzung.gitterAufloesung, symmetrieX: sitzung.symmetrieX },
      });
    }
  };

  const gitterSchnell = (filter: "+z" | "mitteZ", skalierung: [number, number, number]) => {
    void starten("freiform.gitter", {
      parameter: {
        ziel: sitzung.objektId,
        aktion: "ziehen",
        filter,
        skalierung,
        symmetrieX: sitzung.symmetrieX,
        ...(sitzung.schutzAktiv && aktiveHindernisse.length > 0 && {
          hindernisse: aktiveHindernisse,
          schutzAbstandMm: sitzung.schutzAbstandMm,
        }),
      },
    });
  };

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
            aria-selected={sitzung.untermodus === "gitter"}
            class={`fw-freiform-tab${sitzung.untermodus === "gitter" ? " an" : ""}`}
            title={tr("Ganzes Teil mit elastischem 3D-Gitter verformen, Details bleiben scharf")}
            onClick={zuGitterWechseln}
          >
            {tr("Gummi-Gitter")}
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
      ) : sitzung.untermodus === "gitter" ? (
        <div class="fw-freiform-inhalt" data-testid="freiform-gitter">
          <div class="fw-freiform-zeile">
            <span class="fw-freiform-label">{tr("Gitter-Feinheit")}</span>
            <div class="fw-freiform-gruppe">
              {GITTER_STUFEN.map((st) => {
                const aktiv = gitterRes[0] === st[0] && gitterRes[1] === st[1] && gitterRes[2] === st[2];
                return (
                  <button
                    key={st.join("x")}
                    type="button"
                    class={`fw-freiform-stufe${aktiv ? " an" : ""}`}
                    onClick={() => {
                      freiformAktualisieren({ gitterAufloesung: st });
                      void starten("freiform.gitter", {
                        parameter: { ziel: sitzung.objektId, aktion: "anlegen", aufloesung: st, symmetrieX: sitzung.symmetrieX },
                      });
                    }}
                  >
                    {st[0]}×{st[1]}×{st[2]}
                  </button>
                );
              })}
            </div>
          </div>

          <div class="fw-freiform-zeile">
            <span class="fw-freiform-label">{tr("Schnellformen")}</span>
            <div class="fw-freiform-gitter">
              <button type="button" class="fw-freiform-knopf" onClick={() => gitterSchnell("+z", [1.14, 1.08, 1])}>
                {tr("Oben weiten")}
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => gitterSchnell("+z", [0.86, 0.92, 1])}>
                {tr("Oben verjüngen")}
              </button>
              <button type="button" class="fw-freiform-knopf" onClick={() => gitterSchnell("mitteZ", [0.88, 0.88, 1])}>
                {tr("Mitte einziehen")}
              </button>
              <button
                type="button"
                class="fw-freiform-knopf"
                onClick={() =>
                  void starten("freiform.verformen", {
                    parameter: { ziel: sitzung.objektId, art: "biegen", achse: "z", winkelGrad: 20, symmetrieX: sitzung.symmetrieX },
                  })
                }
              >
                {tr("Wölben")}
              </button>
            </div>
          </div>

          <p class="fw-freiform-hinweis">{tr("Punkte in 3D direkt ziehen · Rechteck wählt mehrere")}</p>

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
              <label class="fw-freiform-label" for="fw-ff-gitter-r">
                {tr("Einflussradius")} <span>{Math.round(sitzung.weicherZugRadius)} mm</span>
              </label>
              <input
                id="fw-ff-gitter-r"
                class="fw-freiform-regler"
                type="range"
                min="4"
                max="150"
                step="2"
                value={Math.round(sitzung.weicherZugRadius)}
                onInput={(ev) => freiformAktualisieren({ weicherZugRadius: Number((ev.currentTarget as HTMLInputElement).value) })}
              />
            </div>
          )}

          <div class="fw-freiform-zeile fw-freiform-schalter">
            <button
              type="button"
              class="fw-freiform-knopf"
              onClick={() => void starten("freiform.gitter", { parameter: { ziel: sitzung.objektId, aktion: "zuruecksetzen" } })}
            >
              {tr("Zurücksetzen")}
            </button>
            <button
              type="button"
              class="fw-freiform-knopf an"
              onClick={() => void starten("freiform.gitter", { parameter: { ziel: sitzung.objektId, aktion: "backen" } })}
            >
              {tr("Einbacken")}
            </button>
          </div>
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

          {hatMaske && (
            <div class="fw-freiform-zeile fw-freiform-schalter">
              <button type="button" class="fw-freiform-knopf" onClick={() => maskeLeeren()}>
                {tr("Schutz lösen")}
              </button>
              <button
                type="button"
                class="fw-freiform-knopf"
                onClick={() => {
                  if (aktivesObj?.art === "netz") {
                    maskeUmkehren(sitzung.objektId, Math.floor(aktivesObj.netz.positionen.length / 3));
                  }
                }}
              >
                {tr("Schutz umkehren")}
              </button>
            </div>
          )}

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

          <p class="fw-freiform-hinweis">{tr("Umschalt = Glätten · Strg = Umkehren · Alt+Rad = Radius")}</p>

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
                  parameter: { ziel: sitzung.objektId, nurNaehte: true, zielKantenLaengeMm: 3.5, symmetrieX: sitzung.symmetrieX },
                })
              }
            >
              {tr("Nähte glätten")}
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
            <button
              type="button"
              class="fw-freiform-knopf"
              onClick={() =>
                void starten("freiform.verdicken", {
                  parameter: { ziel: sitzung.objektId, wandMm: 3, richtung: "innen" },
                })
              }
            >
              {tr("Schalendicke")} (3 mm)
            </button>
          </div>
        </div>
      )}

      {/* Gemeinsamer Bereich: Formkern, Körper-Schutzschild & 1-Klick-Anschmiegen */}
      <div class="fw-freiform-abschnitt" data-testid="freiform-formkern">
        <label class="fw-freiform-label" for="fw-ff-formkern">
          {tr("Formkern")}
        </label>
        <select
          id="fw-ff-formkern"
          class="fw-freiform-auswahl"
          value={sitzung.hindernisModus}
          onChange={(ev) => {
            const wert = (ev.currentTarget as HTMLSelectElement).value;
            freiformAktualisieren({ hindernisModus: wert, schutzAktiv: wert !== "keins" });
          }}
        >
          <option value="keins">{tr("Kein Formkern")}</option>
          {puppenTeile.length > 0 && <option value="puppe">{tr("Gliederpuppe (alle Teile)")}</option>}
          {andereObjekte.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>

        {aktiveHindernisse.length > 0 && (
          <>
            <div class="fw-freiform-zeile">
              <label class="fw-freiform-label" for="fw-ff-polster">
                {tr("Polster-Abstand")} <span>{sitzung.schutzAbstandMm} mm</span>
              </label>
              <input
                id="fw-ff-polster"
                class="fw-freiform-regler"
                type="range"
                min="0"
                max="20"
                step="1"
                value={sitzung.schutzAbstandMm}
                onInput={(ev) => freiformAktualisieren({ schutzAbstandMm: Number((ev.currentTarget as HTMLInputElement).value) })}
              />
            </div>

            <div class="fw-freiform-zeile fw-freiform-schalter">
              <button
                type="button"
                class={`fw-freiform-knopf${sitzung.schutzAktiv ? " an" : ""}`}
                onClick={() => freiformAktualisieren({ schutzAktiv: !sitzung.schutzAktiv })}
              >
                {tr("Beim Verformen freihalten")}
              </button>
              <button
                type="button"
                class="fw-freiform-knopf an"
                onClick={() =>
                  void starten("freiform.anschmiegen", {
                    parameter: {
                      ziel: sitzung.objektId,
                      hindernisse: aktiveHindernisse,
                      abstandMm: sitzung.schutzAbstandMm,
                      modus: "schale",
                      symmetrieX: sitzung.symmetrieX,
                    },
                  })
                }
              >
                {tr("An Form anschmiegen")}
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
