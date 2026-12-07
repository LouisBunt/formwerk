// Einstellungsfenster: eigenes, verschiebbares Fenster im Midnight-Stil – links die Bereiche, rechts
// die Optionen. Alles wirkt sofort (einstellungen.ts, zod-geprüft), „Zurücksetzen“ je Bereich.
//   Allgemein            Einheit (Anzeige), Fangschritt, Autosave + Intervall, Sicherungskopien, Zuletzt-Liste, Startfenster,
//                        Updates (0.96: Ordner, Suche beim Start, übersprungene Version)
//   Aussehen & Bedienung Farbwelt (Schwarz & Lavendel, Violett, Hell, Schwarz & Orange, Schwarz & Rot), Akzentfarbe,
//                        3D-Fläche, Speed-Lines, Anordnung (Werkstatt, Werkbank, Geführt, Klassisch – app/ui/leisten.ts),
//                        Maus-Navigation, Fang (an/aus, Arten einzeln, Radius, Raster)
//   Tastenkürzel         frei belegen (Taste drücken), Konfliktprüfung, Zurücksetzen je Befehl und für alle
//   Plugins              Plugin-Ordner, An/Aus, Entfernen, Installieren (app/ui/PluginRegal.tsx)
// Esc schließt (bei Fokus im Fenster); Tasten im Fenster gehören dem Fenster (tastatur.ts: .rahmen-fenster).
// Dazu themaAnwenden: setzt Thema, Akzent und 3D-Hintergrund als CSS-Variablen am Wurzelelement (stil/farbwelten.ts).

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { alleBefehle, befehl } from "../../befehle/register.ts";
import { ausEreignis, type Belegung, type Ebene, type Konflikt, konflikteVon, standardBelegung, tasteSetzen, tastenFuer, tasteUebernehmen, tasteZuruecksetzen, zuruecksetzenUebernehmen } from "../../befehle/tasten.ts";
import { EIGENE_WELTEN_MAX, type EigeneWelt, EinstellungenSchema, MAUS_PRESETS, SCHRIFT_GROESSE, type ThemaDaten, UI_SKALIERUNG, type WeltWahl, weltWahlVon } from "../../daten/schema.ts";
import { plattform, updatePlattform } from "../../plattform.ts";
import { SLICER_NAME, SLICER_STANDARD, SLICER_WAHL, type SlicerWahl } from "../../daten/slicer.ts";
import { updateOrdner, updateOrdnerLaden, updateOrdnerWaehlen, updateOrdnerZuruecksetzen, updateSucht, updateSuchen } from "../update.ts";
import { akzentTokens, FARBWELT, FARBWELT_LISTE, farbweltVariablen, mischen, schriftVariablen, weltVon, WELT_VARIABLEN } from "../../stil/farbwelten.ts";
import { type Bereich, bereichZuruecksetzen, belegung, eigeneWeltAendern, eigeneWeltAnlegen, eigeneWeltLoeschen, einstellen, einstellungen, massText, systemDunkel, systemFolgen, systemWeltSetzen, tastenSetzen, thema, themaFach, themaSetzen, weltWaehlen } from "../../zustand/einstellungen.ts";
import { FANG_ARTEN, fangName } from "../ansicht/fang.ts";
import { PRESET_NAMEN } from "../ansicht/navigation.ts";
import { einstellungenOffen } from "../tastatur.ts";
import { tasteAnzeige } from "./ReglerPanel.tsx";
import { anordnungAktiv, anordnungSetzen } from "./anordnung.ts";
import { ANORDNUNG_LISTE } from "./leisten.ts";
import { AKTION_NAMEN } from "../hilfe/inhalt.ts";
import { tourStarten } from "../hilfe/zustand.ts";
import { PluginRegal } from "./PluginRegal.tsx";
import { komma, SPRACH_NAMEN, tr } from "../../sprache/sprache.ts";
import { neuStarten, neustartNoetig, SPRACH_WAHLEN, type SprachStand, type SprachWahl, spracheStand, spracheWaehlen } from "../../sprache/wahl.ts";

export const BEREICHE: readonly { id: Bereich; name: string; unter?: boolean; symbol: string; kurz: string }[] = [
  { id: "allgemein", name: tr("Allgemein"), symbol: "⚙", kurz: tr("Sprache, Maße, Sicherung") },
  { id: "aussehen", name: tr("Aussehen & Bedienung"), symbol: "◈", kurz: tr("Farbwelt, Anordnung, Maus") },
  { id: "tasten", name: tr("Tastenkürzel"), unter: true, symbol: "⌨", kurz: tr("Tasten frei belegen") },
  { id: "plugins", name: tr("Plugins"), symbol: "⧈", kurz: tr("Erweiterungen verwalten") },
];

// ── Farbwelt ───────────────────────────────────────────────────────────────────────────────────────────────────
// mischen und akzentTokens wohnen in stil/farbwelten.ts (hier weiter erreichbar)
export { akzentTokens, mischen };

// Farbwelt ans Wurzelelement: data-farbwelt und alle Variablen der Welt (stil/farbwelten.ts) als Inline-Stil –
// eigene Akzentfarbe und 3D-Fläche sind darin schon eingerechnet. Die 3D-Ansicht liest ihre Farben danach neu
// (bindung2.ts reagiert auf einstellungen.oberflaeche).
export function themaAnwenden(t: ThemaDaten, wurzel: HTMLElement = document.documentElement) {
  wurzel.dataset.farbwelt = t.eigen ? "eigen" : t.farbwelt;
  for (const k of WELT_VARIABLEN) wurzel.style.removeProperty(k);
  for (const [k, v] of Object.entries(farbweltVariablen(t))) wurzel.style.setProperty(k, v);
}

// 1.0 UI-Skalierung (ganzes Fenster: Desktop über webFrame-Zoom, im Browser CSS zoom) und Schriftgröße (--text-* × Faktor)
export function groesseAnwenden(e: { uiSkalierung: number; schriftGroesse: number }, wurzel: HTMLElement = document.documentElement) {
  const zoom = typeof window === "undefined" ? undefined : window.formwerk?.zoomSetzen;
  if (zoom) zoom(e.uiSkalierung);
  else if (e.uiSkalierung === 1) wurzel.style.removeProperty("zoom");
  else wurzel.style.setProperty("zoom", String(e.uiSkalierung));
  wurzel.dataset.skalierung = String(Math.round(e.uiSkalierung * 100));
  for (const [k, v] of Object.entries(schriftVariablen(e.schriftGroesse))) v === null ? wurzel.style.removeProperty(k) : wurzel.style.setProperty(k, v);
}

const SCHRIFT_NAMEN: Readonly<Record<string, string>> = { "0.9": tr("Klein"), "1": tr("Normal"), "1.15": tr("Groß"), "1.3": tr("Sehr groß") };

// ── Bausteine ──────────────────────────────────────────────────────────────────────────────────────────────────
type ZahlFeld = "raster" | "winkelRaster" | "autosaveMinuten" | "sicherungen" | "zuletztAnzahl" | "fangRadius";

