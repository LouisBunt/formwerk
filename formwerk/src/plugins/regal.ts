// Die Zell-Plugins der Sitzung (docs/plugins.md#regal): beim Start alle eingeschalteten Plugins aus dem
// Regal je in einer Zelle starten und ihre Erzeuger über die Brücke anmelden – mitgelieferte und selbst geholte auf
// demselben Weg. Das Regal führt der Hauptprozess (electron/plugin-regal.cjs: <resources>/plugins und
// ~/Formwerk/Plugins). Liefert das Regal keine mitgelieferten (Ordner fehlt im Paket, nicht lesbar), kommen sie aus
// dem Bündel – die Vase fehlt nie. Im reinen Browser (npm run web) laufen keine Zellen: dort fehlen die Zell-Plugins.
// Ein Plugin, das nicht startet, meldet sich in der Konsole und hält den Start nie auf. Ein abgelegtes oder
// doppelgeklicktes .fwplugin installiert der Hauptprozess nach Rückfrage; danach lädt es hier sofort – ersetzt es ein
// laufendes Plugin, während ein Befehl läuft, erst danach. Geladen wird immer eins nach dem anderen.
// Für das Regal in den Einstellungen (app/ui/PluginRegal.tsx): Liste, Ordner und Startfehler als Signale, An/Aus,
// Entfernen, „Installieren …“ und „Ordner zeigen“.

import { signal } from "@preact/signals";
import { aktiv, meldung } from "../befehle/rahmen.ts";
import { pluginNeuGeladen } from "../erzeuger/ablauf.ts";
import { type PluginEintrag, type PluginGeaendert, type PluginInstalliert, pluginPlattform, type RegalAntwort } from "../plattform.ts";
import { einstellungen, tastenSetzen } from "../zustand/einstellungen.ts";
import { angemeldetePlugins } from "./anmeldung.ts";
import { zellenBefehl } from "./bruecke.ts";
import { type Erstwahl, erstwahl } from "./erstwahl-zustand.ts";
import { konsoleSchreiben } from "./konsole.ts";
import { pluginEntladen, pluginLaden, zelleVon, type ZellenPlugin } from "./wirt.ts";
import { tr } from "../sprache/sprache.ts";

interface Manifest {
  id: string;
  name: string;
  version?: string;
  api?: number;
}

export const PAKET_ENDUNG = ".fwplugin";

// Bündel-Weg: die Quelltexte als eigene Stücke, die nur bei Bedarf geladen werden. In Node (Skript-Tests, die über
// import/ziehen.ts hierher kommen) gibt es import.meta.glob nicht – dann bleibt das Bündel leer (wie src/fern/hilfe.ts)
let QUELLEN: Record<string, () => Promise<string>> = {};
let MANIFESTE: Record<string, Manifest> = {};
try {
  QUELLEN = import.meta.glob("../../plugins/*/plugin.js", { query: "?raw", import: "default" }) as Record<string, () => Promise<string>>;
  MANIFESTE = import.meta.glob("../../plugins/*/plugin.json", { import: "default", eager: true }) as Record<string, Manifest>;
} catch {
  /* Node: kein Bündel */
}

