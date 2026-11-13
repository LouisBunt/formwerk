// Fernsteuerung in der Oberfläche 2.0 (kritik §4.8): verbindet den Port des Hauptprozesses (das Preload reicht ihn
// weiter wie den Kern-Port), meldet die Methoden an – Szene, Auswahl, Verlauf, Projekt … aus fern/methoden-szene.ts,
// die Fern-Befehle (befehl.*) aus fern/methoden-befehl.ts, Objekt ändern und Stapel aus fern/methoden-stapel.ts,
// Kamera und Bild hier, weil sie die 3D-Ansicht brauchen –
// und sammelt Seitenfehler als Meldungen. Geht eine Verbindung weg, endet ihr offener Fernbefehl mit ihr.
// Nutzer und Fernsteuerung arbeiten nebeneinander: ändernde Fern-Aufrufe laufen nacheinander (Sperre im Verteiler,
// `fernBelegt` zeigt sie an), die Oberfläche bleibt bedienbar und Louis kann zuschauen.
// Lädt die Seite neu, fordert die neue einen neuen Port an; offene Aufrufe beendet der Hauptprozess.

import { effect } from "@preact/signals";
import { Abbruch } from "../befehle/rahmen.ts";
import { erzeugerMethodenAnmelden } from "../erzeuger/ablauf.ts";
import { fernClientsMelden, methodenBefehlAnmelden } from "../fern/methoden-befehl.ts";
import { idsPruefen, meldungAufnehmen, methodenSzeneAnmelden } from "../fern/methoden-szene.ts";
import { bildOptionenAufloesen, hervorhebungAufloesen } from "../fern/bildoptionen.ts";
import { einstellen, einstellungen } from "../zustand/einstellungen.ts";
import { hervorhebungAnbringen, pruefbildAufnehmen } from "./ansicht/pruefbild.ts";
import { methodenMessenAnmelden } from "../fern/methoden-messen.ts";
import { methodenKollisionAnmelden } from "../fern/methoden-kollision.ts";
import { methodenLiveAnmelden } from "../fern/methoden-live.ts";
import { liveAppStarten } from "./live/start.ts";
import { methodenRezeptAnmelden } from "../fern/methoden-rezept.ts";
import { aufnahmeAnmelden } from "../fern/methoden-rezept-aufnahme.ts";
import { regalEinrichten } from "./regal.ts";
import { methodenStapelAnmelden } from "../fern/methoden-stapel.ts";
import type { FernClientInfo, KameraBild, PortAnKleber, PortAnOberflaeche, Vec3 } from "../fern/protokoll.ts";
import { VORGABEN } from "../fern/protokoll.ts";
import { ausfuehren, FernFehler, type FernKontext, fehlerBild, fernClients, internAnmelden, methodeAnmelden, paramsGeprueft } from "../fern/verteiler.ts";
import type { KameraStand } from "./ansicht/ansicht2.ts";
import { aktiveAnsicht2, zeichnet } from "./ansicht/bindung2.ts";
import { regionenRechnen } from "./regionen.ts";
import { kernBereit, stand } from "./zustand.ts";
import { importFern } from "../werkzeuge/datei.ts";
import { startprojektEinhaengen } from "./startprojekt.ts";

const RUHE_MS = 10_000; // so lange wartet ein Bild darauf, dass alles gezeichnet ist – dann nimmt es, was da ist

const r6 = (v: number) => {
  const x = Math.round(v * 1e6) / 1e6;
  return Object.is(x, -0) ? 0 : x;
};
const v6 = (v: Vec3): Vec3 => [r6(v[0]), r6(v[1]), r6(v[2])];
const kameraBild = (k: KameraStand): KameraBild => ({ position: v6(k.position), ziel: v6(k.ziel), oben: v6(k.oben), fov: r6(k.fov), ...(k.ansicht && { ansicht: k.ansicht }) });

function ansicht() {
  const a = aktiveAnsicht2();
  if (!a) throw new FernFehler("kein_fenster", "Die 3D-Ansicht ist nicht bereit", { hinweis: "Die Oberfläche baut sich noch auf – gleich noch einmal versuchen" });
  return a;
}

// Neue Körper werden erst tesselliert, dann gezeichnet: ein Bild direkt nach einem Befehl wartet darauf
async function gezeichnet(signal: AbortSignal): Promise<void> {
  const ende = Date.now() + RUHE_MS;
  let ruhig = 0;
  while (ruhig < 2 && Date.now() < ende) {
    if (signal.aborted) throw signal.reason;
    ruhig = zeichnet.peek() === 0 && !regionenRechnen.peek() ? ruhig + 1 : 0;
    await new Promise((r) => setTimeout(r, 16));
  }
}