// Zahl: übernimmt, sobald das Schema sie annimmt; sonst rot, bis sie passt oder das Feld verlassen wird
function Zahl({ k, einheit, schritt = 1, testid }: { k: ZahlFeld; einheit?: string; schritt?: number; testid?: string }) {
  const wert = einstellungen.value[k];
  const [text, setText] = useState<string | null>(null);
  const feld = EinstellungenSchema.shape[k];
  const lesen = (t: string) => {
    const v = Number(t.replace(",", "."));
    const r = t.trim() === "" ? null : feld.safeParse(v);
    return r?.success ? (r.data as number) : null;
  };
  const falsch = text !== null && lesen(text) === null;
  return (
    <span class={`e-zahl${falsch ? " falsch" : ""}`}>
      <input
        type="text"
        inputMode="decimal"
        data-testid={testid ?? `einst-${k}`}
        aria-invalid={falsch || undefined}
        value={text ?? komma(String(wert))}
        onInput={(e) => {
          const t = (e.currentTarget as HTMLInputElement).value;
          setText(t);
          const v = lesen(t);
          if (v !== null) einstellen(k, v as never);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const r = feld.safeParse(Math.round((Number(wert) + (e.key === "ArrowUp" ? schritt : -schritt)) * 1000) / 1000);
          if (r.success) einstellen(k, r.data as never);
          setText(null);
        }}
      />
      {einheit && <span class="e-einheit">{einheit}</span>}
    </span>
  );
}

function Schalter({ k, text, testid }: { k: "autosave" | "startfenster" | "einfuehrung" | "fangen"; text: string; testid?: string }) {
  return (
    <label class="e-schalter">
      <input type="checkbox" data-testid={testid ?? `einst-${k}`} checked={einstellungen.value[k]} onChange={(e) => einstellen(k, (e.currentTarget as HTMLInputElement).checked)} />
      <span class="e-schiene" aria-hidden="true" />
      {text}
    </label>
  );
}

function Wahl<T extends string>({ werte, wert, setzen, name, testid }: { werte: readonly T[]; wert: T; setzen: (v: T) => void; name: (v: T) => string; testid: string }) {
  return (
    <span class="e-wahl" role="radiogroup">
      {werte.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={v === wert} class={v === wert ? "an" : ""} data-testid={`${testid}-${v}`} onClick={() => setzen(v)}>
          {name(v)}
        </button>
      ))}
    </span>
  );
}

function Zeile({ name, hilfe, children }: { name: string; hilfe?: string; children: ComponentChildren }) {
  return (
    <div class="e-zeile">
      <div class="e-name">
        {name}
        {hilfe && <div class="e-hilfe">{hilfe}</div>}
      </div>
      <div class="e-wert">{children}</div>
    </div>
  );
}

// Wortweise Filterung für die globale Einstellungs-Suche
function passtSuche(anfrage: string, titel: string, suchtext: string): boolean {
  if (!anfrage) return true;
  const heuhaufen = `${titel} ${suchtext}`.toLowerCase();
  return anfrage.split(/\s+/).every((w) => !w || heuhaufen.includes(w));
}

function Gruppe({ titel, suchtext, anfrage, children }: { titel: string; suchtext: string; anfrage: string; children: ComponentChildren }) {
  if (!passtSuche(anfrage, titel, suchtext)) return null;
  return (
    <div class="e-gruppe">
      <h4>{titel}</h4>
      {children}
    </div>
  );
}

// ── Bereiche ───────────────────────────────────────────────────────────────────────────────────────────────────
// Sprache der Oberfläche (1.3): wirkt nach einem Neustart – Formwerk übersetzt beim Start (sprache/sprache.ts)
function SpracheZeile() {
  const [stand, setStand] = useState<SprachStand | null>(null);
  useEffect(() => void spracheStand().then(setStand, () => setStand(null)), []);
  if (!stand) return null;
  const name = (w: SprachWahl) => (w === "system" ? tr`Wie das System (${SPRACH_NAMEN[stand.system]})` : SPRACH_NAMEN[w]);
  return (
    <Zeile name={tr("Sprache")} hilfe={neustartNoetig(stand) ? tr("Gilt nach einem Neustart von Formwerk") : tr("Sprache der Oberfläche – Language of the interface")}>
      <Wahl werte={SPRACH_WAHLEN} wert={stand.wahl} setzen={(w) => void spracheWaehlen(w).then(setStand)} name={name} testid="einst-sprache" />
      {neustartNoetig(stand) && (
        <button type="button" class="e-klein" data-testid="einst-sprache-neustart" onClick={() => void neuStarten()}>
          {tr("Jetzt neu starten")}
        </button>
      )}
    </Zeile>
  );
}

const ALLGEMEIN_GRUPPEN = {
  sprache: { titel: () => tr("Sprache"), suchtext: "sprache language deutsch english system neustart oberfläche interface" }, // sprache: fest
  einheiten: { titel: () => tr("Einheiten und Fang"), suchtext: "einheit units millimeter zoll inch mm in fangschritt snap grid raster winkel angle grad drehen" }, // sprache: fest
  sichern: { titel: () => tr("Sichern"), suchtext: "sichern save autosave speichern sicherungskopien backup backups absturz minuten" }, // sprache: fest
  start: { titel: () => tr("Start"), suchtext: "start recent zuletzt geöffnet startfenster welcome einführung tour beim start zeigen" }, // sprache: fest
  slicer: { titel: () => tr("Slicer"), suchtext: "slicer orcaslicer prusaslicer bambu cura 3mf drucken print programm open öffnen" }, // sprache: fest
  updates: { titel: () => tr("Updates"), suchtext: "updates update folder ordner version check suchen aktualisieren übersprungen" }, // sprache: fest
} as const;