/** Die mitgelieferten Plugins aus dem Bündel, nach Ordnern sortiert; Ordner ohne passendes Manifest fehlen (mit Warnung). */
export async function gebuendelteZellen(): Promise<ZellenPlugin[]> {
  const aus: ZellenPlugin[] = [];
  for (const pfad of Object.keys(MANIFESTE).sort()) {
    const ordner = pfad.slice(0, -"plugin.json".length);
    const m = MANIFESTE[pfad];
    const laden = QUELLEN[`${ordner}plugin.js`];
    const id = ordner.split("/").at(-2);
    if (!laden || m.id !== id || m.api !== 1) {
      console.warn(`Mitgeliefertes Plugin ${ordner}: plugin.js fehlt, die Id passt nicht zum Ordner oder api ist nicht 1 – übersprungen.`);
      continue;
    }
    aus.push({ id: m.id, name: m.name, ...(m.version !== undefined && { version: m.version }), code: await laden(), mitgeliefert: true });
  }
  return aus;
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ── Zustand fürs Regal ──
export const regalListe = signal<readonly PluginEintrag[] | null>(null);
export const regalOrdner = signal<string | null>(null);
// Warum ein Plugin nicht läuft (Id → Text), aus dem letzten Startversuch – das Regal zeigt es in seiner Zeile
export const startFehler = signal<Readonly<Record<string, string>>>({});
function fehlerSetzen(id: string, t: string | null): void {
  const rest = Object.fromEntries(Object.entries(startFehler.peek()).filter(([k]) => k !== id));
  startFehler.value = t === null ? rest : { ...rest, [id]: t };
}
// Nur eigene Schlüssel: eine Plugin-Id wie „constructor“ träfe sonst Object.prototype
const fehlerVon = (id: string): string => (Object.hasOwn(startFehler.peek(), id) ? startFehler.peek()[id] : "");

// Je Plugin zählt jeder Auftrag (gespeichert, an/aus, entfernt) eine Nummer weiter: ein wartendes Neuladen, das inzwischen
// überholt ist (neuer gespeichert, gelungener Code-Tausch, ausgeschaltet), läuft nicht mehr – sonst lüde es nach dem
// Befehl einen veralteten Stand und machte den neueren rückgängig
const auftraege = new Map<string, number>();
function auftrag(id: string): () => boolean {
  const nr = (auftraege.get(id) ?? 0) + 1;
  auftraege.set(id, nr);
  return () => auftraege.get(id) !== nr;
}

// Eins nach dem anderen: Start-Liste und frisch installierte Pakete laden nie gleichzeitig dieselbe Zelle. Ersetzt das
// Laden ein laufendes Plugin, wartet es im Kettenschritt, bis kein Befehl mehr läuft – und prüft nach einer Aufgabe
// noch einmal: ein Befehlswechsel setzt „aktiv“ nur für ein paar Mikroaufgaben auf null. Ab der letzten Prüfung läuft
// pluginLaden ohne await bis zum Entladen der alten Fassung, dazwischen kann kein Befehl starten.
let ladeKette: Promise<unknown> = Promise.resolve();
function laden(plugin: ZellenPlugin, ueberholt?: () => boolean): Promise<readonly string[] | null> {
  const p = ladeKette.then(async () => {
    while (zelleVon(plugin.id)) {
      await wennKeinBefehl();
      await new Promise((ja) => setTimeout(ja, 0));
      if (!aktiv.peek()) break;
    }
    if (ueberholt?.()) return null; // ein neuerer Auftrag für dieses Plugin hat übernommen
    return pluginLaden(plugin);
  });
  ladeKette = p.catch(() => undefined);
  return p;
}
// Ausschalten und Entfernen: auf derselben Kette, und nie unter einem laufenden Befehl (wie beim Ersetzen)
function entladen(id: string): Promise<void> {
  const p = ladeKette.then(async () => {
    while (zelleVon(id)) {
      await wennKeinBefehl();
      await new Promise((ja) => setTimeout(ja, 0));
      if (!aktiv.peek()) break;
    }
    pluginEntladen(id);
  });
  ladeKette = p.catch(() => undefined);
  return p;
}
// true: läuft; false: startet nicht (Grund in startFehler); null: überholt, nichts getan
async function startenOderWarnen(plugin: ZellenPlugin, wer: string, ueberholt?: () => boolean): Promise<boolean | null> {
  try {
    if ((await laden(plugin, ueberholt)) === null) return null;
    fehlerSetzen(plugin.id, null);
    return true;
  } catch (e) {
    console.warn(`${wer} „${plugin.name}“ startet nicht: ${text(e)}`);
    fehlerSetzen(plugin.id, text(e));
    return false;
  }
}

async function startenAusRegal(regal: NonNullable<typeof pluginPlattform.regal>): Promise<void> {
  const liste = await regal.pluginsListe();
  if (!liste.ok) console.warn(`Plugin-Regal nicht lesbar: ${liste.text}`);
  const eintraege = liste.ok ? liste.wert : [];
  if (liste.ok) regalListe.value = eintraege;
  // Die Aufträge gleich nach dem Lesen der Liste, vor dem nächsten await: Erstwahl, Schalten, Entfernen oder Speichern
  // während des Starts überholen ihn – auch für Plugins, die die Ladekette noch gar nicht erreicht hat
  const startAuftrag = new Map(eintraege.filter((e) => !e.ungueltig && e.aktiv).map((e) => [e.id, auftrag(e.id)] as const));
  for (const e of eintraege) {
    if (e.ungueltig) {
      console.warn(`Plugin „${e.name}“ (${e.quelle}) übersprungen: ${e.ungueltig}`);
      continue;
    }
    const ueberholt = startAuftrag.get(e.id);
    if (!e.aktiv || !ueberholt || ueberholt()) continue;
    // Kam die Liste von vor einer Wahl, die schon übernommen ist? Dann sagt der An/Aus-Stand von jetzt, was gilt
    const jetztAus = await regal.pluginsAus();
    if (ueberholt() || (jetztAus.ok && jetztAus.wert.includes(e.id))) continue;
    const r = await regal.pluginLesen(e.id);
    if (!r.ok) {
      console.warn(`Plugin „${e.name}“ nicht lesbar: ${r.text}`);
      fehlerSetzen(e.id, r.text);
      continue;
    }
    await startenOderWarnen({ ...r.wert.plugin, mitgeliefert: r.wert.quelle === "mitgeliefert" }, tr("Plugin"), ueberholt);
  }
  // Ohne brauchbare mitgelieferte im Regal: die aus dem Bündel – nur Ids, die das Regal nicht schon gültig kennt und
  // die nicht abgeschaltet sind
  if (!eintraege.some((e) => e.quelle === "mitgeliefert" && !e.ungueltig)) {
    console.warn("Das Plugin-Regal liefert keine mitgelieferten Plugins – die aus dem Bündel laufen stattdessen.");
    const aus = await regal.pluginsAus();
    const bekannt = new Set([...eintraege.filter((e) => !e.ungueltig).map((e) => e.id), ...(aus.ok ? aus.wert : [])]);
    for (const plugin of await gebuendelteZellen()) if (!bekannt.has(plugin.id)) await startenOderWarnen(plugin, tr("Mitgeliefertes Plugin"));
  }
}

let laufend: Promise<void> | null = null;

/** Startet die Plugins der Sitzung nacheinander (einmal je Sitzung). Scheitert eines, laufen die anderen trotzdem. */
export function zellenPluginsStarten(): Promise<void> {
  return (laufend ??= (async () => {
    const regal = pluginPlattform.regal;
    if (regal) {
      // Erst zuhören, dann die Liste lesen: ein Paket vom Doppelklick fehlt so weder in der Liste noch im Ereignis
      regal.beiPluginPaket((r) => void paketErgebnis(r));
      regal.beiPluginGeaendert((r) => void geaendert(r));
      return startenAusRegal(regal);
    }
    const zellen = await gebuendelteZellen();
    if (!pluginPlattform.desktop) {
      // Reiner Browser (npm run web): ohne die app://zelle-…-Hosts startet keine Zelle – gleich sagen statt bis zur Frist
      // warten
      if (zellen.length) console.warn(`Zell-Plugins brauchen die Desktop-App – im Browser fehlen ${zellen.map((p) => `„${p.name}“`).join(", ")}.`);
      for (const plugin of zellen) fehlerSetzen(plugin.id, tr("Zell-Plugins brauchen die Desktop-App"));
      return;
    }
    for (const plugin of zellen) await startenOderWarnen(plugin, tr("Mitgeliefertes Plugin"));
  })());
}

/** Wartet höchstens `ms` auf die Plugins der Sitzung – danach geht der Start ohne die fehlenden weiter. */
export function zellenPluginsAbwarten(ms: number): Promise<void> {
  return Promise.race([zellenPluginsStarten(), new Promise<void>((ja) => setTimeout(ja, ms))]);
}

// Bis kein Befehl mehr läuft (ein frisch installiertes Plugin ersetzt womöglich das des laufenden Befehls)
function wennKeinBefehl(): Promise<void> {
  if (!aktiv.peek()) return Promise.resolve();
  return new Promise((ja) => {
    let fertig = false;
    const ab = aktiv.subscribe((a) => {
      if (a || fertig) return;
      fertig = true;
      queueMicrotask(() => ab());
      ja();
    });
  });
}

const alterStandText = (a: PluginInstalliert["alterStand"]) => (!a ? "" : a.papierkorb ? tr(" – der bisherige Stand liegt im Papierkorb") : tr` – der bisherige Stand liegt in ${a.ort}`);

// Nach der Installation: laden (ersetzt eine laufende Fassung derselben Id) und melden
async function paketErgebnis(r: RegalAntwort<PluginInstalliert | { abgebrochen: true }>): Promise<PluginInstalliert | null> {
  if (!r.ok) {
    meldung.value = { text: tr`Plugin nicht installiert: ${r.text}`, art: "fehler" };
    return null;
  }
  if ("abgebrochen" in r.wert) return null;
  const neu = r.wert;
  const laeuft = aktiv.peek();
  // Das Warten selbst steckt in laden() (nur beim Ersetzen nötig – ein neues Plugin stört keinen Befehl)
  if (laeuft && zelleVon(neu.id)) meldung.value = { text: tr`Plugin „${neu.name}“ ${neu.version} ist installiert – es startet, sobald „${laeuft.name}“ beendet ist`, art: "info" };
  const regal = pluginPlattform.regal;
  const gelesen = regal ? await regal.pluginLesen(neu.id) : null;
  try {
    if (!gelesen?.ok) throw new Error(gelesen ? gelesen.text : tr("kein Plugin-Regal"));
    await laden({ ...gelesen.wert.plugin, mitgeliefert: gelesen.wert.quelle === "mitgeliefert" });
    fehlerSetzen(neu.id, null);
  } catch (e) {
    fehlerSetzen(neu.id, text(e));
    meldung.value = { text: tr`Plugin „${neu.name}“ ist installiert, startet aber nicht: ${text(e)}`, art: "fehler" };
    void regalNeuLaden();
    return null;
  }
  meldung.value = { text: tr`Plugin „${neu.name}“ ${neu.version} ${neu.ersetzt ? "ersetzt" : "installiert"} – steht im Katalog${alterStandText(neu.alterStand)}`, art: "info" };
  void regalNeuLaden();
  return neu;
}

/** Ein abgelegtes .fwplugin (Pfad aus der Desktop-Brücke): Rückfrage im Hauptprozess, dann laden. */
export async function paketInstallieren(pfad: string): Promise<PluginInstalliert | null> {
  const regal = pluginPlattform.regal;
  if (!regal) {
    meldung.value = { text: tr("Plugins lassen sich nur in der Desktop-App installieren"), art: "fehler" };
    return null;
  }
  if (!pfad) {
    meldung.value = { text: tr("Das Plugin-Paket hat keinen Pfad – aus dem Dateimanager ziehen oder in ~/Formwerk/Plugins legen"), art: "fehler" };
    return null;
  }
  return paketErgebnis(await regal.pluginInstallieren(pfad));
}

// ── Regal in den Einstellungen (app/ui/PluginRegal.tsx) ──

/** Liste und Plugin-Ordner neu holen (beim Öffnen des Regals und nach jeder Änderung). */
export async function regalNeuLaden(): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal) return;
  const [liste, ordner] = await Promise.all([regal.pluginsListe(), regal.pluginsOrdner()]);
  if (liste.ok) regalListe.value = liste.wert;
  if (ordner.ok) regalOrdner.value = ordner.wert;
}