function ansichtMethodenAnmelden() {
  methodeAnmelden("ansicht.kamera", async (p) => {
    const a = ansicht();
    if (Array.isArray(p.einpassen)) await idsPruefen(p.einpassen);
    const setzen = p.ansicht !== undefined || p.position !== undefined || p.ziel !== undefined || (p.einpassen !== undefined && p.einpassen !== false);
    return kameraBild(setzen ? await a.kameraSetzen(p, p.uebergang === true) : a.kameraLesen());
  });

  // F12 D4: Prüfbild – Kacheln, Ortho mit mm/px, Isolieren, Hervorheben, Schnitt, Gelenk, Gitter, Lineal, Maße; Standard
  // 640×480 (≈ 410 Bild-Token), raster bzw. Kacheln 1024×768 (F12 §2.5). Louis' Kamera und Auswahl bleiben.
  internAnmelden("_intern.bild", true, async (roh, kx) => {
    const p = paramsGeprueft("ansicht.bild", (roh as { params?: unknown } | null)?.params);
    const a = ansicht();
    const o = await bildOptionenAufloesen(p, kx);
    await gezeichnet(kx.signal);
    const standBild = stand.peek(); // die Szene, wie sie gezeichnet ist
    const r = await pruefbildAufnehmen(a.pruefbildZugang(), o);
    const kacheln = r.kacheln.map((k) => ({ ...k, kamera: kameraBild(k.kamera) }));
    return { png: r.png, breite: r.breite, hoehe: r.hoehe, kamera: kacheln.length === 1 ? kacheln[0]!.kamera : kameraBild(a.kameraLesen()), kacheln, stand: standBild, ...(r.warnungen.length && { warnungen: r.warnungen }) };
  });

  // F12 D4: Louis' Ansicht – Ortho/Raster (Einstellungen wie das Menü Ansicht), eine Hervorhebung für dauerS
  methodeAnmelden("ansicht.anzeige", async (p, kx) => {
    const a = ansicht();
    const warnungen: string[] = [];
    if (p.projektion !== undefined) einstellen("ortho", p.projektion === "ortho");
    if (p.raster !== undefined) einstellen("rasterZeigen", p.raster);
    if (p.projektion !== undefined || p.raster !== undefined) warnungen.push("Ortho und Raster sind gespeichert – sichtbar wirken sie mit F13 (unendliches Raster, Ortho-Kamera)");
    if (p.lineal !== undefined || p.masse !== undefined) warnungen.push("Lineal und Maße in der Ansicht kommen mit F13 – im Prüfbild gibt es sie schon (formwerk_bild {lineal, masse})");
    let bisMs: number | undefined;
    let hervorgehoben: number | undefined;
    if (p.hervorheben) {
      const hv = await hervorhebungAufloesen(p.hervorheben, kx);
      hervorhebungWeg?.();
      const schritte: (() => void)[] = [];
      const z = a.pruefbildZugang();
      const linien = hervorhebungAnbringen(z, hv, { dazu: (f) => schritte.push(f) });
      for (const m of linien) m.resolution.set(z.container.clientWidth || 1, z.container.clientHeight || 1);
      const dauer = (p.dauerS ?? VORGABEN.anzeigeS) * 1000;
      const uhr = setTimeout(() => hervorhebungWeg?.(), dauer);
      hervorhebungWeg = () => {
        clearTimeout(uhr);
        for (const f of schritte.reverse()) f();
        hervorhebungWeg = null;
      };
      hervorgehoben = hv.objekte.length + [...hv.flaechen.values(), ...hv.kanten.values()].reduce((x, t) => x + t.length, 0);
      bisMs = dauer;
    }
    const e = einstellungen.peek();
    return { projektion: e.ortho ? "ortho" : "perspektive", raster: e.rasterZeigen, ...(hervorgehoben !== undefined && { hervorgehoben, bisMs }), ...(warnungen.length && { warnungen }) };
  });
}

// Eine Hervorhebung in Louis' Ansicht (ansicht.anzeige) – eine neue ersetzt die alte
let hervorhebungWeg: (() => void) | null = null;

// ── Port ─────────────────────────────────────────────────────────────────────────────────────────────────

let port: MessagePort | null = null;
const laufend = new Map<number, AbortController>();

function senden(p: MessagePort, m: PortAnKleber) {
  try {
    p.postMessage(m);
  } catch (e) {
    // z. B. ein Ergebnis, das sich nicht klonen lässt – der Aufruf soll trotzdem eine Antwort bekommen
    if (m.art === "ergebnis") p.postMessage({ art: "fehler", nr: m.nr, kuerzel: "intern", text: `Ergebnis nicht übertragbar: ${e instanceof Error ? e.message : String(e)}` } satisfies PortAnKleber);
  }
}

