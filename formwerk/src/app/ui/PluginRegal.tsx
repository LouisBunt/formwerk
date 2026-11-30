// Einstellungen → Plugins (docs/plugins.md#regal): der Plugin-Ordner
// (zeigen, „Installieren …“), je Zell-Plugin eine Zeile mit An/Aus, Herkunft, Objekten in der Szene, Startfehler und –
// für selbst geholte – „Entfernen …“ (Ordner in den Papierkorb) und „Ordner“. Die noch eingebauten Plugins stehen grau
// darunter (nicht schaltbar, noch eingebaut). Alles wirkt sofort (plugins/regal.ts).

import { useEffect, useState } from "preact/hooks";
import { erzeugerPlugin } from "../../erzeuger/registry.ts";
import { pluginPlattform, type PluginEintrag } from "../../plattform.ts";
import { angemeldetePlugins } from "../../plugins/anmeldung.ts";
import { type KonsoleArt, konsoleLeeren, konsoleVon } from "../../plugins/konsole.ts";
import { codeZeigen, ordnerZeigen, paketWaehlen, pluginEntfernen, pluginKopieren, pluginNeu, pluginTeilen, pluginUmschalten, regalListe, regalNeuLaden, regalOrdner, startFehler } from "../../plugins/regal.ts";
import { zustand } from "../zustand.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";
import { trPlugin } from "../../sprache/plugins.ts";

// Wie viele Objekte der Szene ein Plugin gebaut hat (nach der Plugin-Angabe am Erzeuger bzw. ALT_ARTEN)
function objekteJePlugin(): Map<string, number> {
  const aus = new Map<string, number>();
  for (const o of zustand.value.szene.objekte.values()) {
    const e = "erzeuger" in o ? o.erzeuger : undefined;
    const p = e && erzeugerPlugin(e);
    if (p) aus.set(p.id, (aus.get(p.id) ?? 0) + 1);
  }
  return aus;
}

const objekteText = (n: number) => (n === 1 ? tr("1 Objekt in der Szene") : tr`${n} Objekte in der Szene`);
const KONSOLE_ART: Readonly<Record<KonsoleArt, string>> = { start: tr("Start"), stoerung: tr("Störung"), plan: tr("Plan"), bauen: tr("Bauen"), worker: tr("Worker") };
const uhrzeit = (t: number) => new Date(t).toLocaleTimeString(gebiet());

// Die Konsole eines Plugins: neueste zuerst, Stellen in plugin.js darunter (nur als Text)
function Konsole({ id }: { id: string }) {
  const eintraege = konsoleVon(id);
  return (
    <div class="e-plugin-konsole" data-testid={`plugin-konsole-${id}`}>
      {[...eintraege].reverse().map((x, i) => (
        <div key={`${x.zeit}-${i}`} class="e-k-eintrag">
          <span class="e-k-kopf">
            {uhrzeit(x.zeit)} · {KONSOLE_ART[x.art]}
          </span>{" "}
          {x.text}
          {x.stapel && <pre class="e-k-stapel">{x.stapel.join("\n")}</pre>}
        </div>
      ))}
      <button type="button" class="e-klein" data-testid={`plugin-konsole-leeren-${id}`} onClick={() => konsoleLeeren(id)}>
        {tr("Leeren")}
      </button>
    </div>
  );
}