/**
 * An oder aus – erst gemerkt (plugins.json, Hauptprozess), dann sofort wirksam: an lädt die Zelle, aus entlädt sie (nie
 * unter einem laufenden Befehl). Objekte des Plugins bleiben in der Szene; solange es aus ist, sind sie nur lesbar.
 */
export async function pluginUmschalten(e: PluginEintrag, an: boolean): Promise<boolean> {
  const regal = pluginPlattform.regal;
  if (!regal) return false;
  const r = await regal.pluginSchalten(e.id, an);
  if (!r.ok) {
    meldung.value = { text: tr`„${e.name}“ lässt sich nicht ${an ? "einschalten" : "ausschalten"}: ${r.text}`, art: "fehler" };
    return false;
  }
  let ok = true;
  const ueberholt = auftrag(e.id);
  if (an) {
    const g = await regal.pluginLesen(e.id);
    if (g.ok) ok = (await startenOderWarnen({ ...g.wert.plugin, mitgeliefert: g.wert.quelle === "mitgeliefert" }, tr("Plugin"), ueberholt)) !== false;
    else {
      ok = false;
      fehlerSetzen(e.id, g.text);
    }
    meldung.value = ok ? { text: tr`„${e.name}“ ist an – steht im Katalog`, art: "info" } : { text: tr`„${e.name}“ ist an, startet aber nicht: ${fehlerVon(e.id)}`, art: "fehler" };
  } else {
    await entladen(e.id);
    fehlerSetzen(e.id, null);
    meldung.value = { text: tr`„${e.name}“ ist aus – seine Objekte bleiben, sind aber nur lesbar, bis es wieder an ist`, art: "info" };
  }
  await regalNeuLaden();
  return ok;
}