async function anfrageBearbeiten(p: MessagePort, m: Extract<PortAnOberflaeche, { art: "anfrage" }>) {
  const steuerung = new AbortController();
  laufend.set(m.nr, steuerung);
  const client: FernClientInfo = { id: m.client?.id ?? 0, name: m.client?.name ?? "unbekannt", cwd: m.client?.cwd ?? null };
  // F12 B5: Fortschritt über den Port – der Kleber reicht ihn als $/fortschritt an die Verbindung weiter
  const fortschritt = (anteil: number | undefined, text: string) => {
    if (!steuerung.signal.aborted) senden(p, { art: "fortschritt", nr: m.nr, ...(anteil !== undefined && { anteil }), text });
  };
  const kx: FernKontext = { methode: m.methode, signal: steuerung.signal, client, zeitlimitMs: m.zeitlimitMs ?? 0, fortschritt };
  try {
    const ergebnis = await ausfuehren(m.methode, m.params, kx);
    senden(p, { art: "ergebnis", nr: m.nr, ergebnis });
  } catch (e) {
    const f = fehlerBild(e, steuerung.signal);
    if (f.kuerzel === "intern") console.error(`[fern] ${m.methode}:`, e);
    senden(p, { art: "fehler", nr: m.nr, kuerzel: f.kuerzel, text: f.text, ...(f.daten && { daten: f.daten }) });
  } finally {
    laufend.delete(m.nr);
  }
}

function verbinden(neu: MessagePort) {
  port?.close();
  for (const s of laufend.values()) s.abort(new Abbruch("client")); // die Antworten nähme niemand mehr an
  laufend.clear();
  port = neu;
  neu.onmessage = (e: MessageEvent<PortAnOberflaeche>) => {
    const m = e.data;
    if (port !== neu || !m || typeof m !== "object") return;
    if (m.art === "anfrage") void anfrageBearbeiten(neu, m);
    else if (m.art === "abbrechen") laufend.get(m.nr)?.abort(new Abbruch(m.grund));
    else if (m.art === "clients") {
      const alt = new Set(fernClients.peek().map((c) => c.name));
      const jetzt = new Set(m.clients.map((c) => c.name));
      for (const n of jetzt) if (!alt.has(n) && n !== "unbekannt") meldungAufnehmen("info", "fern", `Verbunden: ${n}`);
      for (const n of alt) if (!jetzt.has(n) && n !== "unbekannt") meldungAufnehmen("info", "fern", `Getrennt: ${n}`);
      // Ein offener Fernbefehl gehört seiner Verbindung: ist sie weg, wartete er sonst bis zur Frist auf Antworten,
      // die nie kommen – und sperrte so lange alle anderen Clients
      fernClientsMelden(m.clients);
      fernClients.value = m.clients;
    }
  };
  neu.start();
  senden(neu, { art: "bereit", bereit: kernBereit.peek() });
}

let gestartet = false;
// Einmal nach dem Rendern der Oberfläche. Im reinen Browser (ohne Preload) gibt es keine Fernsteuerung.
export function fernsteuerungStarten(): void {
  if (gestartet || typeof window === "undefined" || !window.formwerk) return;
  gestartet = true;
  methodenSzeneAnmelden({ nachLaden: () => setTimeout(() => aktiveAnsicht2()?.alles(), 300) });
  methodenBefehlAnmelden(); // nach katalogAnmelden (start.tsx): hängt auch die Skript-Hilfen an die Befehle
  methodenStapelAnmelden(); // F12 B: objekt.aendern, stapel.ausfuehren
  methodenRezeptAnmelden(); // F12 F: Rezepte
  aufnahmeAnmelden(); // F12 F2: rezept.aufnehmen/beenden
  regalEinrichten(); // Rezept-Regal im Nutzerordner (Preload)
  methodenMessenAnmelden(); // F12 D3: messen
  methodenKollisionAnmelden(); // 1.1: kollisionen.pruefen
  ansichtMethodenAnmelden();
  erzeugerMethodenAnmelden(); // erzeuger.setzen (G1)
  methodenLiveAnmelden(); // F12 E5: live.lesen/setzen/auftrag/freigeben/uebergabe (auch in der unsichtbaren Instanz: aktiv false)
  liveAppStarten(); // Zeiger, Schrittleiste, Haken im Verteiler – nur in Louis' Fenster
  startprojektEinhaengen(); // `formwerk teil.3mf`, Doppelklick, zweiter Start mit Datei – nur in Louis' Fenster
  internAnmelden("_intern.dateiImport", true, importFern); // datei.importieren (werkzeuge/datei.ts)
  window.addEventListener("error", (e) => meldungAufnehmen("fehler", "seite", String(e.message)));
  window.addEventListener("unhandledrejection", (e) => meldungAufnehmen("fehler", "seite", String(e.reason?.message ?? e.reason)));
  effect(() => {
    const bereit = kernBereit.value;
    if (port) senden(port, { art: "bereit", bereit });
  });
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    if (e.data?.formwerkFern === "port" && e.ports[0]) verbinden(e.ports[0]);
  });
  window.postMessage({ formwerkFern: "verbinden" }, window.location.origin);
}