function Allgemein({ anfrage = "" }: { anfrage?: string }) {
  const e = einstellungen.value;
  return (
    <>
      <Gruppe titel={ALLGEMEIN_GRUPPEN.sprache.titel()} suchtext={ALLGEMEIN_GRUPPEN.sprache.suchtext} anfrage={anfrage}>
        <SpracheZeile />
      </Gruppe>
      <Gruppe titel={ALLGEMEIN_GRUPPEN.einheiten.titel()} suchtext={ALLGEMEIN_GRUPPEN.einheiten.suchtext} anfrage={anfrage}>
        <Zeile name={tr("Einheit")} hilfe={tr("Nur die Anzeige – gerechnet und gespeichert wird in mm")}>
          <Wahl werte={["mm", "zoll"] as const} wert={e.einheit} setzen={(v) => einstellen("einheit", v)} name={(v) => (v === "mm" ? tr("Millimeter") : tr("Zoll"))} testid="einst-einheit" />
        </Zeile>
        <Zeile name={tr("Fangschritt")} hilfe={tr`Fang und Ziehen rasten auf ${massText(e.raster)} – nicht das sichtbare Raster (1 cm)`}>
          <Zahl k="raster" einheit="mm" schritt={0.5} />
        </Zeile>
        <Zeile name={tr("Winkel-Schritt")} hilfe={tr("Drehen rastet in diesen Schritten")}>
          <Zahl k="winkelRaster" einheit="°" schritt={5} />
        </Zeile>
      </Gruppe>
      <Gruppe titel={ALLGEMEIN_GRUPPEN.sichern.titel()} suchtext={ALLGEMEIN_GRUPPEN.sichern.suchtext} anfrage={anfrage}>
        <Zeile name={tr("Autosave")} hilfe={tr("Sichert ungespeicherte Arbeit im Nutzerordner – nach einem Absturz bietet das Startfenster sie an")}>
          <Schalter k="autosave" text={e.autosave ? tr("an") : tr("aus")} />
        </Zeile>
        <Zeile name={tr("Autosave alle")}>
          <Zahl k="autosaveMinuten" einheit="min" schritt={1} />
        </Zeile>
        <Zeile name={tr("Sicherungskopien")} hilfe={tr("Beim Speichern wandert die bisherige Datei nach „name (Sicherung 1).3mf“ – 0 = keine")}>
          <Zahl k="sicherungen" />
        </Zeile>
      </Gruppe>
      <Gruppe titel={ALLGEMEIN_GRUPPEN.start.titel()} suchtext={ALLGEMEIN_GRUPPEN.start.suchtext} anfrage={anfrage}>
        <Zeile name={tr("Zuletzt geöffnet")} hilfe={tr("So viele Projekte zeigen Startfenster und Datei-Menü")}>
          <Zahl k="zuletztAnzahl" />
        </Zeile>
        <Zeile name={tr("Startfenster")}>
          <Schalter k="startfenster" text={tr("beim Start zeigen")} />
        </Zeile>
        <Zeile name={tr("Einführung")} hilfe={tr("Kurze Tour durch die Oberfläche – Fertig oder Überspringen schaltet sie aus")}>
          <Schalter k="einfuehrung" text={tr("beim nächsten Start zeigen")} />
          <button type="button" class="e-klein" data-testid="einst-einfuehrung-jetzt" onClick={() => ((einstellungenOffen.value = null), tourStarten())}>
            {tr("Jetzt starten")}
          </button>
        </Zeile>
      </Gruppe>
      <SlicerWahlZeilen anfrage={anfrage} />
      <Updates anfrage={anfrage} />
    </>
  );
}

// 1.0 „Im Slicer öffnen“ (daten/slicer.ts, electron/slicer.cjs): welcher Slicer, bei „Eigenes Programm“ der Pfad; darunter,
// was der Hauptprozess damit fände (PATH, AppImage, Flatpak)
function SlicerWahlZeilen({ anfrage = "" }: { anfrage?: string }) {
  const s = einstellungen.value.slicer;
  const [fund, setFund] = useState<{ name: string; wo: string } | null | undefined>(undefined);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neu, setNeu] = useState(0); // nach „Programm wählen“ neu suchen
  const setzen = (teil: Partial<typeof s>) => einstellen("slicer", { ...einstellungen.peek().slicer, ...teil });
  useEffect(() => {
    if (!plattform.istDesktop) return setFund(undefined);
    let gilt = true;
    void plattform.slicerFinden?.(s.wahl).then((r) => gilt && setFund(r), () => gilt && setFund(null));
    return () => void (gilt = false);
  }, [s.wahl, neu]);
  const waehlen = () =>
    void plattform.slicerEigenWaehlen?.().then(
      () => (setFehler(null), setNeu((n) => n + 1)),
      (f: unknown) => setFehler(f instanceof Error ? f.message : String(f)),
    );
  const hilfe = fund === undefined ? tr("Datei → Im Slicer öffnen gibt die 3MF an diesen Slicer") : fund ? tr`Gefunden: ${fund.wo}` : tr`${SLICER_NAME[s.wahl]} nicht gefunden – Formwerk nimmt dann den nächsten installierten Slicer, zuletzt das Standardprogramm`;
  return (
    <Gruppe titel={ALLGEMEIN_GRUPPEN.slicer.titel()} suchtext={ALLGEMEIN_GRUPPEN.slicer.suchtext} anfrage={anfrage}>
      <Zeile name={tr("Im Slicer öffnen mit")} hilfe={hilfe}>
        <select class="e-auswahl" data-testid="einst-slicer" value={s.wahl} onChange={(e) => setzen({ wahl: (e.currentTarget as HTMLSelectElement).value as SlicerWahl })}>
          {SLICER_WAHL.map((w) => (
            <option key={w} value={w}>
              {SLICER_NAME[w]}
              {w === SLICER_STANDARD ? tr(" (Standard)") : ""}
            </option>
          ))}
        </select>
      </Zeile>
      {s.wahl === "eigen" && (
        <Zeile name={tr("Programm")} hilfe={fehler ?? tr("Eine ausführbare Datei (z. B. ein AppImage) – sie bekommt die 3MF als einziges Argument")}>
          <span class="e-text e-pfad" data-testid="einst-slicer-pfad" title={fund?.wo}>
            {fund?.wo ?? tr("noch keins gewählt")}
          </span>
          <button type="button" class="e-klein" data-testid="einst-slicer-waehlen" disabled={!plattform.istDesktop} onClick={waehlen}>
            {tr("Programm wählen …")}
          </button>
        </Zeile>
      )}
    </Gruppe>
  );
}

// 0.96 Auto-Updater (app/update.ts): Ordner mit Versionsunterordnern (ohne Vorgabe), Suche beim Start, übersprungene Version
function Updates({ anfrage = "" }: { anfrage?: string }) {
  const u = einstellungen.value.update;
  const o = updateOrdner.value;
  const setzen = (teil: Partial<typeof u>) => einstellen("update", { ...einstellungen.peek().update, ...teil });
  useEffect(() => void updateOrdnerLaden(), []);
  return (
    <Gruppe titel={ALLGEMEIN_GRUPPEN.updates.titel()} suchtext={ALLGEMEIN_GRUPPEN.updates.suchtext} anfrage={anfrage}>
      <Zeile name={tr("Update-Ordner")} hilfe={tr("Je Version ein Unterordner „Formwerk X“ mit formwerk-X-x86_64.pacman und SHA256SUMS. Ändern nur über den Ordner-Dialog – ohne Ordner sucht Formwerk nicht")}>
        <span class="e-text e-pfad" data-testid="einst-update-ordner" title={o?.ordner ?? undefined}>
          {o ? (o.ordner ?? tr("Kein Ordner gewählt")) : "–"}
        </span>
        <button type="button" class="e-klein" data-testid="einst-update-waehlen" disabled={!updatePlattform.moeglich} onClick={() => void updateOrdnerWaehlen()}>
          {tr("Ändern …")}
        </button>
        {o?.ordner && (
          <button type="button" class="e-klein" data-testid="einst-update-zuruecksetzen" title={tr("Keinen Ordner mehr verwenden – dann sucht Formwerk nicht nach Updates")} onClick={() => void updateOrdnerZuruecksetzen()}>
            {tr("Zurücksetzen")}
          </button>
        )}
      </Zeile>
      <Zeile name={tr("Beim Start suchen")} hilfe={tr("Still: nur eine neuere Version zeigt einen Hinweis – nie wird ohne Nachfrage installiert")}>
        <label class="e-schalter">
          <input type="checkbox" data-testid="einst-update-start" checked={u.beimStart} onChange={(e) => setzen({ beimStart: (e.currentTarget as HTMLInputElement).checked })} />
          <span class="e-schiene" aria-hidden="true" />
          {u.beimStart ? tr("an") : tr("aus")}
        </label>
      </Zeile>
      <Zeile name={tr("Jetzt suchen")} hilfe={u.uebersprungen ? tr`Übersprungen: Formwerk ${u.uebersprungen} (beim Start kein Hinweis dafür)` : undefined}>
        <button type="button" class="e-klein" data-testid="einst-update-suchen" disabled={updateSucht.value || !updatePlattform.moeglich} onClick={() => void updateSuchen({ manuell: true })}>
          {tr("Nach Updates suchen")}
        </button>
        {u.uebersprungen && (
          <button type="button" class="e-klein" data-testid="einst-update-uebersprungen" onClick={() => setzen({ uebersprungen: "" })}>
            {tr("Überspringen zurücknehmen")}
          </button>
        )}
      </Zeile>
    </Gruppe>
  );
}