/** Ein selbst geholtes Plugin entfernen: Ordner in den Papierkorb (Hauptprozess), entladen, eigene Tasten seiner Befehle weg. */
export async function pluginEntfernen(e: PluginEintrag): Promise<boolean> {
  const regal = pluginPlattform.regal;
  if (!regal) return false;
  const befehle = angemeldetePlugins().find((p) => p.id === e.id)?.befehle ?? [];
  auftrag(e.id); // wartendes Neuladen verfällt
  const r = await regal.pluginEntfernen(e.id);
  if (!r.ok) {
    meldung.value = { text: tr`„${e.name}“ lässt sich nicht entfernen: ${r.text}`, art: "fehler" };
    return false;
  }
  await entladen(e.id);
  fehlerSetzen(e.id, null);
  // Eigene Tasten seiner Befehle – auch wenn es gerade aus war (dann kennt das Register sie nicht): selbst geholte
  // Plugins haben alle Befehle im eigenen Namensraum erzeuger.<id>.…
  const praefix = zellenBefehl(`${e.id}--x`).slice(0, -1);
  const tasten = einstellungen.peek().tasten;
  const rest = tasten.filter((t) => !befehle.includes(t.befehl) && !t.befehl.startsWith(praefix));
  if (rest.length !== tasten.length) tastenSetzen(rest);
  const a = r.wert.alterStand;
  meldung.value = { text: tr`Plugin „${e.name}“ entfernt – der Ordner liegt ${a.papierkorb ? tr("im Papierkorb") : `in ${a.ort}`}`, art: "info" };
  await regalNeuLaden();
  return true;
}

