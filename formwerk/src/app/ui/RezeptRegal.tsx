// Rezept-Regal (F12 F5, Louis' Antwort Aw5): die Rezepte des Projekts und – projektübergreifend im Nutzerordner – die
// Vorlagen im Regal. Louis ändert die Werte eines Rezept-Teils über sein Panel (Umschalt+E); hier holt er ein weiteres Teil,
// legt ein Rezept ins Regal oder ein Regal-Rezept ins Projekt. Eine Komponente für alle Anordnungen:
//   spalte   Werkstatt und Klassisch: Block in der rechten Spalte
//   gefuehrt Geführt: „Meine Rezepte“ im Stil der Fertigen Teile
//   karte    Werkbank: Insel mit eingeklapptem Kopf
// Farben nur aus Tokens (stil/anordnungen.css, .rz-*), darum in beiden Farbwelten lesbar.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { aufnahmeBeendenLouis, aufnahmeBeendetLouis, aufnahmeStatus } from "../../fern/methoden-rezept-aufnahme.ts";
import { rezeptKontextOeffnen } from "./Kontextmenue.tsx";
import { regalBeschaeftigt, regalDa, regalErsetzenFrage, regalFehler, regalLaden, regalListe, rezeptInsRegal, rezeptTeilNeu, rezeptWerteAendern } from "../../rezepte/aktionen.ts";
import { instanzen, rezepteVon } from "../../rezepte/zugriff.ts";
import { aktiv } from "../../befehle/rahmen.ts";
import { uebernehmen, zustand } from "../zustand.ts";

const offen = signal(false); // Werkbank: Karte aufgeklappt

// Die Teile eines Rezepts wählen (ein Auswahl-Schritt, kein Befehl)
function teileWaehlen(ids: string[]) {
  const z = zustand.peek();
  if (aktiv.peek() || !ids.length) return;
  uebernehmen("Auswahl", { ...z, auswahl: { objekte: ids, teile: [] } }, true);
}

// „Ersetzen?“ (Regal hat das Rezept schon): Fokus darauf, Enter ersetzt, Esc lässt es
function ErsetzenKnopf({ id, gesperrt }: { id: string; gesperrt: boolean }) {
  const knopf = useRef<HTMLButtonElement>(null);
  useEffect(() => knopf.current?.focus(), []);
  return (
    <button ref={knopf} class="rz-knopf warn" title="Das Rezept gleichen Namens im Regal ersetzen – Esc lässt es" disabled={gesperrt} data-testid={`rezept-ersetzen-${id}`} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), (regalErsetzenFrage.value = null))} onClick={() => void rezeptInsRegal(id, true)}>
      Ersetzen?
    </button>
  );
}