// Welt-Karten (1.0): die fünf Farbwelten, die eigenen und „＋ Eigene Farbwelt“; Name je Wahl für die System-Auswahl
const weltName = (w: WeltWahl, eigene: readonly EigeneWelt[]) => (w.startsWith("eigen:") ? (eigene.find((e) => `eigen:${e.id}` === w)?.name ?? tr("Eigene Welt")) : FARBWELT[w as keyof typeof FARBWELT].name);

// Miniatur-Vorschau einer Farbwelt (Kopfleiste, Seitenleiste, 3D-Fläche mit Würfel-Umriss und Akzentpunkt)
function FarbweltMuster({ flaeche, hintergrund, akzent, an }: { flaeche: string; hintergrund: string; akzent: string; an: boolean }) {
  return (
    <span class="e-muster" style={{ background: flaeche }}>
      <span class="e-m-kopf" style={{ background: flaeche }} />
      <span class="e-m-leiste" style={{ background: flaeche }}>
        <span />
        <span />
        <span />
      </span>
      <span class="e-m-buehne" style={{ background: hintergrund }}>
        <svg viewBox="0 0 36 28" aria-hidden="true" class="e-m-wuerfel">
          <polygon points="18,4 30,10 18,16 6,10" fill={akzent} fill-opacity="0.28" stroke={akzent} stroke-width="1.2" />
          <polygon points="6,10 18,16 18,25 6,19" fill={akzent} fill-opacity="0.16" stroke={akzent} stroke-width="1.2" />
          <polygon points="30,10 18,16 18,25 30,19" fill={akzent} fill-opacity="0.08" stroke={akzent} stroke-width="1.2" />
        </svg>
      </span>
      <span class="e-punkt" style={{ background: akzent }} />
      {an && <span class="e-haken-badge" aria-hidden="true">✓</span>}
    </span>
  );
}

// Miniatur-Layout-Vorschau je Oberflächen-Anordnung
function AnordnungBild({ id }: { id: string }) {
  return (
    <svg class="e-layout-bild" viewBox="0 0 160 54" aria-hidden="true">
      <rect x="1" y="1" width="158" height="52" rx="4" class="e-lb-rahmen" />
      {id === "werkstatt" && (
        <>
          <rect x="4" y="4" width="152" height="9" rx="2" class="e-lb-leiste" />
          <rect x="4" y="15" width="28" height="27" rx="2" class="e-lb-panel" />
          <rect x="34" y="15" width="90" height="27" rx="2" class="e-lb-buehne" />
          <rect x="126" y="15" width="30" height="27" rx="2" class="e-lb-panel" />
          <rect x="4" y="44" width="152" height="6" rx="2" class="e-lb-akzent" />
          <polygon points="79,21 89,26 79,31 69,26" class="e-lb-form" />
        </>
      )}
      {id === "gefuehrt" && (
        <>
          <rect x="26" y="5" width="108" height="8" rx="4" class="e-lb-akzent" />
          <rect x="4" y="16" width="104" height="34" rx="2" class="e-lb-buehne" />
          <rect x="111" y="16" width="45" height="34" rx="3" class="e-lb-panel" />
          <rect x="116" y="21" width="35" height="5" rx="2" class="e-lb-akzent" />
          <rect x="116" y="29" width="28" height="3" rx="1.5" class="e-lb-leiste" />
          <rect x="116" y="35" width="32" height="3" rx="1.5" class="e-lb-leiste" />
          <polygon points="56,24 68,30 56,36 44,30" class="e-lb-form" />
        </>
      )}
      {id === "werkbank" && (
        <>
          <rect x="4" y="4" width="152" height="46" rx="2" class="e-lb-buehne" />
          <rect x="8" y="8" width="44" height="8" rx="4" class="e-lb-panel" />
          <rect x="122" y="8" width="30" height="8" rx="4" class="e-lb-panel" />
          <rect x="46" y="40" width="68" height="7" rx="3.5" class="e-lb-akzent" />
          <polygon points="80,19 92,25 80,31 68,25" class="e-lb-form" />
        </>
      )}
      {id !== "werkstatt" && id !== "gefuehrt" && id !== "werkbank" && (
        <>
          <rect x="4" y="4" width="152" height="6" rx="1.5" class="e-lb-leiste" />
          <rect x="4" y="12" width="14" height="32" rx="2" class="e-lb-akzent" />
          <rect x="20" y="12" width="24" height="32" rx="2" class="e-lb-panel" />
          <rect x="46" y="12" width="80" height="32" rx="2" class="e-lb-buehne" />
          <rect x="128" y="12" width="28" height="32" rx="2" class="e-lb-panel" />
          <rect x="4" y="46" width="152" height="4" rx="1" class="e-lb-leiste" />
          <polygon points="86,21 96,26 86,31 76,26" class="e-lb-form" />
        </>
      )}
    </svg>
  );
}

// Miniatur-Maus-Grafik: hebt die Haupt-Drehtaste je Maus-Preset hervor
function MausBild({ preset }: { preset: string }) {
  const taste = preset === "einfach" ? "links" : preset === "plasticity" ? "rechts" : "mitte";
  return (
    <svg class="e-maus-bild" viewBox="0 0 34 46" aria-hidden="true">
      <rect x="3" y="3" width="28" height="40" rx="13" class="e-mb-koerper" />
      <path d="M17,3 H16 A13,13 0 0 0 3,16 V20 H17 Z" class={taste === "links" ? "e-mb-aktiv" : "e-mb-taste"} />
      <path d="M17,3 H18 A13,13 0 0 1 31,16 V20 H17 Z" class={taste === "rechts" ? "e-mb-aktiv" : "e-mb-taste"} />
      <line x1="3" y1="20" x2="31" y2="20" class="e-mb-linie" />
      <rect x="14.5" y="8" width="5" height="9" rx="2.5" class={taste === "mitte" ? "e-mb-aktiv" : "e-mb-rad"} />
    </svg>
  );
}