/** „Installieren …“: Dateidialog im Hauptprozess, dann wie ein abgelegtes Paket. */
export async function paketWaehlen(): Promise<PluginInstalliert | null> {
  const regal = pluginPlattform.regal;
  if (!regal) {
    meldung.value = { text: tr("Plugins lassen sich nur in der Desktop-App installieren"), art: "fehler" };
    return null;
  }
  return paketErgebnis(await regal.pluginPaketWaehlen());
}

/** Den Plugin-Ordner (ohne id) bzw. den Ordner eines selbst geholten Plugins im Dateimanager zeigen. */
export async function ordnerZeigen(id?: string): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal) return;
  const r = await regal.pluginOrdnerZeigen(id);
  if (!r.ok) meldung.value = { text: tr`Ordner lässt sich nicht zeigen: ${r.text}`, art: "fehler" };
}

// ── Autorenschleife: gespeichert im eigenen Editor → neu laden ──

/**
 * Ein Plugin im Plugin-Ordner hat sich geändert (Hauptprozess, beobachterStarten). Läuft seine Zelle, bekommt sie den
 * neuen Code: meldet er dieselben Erzeuger an, bleiben Befehle und laufende Läufe, die ihre Vorschau neu bauen
 * (ablauf.ts pluginNeuGeladen). Sonst (neue Parameter, neue Arten, neuer Name oder neue Version) lädt es ganz neu – ein
 * laufender Befehl darf dafür zu Ende gehen. Nicht lesbar: Grund in die Konsole. Neu hineingelegt: wie beim Start laden.
 */
