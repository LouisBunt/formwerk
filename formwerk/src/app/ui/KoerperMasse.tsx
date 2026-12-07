// Körpermaße in der Ansicht: jedes Maß-Objekt (`mass`) als Maßlinie mit Pfeilen und Zahl (HTML über der
// Ansicht, IBM Plex Mono, Token --ansicht-mass). Getriebene Direktmaße: die Zahl wird immer live aus der Kern-Info
// gemessen (werkzeuge/koerpermass.ts), nicht aus `wert`. Ein Klick auf die Zahl öffnet ein Feld an Ort und Stelle
// (Ausdrücke wie „10+5“): Enter = messen.mass {id, wert} (ein Schritt „Maß 10 → 15 mm“), Esc bricht ab. Reine
// Anzeigemaße (Winkel, Kantenlänge) sind nicht klickbar. Ausblendbar über Ansicht → Maße; ohne laufenden Befehl.
// 1.1: Punktmaße folgen ihren Ankern (punktanker.ts); hat ein Punkt seinen Bezug verloren, zeigt das Etikett „⚠“ und
// einen gestrichelten Rand (Panel Messen nennt den Grund).

import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { aktiv, starten, zahlLesen } from "../../befehle/rahmen.ts";
import { formelTextFuerBindung } from "../../parameter/parameter.ts";
import type { Vec3 } from "../../kern2/protokoll.ts";
import { KOERPERMASS_ID, type KoerperMass, massMessen, massName, massText, mm } from "../../werkzeuge/koerpermass.ts";
import { einheit, minus } from "../../werkzeuge/mathe.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { kameraTakt } from "../hilfen.ts";
import { infoLeser, infosHalten } from "../infos.ts";
import { zustand } from "../zustand.ts";
import { tr } from "../../sprache/sprache.ts";

const PFEIL = 6; // px

interface Anzeige {
  id: string;
  mass: KoerperMass;
  a: { x: number; y: number } | null;
  b: { x: number; y: number } | null;
  mitte: { x: number; y: number };
}

export function KoerperMasse({ ansicht }: { ansicht: RefObject<HTMLElement | null> }) {
  const [, neu] = useState(0);
  const [offen, setOffen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const eingabe = useRef<HTMLInputElement | null>(null);
  // die Infos aller gemessenen Körper zugleich halten (wie im Panel Messen)
  const [halter] = useState(() => ({}));
  useEffect(() => () => infosHalten(halter, []), []);
  const info = infoLeser(halter, () => neu((n) => n + 1));
  void kameraTakt.value;
  const z = zustand.value;
  const befehl = aktiv.value;
  const an = einstellungen.value.masseZeigen;
  useEffect(() => {
    if (offen) eingabe.current?.select();
  }, [offen]);
  const a = aktiveAnsicht2();
  const r = ansicht.current?.getBoundingClientRect();
  if (!an || befehl || !a || !r) return null;
  const kamera = a.kameraLesen();
  const blick = einheit(minus(kamera.ziel as Vec3, kamera.position as Vec3));
  const liste: Anzeige[] = [];
  for (const m of z.szene.objekte.values()) {
    if (m.art !== "mass" || !m.sichtbar) continue;
    const mass = massMessen(z.szene.objekte, m, (o) => info(o.handle) ?? null, { blick });
    if (!mass || mass === "warten") continue;
    const pa = a.projizieren(mass.linie[0]), pb = a.projizieren(mass.linie[1]);
    if (!pa || !pb) continue;
    const o2 = (p: { x: number; y: number }) => ({ x: p.x - r.left, y: p.y - r.top });
    const winkel = mass.massArt === "winkel";
    liste.push({ id: m.id, mass, a: winkel ? null : o2(pa), b: winkel ? null : o2(pb), mitte: o2({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }) });
  }
  if (!liste.length) return null;
  const uebernehmen = (id: string) => {
    const w = zahlLesen(text);
    setOffen(null);
    if (w === null || !(w > 0)) return;
    const formel = formelTextFuerBindung(text) ?? null;
    void starten(KOERPERMASS_ID, { parameter: { id, wert: w, formel } });
  };
  // Pfeilspitze am Punkt p, zeigt von q weg
  const spitze = (p: { x: number; y: number }, q: { x: number; y: number }) => {
    const dx = p.x - q.x, dy = p.y - q.y;
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l;
    return `${p.x},${p.y} ${p.x - ux * PFEIL - uy * PFEIL * 0.45},${p.y - uy * PFEIL + ux * PFEIL * 0.45} ${p.x - ux * PFEIL + uy * PFEIL * 0.45},${p.y - uy * PFEIL - ux * PFEIL * 0.45}`;
  };
  return (
    <div class="masse koerper-masse" data-testid="koerper-masse">
      <svg class="masse-linien" aria-hidden="true">
        {liste.map((e) =>
          e.a && e.b ? (
            <g key={e.id}>
              <line x1={e.a.x} y1={e.a.y} x2={e.b.x} y2={e.b.y} />
              {e.mass.massArt !== "radius" && <polygon class="mass-pfeil" points={spitze(e.a, e.b)} />}
              <polygon class="mass-pfeil" points={spitze(e.b, e.a)} />
            </g>
          ) : null,
        )}
      </svg>
      {liste.map((e) =>
        offen === e.id ? (
          <div key={e.id} class="mass-feld" style={{ left: `${e.mitte.x}px`, top: `${e.mitte.y}px` }}>
            <input
              ref={eingabe}
              data-testid="koerpermass-eingabe"
              value={text}
              onInput={(ev) => setText((ev.target as HTMLInputElement).value)}
              onKeyDown={(ev) => {
                ev.stopPropagation(); // keine Tastenkürzel der Ansicht
                if (ev.key === "Enter") uebernehmen(e.id);
                else if (ev.key === "Escape") setOffen(null);
              }}
              onBlur={() => setOffen(null)}
            />
            <span class="mass-was">{tr`${massName(e.mass.massArt)}: Körper folgt (wie „Wand ziehen“, macht flach)`}</span>
          </div>
        ) : (
          <button
            key={e.id}
            type="button"
            class="mass-etikett"
            data-testid={`koerpermass-${e.id}`}
            data-art={e.mass.massArt}
            {...(e.mass.verloren && { "data-verloren": "" })}
            style={{ left: `${e.mitte.x}px`, top: `${e.mitte.y}px` }}
            title={e.mass.aenderbar ? tr`${massName(e.mass.massArt)} ändern` : e.mass.grund}
            disabled={!e.mass.aenderbar}
            onClick={() => {
              const raw = z.szene.objekte.get(e.id);
              setText(raw?.art === "mass" && raw.formel ? raw.formel : mm(e.mass.wert));
              setOffen(e.id);
            }}
          >
            {e.mass.verloren ? "⚠ " : ""}
            {z.szene.objekte.get(e.id)?.art === "mass" && (z.szene.objekte.get(e.id) as Extract<typeof z.szene.objekte extends ReadonlyMap<string, infer V> ? V : never, { art: "mass" }>).formel ? "fx " : ""}
            {massText(e.mass.massArt, e.mass.wert)}
          </button>
        ),
      )}
    </div>
  );
}