function PluginZeile({ e, objekte, fehler }: { e: PluginEintrag; objekte: number; fehler?: string }) {
  const [frage, setFrage] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [konsoleOffen, setKonsoleOffen] = useState(false);
  const meldungen = konsoleVon(e.id).length;
  // Der Schalter zeigt sofort, was gewollt ist; die Liste aus dem Hauptprozess bestätigt es (oder nicht) danach
  const [gewollt, setGewollt] = useState<boolean | null>(null);
  const tun = async (f: () => Promise<unknown>) => {
    setLaeuft(true);
    try {
      await f();
    } finally {
      setLaeuft(false);
      setGewollt(null);
    }
  };
  const eigenes = e.quelle === "nutzer";
  const unter = [e.version && tr`Version ${e.version}`, e.autor && tr`von ${e.autor}`, eigenes ? tr("selbst geholt") : tr("mitgeliefert"), objekte > 0 && objekteText(objekte)].filter(Boolean).join(" · ");
  const zustandText = e.ungueltig ? tr`Kaputt: ${e.ungueltig}` : !e.aktiv ? (objekte > 0 ? tr("Aus – seine Objekte sind nur lesbar") : tr("Aus")) : fehler ? tr`Startet nicht: ${fehler}` : null;
  return (
    <>
    <div class="e-zeile e-plugin" data-testid={`plugin-${e.id}`} data-zustand={e.ungueltig ? "kaputt" : !e.aktiv ? "aus" : fehler ? "fehler" : "an"}>
      <div class="e-name">
        {trPlugin(e.name)}
        <div class="e-hilfe">{unter}</div>
        {e.beschreibung && <div class="e-hilfe">{trPlugin(e.beschreibung)}</div>}
        {zustandText && (
          <div class={`e-hilfe${e.ungueltig || fehler ? " e-plugin-fehler" : ""}`} data-testid={`plugin-zustand-${e.id}`}>
            {zustandText}
          </div>
        )}
      </div>
      <div class="e-wert">
        {!e.ungueltig && (
          <label class="e-schalter" title={e.aktiv ? tr("Ausschalten – die Objekte bleiben, sind dann aber nur lesbar") : tr("Einschalten")}>
            <input
              type="checkbox"
              data-testid={`plugin-schalter-${e.id}`}
              checked={gewollt ?? e.aktiv}
              disabled={laeuft}
              onChange={(x) => {
                const an = (x.currentTarget as HTMLInputElement).checked;
                setGewollt(an);
                void tun(() => pluginUmschalten(e, an));
              }}
            />
            <span class="e-schiene" aria-hidden="true" />
            {(gewollt ?? e.aktiv) ? tr("an") : tr("aus")}
          </label>
        )}
        {meldungen > 0 && (
          <button type="button" class={`e-klein${konsoleOffen ? " an" : ""}`} data-testid={`plugin-konsole-knopf-${e.id}`} aria-expanded={konsoleOffen} onClick={() => setKonsoleOffen(!konsoleOffen)}>
            {tr`Konsole (${meldungen})`}
          </button>
        )}
        {eigenes && (
          <button type="button" class="e-klein" data-testid={`plugin-code-${e.id}`} title={tr("plugin.js im Dateimanager zeigen – im eigenen Editor öffnen, Speichern lädt neu")} onClick={() => void codeZeigen(e)}>
            {tr("Code")}
          </button>
        )}
        {eigenes && (
          <button type="button" class="e-klein" data-testid={`plugin-zeigen-${e.id}`} onClick={() => void ordnerZeigen(e.id)}>
            {tr("Ordner")}
          </button>
        )}
        {!e.ungueltig && (
          <button type="button" class="e-klein" data-testid={`plugin-kopie-${e.id}`} disabled={laeuft} title={tr("Eine eigene Kopie im Plugin-Ordner – mit eigener Kennung, läuft neben dem Original")} onClick={() => void tun(() => pluginKopieren(e))}>
            {tr("Kopie zum Ändern")}
          </button>
        )}
        {eigenes && !e.ungueltig && (
          <button type="button" class="e-klein" data-testid={`plugin-teilen-${e.id}`} title={tr("Als .fwplugin speichern – ein Doppelklick darauf installiert es")} onClick={() => void pluginTeilen(e)}>
            {tr("Teilen …")}
          </button>
        )}
        {eigenes &&
          (frage ? (
            <>
              <button type="button" class="e-klein warn" data-testid={`plugin-entfernen-ja-${e.id}`} disabled={laeuft} onClick={() => void tun(async () => (await pluginEntfernen(e), setFrage(false)))}>
                {tr`Ja, „${trPlugin(e.name)}“ entfernen`}
              </button>
              <button type="button" class="e-klein" onClick={() => setFrage(false)}>
                {tr("Behalten")}
              </button>
            </>
          ) : (
            <button type="button" class="e-klein" data-testid={`plugin-entfernen-${e.id}`} title={tr("Der Ordner wandert in den Papierkorb – die Objekte bleiben, sind dann aber nur lesbar")} onClick={() => setFrage(true)}>
              {tr("Entfernen …")}
            </button>
          ))}
      </div>
    </div>
    {konsoleOffen && meldungen > 0 && <Konsole id={e.id} />}
    </>
  );
}