async function geaendert(r: PluginGeaendert): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal) return;
  const ueberholt = auftrag(r.id); // vor dem ersten await: die Reihenfolge der Ereignisse zählt
  if (r.fehler) {
    konsoleSchreiben(r.id, { art: "start", text: tr`Nicht lesbar: ${r.fehler}` });
    fehlerSetzen(r.id, r.fehler);
    return void regalNeuLaden();
  }
  await regalNeuLaden();
  const eintrag = regalListe.peek()?.find((e) => e.id === r.id && e.quelle === "nutzer");
  if (!eintrag || eintrag.ungueltig || !eintrag.aktiv) return; // aus, kaputt (steht im Regal) oder vergeben
  const g = await regal.pluginLesen(r.id);
  if (!g.ok) {
    konsoleSchreiben(r.id, { art: "start", text: g.text });
    fehlerSetzen(r.id, g.text);
    return;
  }
  if (ueberholt()) return; // inzwischen wieder gespeichert: das neuere Ereignis lädt
  const plugin: ZellenPlugin = { ...g.wert.plugin, mitgeliefert: g.wert.quelle === "mitgeliefert" };
  const zelle = zelleVon(r.id);
  let anders = false;
  if (zelle && zelle.plugin.name === plugin.name && zelle.plugin.version === plugin.version) {
    try {
      await zelle.codeTauschen(plugin.code);
      fehlerSetzen(r.id, null);
      pluginNeuGeladen(r.id);
      meldung.value = { text: tr`„${plugin.name}“ neu geladen`, art: "info" };
      return;
    } catch (e) {
      // andere Erzeuger angemeldet (neue Parameter: kein Fehler) oder der neue Code startet nicht (der Grund steht
      // schon als Start-Fehler in der Konsole): ganz neu laden – die alte Zelle läuft bis dahin mit dem alten Code
      anders = (e as { code?: unknown }).code === "anders";
    }
    if (ueberholt()) return;
  }
  const warDa = angemeldetePlugins().some((p) => p.id === r.id);
  // Läuft ein Befehl, wartet das Neuladen auf sein Ende – sagen, dass es kommt
  if (warDa && zelleVon(r.id) && aktiv.peek()) meldung.value = { text: tr`„${plugin.name}“ lädt neu, sobald der Befehl fertig ist`, art: "info" };
  const ok = await startenOderWarnen(plugin, tr("Plugin"), ueberholt);
  if (ok === null) return;
  if (ok) meldung.value = { text: !warDa ? tr`„${plugin.name}“ geladen – steht im Katalog` : anders ? tr`„${plugin.name}“ neu geladen – neue Parameter oder Erzeuger` : tr`„${plugin.name}“ neu geladen`, art: "info" };
  else meldung.value = { text: tr`„${plugin.name}“ startet nicht: ${fehlerVon(r.id)} – siehe Einstellungen → Plugins`, art: "fehler" };
}