function Zeilen({ form }: { form: "spalte" | "gefuehrt" | "karte" }) {
  const z = zustand.value;
  const rezepte = rezepteVon(z.szene);
  const regal = regalListe.value;
  const beschaeftigt = regalBeschaeftigt.value || !!aktiv.value;
  const frage = regalErsetzenFrage.value;
  return (
    <>
      {rezepte.length === 0 && (
        <div class="rz-leer" data-testid="rezepte-leer">
          Noch keine Rezepte in diesem Projekt – „＋“ bei einem Regal-Rezept holt eins herein.
        </div>
      )}
      <ul class="rz-liste" data-testid="rezepte-liste">
        {rezepte.map((r) => {
          const inst = instanzen(z.szene, r);
          const teile = inst.flatMap((i) => i.objekte);
          return (
            <li key={r.id} class="rz-zeile" data-testid={`rezept-${r.id}`} onContextMenu={(e) => (e.preventDefault(), rezeptKontextOeffnen(r.id, e.clientX, e.clientY))}>
              <button
                class="rz-name"
                title={`Teile wählen: ${teile.map((t) => t.name).join(", ") || "keine in der Szene"}`}
                disabled={!teile.length}
                onClick={() => teileWaehlen(teile.map((t) => t.id))}
                data-testid={`rezept-name-${r.id}`}
              >
                {r.name}
              </button>
              <span class="rz-meta" title={r.parameter.map((p) => `${p.name} ${p.wert}${p.einheit ?? ""}`).join(" · ")}>
                {teile.length} {teile.length === 1 ? "Teil" : "Teile"} · {r.parameter.length} {r.parameter.length === 1 ? "Maß" : "Maße"}
              </span>
              <span class="rz-knoepfe">
                <button class="rz-knopf" title="Werte ändern (Umschalt+E)" disabled={!teile.length || beschaeftigt} data-testid={`rezept-aendern-${r.id}`} onClick={() => rezeptWerteAendern(teile[0]!.id)}>
                  ✎
                </button>
                <button class="rz-knopf" title="Weiteres Teil aus diesem Rezept" disabled={beschaeftigt} data-testid={`rezept-neu-${r.id}`} onClick={() => void rezeptTeilNeu(r.id)}>
                  ＋
                </button>
                {regalDa() &&
                  (frage === r.id ? (
                    <ErsetzenKnopf id={r.id} gesperrt={beschaeftigt} />
                  ) : (
                    <button class="rz-knopf" title="Ins Regal legen (für alle Projekte)" disabled={beschaeftigt} data-testid={`rezept-regal-${r.id}`} onClick={() => void rezeptInsRegal(r.id)}>
                      ↥
                    </button>
                  ))}
              </span>
            </li>
          );
        })}
      </ul>
      {regalDa() && (
        <>
          <div class="rz-unter">
            REGAL <span class="zahl">{regal?.length ?? "…"}</span>
            <button class="rz-knopf" title="Regal neu lesen" data-testid="regal-neu-lesen" onClick={() => void regalLaden()}>
              ⟳
            </button>
          </div>
          {regalFehler.value && <div class="rz-fehler" role="alert">{regalFehler.value}</div>}
          {regal && regal.length === 0 && !regalFehler.value && <div class="rz-leer">Das Regal ist leer – „↥“ legt ein Rezept des Projekts hinein.</div>}
          <ul class="rz-liste" data-testid="regal-liste">
            {(regal ?? []).map((e) => (
              <li key={e.id} class={`rz-zeile${e.ungueltig ? " ungueltig" : ""}`} data-testid={`regal-${e.id}`}>
                <span class="rz-name statisch">{e.name}</span>
                <span class="rz-meta" title={e.ungueltig ?? e.parameter.join(" · ")}>
                  {e.ungueltig ? `kaputt: ${e.ungueltig}` : `${e.parameter.length} Maße`}
                </span>
                <span class="rz-knoepfe">
                  <button class="rz-knopf" title="Ins Projekt holen (Kopie, das Projekt bleibt ohne Regal vollständig)" disabled={!!e.ungueltig || beschaeftigt} data-testid={`regal-holen-${e.id}`} onClick={() => void rezeptTeilNeu(`regal:${e.id}`)}>
                    ＋
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
  void form;
}

// „● Aufnahme „Name“ · n“ mit „Beenden“ (1.0): fragt „Als Rezept speichern“ (wie rezept.beenden ohne ergebnis: das zuletzt
// angelegte Objekt), „Verwerfen“ oder „Weiter aufnehmen“ (Esc). ort trennt die Testids von Statusleiste und Regal.
export function Aufnahmekennzeichen({ ort = "regal" }: { ort?: "regal" | "leiste" }) {
  const a = aufnahmeStatus.value;
  const [frage, setFrage] = useState(false);
  const erster = useRef<HTMLButtonElement>(null);
  useEffect(() => void (frage && erster.current?.focus()), [frage]); // Fokus in die Frage: Esc und Enter wirken gleich
  if (!a) return null;
  const laeuft = aufnahmeBeendetLouis.value;
  const ende = (speichern: boolean) => void aufnahmeBeendenLouis(speichern).then((r) => r.ok && setFrage(false));
  return (
    <span class="rz-aufnahme" data-testid={ort === "regal" ? "rezept-aufnahme" : "rezept-aufnahme-leiste"} title={`${a.client} nimmt das Rezept „${a.name}“ auf – ${a.schritte} Schritt(e) bisher; Louis' eigene Schritte gehören nicht dazu`}>
      <span class="rz-punkt" aria-hidden="true">●</span> Aufnahme „{a.name}“ · {a.schritte}
      {!frage ? (
        <button type="button" class="rz-knopf klein" data-testid={`aufnahme-beenden-${ort}`} disabled={laeuft} title="Aufnahme beenden – als Rezept speichern oder verwerfen" onClick={() => setFrage(true)}>
          Aufnahme beenden
        </button>
      ) : (
        <span class="rz-frage" role="group" aria-label="Aufnahme beenden" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setFrage(false))}>
          <button type="button" ref={erster} class="rz-knopf klein primaer" data-testid={`aufnahme-speichern-${ort}`} disabled={laeuft || a.schritte === 0} title={a.schritte === 0 ? "Noch nichts aufgenommen" : "Das zuletzt angelegte Objekt wird das Rezept-Teil (vorher eine Probe)"} onClick={() => ende(true)}>
            Als Rezept speichern
          </button>
          <button type="button" class="rz-knopf klein" data-testid={`aufnahme-verwerfen-${ort}`} disabled={laeuft} title="Nichts speichern – die Objekte bleiben stehen" onClick={() => ende(false)}>
            Verwerfen
          </button>
          <button type="button" class="rz-knopf klein" data-testid={`aufnahme-weiter-${ort}`} disabled={laeuft} onClick={() => setFrage(false)}>
            Weiter aufnehmen
          </button>
        </span>
      )}
    </span>
  );
}

export function RezeptRegal({ form = "spalte" }: { form?: "spalte" | "gefuehrt" | "karte" }) {
  useEffect(() => {
    if (regalListe.peek() === null) void regalLaden();
  }, []);
  const n = rezepteVon(zustand.value.szene).length;
  // Ohne Rezepte im Projekt, ohne Vorlagen im Regal und ohne Aufnahme gibt es nichts zu zeigen – kein leerer Block in der Spalte
  if (n === 0 && !(regalListe.value?.length ?? 0) && !aufnahmeStatus.value) return null;
  if (form === "karte") {
    return (
      <section class="rz rz-karte" data-testid="rezept-regal" data-form="karte">
        <button class="rz-kopf" aria-expanded={offen.value} data-testid="rezept-regal-kopf" onClick={() => (offen.value = !offen.value)}>
          <span class="rz-titel">REZEPTE <span class="zahl">{n}</span></span>
          <span aria-hidden="true">{offen.value ? "▾" : "▸"}</span>
        </button>
        {/* außerhalb des Kopf-Knopfs: das Kennzeichen hat eigene Knöpfe */}
        {aufnahmeStatus.value && (
          <div class="rz-kopf-aufnahme">
            <Aufnahmekennzeichen />
          </div>
        )}
        {offen.value && <Zeilen form={form} />}
      </section>
    );
  }
  return (
    <section class={`rz rz-${form}`} data-testid="rezept-regal" data-form={form}>
      <div class="rz-kopf statisch">
        <span class="rz-titel">{form === "gefuehrt" ? "MEINE REZEPTE" : "REZEPTE"} <span class="zahl">{n}</span></span>
        <Aufnahmekennzeichen />
      </div>
      <Zeilen form={form} />
    </section>
  );
}
