// Einheitliche Tooltips (1.0) statt der nativen `title`-Blasen: einmal in App2 eingehängt, hört auf die Maus
// im ganzen Fenster. Nach TIPP_VERZOEGERUNG (400 ms) Ruhe über einem Element mit `data-befehl` (Name, Kurzbeschreibung,
// Taste aus dem Katalog bzw. der wirksamen Belegung), `data-tip` oder `title` erscheint der Tooltip – unter dem Element,
// sonst darüber, nie aus dem Fenster (app/hilfe/tipp.ts). Klick, Taste, Rad oder Wegfahren schließen ihn; nach einem
// Klick kommt er für dieses Element erst nach dem Verlassen wieder.
// Bestehende `title`-Attribute bleiben im DOM (Tests, Barrierefreiheit): solange die Maus über dem Element ist, wandert
// der Text nach `data-tip-titel` – sonst zeigte der Browser seine eigene Blase dazu – und kommt beim Verlassen zurück.

import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "../../stil/hilfe.css";
import { befehl, beschreibungIn } from "../../befehle/register.ts";
import { tastenFuer } from "../../befehle/tasten.ts";
import { belegung } from "../../zustand/einstellungen.ts";
import { tippBefehl } from "../hilfe/zustand.ts";
import { TIPP_VERZOEGERUNG, type TippInhalt, tippInhalt, tippLage } from "../hilfe/tipp.ts";
import { tasteAnzeige } from "./ReglerPanel.tsx";
import { anordnungAktiv } from "./anordnung.ts";
import { tr } from "../../sprache/sprache.ts";

interface Tipp {
  inhalt: TippInhalt;
  ziel: DOMRect;
}
const tipp = signal<Tipp | null>(null);

const ANKER = "[data-befehl],[data-tip],[data-tip-name],[title],[data-tip-titel]";
// Taste in Anzeigeform („Strg+⇧S“, „E“) aus der wirksamen Belegung, Befehls-Ebene zuletzt
export const tippTaste = (id: string) => {
  const t = tastenFuer(belegung.peek(), id)[0];
  return t ? tasteAnzeige(t) : "";
};
// Katalog-Eintrag für den Tooltip – in „Geführt“ mit der Beschreibung in Alltagssprache (register.ts beschreibungIn)
const befehlFuerTipp = (id: string) => {
  const b = befehl(id);
  return b && anordnungAktiv.peek() === "gefuehrt" ? { ...b, beschreibung: beschreibungIn(b, "gefuehrt") } : b;
};
export const tippFuer = (el: Element): TippInhalt | null => {
  const h = el as HTMLElement;
  return tippInhalt({ befehl: h.dataset.befehl, tip: h.dataset.tip, titel: h.getAttribute("title") ?? h.dataset.tipTitel, name: h.dataset.tipName, taste: h.dataset.tipTaste }, befehlFuerTipp, tippTaste);
};