// ── Autorenschleife: Neues Plugin, Kopie zum Ändern, Teilen …, Code zeigen ──

// Angelegt (neu oder Kopie): gleich laden – es steht im Katalog – und den Ordner zeigen, damit der Editor aufgeht
async function angelegtLaden(r: RegalAntwort<{ id: string; name: string }>, was: string): Promise<boolean> {
  const regal = pluginPlattform.regal;
  if (!regal) return false;
  if (!r.ok) {
    meldung.value = { text: tr`${was} ging nicht: ${r.text}`, art: "fehler" };
    return false;
  }
  await regalNeuLaden();
  const g = await regal.pluginLesen(r.wert.id);
  const ok = g.ok && (await startenOderWarnen({ ...g.wert.plugin, mitgeliefert: false }, tr("Plugin"))) === true;
  meldung.value = ok ? { text: tr`„${r.wert.name}“ liegt im Plugin-Ordner und steht im Katalog – plugin.js bearbeiten, Speichern lädt neu`, art: "info" } : { text: tr`„${r.wert.name}“ angelegt, startet aber nicht – siehe Konsole`, art: "fehler" };
  await regalNeuLaden();
  return ok;
}

/** „Neues Plugin“: Ordner aus der Vorlage (Hauptprozess), laden, plugin.js zeigen. */
export async function pluginNeu(name: string): Promise<boolean> {
  const regal = pluginPlattform.regal;
  if (!regal) return false;
  const r = await regal.pluginNeu(name);
  const ok = await angelegtLaden(r, tr("Neues Plugin"));
  if (r.ok) void regal.pluginCodeZeigen(r.wert.id);
  return ok;
}

/** „Kopie zum Ändern“: eigene Id und eigene Arten – läuft neben dem Original, dessen Objekte bleiben beim Original. */
export async function pluginKopieren(e: PluginEintrag): Promise<boolean> {
  const regal = pluginPlattform.regal;
  if (!regal) return false;
  const r = await regal.pluginKopieren(e.id);
  const ok = await angelegtLaden(r, tr`Kopie von „${e.name}“`);
  if (r.ok) void regal.pluginCodeZeigen(r.wert.id);
  return ok;
}

/** „Teilen …“: das Plugin als .fwplugin speichern (Dialog im Hauptprozess). */
export async function pluginTeilen(e: PluginEintrag): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal) return;
  const r = await regal.pluginTeilen(e.id);
  if (!r.ok) meldung.value = { text: tr`„${e.name}“ lässt sich nicht teilen: ${r.text}`, art: "fehler" };
  else if (!("abgebrochen" in r.wert)) meldung.value = { text: tr`„${e.name}“ gespeichert: ${r.wert.datei} – ein Doppelklick darauf installiert es`, art: "info" };
}

/** plugin.js eines selbst geholten Plugins im Dateimanager zeigen. */
export async function codeZeigen(e: PluginEintrag): Promise<void> {
  const r = await pluginPlattform.regal?.pluginCodeZeigen(e.id);
  if (r && !r.ok) meldung.value = { text: tr`Code lässt sich nicht zeigen: ${r.text}`, art: "fehler" };
}

// ── Erstwahl: beim ersten Start die Häkchenliste der mitgelieferten Plugins ──

export { type Erstwahl, erstwahl } from "./erstwahl-zustand.ts";

/**
 * Beim Start (nach der Einführung, vor dem Startfenster): mitgelieferte Plugins, die noch nicht zur Wahl standen,
 * als Häkchenliste anbieten – nach einem Update auch nur die neuen. Wartet, bis die Wahl übernommen ist.
 */
export async function erstwahlAnbieten(): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal || erstwahl.peek()) return;
  const r = await regal.pluginErstwahl();
  if (!r.ok) return void console.warn(`Erstwahl nicht lesbar: ${r.text}`);
  if (!r.wert.length) return;
  return new Promise((fertig) => {
    erstwahl.value = { liste: r.wert, fertig };
  });
}