const AUSSEHEN_GRUPPEN = {
  farbwelt: { titel: () => tr("Farbwelt"), suchtext: "farbwelt theme thema dark light dunkel hell system akzentfarbe accent 3d-fläche background hintergrund speed-lines lavendel midnight violett orange rot custom eigene" }, // sprache: fest
  groesse: { titel: () => tr("Größe"), suchtext: "größe size ui-skalierung scaling zoom schriftgröße font schrift small klein normal large groß" }, // sprache: fest
  anordnung: { titel: () => tr("Anordnung"), suchtext: "anordnung oberfläche layout interface werkstatt workshop geführt guided werkbank workbench klassisch classic leisten panels" }, // sprache: fest
  maus: { titel: () => tr("Maus-Navigation"), suchtext: "maus mouse navigation kamera camera drehen schieben zoomen orbit pan formwerk blender fusion plasticity einfach simple" }, // sprache: fest
  fang: { titel: () => tr("Fang"), suchtext: "fang snap snapping fangen fangarten fangradius fangschritt ecke mitte zentrum schnitt kante fläche raster grid hilfslinie" }, // sprache: fest
} as const;

function Aussehen({ anfrage = "" }: { anfrage?: string }) {
  const t = thema.value;
  const fach = themaFach.value;
  const eigene = fach.eigene ?? [];
  const aktiv = weltWahlVon(fach, systemDunkel.value);
  const info = weltVon(t);
  const flaeche = t.eigen ? (t.eigen.hintergrund ?? info.hintergruende[0]) : (t.farben?.hintergrund ?? info.hintergruende[0]);
  const akzentWert = t.eigen ? t.eigen.akzent : (t.akzent ?? info.muster.akzent);
  const maus = einstellungen.value.maus;
  const e = einstellungen.value;
  const anordnung = anordnungAktiv.value;
  const [loeschen, setLoeschen] = useState<string | null>(null);
  const wahlen: WeltWahl[] = [...FARBWELT_LISTE.map((w) => w.id), ...eigene.map((x) => `eigen:${x.id}` as WeltWahl)];
  return (
    <>
      <Gruppe titel={AUSSEHEN_GRUPPEN.farbwelt.titel()} suchtext={AUSSEHEN_GRUPPEN.farbwelt.suchtext} anfrage={anfrage}>
        <Zeile name={tr("Hell/Dunkel folgt dem System")} hilfe={fach.system ? tr`Das System ist gerade ${systemDunkel.value ? "dunkel" : "hell"} – eine Karte wählt die Welt für diesen Modus` : tr("Wechselt mit dem hellen bzw. dunklen Modus des Systems zwischen zwei Welten")}>
          <label class="e-schalter">
            <input type="checkbox" data-testid="einst-system" checked={!!fach.system} onChange={(x) => systemFolgen((x.currentTarget as HTMLInputElement).checked)} />
            <span class="e-schiene" aria-hidden="true" />
            {fach.system ? tr("an") : tr("aus")}
          </label>
        </Zeile>
        {fach.system &&
          (["hell", "dunkel"] as const).map((modus) => (
            <Zeile key={modus} name={modus === "hell" ? tr("Bei hellem System") : tr("Bei dunklem System")}>
              <select class="e-auswahl" data-testid={`einst-system-${modus}`} value={fach.system![modus]} onChange={(x) => systemWeltSetzen(modus, (x.currentTarget as HTMLSelectElement).value as WeltWahl)}>
                {wahlen.map((w) => (
                  <option key={w} value={w}>
                    {weltName(w, eigene)}
                  </option>
                ))}
              </select>
            </Zeile>
          ))}
        <div class="e-themen" role="radiogroup" aria-label={tr("Farbwelt")}>
          {FARBWELT_LISTE.map((w) => (
            <button key={w.id} type="button" role="radio" aria-checked={aktiv === w.id} class={`e-thema${aktiv === w.id ? " an" : ""}`} data-testid={`einst-farbwelt-${w.id}`} title={w.text} onClick={() => weltWaehlen(w.id)}>
              <FarbweltMuster flaeche={w.muster.flaeche} hintergrund={w.muster.hintergrund} akzent={w.muster.akzent} an={aktiv === w.id} />
              <span class="e-t-label">{w.name}</span>
            </button>
          ))}
          {eigene.map((x) => {
            const an = aktiv === `eigen:${x.id}`;
            const w = weltVon({ farbwelt: t.farbwelt, eigen: x });
            return (
              <button key={x.id} type="button" role="radio" aria-checked={an} class={`e-thema eigen${an ? " an" : ""}`} data-testid={`einst-eigen-${x.id}`} title={w.text} onClick={() => weltWaehlen(`eigen:${x.id}`)}>
                <FarbweltMuster flaeche={w.muster.flaeche} hintergrund={w.muster.hintergrund} akzent={w.muster.akzent} an={an} />
                <span class="e-t-label">{x.name}</span>
              </button>
            );
          })}
          {eigene.length < EIGENE_WELTEN_MAX && (
            <button type="button" class="e-thema neu" data-testid="einst-eigen-neu" title={tr("Neue Farbwelt aus Grundton und Akzent – beginnt mit den Farben der jetzigen Welt")} onClick={() => eigeneWeltAnlegen({ grundton: info.muster.flaeche, akzent: akzentWert })}>
              <span class="e-muster leer" aria-hidden="true">＋</span>
              <span class="e-t-label">{tr("Eigene Farbwelt")}</span>
            </button>
          )}
        </div>
        {t.eigen && (
          <div class="e-eigen" data-testid="einst-eigen-editor">
            <Zeile name={tr("Name")}>
              <input type="text" class="e-pfad-eingabe" data-testid="einst-eigen-name" value={t.eigen.name} maxLength={40} onChange={(x) => eigeneWeltAendern(t.eigen!.id, { name: (x.currentTarget as HTMLInputElement).value })} />
            </Zeile>
            <Zeile name={tr("Grundton")} hilfe={tr`Die Fläche des Fensters – Leisten, Karten und Schrift leiten sich davon ab (${info.hell ? "hell" : "dunkel"}, Schrift ≥ 4,5:1)`}>
              <input type="color" data-testid="einst-eigen-grundton" value={t.eigen.grundton} onInput={(x) => eigeneWeltAendern(t.eigen!.id, { grundton: (x.currentTarget as HTMLInputElement).value })} />
            </Zeile>
            <Zeile name={tr("Diese Welt löschen")}>
              {loeschen === t.eigen.id ? (
                <>
                  <button type="button" class="e-klein warn" data-testid="einst-eigen-loeschen-ja" onClick={() => (eigeneWeltLoeschen(t.eigen!.id), setLoeschen(null))}>
                    {tr`Ja, „${t.eigen.name}“ löschen`}
                  </button>
                  <button type="button" class="e-klein" onClick={() => setLoeschen(null)}>
                    {tr("Behalten")}
                  </button>
                </>
              ) : (
                <button type="button" class="e-klein" data-testid="einst-eigen-loeschen" onClick={() => setLoeschen(t.eigen!.id)}>
                  {tr("Löschen …")}
                </button>
              )}
            </Zeile>
          </div>
        )}
        <Zeile name={tr("Akzentfarbe")} hilfe={t.eigen ? tr("Auswahl, Hervorhebung und Knöpfe dieser eigenen Welt") : tr("Auswahl, Hervorhebung und Knöpfe – gilt für diese Farbwelt")}>
          <input type="color" data-testid="einst-akzent" value={akzentWert} onInput={(x) => themaSetzen({ akzent: (x.currentTarget as HTMLInputElement).value })} />
          {t.akzent && !t.eigen && (
            <button type="button" class="e-klein" data-testid="einst-akzent-standard" onClick={() => themaSetzen({ akzent: null })}>
              {tr("Welt-Standard")}
            </button>
          )}
        </Zeile>
        <Zeile name={tr("3D-Fläche")} hilfe={tr("Die Farbe hinter dem Modell – gilt für diese Farbwelt")}>
          <span class="e-vorschlaege">
            {info.hintergruende.map((h) => (
              <button key={h} type="button" class={`e-farbe${flaeche === h ? " an" : ""}`} style={{ background: h }} title={h} aria-label={tr`3D-Fläche ${h}`} data-testid={`einst-flaeche-${h.slice(1)}`} onClick={() => themaSetzen({ hintergrund: h })} />
            ))}
          </span>
          <input type="color" data-testid="einst-hintergrund" value={flaeche} onInput={(x) => themaSetzen({ hintergrund: (x.currentTarget as HTMLInputElement).value })} />
          {(t.eigen ? t.eigen.hintergrund : t.farben?.hintergrund) && (
            <button type="button" class="e-klein" data-testid="einst-hintergrund-standard" onClick={() => themaSetzen({ hintergrund: null })}>
              {tr("Welt-Standard")}
            </button>
          )}
        </Zeile>
        <Zeile name={tr("Speed-Lines")} hilfe={info.speedLines ? tr("Weiße Striche am Rand der 3D-Fläche") : tr`Diese Farbwelt hat keine Speed-Lines (nur „${FARBWELT.lavendel.name}“)`}>
          <label class="e-schalter" title={info.speedLines ? "" : tr("Diese Farbwelt hat keine Speed-Lines")}>
            <input type="checkbox" data-testid="einst-speedlines" checked={info.speedLines && t.speedLines} disabled={!info.speedLines} onChange={(x) => themaSetzen({ speedLines: (x.currentTarget as HTMLInputElement).checked })} />
            <span class="e-schiene" aria-hidden="true" />
            {info.speedLines && t.speedLines ? tr("an") : tr("aus")}
          </label>
        </Zeile>
      </Gruppe>
      <Gruppe titel={AUSSEHEN_GRUPPEN.groesse.titel()} suchtext={AUSSEHEN_GRUPPEN.groesse.suchtext} anfrage={anfrage}>
        <Zeile name={tr("UI-Skalierung")} hilfe={tr("Das ganze Fenster größer oder kleiner – wie der Zoom im Browser")}>
          <Wahl werte={UI_SKALIERUNG.stufen.map(String) as readonly string[]} wert={String(e.uiSkalierung)} setzen={(v) => einstellen("uiSkalierung", Number(v))} name={(v) => `${Math.round(Number(v) * 100)} %`} testid="einst-skalierung" />
        </Zeile>
        <Zeile name={tr("Schriftgröße")} hilfe={tr("Nur die Schrift – Leisten und Abstände bleiben")}>
          <Wahl werte={SCHRIFT_GROESSE.stufen.map(String) as readonly string[]} wert={String(e.schriftGroesse)} setzen={(v) => einstellen("schriftGroesse", Number(v))} name={(v) => SCHRIFT_NAMEN[v] ?? `${Math.round(Number(v) * 100)} %`} testid="einst-schrift" />
        </Zeile>
      </Gruppe>
      <Gruppe titel={AUSSEHEN_GRUPPEN.anordnung.titel()} suchtext={AUSSEHEN_GRUPPEN.anordnung.suchtext} anfrage={anfrage}>
        <div class="e-anordnungen" role="radiogroup" aria-label={tr("Anordnung")}>
          {ANORDNUNG_LISTE.map((v) => (
            <button key={v.id} type="button" role="radio" aria-checked={anordnung === v.id} class={`e-preset e-anordnung-karte${anordnung === v.id ? " an" : ""}`} data-testid={`einst-anordnung-${v.id}`} onClick={() => anordnungSetzen(v.id)}>
              <AnordnungBild id={v.id} />
              <span class="e-p-name">{v.name}</span>
              <span class="e-p-text">{v.text}</span>
            </button>
          ))}
        </div>
      </Gruppe>
      <Gruppe titel={AUSSEHEN_GRUPPEN.maus.titel()} suchtext={AUSSEHEN_GRUPPEN.maus.suchtext} anfrage={anfrage}>
        <div class="e-maus" role="radiogroup" aria-label={tr("Maus-Navigation")}>
          {MAUS_PRESETS.map((p) => (
            <button key={p} type="button" role="radio" aria-checked={maus === p} class={`e-preset e-maus-karte${maus === p ? " an" : ""}`} data-testid={`einst-maus-${p}`} onClick={() => einstellen("maus", p)}>
              <MausBild preset={p} />
              <span class="e-maus-text">
                <span class="e-p-name">{PRESET_NAMEN[p].name}</span>
                <span class="e-p-text">{PRESET_NAMEN[p].text}</span>
              </span>
            </button>
          ))}
        </div>
      </Gruppe>
      <Gruppe titel={AUSSEHEN_GRUPPEN.fang.titel()} suchtext={AUSSEHEN_GRUPPEN.fang.suchtext} anfrage={anfrage}>
        <Zeile name={tr("Fangen")} hilfe={tr("Punkte, Schnitte, Kanten, Flächen und Hilfslinien – Strg hält den Fang an, auch beim Ziehen")}>
          <Schalter k="fangen" text={e.fangen ? tr("an") : tr("aus (nur Raster)")} />
        </Zeile>
        <Zeile name={tr("Fangarten")} hilfe={tr("Einzeln abschaltbar; ein Befehl kann sie weiter einschränken (Bohrung: nur Zentren)")}>
          <span class="e-haken-liste">
            {FANG_ARTEN.map((art) => (
              <label key={art} class="e-haken">
                <input
                  type="checkbox"
                  data-testid={`einst-fang-${art}`}
                  checked={e.fangArten[art] !== false}
                  onChange={(x) => einstellen("fangArten", { ...e.fangArten, [art]: (x.currentTarget as HTMLInputElement).checked })}
                />
                {fangName(art)}
              </label>
            ))}
          </span>
        </Zeile>
        <Zeile name={tr("Fangradius")} hilfe={tr("So nah muss der Zeiger an einem Punkt sein (6–30 px)")}>
          <Zahl k="fangRadius" einheit="px" />
        </Zeile>
        <Zeile name={tr("Fangschritt")} hilfe={tr("Gefangen wird in der Zeichenebene, relativ zu ihrem Ursprung")}>
          <Zahl k="raster" einheit="mm" schritt={0.5} testid="einst-fang-raster" />
        </Zeile>
      </Gruppe>
    </>
  );
}

