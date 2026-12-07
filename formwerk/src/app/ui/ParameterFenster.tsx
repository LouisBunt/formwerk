// Parameter-Fenster (Voll-CAD Etappe 2a): frei verschiebbares, nicht-modales Fenster im Midnight-Stil.
// Zeigt alle Projekt-Parameter (`szene.variablen`), berechnet Ergebnisse und Fehler live, erlaubt direktes Bearbeiten,
// Umbenennen, Hinzufügen und Löschen – jede Änderung rechnet gebundene Teile und Skizzen atomar als 1 Undo-Schritt nach.

import { useEffect, useRef, useState } from "preact/hooks";
import { aktiv, meldung, starten } from "../../befehle/rahmen.ts";
import {
  formelAuswerten,
  variableNamePruefen,
  verwendungenZaehlen,
} from "../../parameter/parameter.ts";
import { PARAMETER_LOESCHEN, PARAMETER_SETZEN, PARAMETER_UMBENENNEN } from "../../parameter/nachrechnen.ts";
import { komma, tr } from "../../sprache/sprache.ts";
import { parameterOffen } from "../tastatur.ts";
import { variablenStand, zustand } from "../zustand.ts";

const wertFormat = (v: number) => komma(String(Math.round(v * 1e6) / 1e6));

export function ParameterFenster() {
  const offen = parameterOffen.value;
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [entwuerfe, setEntwuerfe] = useState<Record<string, string>>({});
  const [umbenennen, setUmbenennen] = useState<{ alt: string; text: string } | null>(null);
  const [neuName, setNeuName] = useState("");
  const [neuAusdruck, setNeuAusdruck] = useState("");
  const [fehlerText, setFehlerText] = useState<string | null>(null);
  const fenster = useRef<HTMLDivElement>(null);
  const zug = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    if (!offen) {
      setEntwuerfe({});
      setUmbenennen(null);
      setFehlerText(null);
      return;
    }
    if (!fenster.current?.contains(document.activeElement)) fenster.current?.focus();
  }, [offen]);

  if (!offen) return null;

  const sz = zustand.value.szene;
  const liste = sz.variablen;
  const stand = variablenStand.value;
  const verwendung = verwendungenZaehlen(sz);
  const fern = aktiv.value?.quelle === "fern";

  const ziehen = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, input, label")) return;
    const r = fenster.current!.getBoundingClientRect();
    zug.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const bewegen = (e: PointerEvent) => {
    if (!zug.current) return;
    const w = fenster.current!.offsetWidth;
    const x = Math.min(Math.max(0, e.clientX - zug.current.dx), window.innerWidth - Math.min(w, 120));
    const y = Math.min(Math.max(0, e.clientY - zug.current.dy), window.innerHeight - 40);
    setPos({ x, y });
  };
  const schliessen = () => (parameterOffen.value = false);

  const ausfuehren = async (befehlId: string, parameter: unknown): Promise<boolean> => {
    setFehlerText(null);
    const erg = await starten(befehlId, { parameter });
    if (erg.status === "fehler") {
      const text = erg.meldung ?? tr("Parameter konnte nicht geändert werden");
      setFehlerText(text);
      meldung.value = { text, art: "fehler" };
      return false;
    }
    return erg.status === "fertig";
  };

  const ausdruckUebernehmen = async (name: string) => {
    const text = entwuerfe[name];
    if (text === undefined) return;
    const alt = liste.find((v) => v.name === name);
    const bereinigt = text.trim();
    if (!alt || bereinigt === alt.ausdruck) {
      setEntwuerfe((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
      return;
    }
    const neuListe = liste.map((v) => (v.name === name ? { name: v.name, ausdruck: bereinigt } : v));
    const ok = await ausfuehren(PARAMETER_SETZEN, { variablen: neuListe, titel: tr`Parameter „${name}“ = ${bereinigt}` });
    if (ok) {
      setEntwuerfe((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
  };

  const umbenennenUebernehmen = async () => {
    if (!umbenennen) return;
    const { alt, text } = umbenennen;
    const neu = text.trim();
    setUmbenennen(null);
    if (!neu || neu === alt) return;
    await ausfuehren(PARAMETER_UMBENENNEN, { alt, neu });
  };

  const hinzufuegen = async () => {
    const name = neuName.trim();
    const ausdruck = neuAusdruck.trim();
    const nameFehler = variableNamePruefen(name, liste.map((v) => v.name));
    if (nameFehler) return setFehlerText(nameFehler);
    if (!ausdruck) return setFehlerText(tr("Wert oder Formel eingeben"));
    const neuListe = [...liste, { name, ausdruck }];
    const ok = await ausfuehren(PARAMETER_SETZEN, { variablen: neuListe, titel: tr`Parameter „${name}“ angelegt` });
    if (ok) {
      setNeuName("");
      setNeuAusdruck("");
    }
  };

  const loeschen = async (name: string) => {
    await ausfuehren(PARAMETER_LOESCHEN, { name });
  };

  const neuVorschau = neuAusdruck.trim() ? formelAuswerten(neuAusdruck, stand.werte) : null;

  return (
    <div
      ref={fenster}
      class="rahmen-fenster parameter"
      role="dialog"
      aria-label={tr("Parameter")}
      tabIndex={-1}
      data-testid="parameter-fenster"
      style={pos ? { left: `${pos.x}px`, top: `${pos.y}px`, transform: "none" } : undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (umbenennen) setUmbenennen(null);
        else schliessen();
      }}
    >
      <header class="e-kopf" onPointerDown={ziehen} onPointerMove={bewegen} onPointerUp={() => (zug.current = null)}>
        <span class="e-titel">
          <span class="pm-fx" aria-hidden="true">fx</span> {tr("Parameter")}
          {liste.length > 0 && <span class="pm-zaehler">{liste.length}</span>}
        </span>
        <button type="button" class="e-zu" onClick={schliessen} aria-label={tr("Schließen")} data-testid="parameter-zu">
          ✕
        </button>
      </header>
      <div class="pm-koerper">
        <p class="pm-hinweis">{tr("Namen wie „wand“ oder „innen + 2 * wand“ funktionieren in jedem Maßfeld – Änderungen rechnen verknüpfte Teile und Skizzen automatisch neu.")}</p>
        {fehlerText && (
          <div class="pm-fehler" role="alert" data-testid="param-fehler">
            {fehlerText}
          </div>
        )}
        <div class="pm-liste" role="table" aria-label={tr("Parameter")}>
          <div class="pm-zeile pm-kopfzeile" role="row">
            <span role="columnheader">{tr("Name")}</span>
            <span role="columnheader">{tr("Wert / Formel")}</span>
            <span role="columnheader">{tr("Ergebnis")}</span>
            <span role="columnheader">{tr("Genutzt")}</span>
            <span role="columnheader" />
          </div>
          {liste.length === 0 ? (
            <div class="pm-leer" data-testid="param-leer">
              {tr("Noch keine Parameter – lege unten zum Beispiel „wand = 2,4“ an.")}
            </div>
          ) : (
            liste.map((v) => {
              const entwurf = entwuerfe[v.name];
              const wert = stand.werte[v.name];
              const err = stand.fehler[v.name];
              const info = verwendung.get(v.name);
              const genutzt = info?.gesamt ?? 0;
              const genutztTitel = info && genutzt > 0 ? [...info.variablen, ...info.objekte].join(", ") : tr("Noch nicht in Formeln gebunden");
              const benenntUm = umbenennen?.alt === v.name;
              return (
                <div key={v.name} class={`pm-zeile${err ? " fehler" : ""}`} role="row" data-testid={`param-zeile-${v.name}`}>
                  <span class="pm-name" role="cell">
                    {benenntUm ? (
                      <input
                        type="text"
                        class="pm-eingabe"
                        data-testid={`param-name-${v.name}`}
                        value={umbenennen.text}
                        autoFocus
                        onInput={(e) => setUmbenennen({ alt: v.name, text: (e.currentTarget as HTMLInputElement).value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void umbenennenUebernehmen();
                          else if (e.key === "Escape") (e.stopPropagation(), setUmbenennen(null));
                        }}
                        onBlur={() => void umbenennenUebernehmen()}
                      />
                    ) : (
                      <button
                        type="button"
                        class="pm-name-knopf"
                        disabled={fern}
                        title={tr("Doppelklick zum Umbenennen")}
                        onDblClick={() => !fern && setUmbenennen({ alt: v.name, text: v.name })}
                      >
                        {v.name}
                      </button>
                    )}
                  </span>
                  <span role="cell">
                    <input
                      type="text"
                      class="pm-eingabe"
                      data-testid={`param-ausdruck-${v.name}`}
                      value={entwurf ?? v.ausdruck}
                      disabled={fern}
                      spellcheck={false}
                      onInput={(e) => setEntwuerfe((prev) => ({ ...prev, [v.name]: (e.currentTarget as HTMLInputElement).value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void ausdruckUebernehmen(v.name);
                        else if (e.key === "Escape" && entwurf !== undefined) {
                          e.stopPropagation();
                          setEntwuerfe((prev) => {
                            const next = { ...prev };
                            delete next[v.name];
                            return next;
                          });
                        }
                      }}
                      onBlur={() => void ausdruckUebernehmen(v.name)}
                    />
                  </span>
                  <span class={`pm-erg${err ? " fehler" : ""}`} role="cell" title={err ?? undefined} data-testid={`param-wert-${v.name}`}>
                    {err ? tr("Fehler") : wert !== undefined ? `= ${wertFormat(wert)}` : "–"}
                  </span>
                  <span class="pm-nutzung" role="cell" title={genutztTitel}>
                    {genutzt > 0 ? `${genutzt}×` : "–"}
                  </span>
                  <span class="pm-aktionen" role="cell">
                    <button
                      type="button"
                      class="e-klein"
                      data-testid={`param-loeschen-${v.name}`}
                      disabled={fern}
                      title={tr("Parameter löschen")}
                      aria-label={tr`${v.name} löschen`}
                      onClick={() => void loeschen(v.name)}
                    >
                      ✕
                    </button>
                  </span>
                </div>
              );
            })
          )}
        </div>
        <div class="pm-neu">
          <input
            type="text"
            class="pm-eingabe"
            data-testid="param-neu-name"
            placeholder={tr("Name (z. B. wand)")}
            value={neuName}
            disabled={fern}
            spellcheck={false}
            onInput={(e) => {
              setNeuName((e.currentTarget as HTMLInputElement).value);
              setFehlerText(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && void hinzufuegen()}
          />
          <input
            type="text"
            class="pm-eingabe"
            data-testid="param-neu-ausdruck"
            placeholder={tr("Wert oder Formel (z. B. 2,4)")}
            value={neuAusdruck}
            disabled={fern}
            spellcheck={false}
            onInput={(e) => {
              setNeuAusdruck((e.currentTarget as HTMLInputElement).value);
              setFehlerText(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && void hinzufuegen()}
          />
          <span class={`pm-vorschau${neuVorschau && !neuVorschau.ok ? " fehler" : ""}`}>
            {neuVorschau ? (neuVorschau.ok ? `= ${wertFormat(neuVorschau.wert)}` : "!") : ""}
          </span>
          <button type="button" class="primaer pm-plus" data-testid="param-hinzufuegen" disabled={fern} onClick={() => void hinzufuegen()}>
            {tr("＋ Hinzufügen")}
          </button>
        </div>
      </div>
    </div>
  );
}