// „Neues Plugin“: ein Name, dann legt der Hauptprozess den Ordner aus der Vorlage an
function NeuesPlugin() {
  const [name, setName] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  if (name === null)
    return (
      <button type="button" class="e-klein" data-testid="plugin-neu" onClick={() => setName("")}>
        {tr("Neues Plugin …")}
      </button>
    );
  const anlegen = async () => {
    if (!name.trim() || laeuft) return; // Enter während des Anlegens legt kein zweites an
    setLaeuft(true);
    try {
      if (await pluginNeu(name.trim())) setName(null);
    } finally {
      setLaeuft(false);
    }
  };
  return (
    <span class="e-plugin-neu">
      <input
        type="text"
        class="e-pfad-eingabe"
        data-testid="plugin-neu-name"
        placeholder={tr("Name, z. B. Meine Kiste")}
        maxLength={80}
        value={name}
        autoFocus
        onInput={(x) => setName((x.currentTarget as HTMLInputElement).value)}
        onKeyDown={(x) => {
          if (x.key === "Enter") void anlegen();
          if (x.key === "Escape") (x.stopPropagation(), setName(null));
        }}
      />
      <button type="button" class="e-klein" data-testid="plugin-neu-anlegen" disabled={laeuft || !name.trim()} onClick={() => void anlegen()}>
        {tr("Anlegen")}
      </button>
    </span>
  );
}

export function PluginRegal() {
  const liste = regalListe.value;
  const ordner = regalOrdner.value;
  const fehler = startFehler.value;
  useEffect(() => void regalNeuLaden(), []);
  if (!pluginPlattform.regal) return <p class="e-hilfe">{tr("Plugins gibt es nur in der Desktop-App.")}</p>;
  const objekte = objekteJePlugin();
  const zellen = new Set((liste ?? []).map((e) => e.id));
  const eingebaut = angemeldetePlugins().filter((p) => !zellen.has(p.id));
  return (
    <>
      <h4>{tr("Plugins")}</h4>
      <div class="e-zeile">
        <div class="e-name">
          {tr("Plugin-Ordner")}
          <div class="e-hilfe">{tr("Was hier liegt, lädt Formwerk beim Start – je Plugin ein Ordner mit plugin.json und plugin.js. Ein .fwplugin: Doppelklick, aufs Fenster ziehen oder „Installieren …“")}</div>
          {typeof window !== "undefined" && (window as { formwerkOhneSandbox?: boolean }).formwerkOhneSandbox && (
            <div class="e-hilfe e-plugin-fehler" data-testid="plugin-ohne-sandbox">
              {tr("Formwerk läuft ohne Sandbox des Betriebssystems: selbst geholte Plugins sind nur durch Formwerk abgeschottet und brauchen beim Installieren eine zweite Bestätigung.")}
            </div>
          )}
        </div>
        <div class="e-wert">
          <span class="e-text e-pfad" data-testid="plugin-ordner" title={ordner ?? undefined}>
            {ordner ?? "–"}
          </span>
          <button type="button" class="e-klein" data-testid="plugin-ordner-zeigen" onClick={() => void ordnerZeigen()}>
            {tr("Zeigen")}
          </button>
          <button type="button" class="e-klein" data-testid="plugin-installieren" onClick={() => void paketWaehlen()}>
            {tr("Installieren …")}
          </button>
        </div>
      </div>
      <div class="e-zeile">
        <div class="e-name">
          {tr("Eigene Plugins")}
          <div class="e-hilfe">{tr("Neues Plugin aus einer Vorlage – im eigenen Editor bearbeiten, Speichern lädt es neu (die Vorschau rechnet mit). Fehler mit Zeilennummer in der Konsole.")}</div>
        </div>
        <div class="e-wert">
          <NeuesPlugin />
        </div>
      </div>
      {liste === null ? (
        <p class="e-hilfe">{tr("Liste wird gelesen …")}</p>
      ) : liste.length === 0 ? (
        <p class="e-hilfe" data-testid="plugin-leer">
          {tr("Keine Plugins gefunden.")}
        </p>
      ) : (
        liste.map((e) => <PluginZeile key={`${e.quelle}:${e.id}`} e={e} objekte={objekte.get(e.id) ?? 0} fehler={Object.hasOwn(fehler, e.id) ? fehler[e.id] : undefined} />)
      )}
      {eingebaut.length > 0 && (
        <>
          <h4>{tr("Eingebaut")}</h4>
          <p class="e-hilfe" data-testid="plugin-eingebaut">
            {eingebaut.map((p) => p.name).join(", ")} {tr("– noch fest eingebaut und immer an; sie ziehen nach und nach in eigene Zellen um.")}
          </p>
        </>
      )}
    </>
  );
}
