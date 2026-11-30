// Schrittleiste „Claude arbeitet: …“ im Platz `data-slot="agent"` – in jeder Anordnung (Werkstatt, Werkbank,
// Geführt, Klassisch) über der 3D-Fläche, Farben nur aus Tokens. Zeile 1: Auftrag, Schritt, Fortschritt, Pause/Weiter,
// Stopp, Tempo, Zeiger; darunter die Liste der Schritte mit „↶ bis hier zurück“, Übergabe-Frage, Stopp-Hinweis und
// „Fertig“ mit „Alles zurück“. Die Fern-Sperre der Verlaufsleiste gilt auch für ↶.
import { useEffect, useState } from "preact/hooks";
import { aktiv } from "../../befehle/rahmen.ts";
import {
  LIVE_TEMPOS,
  liveAktiv,
  liveAktivitaet,
  liveAllesZurueck,
  liveAuftrag,
  liveAuftragSchritte,
  liveFreigabeAntwort,
  liveFreigabeFrage,
  liveFreigeben,
  liveGestoppt,
  liveKonfig,
  liveKonfigSetzen,
  liveLaeuft,
  livePause,
  livePauseSetzen,
  liveSchritte,
  liveStopp,
  liveUebergabe,
  liveUebergabeWaehlen,
  liveWeiter,
  liveZurueck,
  type LiveSchritt,
  type LiveTempo,
  ZEITEN,
} from "../../fern/live.ts";
import { fernBelegt, fernClients } from "../../fern/verteiler.ts";
import { FERN_SPERRE } from "../ui/Verlauf.tsx";
import { tr } from "../../sprache/sprache.ts";

const TEMPO_NAME: Record<LiveTempo, string> = { lernen: tr("Lernen"), normal: tr("Normal"), schnell: tr("Schnell"), sofort: tr("Sofort") };

type Rueckfrage = { ziel: LiveSchritt | "alles"; nutzerSchritte: string[] };

function SchrittZeile({ s, gesperrt, zurueck, tief, mehrere }: { s: LiveSchritt; gesperrt: boolean; zurueck: (s: LiveSchritt) => void; tief?: boolean; mehrere?: boolean }) {
  const [auf, setAuf] = useState(false);
  const geht = !gesperrt && s.zustand?.deref() !== undefined && s.status !== "laeuft";
  const symbol = s.status === "fehler" ? "✗" : s.status === "laeuft" ? "…" : "✓";
  return (
    <li class={`agent-schritt ${s.status}${tief ? " tief" : ""}`} data-testid="agent-schritt" data-status={s.status}>
      <span class="agent-s-symbol" aria-hidden="true">
        {symbol}
      </span>
      <span class="agent-s-text">
        {mehrere && <span class="agent-s-client" data-testid="agent-s-client">{s.client}</span>}
        <span class="agent-s-name">{s.name}</span>
        {s.erklaerung && s.erklaerung !== s.name && <span class="agent-s-erklaerung"> · {s.erklaerung}</span>}
        {s.status === "fehler" && s.fehler && <span class="agent-s-fehler"> – {s.fehler}</span>}
        {s.notiz && <span class="agent-notiz" data-testid="agent-notiz">{s.notiz}</span>}
        {s.stapel && (s.teile?.length ?? 0) > 0 && (
          <button class="agent-knopf klein" data-testid="agent-teile-schalter" onClick={() => setAuf(!auf)} aria-expanded={auf}>
            {auf ? "▾" : "▸"} {tr`${s.teile!.length} Teilschritte`}
          </button>
        )}
      </span>
      <button class="agent-knopf klein" data-testid="agent-zurueck" disabled={!geht} onClick={() => zurueck(s)} title={gesperrt ? FERN_SPERRE : geht ? tr("Bis hier zurück – legt einen neuen Verlaufsschritt an") : tr("Nicht mehr im Verlauf")} aria-label={tr`Bis hier zurück: ${s.name}`}>
        ↶
      </button>
      {auf && s.teile && (
        <ol class="agent-schritte tief">
          {s.teile.map((t) => (
            <SchrittZeile key={t.id} s={t} gesperrt={gesperrt} zurueck={zurueck} tief mehrere={mehrere} />
          ))}
        </ol>
      )}
    </li>
  );
}

