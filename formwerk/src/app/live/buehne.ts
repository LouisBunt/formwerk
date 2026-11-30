// Bühne des Live-Modus im sichtbaren Fenster: findet Knöpfe, Suche und Felder über die DOM-Anker
// (`data-befehl`, `data-befehl-suche`, `data-feld` – in jeder Anordnung), projiziert Welt-Punkte über die Ansicht und
// spielt die Etappen des Vorspiels als Signale ab, die Zeiger.tsx zeichnet. Rein anzeigend: nichts hier startet einen
// Befehl – das tut die Fern-Methode (nie doppelt).
import { signal } from "@preact/signals";
import { type Buehne, type Etappe, livePause, type Punkt2, type Rechteck } from "../../fern/live.ts";
import type { LiveLeuchten } from "../../fern/verteiler.ts";
import type { Vec3 } from "../../fern/protokoll.ts";
import { hervorhebungAnbringen } from "../ansicht/pruefbild.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";

// ── Anzeige-Signale (Zeiger.tsx) ─────────────────────────────────────────────────────────────────────────
export const zeigerPos = signal<{ x: number; y: number; sichtbar: boolean; ms: number; text: string }>({ x: 0, y: 0, sichtbar: false, ms: 0, text: "" });
export const zeigerWellen = signal<readonly { nr: number; x: number; y: number }[]>([]);
export const zeigerLeuchten = signal<readonly Rechteck[]>([]); // zusätzlich zur Klasse .agent-ziel am Knopf
export const zeigerTippen = signal<Readonly<Record<string, { ziel: Rechteck; text: string; suche?: boolean }>>>({});
export const zeigerTreffer = signal<{ ziel: Rechteck; text: string } | null>(null);

const warten = (ms: number, signal: AbortSignal) =>
  new Promise<void>((fertig, fehler) => {
    if (signal.aborted) return fehler(signal.reason);
    if (ms <= 0) return fertig();
    const ende = () => {
      clearTimeout(uhr);
      fertig();
    };
    const uhr = setTimeout(() => {
      signal.removeEventListener("abort", ab);
      ende();
    }, ms);
    const ab = () => {
      clearTimeout(uhr);
      fehler(signal.reason);
    };
    signal.addEventListener("abort", ab, { once: true });
  });
const naechstesBild = () => new Promise<void>((f) => requestAnimationFrame(() => f()));

// Eine Pause des Nutzers (Klick, Taste, Knopf) friert den Zeiger sofort ein – wo er mitten im Gleiten gerade ist. Die Etappe endet
// dann; der Haltepunkt danach wartet auf „Weiter“, und die nächste Etappe gleitet erst den Rest des Wegs.
let unterbrochen: { nach: Punkt2; ms: number; text: string } | null = null;
function einfrieren(): void {
  const el = document.querySelector('[data-testid="agent-zeiger"]');
  const z = zeigerPos.peek();
  if (!el || z.ms <= 0) return;
  const t = getComputedStyle(el).transform;
  const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
  if (m) zeigerPos.value = { ...z, x: m.e, y: m.f, ms: 0 };
}
const gleitenOderPause = (ms: number, signal: AbortSignal) =>
  new Promise<boolean>((fertig, fehler) => {
    if (signal.aborted) return fehler(signal.reason);
    if (livePause.peek()) return fertig(true);
    let aus = () => {};
    const uhr = setTimeout(() => (aus(), signal.removeEventListener("abort", ab), fertig(false)), ms);
    const ab = () => (clearTimeout(uhr), aus(), fehler(signal.reason));
    signal.addEventListener("abort", ab, { once: true });
    aus = livePause.subscribe((p) => {
      if (!p) return;
      clearTimeout(uhr);
      signal.removeEventListener("abort", ab);
      queueMicrotask(() => aus());
      fertig(true);
    });
  });

// Sichtbar = hat Fläche, liegt im Fenster, ist nicht versteckt (display/visibility/hidden) und nicht deaktiviert – einen
// grauen Knopf könnte der Nutzer selbst nicht drücken (dann zeigt das Vorspiel die Suche)
function sichtbarRechteck(el: Element): Rechteck | null {
  if (el.matches(":disabled") || el.closest("[aria-disabled='true'], fieldset:disabled")) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  if (r.right < 0 || r.bottom < 0 || r.left > window.innerWidth || r.top > window.innerHeight) return null;
  const st = getComputedStyle(el);
  if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return null;
  if (el.closest("[hidden], [inert], [aria-hidden='true']")) return null;
  return { x: r.left, y: r.top, b: r.width, h: r.height };
}
const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));
function ersterSichtbarer(selektor: string): Rechteck | null {
  for (const el of document.querySelectorAll(selektor)) {
    const r = sichtbarRechteck(el);
    if (r) return r;
  }
  return null;
}