/** Die Wahl übernehmen: gemerkt im Hauptprozess (an/aus und „gesehen“), dann Zellen laden bzw. entladen. */
export async function erstwahlUebernehmen(an: ReadonlySet<string>): Promise<void> {
  const e = erstwahl.peek();
  if (!e) return;
  erstwahl.value = null;
  await wahlUebernehmen(e, an, true);
}

/** Willkommensschritt: alle angebotenen mitgelieferten Plugins mit ihrer Vorgabe (aktiv) übernehmen – ohne Fenster. */
export async function erstwahlStill(o: { meldung?: boolean } = {}): Promise<void> {
  const regal = pluginPlattform.regal;
  if (!regal || erstwahl.peek()) return;
  const r = await regal.pluginErstwahl();
  if (!r.ok) return void console.warn(`Erstwahl nicht lesbar: ${r.text}`);
  if (!r.wert.length) return;
  await wahlUebernehmen({ liste: r.wert, fertig: () => {} }, new Set(r.wert.filter((x) => x.aktiv).map((x) => x.id)), o.meldung === true);
}

// Gemeinsamer Kern von erstwahlUebernehmen und erstwahlStill: merken, laden bzw. entladen, Meldung. Die Meldung
// „… an · … aus – änderbar …“ nur mit `mitMeldung`; dass ein Plugin nicht startet oder die Wahl sich nicht merken ließ, immer.
async function wahlUebernehmen(e: Erstwahl, an: ReadonlySet<string>, mitMeldung: boolean): Promise<void> {
  const regal = pluginPlattform.regal;
  try {
    if (!regal) return;
    const angeboten = e.liste.map((x) => x.id);
    const r = await regal.pluginErstwahlSetzen(angeboten, angeboten.filter((id) => an.has(id)));
    if (!r.ok) {
      meldung.value = { text: tr`Die Auswahl der Plugins ließ sich nicht merken: ${r.text}`, art: "fehler" };
      return;
    }
    const startetNicht: string[] = [];
    for (const x of e.liste) {
      const soll = an.has(x.id);
      if (x.aktiv && !soll) {
        auftrag(x.id);
        await entladen(x.id);
      } else if (!x.aktiv && soll) {
        const ueberholt = auftrag(x.id);
        const g = await regal.pluginLesen(x.id);
        // Angeboten wird nur Mitgeliefertes – gelesen wird aber aus der ersten Quelle, die die Id hat: ist der Paketordner
        // inzwischen nicht lesbar, kommt ein gleichnamiges eigenes Plugin. Das darf nicht in den gemeinsamen Prozess.
        const plugin = g.ok ? { ...g.wert.plugin, mitgeliefert: g.wert.quelle === "mitgeliefert" } : null;
        if (!plugin || (await startenOderWarnen(plugin, tr("Plugin"), ueberholt)) === false) startetNicht.push(x.name);
      } else if (soll && Object.hasOwn(startFehler.peek(), x.id)) startetNicht.push(x.name); // an, aber der Start scheiterte
    }
    await regalNeuLaden();
    // Nur, was angeboten wurde – nach einem Update oft ein einziges neues Plugin
    const namen = (soll: boolean) => e.liste.filter((x) => an.has(x.id) === soll && !startetNicht.includes(x.name)).map((x) => x.name);
    const ja = namen(true), nein = namen(false);
    const teile = [ja.length && `${ja.join(", ")} an`, nein.length && tr`${nein.join(", ")} aus`, startetNicht.length && tr`${startetNicht.join(", ")} startet nicht`].filter(Boolean);
    if (mitMeldung || startetNicht.length) meldung.value = { text: tr`${teile.join(" · ")} – änderbar unter Einstellungen → Plugins`, art: startetNicht.length ? "fehler" : "info" };
  } finally {
    e.fertig();
  }
}