// ── Ereignisse ─────────────────────────────────────────────────────────────────────────────────────────────────
function einrichten(): () => void {
  let anker: HTMLElement | null = null;
  let gesperrt: HTMLElement | null = null; // nach Klick: erst wieder nach dem Verlassen
  let uhr: ReturnType<typeof setTimeout> | undefined;
  let beobachter: MutationObserver | null = null;

  const titelWeg = (el: HTMLElement) => {
    const t = el.getAttribute("title");
    if (t === null) return;
    el.dataset.tipTitel = t;
    el.removeAttribute("title");
  };
  const titelZurueck = (el: HTMLElement) => {
    beobachter?.disconnect();
    beobachter = null;
    const t = el.dataset.tipTitel;
    if (t === undefined) return;
    delete el.dataset.tipTitel;
    if (!el.hasAttribute("title")) el.setAttribute("title", t);
  };
  const verstecken = () => {
    clearTimeout(uhr);
    if (tipp.peek()) tipp.value = null;
    if (tippBefehl.peek()) tippBefehl.value = null;
  };
  const zeigen = (el: HTMLElement) => {
    if (!el.isConnected || el !== anker) return;
    const inhalt = tippFuer(el);
    if (!inhalt) return;
    tipp.value = { inhalt, ziel: el.getBoundingClientRect() };
    tippBefehl.value = el.dataset.befehl && befehl(el.dataset.befehl) ? el.dataset.befehl : null;
  };
  const wechseln = (neu: HTMLElement | null) => {
    if (neu === anker) return;
    if (anker) titelZurueck(anker);
    verstecken();
    if (gesperrt && gesperrt !== neu) gesperrt = null;
    anker = neu;
    if (!neu) return;
    titelWeg(neu);
    // Setzt die Oberfläche `title` neu, während die Maus darüber ist (Rückgängig: anderer Schritt), wandert er wieder weg
    // (entfernt die Oberfläche es, ist auch der gemerkte Text weg – sonst käme beim Verlassen ein alter Titel zurück)
    const b = new MutationObserver(() => {
      if (anker !== neu) return;
      if (neu.hasAttribute("title")) {
        titelWeg(neu);
        b.takeRecords(); // das eigene Wegnehmen ist keine Änderung der Oberfläche
      } else delete neu.dataset.tipTitel;
      if (tipp.peek()) zeigen(neu);
    });
    beobachter = b;
    beobachter.observe(neu, { attributes: true, attributeFilter: ["title"] });
    if (gesperrt === neu) return;
    uhr = setTimeout(() => zeigen(neu), TIPP_VERZOEGERUNG);
  };
  // Treffer über elementFromPoint: auch über gesperrten Knöpfen (disabled) – die melden selbst keine Mausereignisse
  const bewegt = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    if (e.buttons) return wechseln(null); // beim Ziehen keine Tooltips
    const unter = document.elementFromPoint(e.clientX, e.clientY);
    const el = unter?.closest<HTMLElement>(ANKER) ?? null;
    wechseln(el && !el.closest(".tipp") ? el : null);
  };
  const gedrueckt = () => {
    gesperrt = anker;
    verstecken();
  };
  // Taste: Tooltip weg, aber das Werkzeug bleibt bis nach der Tastatur bekannt – F1 über einem Knopf öffnet dessen Hilfe
  const taste = (e: KeyboardEvent) => {
    if (["Shift", "Control", "Alt", "Meta", "AltGraph"].includes(e.key)) return; // Zusatztaste allein: Tooltip bleibt · sprache: fest
    gesperrt = anker;
    clearTimeout(uhr);
    if (tipp.peek()) tipp.value = null;
    setTimeout(() => !tipp.peek() && tippBefehl.peek() && (tippBefehl.value = null), 0);
  };
  const raus = (e: PointerEvent) => {
    if (!e.relatedTarget) wechseln(null); // Maus hat das Fenster verlassen
  };
  const zu = () => wechseln(null);
  document.addEventListener("pointermove", bewegt, { passive: true, capture: true });
  document.addEventListener("pointerdown", gedrueckt, true);
  document.addEventListener("pointerout", raus, true);
  window.addEventListener("keydown", taste, true);
  window.addEventListener("wheel", gedrueckt, { passive: true, capture: true });
  window.addEventListener("scroll", verstecken, true);
  window.addEventListener("blur", zu);
  return () => {
    wechseln(null);
    document.removeEventListener("pointermove", bewegt, true);
    document.removeEventListener("pointerdown", gedrueckt, true);
    document.removeEventListener("pointerout", raus, true);
    window.removeEventListener("keydown", taste, true);
    window.removeEventListener("wheel", gedrueckt, true);
    window.removeEventListener("scroll", verstecken, true);
    window.removeEventListener("blur", zu);
  };
}

// ── Anzeige ────────────────────────────────────────────────────────────────────────────────────────────────────
export function TippBlase({ inhalt }: { inhalt: TippInhalt }) {
  return (
    <>
      {(inhalt.name || inhalt.taste) && (
        <span class="tipp-kopf">
          {inhalt.name && <span class="tipp-name">{inhalt.name}</span>}
          {inhalt.taste && <kbd class="tipp-taste">{inhalt.taste}</kbd>}
        </span>
      )}
      {inhalt.text && <span class="tipp-text">{inhalt.text}</span>}
      {inhalt.extra && <span class="tipp-extra">{inhalt.extra}</span>}
      {inhalt.bald && <span class="tipp-bald">{tr("kommt bald")}</span>}
    </>
  );
}

export function Tooltip() {
  useEffect(() => einrichten(), []);
  const t = tipp.value;
  const ref = useRef<HTMLDivElement>(null);
  const [lage, setLage] = useState<{ x: number; y: number; oben: boolean } | null>(null);
  // Erst messen, dann setzen: die Größe hängt am Text
  useLayoutEffect(() => {
    if (!t || !ref.current) return setLage(null);
    const r = ref.current.getBoundingClientRect();
    setLage(tippLage(t.ziel, { breite: r.width, hoehe: r.height }, { breite: window.innerWidth, hoehe: window.innerHeight }));
  }, [t]);
  if (!t) return null;
  return (
    <div
      ref={ref}
      class={`tipp${lage?.oben ? " oben" : ""}`}
      role="tooltip"
      data-testid="tooltip"
      style={lage ? { left: `${lage.x}px`, top: `${lage.y}px` } : { left: "0px", top: "0px", visibility: "hidden" }}
    >
      <TippBlase inhalt={t.inhalt} />
    </div>
  );
}