// ── Tastenkürzel ───────────────────────────────────────────────────────────────────────────────────────────────
// Namen der Aktionen ohne Katalog-Eintrag (tastatur.ts AKTIONEN) – gemeinsam mit der Hilfe (Tastenkürzel-Abschnitt)
export { AKTION_NAMEN };
const EBENE_NAME: Record<Ebene, string> = { global: tr("immer"), ansicht: tr("ohne Befehl"), befehl: tr("im Befehl") };

export interface TastenZeile {
  befehl: string;
  ebene: Ebene;
  name: string;
}
// Alle belegbaren Zeilen: Standard (ohne die Befehls-Ebene: Enter, Esc, Tab, x/y/z gehören dem Rahmen) und jeder
// angemeldete Befehl ohne Standardtaste (neu belegt gilt er „ohne Befehl“)
export function tastenZeilen(): TastenZeile[] {
  const zeilen = new Map<string, TastenZeile>();
  const name = (id: string) => befehl(id)?.name ?? AKTION_NAMEN[id] ?? id;
  for (const s of standardBelegung()) if (s.ebene !== "befehl") zeilen.set(`${s.ebene}|${s.befehl}`, { befehl: s.befehl, ebene: s.ebene, name: name(s.befehl) });
  if (!zeilen.has("global|datei.projekte")) zeilen.set("global|datei.projekte", { befehl: "datei.projekte", ebene: "global", name: name("datei.projekte") });
  const mitTaste = new Set(standardBelegung().map((s) => s.befehl));
  for (const b of alleBefehle()) if (!mitTaste.has(b.id) && !b.id.startsWith("test.")) zeilen.set(`ansicht|${b.id}`, { befehl: b.id, ebene: "ansicht", name: b.name });
  return [...zeilen.values()].sort((a, b) => (a.ebene === b.ebene ? a.name.localeCompare(b.name, "de") : a.ebene === "global" ? -1 : 1));
}

