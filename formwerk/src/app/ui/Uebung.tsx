// Karte der Mitmach-Übung „Dein erstes Teil“ (app/hilfe/uebung.ts): links unten über der Ansicht, immer genau ein
// Schritt mit Zähler „3 / 9“, ein Rahmen um das Ziel des Schritts (erstes sichtbares aus `zeigt`, sonst keiner) und
// „Übung beenden“ als Weg heraus in jedem Schritt. Ging die Übung zurück, weil in der Szene etwas fehlt oder das gebohrte
// Teil zerfallen ist, oder wartet sie auf die Fernsteuerung, sagt die Karte das über dem Schritt. Sie sperrt nichts, fängt
// keine Tasten und nimmt den Fokus nicht weg. Am Ende „Geschafft!“ mit „Fertig“ – und dem Unterschied zwischen der Datei
// für den Slicer und dem Projekt.

import { computed, type ReadonlySignal, signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { aktiv, anforderung, zuletzt } from "../../befehle/rahmen.ts";
import { exportGeschrieben } from "../../export/befehl.ts";
import type { Handle } from "../../kern2/protokoll.ts";
import { schrittFuer, type Stuecke, type UebungGrund, uebungBeenden, uebungBeobachten, uebungGrund, type UebungsSchritt, uebungsSchritte, uebungStand, uebungWartet } from "../hilfe/uebung.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { infoFertig, infoVon, lokaleHuelleFertig } from "../infos.ts";
import { zustand } from "../zustand.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { tourZiel } from "./Einfuehrung.tsx";
import { HilfeText } from "./Hilfe.tsx";
import { tr } from "../../sprache/sprache.ts";
import "../../stil/uebung.css";

const RAND = 6; // px Luft um das hervorgehobene Element
const ABSTAND = 12; // px Abstand der Karte zum Rand der Ansicht
const KARTE_BREITE = 340; // px wie im Stil
const KARTE_HOEHE = 140; // px angenommene Höhe, bis die Karte einmal gezeichnet ist

// Fehlt eine Anleitung oder ihr `warten`, gibt es keine Übung – die App läuft weiter
let SCHRITTE: UebungsSchritt[] = [];
try {
  SCHRITTE = uebungsSchritte();
} catch (f) {
  console.error(f);
}

// Links unten in der Ansicht – aber nie über der Leiste bzw. Karte des laufenden Befehls (Felder, „Anwenden“), den
// Inseln der Werkbank und dem hervorgehobenen Ziel: deckt die Karte dort etwas zu, rückt sie darüber; passt sie darüber nicht mehr in die
// Ansicht, steht sie oben in der Ansicht. Zeigt der Schritt auf die Ansicht selbst, soll dort geklickt werden (auf den
// Boden, auf das Teil): deckt die Karte unten diesen Bereich zu, steht sie oben in der Ansicht, wenn sie dort weniger davon deckt.
// Ohne Ansicht (oder ohne Fenster) die Lage aus dem Stil.
type Kasten = { left: number; top: number; right: number; bottom: number };
type Punkt = { x: number; y: number };
// Leiste bzw. Karte des laufenden Befehls; in der Werkbank die Inseln über der Ansicht (Werkzeuge, Zeichnen, Status)
const HINDERNISSE = [".befehlsleiste", ".befehl-panel", ".wb-insel", ".wb-karte", ".wb-status"] as const;
const ANSICHT_ZIEL = '[data-testid="ansicht"]';

// Konvexe Hülle (Andrew) von Bildpunkten – ein Teil von außen gesehen
function huelle(punkte: readonly Punkt[]): Punkt[] {
  const p = [...punkte].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const kreuz = (o: Punkt, a: Punkt, b: Punkt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const halb = (liste: readonly Punkt[]) => {
    const h: Punkt[] = [];
    for (const q of liste) {
      while (h.length >= 2 && kreuz(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...halb(p), ...halb([...p].reverse())];
}

// Liegt der Punkt im konvexen Vieleck (gleich ob die Ecken links- oder rechtsherum stehen)?
function innen(p: Punkt, v: readonly Punkt[]): boolean {
  if (v.length < 3) return false;
  let plus = false, minus = false;
  for (let i = 0; i < v.length; i++) {
    const a = v[i], b = v[(i + 1) % v.length];
    const k = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (k > 0) plus = true;
    else if (k < 0) minus = true;
  }
  return !(plus && minus);
}

/** Welcher Anteil (0 bis 1) des Rechtecks liegt über einem der konvexen Vielecke? Gemessen an einem Raster aus Stichpunkten. */
export function bedeckung(k: Kasten, vielecke: readonly (readonly Punkt[])[]): number {
  if (vielecke.length === 0) return 0;
  const N = 24, M = 10;
  let treffer = 0;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const p = { x: k.left + ((i + 0.5) / N) * (k.right - k.left), y: k.top + ((j + 0.5) / M) * (k.bottom - k.top) };
      if (vielecke.some((v) => innen(p, v))) treffer++;
    }
  return treffer / (N * M);
}

/**
 * Wo die Karte steht: `ansicht` ist der Bereich, in dem sie stehen darf, `hindernisse` liegen unter ihr nicht frei,
 * `klick` sind die Bereiche (Vielecke), auf die der Schritt klicken lässt – leer, wenn der Schritt nicht auf die Ansicht
 * zeigt. Ergebnis ist die Lage im Stil (left plus top oder bottom).
 */
export function kartePlatzieren(hoehe: number, u: { ansicht: Kasten; fenster: { breite: number; hoehe: number }; hindernisse: readonly Kasten[]; klick: readonly (readonly Punkt[])[] }): Record<string, string> {
  const { ansicht: r, fenster, hindernisse, klick } = u;
  const left = Math.max(0, r.left) + ABSTAND;
  const breite = Math.min(KARTE_BREITE, fenster.breite - 32);
  const oben = Math.max(0, r.top) + ABSTAND;
  const kasten = (unten: number): Kasten => ({ left, top: unten - hoehe, right: left + breite, bottom: unten });
  const trifft = (k: Kasten, h: Kasten) => h.left < k.right && k.left < h.right && h.top < k.bottom && k.top < h.bottom;
  let unten = Math.min(fenster.hoehe, r.bottom) - ABSTAND; // Unterkante der Karte
  // von unten nach oben: jedes Hindernis, das die Karte schneidet, schiebt sie über sich
  for (let runde = 0; runde <= hindernisse.length; runde++) {
    const k = hindernisse.find((h) => trifft(kasten(unten), h));
    if (!k) break;
    unten = k.top - ABSTAND;
  }
  const passtUnten = unten - hoehe >= oben; // passt sie noch in die Ansicht?
  const sitz = (u2: number) => ({ left: `${left}px`, bottom: `${fenster.hoehe - u2}px` });
  // `bottom: auto` hebt das `bottom` aus dem Stil auf – sonst würde die Karte bis dorthin gestreckt
  const ganzOben = { left: `${left}px`, top: `${oben}px`, bottom: "auto" };
  if (!passtUnten) return ganzOben;
  // Deckt die Karte dort zu, wo geklickt werden soll: oben in der Ansicht, wenn sie da weniger davon deckt und kein Hindernis
  const unten0 = bedeckung(kasten(unten), klick);
  if (unten0 > 0) {
    const k = kasten(oben + hoehe);
    if (bedeckung(k, klick) < unten0 && !hindernisse.some((h) => trifft(k, h))) return ganzOben;
  }
  return sitz(unten);
}

// Bereiche der Ansicht, auf die der Schritt klicken lässt: die Umrisse der sichtbaren Teile, ohne Teil die Mitte der Ansicht
function klickBereiche(r: DOMRect): Punkt[][] {
  const a = aktiveAnsicht2();
  const umrisse: Punkt[][] = [];
  if (a)
    for (const o of zustand.peek().szene.objekte.values()) {
      if (o.art !== "koerper" || o.sichtbar === false) continue;
      const h = lokaleHuelleFertig(o.handle);
      if (!h) continue;
      const m = o.platzierung;
      const bild: Punkt[] = [];
      for (let ecke = 0; ecke < 8; ecke++) {
        const p = [ecke & 1 ? h.max[0] : h.min[0], ecke & 2 ? h.max[1] : h.min[1], ecke & 4 ? h.max[2] : h.min[2]];
        const w = [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]) as [number, number, number];
        const q = a.projizieren(w);
        if (q) bild.push({ x: q.x, y: q.y });
      }
      if (bild.length) umrisse.push(huelle(bild));
    }
  if (umrisse.length) return umrisse;
  const mx = r.left + r.width / 2, my = r.top + r.height / 2, dx = r.width * 0.15, dy = r.height * 0.15;
  return [[{ x: mx - dx, y: my - dy }, { x: mx + dx, y: my - dy }, { x: mx + dx, y: my + dy }, { x: mx - dx, y: my + dy }]];
}

function kartenLage(hoehe: number, ziel: Element | null): Record<string, string> | undefined {
  if (typeof document === "undefined" || typeof window === "undefined") return undefined;
  const ansicht = document.querySelector<HTMLElement>(ANSICHT_ZIEL)?.getBoundingClientRect();
  if (!ansicht || ansicht.width < 2 || ansicht.height < 2) return undefined;
  const flaeche = (e: Element): Kasten | null => {
    const b = e.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? { left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height } : null;
  };
  const r: Kasten = { left: ansicht.left, top: ansicht.top, right: ansicht.right, bottom: ansicht.bottom };
  const breite = Math.min(KARTE_BREITE, window.innerWidth - 32);
  const links = Math.max(0, r.left) + ABSTAND, unten0 = Math.min(window.innerHeight, r.bottom) - ABSTAND;
  // Ein Ziel, das die Karte ganz umschließt (die Ansicht selbst), lässt sich nicht umgehen – es zählt nicht
  const umschliesst = (k: Kasten) => k.left <= links && links + breite <= k.right && k.top <= unten0 - hoehe && unten0 <= k.bottom;
  const zielFlaeche = ziel ? flaeche(ziel) : null;
  const hindernisse = [...HINDERNISSE.flatMap((sel) => [...document.querySelectorAll(sel)].map(flaeche)), zielFlaeche && !umschliesst(zielFlaeche) ? zielFlaeche : null].filter((k): k is Kasten => k !== null);
  const klick = ziel?.matches?.(ANSICHT_ZIEL) ? klickBereiche(ansicht) : [];
  return kartePlatzieren(hoehe, { ansicht: r, fenster: { breite: window.innerWidth, hoehe: window.innerHeight }, hindernisse, klick });
}

// Was die Karte über dem Schritt sagt, wenn die Übung zurückging bzw. wartet
export const GRUND_TEXT: Readonly<Record<UebungGrund | "wartet", string>> = {
  teil: tr("Dein Teil ist nicht mehr da. Aus Versehen gelöscht? Dann holt ↶ Rückgängig es zurück. Sonst bau es noch einmal:"),
  loch: tr("Dein Teil hat kein Loch mehr. Bohr es noch einmal:"),
  zerfallen: tr("Das Loch war zu breit und hat dein Teil in Stücke geteilt – klick auf ↶ Rückgängig und tipp danach einen kleineren Durchmesser:"),
  "weiter-teil": tr("Du hast schon ein Teil – die Übung macht mit ihm weiter."),
  "weiter-loch": tr("Dein Teil hat schon ein Loch – die Übung macht mit ihm weiter."),
  wartet: tr("Gerade arbeitet ein anderes Programm über die Fernsteuerung in Formwerk. Die Übung wartet, bis es fertig ist."),
};

const SZENE = computed(() => zustand.value.szene);

// Lose Stücke je Teil für die Übung (lochZerfallen): aus der Info des Kerns (app/infos.ts) – dieselbe Zahl, aus der
// „Geführt“ den Hinweis „Das Teil ist zerfallen“ macht. Gefragt wird nur nach gebohrten Teilen; fehlt die Info, holt die
// Karte sie, und mit der Antwort ändert sich das Signal – die Übung wertet neu aus. Scheitert die Anfrage (etwa nach
// einem Neustart des Kerns oder bei einem schon freigegebenen Teil), zählt das Teil als ein Stück: die Übung bleibt dann
// nie stehen. Woher die Info kommt, sagt `info` – in der App infoFertig und infoVon, im Test eingespielt.
const STUECKE_MAX = 500; // gemerkte Handles – Teile mit Loch, die während einer Übung entstehen
export interface StueckeInfo {
  fertig: (h: Handle) => { koerper: number } | undefined; // schon da (ohne Anfrage)
  von: (h: Handle) => Promise<{ koerper: number }>; // beim Kern anfragen
}
export function stueckeQuelle(info: StueckeInfo): ReadonlySignal<Stuecke> {
  const gemerkt = new Map<Handle, number>();
  const unterwegs = new Set<Handle>();
  const neu = signal(0);
  const merken = (h: Handle, n: number) => {
    unterwegs.delete(h);
    if (gemerkt.size >= STUECKE_MAX) gemerkt.delete(gemerkt.keys().next().value!);
    gemerkt.set(h, n);
    neu.value++;
  };
  return computed<Stuecke>(() => {
    void neu.value;
    return (h) => {
      const n = gemerkt.get(h) ?? info.fertig(h)?.koerper;
      if (n !== undefined || unterwegs.has(h)) return n;
      unterwegs.add(h);
      try {
        info.von(h).then((i) => merken(h, i.koerper), () => merken(h, 1));
      } catch {
        merken(h, 1);
        return 1;
      }
      return undefined;
    };
  });
}
const STUECKE = stueckeQuelle({ fertig: infoFertig, von: infoVon });

// Knöpfe der Karte nehmen den Fokus nicht: getippte Zahlen gehen weiter in das Feld des laufenden Befehls
const fokusLassen = (e: MouseEvent) => e.preventDefault();

export function Uebung() {
  const i = uebungStand.value;
  const grund = uebungGrund.value;
  const wartet = uebungWartet.value;
  const [, neuZeichnen] = useState(0);
  const karte = useRef<HTMLDivElement>(null);
  useEffect(() => (SCHRITTE.length ? uebungBeobachten({ aktiv, anforderung, zuletzt, geschrieben: exportGeschrieben, szene: SZENE, stuecke: STUECKE }) : undefined), []);
  const offen = i !== null;
  // Rahmen und Karte folgen der Oberfläche (Fenstergröße, Anordnung, einklappende Leisten)
  useEffect(() => {
    if (!offen) return;
    const neu = () => neuZeichnen((n) => n + 1);
    const uhr = setInterval(neu, 400);
    window.addEventListener("resize", neu);
    return () => (clearInterval(uhr), window.removeEventListener("resize", neu));
  }, [offen]);
  if (i === null || SCHRITTE.length === 0) return null;
  const n = SCHRITTE.length;
  const schritt = i < n ? schrittFuer(SCHRITTE[i], anordnungAktiv.value) : null;
  const ziel = schritt ? tourZiel(schritt.zeigt) : null;
  const r = ziel?.getBoundingClientRect() ?? null;
  const lage = kartenLage(karte.current?.offsetHeight || KARTE_HOEHE, ziel);
  if (!schritt)
    return (
      <div class="uebung-karte" ref={karte} data-testid="uebung-geschafft" role="status" style={lage}>
        <div class="uebung-kopf">
          <span>{tr("Übung · Dein erstes Teil")}</span>
        </div>
        <p class="uebung-text">{tr("Geschafft! Dein Teil mit Loch ist als Datei für den Slicer gespeichert. Öffne sie in deinem Slicer und druck sie aus.")}</p>
        <p class="uebung-text uebung-zusatz" data-testid="uebung-projekt">
          <HilfeText text={tr("Die Datei für den Slicer ist nur zum Drucken. Willst du später an deinem Teil weiterbauen, speichere es noch als Projekt: {datei.speichern}. Bis dahin fragt Formwerk beim Schließen, ob du speichern möchtest.")} />
        </p>
        <div class="uebung-knoepfe">
          <button type="button" class="primaer" data-testid="uebung-fertig" onMouseDown={fokusLassen} onClick={uebungBeenden}>
            {tr("Fertig")}
          </button>
        </div>
      </div>
    );
  return (
    <>
      {r && (
        <div class="uebung-rahmen" data-testid="uebung-rahmen" style={{ left: `${r.left - RAND}px`, top: `${r.top - RAND}px`, width: `${r.width + 2 * RAND}px`, height: `${r.height + 2 * RAND}px` }} />
      )}
      <div class="uebung-karte" ref={karte} data-testid="uebung" data-schritt={i} role="status" aria-live="polite" style={lage}>
        <div class="uebung-kopf">
          <span>{tr("Übung · Dein erstes Teil")}</span>
          <span data-testid="uebung-zaehler">
            {i + 1} / {n}
          </span>
        </div>
        {(wartet || grund) && (
          <p class="uebung-text uebung-grund" data-testid="uebung-grund">
            {GRUND_TEXT[wartet ? "wartet" : grund!]}
          </p>
        )}
        <p class="uebung-text" data-testid="uebung-text">
          <HilfeText text={schritt.text} />
        </p>
        <div class="uebung-knoepfe">
          <button type="button" data-testid="uebung-beenden" data-tip={tr("Die Übung schließen – starten kannst du sie in der Hilfe neu")} onMouseDown={fokusLassen} onClick={uebungBeenden}>
            {tr("Übung beenden")}
          </button>
        </div>
      </div>
    </>
  );
}