let hervorWeg: (() => void) | null = null;
let hervorUhr: ReturnType<typeof setTimeout> | undefined;
function hervorRaeumen() {
  clearTimeout(hervorUhr);
  hervorWeg?.();
  hervorWeg = null;
}
function hervorAnbringen(hv: LiveLeuchten, ms: number) {
  const a = aktiveAnsicht2();
  if (!a) return;
  hervorRaeumen();
  const schritte: (() => void)[] = [];
  const z = a.pruefbildZugang();
  const linien = hervorhebungAnbringen(z, { objekte: hv.objekte, flaechen: new Map(hv.flaechen), kanten: new Map(hv.kanten) }, { dazu: (f) => schritte.push(f) });
  for (const m of linien) m.resolution.set(z.container.clientWidth || 1, z.container.clientHeight || 1);
  hervorWeg = () => {
    for (const f of schritte.reverse()) f();
    hervorWeg = null;
  };
  // mindestens eine Sekunde zu sehen, auch im Tempo Schnell; Sofort räumt `ende` ab
  hervorUhr = setTimeout(hervorRaeumen, Math.max(1000, ms + 800));
}

let wellenNr = 0;
let abraeumUhr: ReturnType<typeof setTimeout> | undefined;
let letzteMitte: Punkt2 | null = null;

export function domBuehne(): Buehne {
  return {
    knopf: (befehl) => ersterSichtbarer(`[data-befehl="${esc(befehl)}"]`),
    suche: () => ersterSichtbarer("[data-befehl-suche]"),
    feld: (id) => ersterSichtbarer(`input[data-feld="${esc(id)}"], [data-feld="${esc(id)}"] input, [data-feld="${esc(id)}"]`), // sprache: fest
    projizieren(p: Vec3) {
      const q = aktiveAnsicht2()?.projizieren(p);
      return q ? { x: q.x, y: q.y } : null;
    },
    reduzierteBewegung: () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    async ausfuehren(e: Etappe, signal: AbortSignal) {
      clearTimeout(abraeumUhr);
      if (unterbrochen) {
        // nach „Weiter“: erst den Rest des eingefrorenen Wegs
        const u = unterbrochen;
        unterbrochen = null;
        zeigerPos.value = { x: u.nach.x, y: u.nach.y, sichtbar: true, ms: u.ms, text: u.text };
        await warten(u.ms, signal);
      }
      switch (e.art) {
        case "gleiten": {
          const z = zeigerPos.peek();
          if (!z.sichtbar) {
            // erster Auftritt: von dort starten, wo der Zeiger zuletzt war bzw. aus der Fenstermitte
            const von = letzteMitte ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 };
            zeigerPos.value = { x: von.x, y: von.y, sichtbar: true, ms: 0, text: e.text ?? "" };
            await naechstesBild();
          }
          zeigerPos.value = { x: e.nach.x, y: e.nach.y, sichtbar: true, ms: e.ms, text: e.text ?? zeigerPos.peek().text };
          letzteMitte = e.nach;
          if (e.ms > 0 && (await gleitenOderPause(e.ms, signal))) {
            einfrieren();
            unterbrochen = { nach: e.nach, ms: Math.min(e.ms, 400), text: zeigerPos.peek().text };
          }
          return;
        }
        case "klick": {
          const z = zeigerPos.peek();
          zeigerWellen.value = [...zeigerWellen.peek().slice(-3), { nr: ++wellenNr, x: z.x, y: z.y }];
          let ziel: Element | null = null;
          if (e.ziel) {
            const m = { x: e.ziel.x + e.ziel.b / 2, y: e.ziel.y + e.ziel.h / 2 };
            ziel = document.elementFromPoint(m.x, m.y)?.closest("[data-befehl], [data-befehl-suche]") ?? null;
            zeigerLeuchten.value = [e.ziel];
          }
          if (ziel) {
            // der Knopf leuchtet 0,6 s – unabhängig von der Dauer des Klicks (die Anzeige wartet nicht darauf)
            ziel.classList.add("agent-ziel");
            setTimeout(() => (ziel.classList.remove("agent-ziel"), (zeigerLeuchten.value = [])), 600);
          }
          await warten(e.ms, signal);
          return;
        }
        case "tippen": {
          const schluessel = e.feld ?? "suche";
          const n = Math.max(1, e.text.length);
          for (let i = 1; i <= e.text.length; i++) {
            zeigerTippen.value = { ...zeigerTippen.peek(), [schluessel]: { ziel: e.ziel, text: e.text.slice(0, i), ...(e.feld === undefined && { suche: true }) } };
            await warten(e.ms / n, signal);
          }
          if (!e.text.length) await warten(e.ms, signal);
          return;
        }
        case "treffer":
          zeigerTreffer.value = { ziel: e.ziel, text: e.text };
          await warten(e.ms, signal);
          return;
        case "leuchten":
          hervorAnbringen(e.hervor, e.ms);
          await warten(e.ms, signal);
          return;
        case "warten":
          await warten(e.ms, signal);
      }
    },
    // Vorspiel zu Ende: das Getippte bleibt einen Augenblick stehen (der Befehl nimmt gleich die Zahlen), dann blendet
    // sich alles aus
    ende() {
      unterbrochen = null;
      clearTimeout(abraeumUhr);
      abraeumUhr = setTimeout(() => {
        zeigerPos.value = { ...zeigerPos.peek(), sichtbar: false, ms: 0 };
        zeigerTippen.value = {};
        zeigerTreffer.value = null;
        zeigerLeuchten.value = [];
        hervorRaeumen();
      }, 700);
    },
    kameraFolgen(ids) {
      void aktiveAnsicht2()?.kameraSetzen({ einpassen: [...ids] }, true);
    },
  };
}
