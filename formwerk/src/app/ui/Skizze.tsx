// Skizzenmodus in der Oberfläche: Chip oben in der Ansicht und die Zeile in der Statusleiste bzw. im
// Status-Chip der Werkbank – eigene Datei, damit App2 und Werkbank sie ohne Kreis laden (wie FernStatus).
// Symbole der Bedingungen und Maßzahlen der aktiven Skizze als HTML über der Ansicht (SkizzenZeichen).
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { aktiv, anforderung, meldung, starten, zahlLesen } from "../../befehle/rahmen.ts";
import { formelTextFuerBindung } from "../../parameter/parameter.ts";
import type { Vec3 } from "../../kern2/protokoll.ts";
import { BEDINGUNG_SYMBOLE, bedingungText, beteiligteElemente, MASS_NAMEN, zahlText } from "../../skizze/bedingungen.ts";
import { skizzenHover } from "../../skizze/werkzeuge.ts";
import * as G from "../../skizze/geom2d.ts";
import type { SkizzenModell } from "../../skizze/modell.ts";
import { aktiveSkizze, aktiveSkizzeZeile, skizzeVerlassen, sperrText } from "../../skizze/modus.ts";
import { massBild } from "../../skizze/massbild.ts";
import { elementVon, formVon, punktLage, type SkizzenObjekt, weltVon } from "../../skizze/skizze.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { kameraTakt } from "../hilfen.ts";
import { uebernehmen, zustand } from "../zustand.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { tr } from "../../sprache/sprache.ts";

// Skizzenmodus: Chip oben in der Ansicht, „Fertig“ verlässt ihn (wie Esc)
export function SkizzenChip() {
  const s = aktiveSkizzeZeile.value;
  if (!s) return null;
  return (
    <div class="skizzen-chip" data-testid="skizzen-chip">
      <span class="sc-name">{s.name}</span>
      <span class="sc-status" data-testid="skizzen-chip-status">{anordnungAktiv.value === "gefuehrt" ? s.alltag : s.status}</span>
      <button type="button" data-testid="skizze-fertig" title={tr("Skizzenmodus verlassen")} onClick={() => skizzeVerlassen()}>
        {tr("Fertig")} <kbd>{tr("Esc")}</kbd>
      </button>
    </div>
  );
}
export function SkizzenStatus() {
  const s = aktiveSkizzeZeile.value;
  return s ? <span data-testid="skizzen-status">{s.name} · {anordnungAktiv.value === "gefuehrt" ? s.alltag : s.status}</span> : null;
}


const PFEIL = 7; // px, wie die Körpermaße

// Anker eines Teils in Ebenenkoordinaten: Punkt selbst, Linienmitte, Bogenmitte, Kreis bei 45°
function anker(m: SkizzenModell, n: number): G.P2 | null {
  const e = elementVon(m, n);
  if (!e) return m.punkte.some((p) => p.n === n) ? punktLage(m, n) : null;
  const f = formVon(m, e);
  if (f.art === "linie") return G.punktBei(f, 0.5);
  if (f.art === "bogen") return G.punktBei(f, G.sweep(f) / 2);
  return [f.m[0] + f.r * Math.SQRT1_2, f.m[1] + f.r * Math.SQRT1_2];
}
const massText = (x: SkizzenModell["masse"][number]) => {
  const zahl = `${x.art === "radius" ? "R " : x.art === "durchmesser" ? "Ø " : ""}${zahlText(x.wert)}${x.art === "winkel" ? "°" : ""}`;
  return x.getrieben ? `(${zahl})` : zahl;
};