interface Erfasst {
  zeile: TastenZeile;
  taste: string | null; // null: wartet auf die Taste
  konflikte: Konflikt[];
  zuruecksetzen?: boolean; // ↺: die Standardtaste hat inzwischen ein anderer
}
const konfliktText = (k: Konflikt, z: TastenZeile) => {
  const anderer = k.a.befehl === z.befehl && k.a.ebene === z.ebene ? k.b : k.a;
  return `${befehl(anderer.befehl)?.name ?? AKTION_NAMEN[anderer.befehl] ?? anderer.befehl} (${EBENE_NAME[anderer.ebene]})`;
};

function Tastenkuerzel({ globalSuche }: { globalSuche?: string }) {
  const [suche, setSuche] = useState("");
  const [erfasst, setErfasst] = useState<Erfasst | null>(null);
  const eigene = einstellungen.value.tasten as readonly Belegung[];
  const wirksam = belegung.value;
  // Taste erfassen: vor allen anderen (Erfassungsphase), Esc bricht ab, reine Zusatztasten zählen nicht. Layout-Effekt:
  // angemeldet, bevor die nächste Taste kommt (ein normaler Effekt liefe erst nach dem Zeichnen)
  useLayoutEffect(() => {
    if (!erfasst || erfasst.taste !== null) return;
    const taste = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setErfasst(null);
      let t: string | null = null;
      try {
        t = ausEreignis(e);
      } catch {
        t = null;
      }
      if (!t) return;
      const k = konflikteVon(tasteSetzen(eigene, erfasst.zeile.befehl, erfasst.zeile.ebene, t), erfasst.zeile.befehl, erfasst.zeile.ebene);
      if (k.length === 0) {
        tastenSetzen(tasteSetzen(eigene, erfasst.zeile.befehl, erfasst.zeile.ebene, t));
        setErfasst(null);
      } else setErfasst({ ...erfasst, taste: t, konflikte: k });
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [erfasst, eigene]);
  const s = (globalSuche ?? suche).trim().toLowerCase();
  const alle = tastenZeilen().filter((z) => !s || z.name.toLowerCase().includes(s) || z.befehl.includes(s) || tastenFuer(wirksam, z.befehl, z.ebene).some((t) => t.toLowerCase().includes(s)));
  const zeilen = globalSuche ? alle.slice(0, 25) : alle;
  if (globalSuche && zeilen.length === 0) return null;
  return (
    <>
      {!globalSuche && (
        <div class="e-tasten-kopf">
          <input type="search" class="e-suche" placeholder={tr("Befehl oder Taste suchen …")} value={suche} onInput={(e) => setSuche((e.currentTarget as HTMLInputElement).value)} data-testid="einst-tasten-suche" />
          <span class="e-hilfe">{tr("Klick auf die Taste, dann die neue drücken · Esc bricht ab")}</span>
        </div>
      )}
      {erfasst && erfasst.taste !== null && (
        <div class="e-konflikt" role="alert" data-testid="einst-konflikt">
          <span>
            <b>{tasteAnzeige(erfasst.taste)}</b> {tr("gehört schon")} {erfasst.konflikte.map((k) => konfliktText(k, erfasst.zeile)).join(", ")}.
          </span>
          {erfasst.konflikte.some((k) => k.a.ebene === "befehl" || k.b.ebene === "befehl") ? (
            <span class="e-hilfe">{tr("Tasten im Befehl (Enter, Esc, Tab, X/Y/Z) lassen sich nicht vergeben.")}</span>
          ) : (
            <button type="button" class="primaer" data-testid="einst-konflikt-ersetzen" onClick={() => {
                const { befehl: b, ebene: eb } = erfasst.zeile;
                tastenSetzen(erfasst.zuruecksetzen ? zuruecksetzenUebernehmen(eigene, b, eb) : tasteUebernehmen(eigene, b, eb, erfasst.taste!));
                setErfasst(null);
              }}>
              {tr("Dort entfernen und hier setzen")}
            </button>
          )}
          <button type="button" onClick={() => setErfasst(null)}>
            {tr("Abbrechen")}
          </button>
        </div>
      )}
      <div class="e-tasten" role="table" aria-label={tr("Tastenkürzel")}>
        {zeilen.map((z) => {
          const tasten = tastenFuer(wirksam, z.befehl, z.ebene);
          const eigen = eigene.some((x) => x.befehl === z.befehl && x.ebene === z.ebene);
          const wartet = erfasst?.zeile.befehl === z.befehl && erfasst.zeile.ebene === z.ebene && erfasst.taste === null;
          return (
            <div key={`${z.ebene}|${z.befehl}`} class={`e-t-zeile${eigen ? " eigen" : ""}`} role="row" data-testid={`einst-taste-${z.befehl}`}>
              <span class="e-t-name" role="cell" title={z.befehl}>
                {z.name}
              </span>
              <span class="e-t-ebene" role="cell">
                {EBENE_NAME[z.ebene]}
              </span>
              <span role="cell">
                <button type="button" class={`e-t-taste${wartet ? " wartet" : ""}`} data-testid={`einst-taste-knopf-${z.befehl}`} onClick={() => setErfasst({ zeile: z, taste: null, konflikte: [] })}>
                  {wartet ? tr("Taste drücken …") : tasten.length ? tasten.map((t) => <kbd key={t}>{tasteAnzeige(t)}</kbd>) : <span class="e-t-keine">—</span>}
                </button>
              </span>
              <span class="e-t-aktionen" role="cell">
                {tasten.length > 0 && (
                  <button type="button" class="e-klein" title={tr("Keine Taste")} onClick={() => tastenSetzen(tasteSetzen(eigene, z.befehl, z.ebene, ""))}>
                    ✕
                  </button>
                )}
                {eigen && (
                  <button type="button" class="e-klein" title={tr("Standard")} data-testid={`einst-taste-standard-${z.befehl}`} onClick={() => {
                      // Zurück auf den Standard nur ohne Konflikt – sonst dieselbe Rückfrage wie beim Belegen
                      const k = konflikteVon(tasteZuruecksetzen(eigene, z.befehl, z.ebene), z.befehl, z.ebene);
                      if (k.length === 0) tastenSetzen(tasteZuruecksetzen(eigene, z.befehl, z.ebene));
                      else setErfasst({ zeile: z, taste: k[0].taste, konflikte: k, zuruecksetzen: true });
                    }}>
                    ↺
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ── Fenster ────────────────────────────────────────────────────────────────────────────────────────────────────
const RESET_TEXT: Record<Bereich, string | null> = { allgemein: tr("Allgemein zurücksetzen"), aussehen: tr("Aussehen zurücksetzen"), tasten: tr("Alle Tastenkürzel zurücksetzen"), plugins: null };

export function EinstellungenFenster() {
  const bereich = einstellungenOffen.value;
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [suche, setSuche] = useState("");
  const fenster = useRef<HTMLDivElement>(null);
  const zug = useRef<{ dx: number; dy: number } | null>(null);
  useEffect(() => {
    if (!bereich) {
      setSuche("");
      return;
    }
    // Fokus ins Fenster, damit Esc und Tab gleich hier landen
    if (!fenster.current?.contains(document.activeElement)) fenster.current?.focus();
  }, [bereich !== null]);
  if (!bereich) return null;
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
  const schliessen = () => (einstellungenOffen.value = null);
  const q = suche.trim().toLowerCase();
  const hatAllgemein = q !== "" && Object.values(ALLGEMEIN_GRUPPEN).some((g) => passtSuche(q, g.titel(), g.suchtext));
  const hatAussehen = q !== "" && Object.values(AUSSEHEN_GRUPPEN).some((g) => passtSuche(q, g.titel(), g.suchtext));
  const hatTasten = q !== "" && tastenZeilen().some((z) => z.name.toLowerCase().includes(q) || z.befehl.includes(q) || tastenFuer(belegung.value, z.befehl, z.ebene).some((t) => t.toLowerCase().includes(q)));
  const hatTreffer = hatAllgemein || hatAussehen || hatTasten;
  return (
    <div
      ref={fenster}
      class="rahmen-fenster einstellungen"
      role="dialog"
      aria-label={tr("Einstellungen")}
      tabIndex={-1}
      data-testid="einstellungen"
      style={pos ? { left: `${pos.x}px`, top: `${pos.y}px`, transform: "none" } : undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (suche.trim()) setSuche("");
        else schliessen();
      }}
    >
      <header class="e-kopf" onPointerDown={ziehen} onPointerMove={bewegen} onPointerUp={() => (zug.current = null)}>
        <span class="e-titel">{tr("Einstellungen")}</span>
        <label class="e-kopf-suche">
          <span class="e-kopf-lupe" aria-hidden="true">⌕</span>
          <input
            type="search"
            class="e-suche-global"
            data-testid="einst-suche"
            placeholder={tr("Einstellung suchen …")}
            value={suche}
            onInput={(e) => setSuche((e.currentTarget as HTMLInputElement).value)}
          />
          {suche && (
            <button type="button" class="e-suche-leeren" data-testid="einst-suche-leeren" aria-label={tr("Suche leeren")} onClick={() => setSuche("")}>
              ✕
            </button>
          )}
        </label>
        <button type="button" class="e-zu" onClick={schliessen} aria-label={tr("Schließen")} data-testid="einstellungen-zu">
          ✕
        </button>
      </header>
      <div class="e-koerper">
        <nav class="e-bereiche" aria-label={tr("Bereiche")}>
          {BEREICHE.map((b) => (
            <button
              key={b.id}
              type="button"
              class={`${!q && bereich === b.id ? "an" : ""}${b.unter ? " unter" : ""}`}
              data-testid={`einst-bereich-${b.id}`}
              onClick={() => {
                setSuche("");
                einstellungenOffen.value = b.id;
              }}
            >
              <span class="e-b-symbol" aria-hidden="true">{b.symbol}</span>
              <span class="e-b-text">
                <span class="e-b-name">{b.name}</span>
                <span class="e-b-kurz">{b.kurz}</span>
              </span>
            </button>
          ))}
        </nav>
        <section class="e-inhalt">
          {q ? (
            hatTreffer ? (
              <>
                {hatAllgemein && (
                  <div class="e-such-bereich">
                    <div class="e-such-titel">{tr("Allgemein")}</div>
                    <Allgemein anfrage={q} />
                  </div>
                )}
                {hatAussehen && (
                  <div class="e-such-bereich">
                    <div class="e-such-titel">{tr("Aussehen & Bedienung")}</div>
                    <Aussehen anfrage={q} />
                  </div>
                )}
                {hatTasten && (
                  <div class="e-such-bereich">
                    <div class="e-such-titel">{tr("Tastenkürzel")}</div>
                    <Tastenkuerzel globalSuche={q} />
                  </div>
                )}
              </>
            ) : (
              <div class="e-suche-leer" data-testid="einst-suche-leer">
                {tr`Keine Einstellung zu „${suche.trim()}“ gefunden`}
              </div>
            )
          ) : (
            <>
              {bereich === "allgemein" ? <Allgemein /> : bereich === "aussehen" ? <Aussehen /> : bereich === "plugins" ? <PluginRegal /> : <Tastenkuerzel />}
              {RESET_TEXT[bereich] && (
                <div class="e-reset">
                  <button type="button" data-testid={`einst-reset-${bereich}`} onClick={() => bereichZuruecksetzen(bereich)}>
                    {RESET_TEXT[bereich]}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