export function AgentLeiste() {
  const [, ticken] = useState(0);
  const [liste, setListe] = useState(false);
  const [frage, setFrage] = useState<Rueckfrage | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  useEffect(() => {
    const uhr = setInterval(() => ticken((n) => n + 1), 1000); // „20 s nichts mehr“ blendet die Leiste aus
    return () => clearInterval(uhr);
  }, []);
  if (!liveAktiv.value) return <div class="agent-slot" data-slot="agent" />;

  const k = liveKonfig.value;
  const laeuft = liveLaeuft.value;
  const pause = livePause.value;
  const gestoppt = liveGestoppt.value;
  const auftrag = liveAuftrag.value;
  const uebergabe = liveUebergabe.value;
  const schritte = liveSchritte.value;
  const jung = schritte.length > 0 && Date.now() - liveAktivitaet.value < ZEITEN.serieRuheMs;
  // Solange ein Client verbunden ist, der hier gearbeitet hat, bleibt die Leiste (mit Pause und Stopp) stehen – auch nach
  // 20 s Ruhe; erst × blendet sie aus, bis Claude wieder arbeitet
  const verbunden = fernClients.value.length > 0 && schritte.length > 0 && liveAktivitaet.value > 0;
  const freigabe = liveFreigabeFrage.value;
  const wichtig = !!(pause || gestoppt || uebergabe || freigabe);
  const sichtbar = wichtig || (k.leiste && (!!laeuft || !!auftrag || jung || verbunden));
  const gesperrt = aktiv.value?.quelle === "fern" || fernBelegt.value !== null;
  if (!sichtbar) return <div class="agent-slot" data-slot="agent" />;

  const mehrere = new Set(schritte.map((x) => x.client)).size > 1; // mehrere Agenten: jeder Schritt trägt den Namen seines Clients
  const anzahl = schritte.reduce((n, s) => n + (s.stapel ? (s.teile?.length ?? 0) : 1), 0);
  const client = laeuft?.client ?? schritte.at(-1)?.client ?? tr("Claude");
  const titel = auftrag?.titel ?? laeuft?.text ?? `${anzahl} ${anzahl === 1 ? tr("Schritt") : tr("Schritte")}`;
  const fertig = auftrag?.fertig === true && !laeuft;
  const fortschritt = laeuft ? [laeuft.schritt ? tr`Schritt ${laeuft.schritt}` : "", laeuft.stapel ? tr`Stapel ${laeuft.stapel.index}/${laeuft.stapel.von}` : ""].filter(Boolean).join(" · ") : "";
  const zustand = gestoppt ? "gestoppt" : pause ? "pausiert" : laeuft ? "arbeitet" : fertig ? "fertig" : "ruht";
  // Nur noch verbunden (nach der Ruhezeit): klein, damit die Leiste nichts verdeckt (Ansicht-Knöpfe oben rechts) – Pause, Stopp, ×
  const kompakt = !wichtig && !laeuft && !auftrag && !jung && !liste;

  const zurueck = (s: LiveSchritt, bestaetigt = false) => {
    const r = liveZurueck(s, { bestaetigt });
    if (r.ok) return (setFrage(null), setHinweis(tr`Zurück zu „${s.name}“ – als neuer Schritt im Verlauf`));
    if (r.nutzerSchritte) return setFrage({ ziel: s, nutzerSchritte: r.nutzerSchritte });
    setHinweis(r.grund);
  };
  const alles = (bestaetigt = false) => {
    const r = liveAllesZurueck({ bestaetigt });
    if (r.ok) return (setFrage(null), setHinweis(tr("Alles zurück – als neuer Schritt im Verlauf")));
    if (r.nutzerSchritte) return setFrage({ ziel: "alles", nutzerSchritte: r.nutzerSchritte });
    setHinweis(r.grund);
  };
  const bestaetigen = () => (frage?.ziel === "alles" ? alles(true) : frage && zurueck(frage.ziel, true));
  const schliessen = () => {
    liveAuftrag.value = null;
    liveAktivitaet.value = 0;
    setFrage(null);
    setHinweis(null);
  };

  return (
    <div class="agent-slot" data-slot="agent">
      <section class={`agent-leiste ${zustand}${kompakt ? " kompakt" : ""}`} role="region" aria-label={tr("Claude arbeitet")} data-testid="agent-leiste" data-zustand={zustand}>
        <div class="agent-zeile">
          <span class="agent-punkt" aria-hidden="true" />
          <span class="agent-kopf" data-testid="agent-kopf">
            {fertig ? (
              <>
                <b>{tr("Fertig:")}</b> {liveAuftragSchritte()} {liveAuftragSchritte() === 1 ? tr("Schritt") : tr("Schritte")}
                <span class="agent-titel"> · {auftrag!.titel}</span>
              </>
            ) : gestoppt ? (
              <b>{client} gestoppt</b>
            ) : pause ? (
              <>
                <b>{client} pausiert</b>
                <span class="agent-titel"> · {pause.grund === "auto" ? tr("Pausiert – du bist dran") : titel}</span>
              </>
            ) : kompakt ? (
              <b>{client} verbunden</b>
            ) : (
              <>
                <b>{client} {laeuft ? "arbeitet" : tr("hat gearbeitet")}:</b> <span class="agent-titel">{titel}</span>
                {fortschritt && <span class="agent-fortschritt" data-testid="agent-fortschritt"> · {fortschritt}</span>}
              </>
            )}
          </span>
          <span class="agent-steuerung">
            {/* Pause und Stopp auch zwischen zwei Aufrufen: Pause hält den nächsten an */}
            {!gestoppt && (
              <button class="agent-knopf" data-testid="agent-pause" onClick={() => (pause ? liveWeiter() : livePauseSetzen("nutzer"))} aria-pressed={!!pause}>
                {pause ? tr("Weiter") : tr("Pause")}
              </button>
            )}
            {!gestoppt && (
              <button class="agent-knopf stopp" data-testid="agent-stopp" onClick={liveStopp}>
                {tr("Stopp")}
              </button>
            )}
            {gestoppt && (
              <button class="agent-knopf" data-testid="agent-freigeben" onClick={() => liveFreigeben("nutzer")}>
                {tr("Claude darf weiter")}
              </button>
            )}
            {!kompakt && (<>
            <label class="agent-wahl">
              <span class="agent-wahl-name">{tr("Tempo")}</span>
              <select data-testid="agent-tempo" value={k.tempo} onChange={(e) => liveKonfigSetzen({ tempo: (e.currentTarget as HTMLSelectElement).value as LiveTempo }, "nutzer")} aria-label={tr("Tempo des Zeigers")}>
                {LIVE_TEMPOS.map((t) => (
                  <option key={t} value={t}>
                    {TEMPO_NAME[t]}
                  </option>
                ))}
              </select>
            </label>
            <button class={`agent-knopf${k.zeiger ? " an" : ""}`} data-testid="agent-zeiger-schalter" aria-pressed={k.zeiger} onClick={() => liveKonfigSetzen({ zeiger: !k.zeiger }, "nutzer")} title={tr("Zeiger zeigen oder verbergen")}>
              {tr("Zeiger")}
            </button>
            <button class="agent-knopf" data-testid="agent-liste-schalter" aria-expanded={liste} onClick={() => setListe(!liste)} title={tr("Schritte zeigen")}>
              {liste ? "▾" : "▸"} {anzahl}
            </button>
            </>)}
            {!laeuft && !wichtig && (
              <button class="agent-knopf klein" data-testid="agent-schliessen" onClick={schliessen} aria-label={tr("Leiste schließen")} title={tr("Schließen")}>
                ×
              </button>
            )}
          </span>
        </div>
        {pause && (
          <div class="agent-meldung" data-testid="agent-pause-text">
            {pause.grund === "auto" ? tr("Pausiert – du bist dran. Claude wartet, bis du „Weiter“ drückst.") : tr("Claude wartet auf „Weiter“.")}
          </div>
        )}
        {gestoppt && !freigabe && <div class="agent-meldung" data-testid="agent-stopp-text">{tr("Du hast Claude gestoppt – ändernde Aufrufe werden abgelehnt, bis du „Claude darf weiter“ drückst.")}</div>}
        {freigabe && (
          <div class="agent-meldung frage" role="alertdialog" aria-label={tr("Darf Claude weitermachen?")} data-testid="agent-freigabe-frage" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), liveFreigabeAntwort(false))}>
            <span>{tr`${freigabe.client} möchte nach deinem Stopp weitermachen – erlauben?`}</span>
            <button class="agent-knopf" data-testid="agent-freigabe-ja" onClick={() => liveFreigabeAntwort(true)}>
              {tr("Ja, weiter")}
            </button>
            <button class="agent-knopf" data-testid="agent-freigabe-nein" onClick={() => liveFreigabeAntwort(false)}>
              {tr("Nein")}
            </button>
          </div>
        )}
        {fertig && (
          <div class="agent-meldung">
            <button class="agent-knopf" data-testid="agent-alles-zurueck" disabled={gesperrt} onClick={() => alles()} title={gesperrt ? FERN_SPERRE : tr("Auf den Stand vor dem Auftrag zurück – als neuer Verlaufsschritt")}>
              {tr("Alles zurück")}
            </button>
          </div>
        )}
        {uebergabe && (
          <div class="agent-meldung uebergabe" data-testid="agent-uebergabe">
            <span>
              {tr`Von Claude: „${uebergabe.name}“`}
            </span>
            <button class="agent-knopf" data-testid="agent-uebergabe-einfuegen" onClick={() => void liveUebergabeWaehlen("einfuegen").catch((e) => setHinweis(String(e?.message ?? e)))}>
              {tr("In meine Szene einfügen")}
            </button>
            <button class="agent-knopf" data-testid="agent-uebergabe-oeffnen" onClick={() => void liveUebergabeWaehlen("oeffnen").catch((e) => setHinweis(String(e?.message ?? e)))}>
              {tr("Als eigenes Projekt öffnen")}
            </button>
            <button class="agent-knopf" data-testid="agent-uebergabe-spaeter" onClick={() => void liveUebergabeWaehlen("spaeter")}>
              {tr("Später")}
            </button>
          </div>
        )}
        {frage && (
          <div class="agent-meldung frage" data-testid="agent-rueckfrage" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setFrage(null))}>
            <span>{tr`Danach hast du gearbeitet: ${frage.nutzerSchritte.slice(0, 5).join(", ")}. Trotzdem zurück?`}</span>
            <button class="agent-knopf" data-testid="agent-rueckfrage-ja" onClick={bestaetigen}>
              {tr("Ja, zurück")}
            </button>
            <button class="agent-knopf" onClick={() => setFrage(null)}>
              {tr("Nein")}
            </button>
          </div>
        )}
        {hinweis && !frage && (
          <div class="agent-meldung" data-testid="agent-hinweis" onClick={() => setHinweis(null)}>
            {hinweis}
          </div>
        )}
        {liste && (
          <ol class="agent-schritte" data-testid="agent-schritte">
            {[...schritte].reverse().map((s) => (
              <SchrittZeile key={s.id} s={s} gesperrt={gesperrt} zurueck={zurueck} mehrere={mehrere} />
            ))}
            {schritte.length === 0 && <li class="agent-schritt leer">{tr("Noch keine Schritte")}</li>}
          </ol>
        )}
      </section>
    </div>
  );
}