// Symbole (10 px neben dem Element, gestapelt; deckungsgleich ■ nur beim Überfahren, automatische blasser) und
// Maßzahlen der aktiven Skizze. Klick wählt (Teilauswahl „element“, tag = Nummer; Entf löscht), × am gewählten Symbol
// löscht, Doppelklick auf eine Maßzahl öffnet das Feld an Ort und Stelle (Enter → skizze.massAendern).
export function SkizzenZeichen({ ansicht }: { ansicht: RefObject<HTMLElement | null> }) {
  const [offen, setOffen] = useState<number | null>(null);
  const [text, setText] = useState("");
  const eingabe = useRef<HTMLInputElement | null>(null);
  void kameraTakt.value;
  void aktiveSkizzeZeile.value;
  const z = zustand.value;
  const o: SkizzenObjekt | undefined = aktiveSkizze(z.szene);
  useEffect(() => setOffen(null), [o?.id]);
  // Überfahren endet mit der Skizze (Modus aus, andere Skizze, Zeichen weg)
  useEffect(() => () => void (skizzenHover.value = null), [o?.id]);
  // das offene Maß gibt es nicht mehr (gelöscht, Undo): Feld zu
  useEffect(() => {
    if (offen !== null && !o?.modell.masse.some((x) => x.n === offen)) setOffen(null);
  }, [o?.modell, offen]);
  useEffect(() => {
    if (offen !== null) eingabe.current?.select();
  }, [offen]);
  const a = aktiveAnsicht2();
  const r = ansicht.current?.getBoundingClientRect();
  const e = einstellungen.value;
  if (!o || !a || !r || aktiv.value?.id === "skizze.ziehen") return null;
  // Fragt ein Befehl nach Punkten (Zeichnen, Trimmen …), gehen Klicks durch Symbole und Zahlen in die Ansicht – sonst
  // landete ein Klick neben der Linie auf einem Symbol und wählte die Bedingung statt den Punkt zu setzen
  const durch = !!anforderung.value?.punkt;
  const m = o.modell;
  const bild = (uv: G.P2) => {
    const p = a.projizieren(weltVon(o.ebene, uv) as Vec3);
    return p ? { x: p.x - r.left, y: p.y - r.top } : null;
  };
  const gewaehlt = new Set(z.auswahl.teile.filter((t) => t.objekt === o.id && t.art === "element").map((t) => t.tag));
  const waehlen = (n: number) => uebernehmen(tr("Auswahl"), { ...zustand.peek(), auswahl: { objekte: [o.id], teile: [{ objekt: o.id, art: "element", tag: n }] } }, true);
  // Symbole je Anker gestapelt
  const stapel = new Map<string, number>();
  const symbole: { n: number; x: number; y: number; zeichen: string; auto: boolean; vorschlag: boolean; nurHover: boolean; titel: string; refs: readonly number[] }[] = [];
  // Überfahren eines Symbols bzw. Maßes: die beteiligten Elemente leuchten in der Ansicht
  const leuchten = (n: number, refs: readonly number[]) => (skizzenHover.value = { id: o.id, regel: n, elemente: beteiligteElemente(m, refs) });
  const verlassen = (n: number) => void (skizzenHover.peek()?.regel === n && (skizzenHover.value = null));
  if (e.bedingungenZeigen)
    for (const b of m.bedingungen) {
      const ziele = b.art === "deckungsgleich" || b.art === "fest" || b.art === "mittelpunkt" || b.art === "symmetrisch" || b.art === "punktAufKurve" || b.art === "waagrechtPunkte" || b.art === "senkrechtPunkte" ? [b.refs[0]] : b.refs;
      for (const ref of ziele) {
        const uv = anker(m, ref);
        const p = uv && bild(uv);
        if (!p) continue;
        const k = `${Math.round(p.x)}|${Math.round(p.y)}`;
        const i = stapel.get(k) ?? 0;
        stapel.set(k, i + 1);
        symbole.push({
          n: b.n,
          x: p.x + 10 + i * 13,
          y: p.y - 10,
          zeichen: BEDINGUNG_SYMBOLE[b.art],
          auto: !!b.auto,
          vorschlag: !!b.vorschlag,
          nurHover: b.art === "deckungsgleich" && !b.vorschlag,
          titel: b.vorschlag ? tr`Vorschlag: ${bedingungText(m, b)} – Klick wählt, ✓ übernimmt, × verwirft` : tr`${bedingungText(m, b)}${b.auto ? " (automatisch)" : ""} – Klick wählt, Entf löscht`,
          refs: b.refs,
        });
      }
    }
  // Maßbild (Maßlinie, Hilfslinien, Pfeile) in Bildkoordinaten; ohne Maßbild (Versatz …) nur die Bezugslinie
  const pfeilSpitze = (spitze: G.P2, richtung: G.P2): string | null => {
    const p = bild(spitze), q = bild([spitze[0] - richtung[0], spitze[1] - richtung[1]]);
    if (!p || !q) return null;
    const l = Math.hypot(p.x - q.x, p.y - q.y);
    if (l < 1e-9) return null;
    const ux = (p.x - q.x) / l, uy = (p.y - q.y) / l;
    return `${p.x},${p.y} ${p.x - ux * PFEIL - uy * PFEIL * 0.45},${p.y - uy * PFEIL + ux * PFEIL * 0.45} ${p.x - ux * PFEIL + uy * PFEIL * 0.45},${p.y - uy * PFEIL - ux * PFEIL * 0.45}`;
  };
  type Bp = { x: number; y: number };
  type MassZeichen = { x: SkizzenModell["masse"][number]; p: Bp; zu: Bp | null; linien: { a: Bp; b: Bp }[]; pfeile: string[] };
  const masse: MassZeichen[] = e.masseZeigen
    ? m.masse.flatMap((x): MassZeichen[] => {
        const p = bild([x.lage[0], x.lage[1]]);
        if (!p) return [];
        const mb = massBild(m, x);
        if (mb) {
          const linien = mb.linien.flatMap(([u, v]) => {
            const a = bild(u), b = bild(v);
            return a && b ? [{ a, b }] : [];
          });
          return [{ x, p, zu: null, linien, pfeile: mb.pfeile.map((f) => pfeilSpitze(f.spitze, f.richtung)).filter((f): f is string => !!f) }];
        }
        // Bezugslinie zur Mitte zweier Punkte bzw. zum Anker des ersten Teils
        const zweiPunkte = x.refs.length === 2 && !elementVon(m, x.refs[0]) && !elementVon(m, x.refs[1]);
        const ziel = zweiPunkte ? G.punktBei({ art: "linie", a: punktLage(m, x.refs[0]), b: punktLage(m, x.refs[1]) }, 0.5) : anker(m, x.refs[0]);
        return [{ x, p, zu: ziel ? bild(ziel) : null, linien: [], pfeile: [] }];
      })
    : [];
  // Überfahrenes Ziel nicht mehr gezeigt (Regel gelöscht, Symbole/Maße aus): kein pointerleave kommt – selbst aufräumen
  const gezeigt = new Set([...symbole.map((x) => x.n), ...masse.map((x) => x.x.n)]);
  const h = skizzenHover.peek();
  if (h && (h.id !== o.id || !gezeigt.has(h.regel))) queueMicrotask(() => skizzenHover.peek() === h && (skizzenHover.value = null));
  const aendern = (n: number) => {
    const w = zahlLesen(text);
    setOffen(null);
    if (w === null) return;
    const formel = formelTextFuerBindung(text) ?? null;
    void starten("skizze.massAendern", { parameter: { skizze: o.id, n, wert: w, formel } });
  };
  return (
    <div class={`skizzen-zeichen${durch ? " durch" : ""}`} data-testid="skizzen-zeichen">
      <svg class="masse-linien" aria-hidden="true">
        {masse.map(({ x, p, zu, linien, pfeile }) => (
          <g key={x.n} class={`sk-massbild${x.getrieben ? " getrieben" : ""}`} data-testid={`skizzenmass-bild-${x.n}`}>
            {zu && <line x1={p.x} y1={p.y} x2={zu.x} y2={zu.y} />}
            {linien.map((l, i) => (
              <line key={i} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} />
            ))}
            {pfeile.map((f, i) => (
              <polygon key={`p${i}`} class="mass-pfeil" points={f} />
            ))}
          </g>
        ))}
      </svg>
      {symbole.map((s, i) => (
        <span
          key={`${s.n}-${i}`}
          class={`sk-symbol${s.auto ? " auto" : ""}${s.vorschlag ? " vorschlag" : ""}${s.nurHover ? " nur-hover" : ""}${gewaehlt.has(s.n) ? " gewaehlt" : ""}`}
          data-testid={`bedingung-${s.n}`}
          style={{ left: `${s.x}px`, top: `${s.y}px` }}
          title={s.titel}
          onPointerEnter={() => leuchten(s.n, s.refs)}
          onPointerLeave={() => verlassen(s.n)}
          onPointerDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => (ev.stopPropagation(), waehlen(s.n))}
        >
          {s.zeichen}
          {gewaehlt.has(s.n) && s.vorschlag && !o.gesperrt && (
            <button type="button" class="sk-ja" data-testid={`vorschlag-ja-${s.n}`} title={tr("Vorschlag übernehmen")} onClick={(ev) => (ev.stopPropagation(), void starten("skizze.vorschlag", { parameter: { skizze: o.id, n: s.n } }))}>
              ✓
            </button>
          )}
          {gewaehlt.has(s.n) && !o.gesperrt && (
            <button type="button" class="sk-weg" data-testid={`bedingung-weg-${s.n}`} title={s.vorschlag ? tr("Vorschlag verwerfen") : tr("Bedingung löschen")} onClick={(ev) => (ev.stopPropagation(), void starten("skizze.regelLoeschen", { parameter: { skizze: o.id, n: s.n } }))}>
              ×
            </button>
          )}
        </span>
      ))}
      {masse.map(({ x, p }) =>
        offen === x.n ? (
          <div key={x.n} class="mass-feld" style={{ left: `${p.x}px`, top: `${p.y}px` }}>
            <input
              ref={eingabe}
              data-testid="skizzenmass-eingabe"
              value={text}
              onInput={(ev) => setText((ev.target as HTMLInputElement).value)}
              onBlur={() => setOffen(null)}
              onKeyDown={(ev) => {
                ev.stopPropagation(); // keine Tastenkürzel der Ansicht
                if (ev.key === "Enter") aendern(x.n);
                else if (ev.key === "Escape") setOffen(null);
              }}
            />
            <span class="mass-was">{MASS_NAMEN[x.art]}</span>
          </div>
        ) : (
          <button
            key={x.n}
            type="button"
            class={`mass-etikett sk-mass${x.getrieben ? " getrieben" : ""}${gewaehlt.has(x.n) ? " gewaehlt" : ""}`}
            data-testid={`skizzenmass-${x.n}`}
            style={{ left: `${p.x}px`, top: `${p.y}px` }}
            title={`${MASS_NAMEN[x.art]}${x.formel ? ` · = ${x.formel}` : ""}${x.getrieben ? tr(" (getrieben, nur Anzeige)") : tr(" – Doppelklick ändert")}`}
            onPointerEnter={() => leuchten(x.n, x.refs)}
            onPointerLeave={() => verlassen(x.n)}
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => (ev.stopPropagation(), waehlen(x.n))}
            onDblClick={(ev) => {
              ev.stopPropagation();
              if (x.getrieben) return;
              if (o.gesperrt) return void (meldung.value = { text: sperrText(o), art: "fehler" }); // Sperre: nur lesen
              setText(x.formel ?? zahlText(x.wert));
              setOffen(x.n);
            }}
          >
            {x.formel && <span class="sk-fx">fx</span>}
            {massText(x)}
          </button>
        ),
      )}
    </div>
  );
}
