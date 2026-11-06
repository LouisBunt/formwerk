// Maße am Objekt (F13 A5): Etiketten an der Welt-Hülle des gewählten Objekts – Breite (X) an der kameranahen
// unteren X-Kante, Tiefe (Y) an der kameranahen unteren Y-Kante, Höhe (Z) an der kameranahen senkrechten Kante, je
// eine dünne Maßlinie 8 px nach außen versetzt. Nur im Körper-Modus, ohne laufenden Befehl, mit Ansicht → Maße an.
// Ein Klick aufs Etikett öffnet ein Feld an Ort und Stelle (Ausdrücke wie „40+5“): Enter = bearbeiten.mass mit
// {id, achse, wert, anker} (ein Schritt), Alt+Enter = die linke bzw. vordere Seite bleibt, Esc bricht ab, Tab springt
// zum nächsten Etikett. Mehrere Objekte gewählt: Etiketten der gemeinsamen Hülle, nur Anzeige.
// Die Regeln stehen in werkzeuge/masse.ts; die Etiketten rechnen nur Projektionen (Hülle je Handle zwischengespeichert).

import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { aktiv, starten, zahlLesen } from "../../befehle/rahmen.ts";
import type { Vec3 } from "../../kern2/protokoll.ts";
import type { SzObjekt } from "../../szene/szene.ts";
import { abbildungVon, ACHSEN, eckenTreu, etikettenKanten, type Huelle, MASS_ID, MASS_NAMEN, type MassAchse, mmText, standardAnker, weltHuelle } from "../../werkzeuge/masse.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { griffSichtbar, schnittEbene } from "../ansicht/schnitt.ts";
import { kameraTakt } from "../hilfen.ts";
import { infoFertig, infoVon, weltHuelleFertig, weltHuelleVon } from "../infos.ts";
import { auswahlModus, zustand } from "../zustand.ts";

const VERSATZ = 8; // px nach außen

export function huelleVon(o: SzObjekt, nachladen: () => void): Huelle | null {
  if (o.art === "netz") {
    const q = o.netz.positionen;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const m = o.platzierung;
    for (let i = 0; i + 2 < q.length; i += 3) {
      const p: Vec3 = [m[0] * q[i] + m[4] * q[i + 1] + m[8] * q[i + 2] + m[12], m[1] * q[i] + m[5] * q[i + 1] + m[9] * q[i + 2] + m[13], m[2] * q[i] + m[6] * q[i + 1] + m[10] * q[i + 2] + m[14]];
      for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], p[a])), (max[a] = Math.max(max[a], p[a]));
    }
    return { min, max };
  }
  if (o.art !== "koerper") return null;
  if (!eckenTreu(o.platzierung)) {
    // gedreht: die exakte Hülle aus dem Kern (eingebacken), bis dahin keine Etiketten
    const w = weltHuelleFertig(o.handle, o.platzierung);
    if (!w) void weltHuelleVon(o.handle, o.platzierung).then(nachladen, () => {});
    return w ?? null;
  }
  const i = infoFertig(o.handle);
  if (!i) {
    void infoVon(o.handle).then(nachladen, () => {});
    return null;
  }
  return weltHuelle(i, o.platzierung);
}

interface Etikett {
  achse: MassAchse;
  wert: number;
  a: { x: number; y: number };
  b: { x: number; y: number };
  mitte: { x: number; y: number };
  n: { x: number; y: number }; // Richtung nach außen (Bild)
}

// Etiketten dürfen sich nicht überdecken (Iso: Tiefe und Höhe treffen sich an der vorderen Ecke). Größe geschätzt
// wie .mass-etikett (11 px mono ≈ 6,6 px je Zeichen + Rand); ein späteres rückt entlang seiner Normalen von dem weg,
// das es deckt, bis es frei ist.
const etikettBox = (e: Etikett) => ({ b: (mmText(e.wert).length + 3) * 6.6 + 14, h: 18 });
function etikettenEntzerren(liste: Etikett[]): void {
  const deckt = (p: Etikett, q: Etikett) => {
    const a = etikettBox(p), b = etikettBox(q);
    return Math.abs(p.mitte.x - q.mitte.x) < (a.b + b.b) / 2 + 2 && Math.abs(p.mitte.y - q.mitte.y) < (a.h + b.h) / 2 + 2;
  };
  for (let i = 1; i < liste.length; i++) {
    const e = liste[i];
    for (let schritt = 0; schritt < 80; schritt++) {
      const q = liste.slice(0, i).find((x) => deckt(e, x));
      if (!q) break;
      const weg = (e.mitte.x - q.mitte.x) * e.n.x + (e.mitte.y - q.mitte.y) * e.n.y >= 0 ? 3 : -3;
      e.mitte = { x: e.mitte.x + e.n.x * weg, y: e.mitte.y + e.n.y * weg };
    }
  }
}

export function Masse({ ansicht }: { ansicht: RefObject<HTMLElement | null> }) {
  const [, neu] = useState(0);
  const [offen, setOffen] = useState<MassAchse | null>(null);
  const [text, setText] = useState("");
  const eingabe = useRef<HTMLInputElement | null>(null);
  void kameraTakt.value;
  const z = zustand.value;
  const modus = auswahlModus.value;
  const befehl = aktiv.value;
  const an = einstellungen.value.masseZeigen;
  const ids = z.auswahl.objekte.filter((id) => {
    const o = z.szene.objekte.get(id);
    return o?.art === "koerper" || o?.art === "netz";
  });
  useEffect(() => setOffen(null), [ids.join("|")]);
  useEffect(() => {
    if (offen) eingabe.current?.select();
  }, [offen]);
  const a = aktiveAnsicht2();
  if (!an || modus !== "koerper" || befehl || !ids.length || z.auswahl.teile.length || !a) return null;
  // Hülle der Auswahl (bei mehreren die gemeinsame)
  let h: Huelle | null = null;
  for (const id of ids) {
    const x = huelleVon(z.szene.objekte.get(id)!, () => neu((n) => n + 1));
    if (!x) return null;
    h = h ? { min: h.min.map((v, i) => Math.min(v, x.min[i])) as Vec3, max: h.max.map((v, i) => Math.max(v, x.max[i])) as Vec3 } : x;
  }
  if (!h) return null;
  if (!griffSichtbar(schnittEbene.value, h.max[2])) return null; // F14: ein Schnitt durch das Objekt – die Maße gelten dem ganzen Modell, nicht dem Rest
  const r = ansicht.current?.getBoundingClientRect();
  if (!r) return null;
  const kamera = a.kameraLesen().position as Vec3;
  const kanten = etikettenKanten(h, kamera);
  const mittelpunkt = a.projizieren([(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2]);
  if (!mittelpunkt) return null;
  const nurAnzeige = ids.length > 1;
  const etiketten: Etikett[] = [];
  for (const achse of ACHSEN) {
    const [p, q] = kanten[achse];
    const pa = a.projizieren(p), pb = a.projizieren(q);
    if (!pa || !pb) continue;
    // 8 px nach außen: senkrecht zur Linie, weg von der Hüllmitte im Bild
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    const l = Math.hypot(dx, dy);
    if (l < 12) continue; // zu kurz im Bild (Blick entlang der Achse)
    let nx = -dy / l, ny = dx / l;
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
    if ((mx - mittelpunkt.x) * nx + (my - mittelpunkt.y) * ny < 0) (nx = -nx), (ny = -ny);
    const o = (x: number, y: number) => ({ x: x - r.left + nx * VERSATZ, y: y - r.top + ny * VERSATZ });
    etiketten.push({ achse, wert: h.max[ACHSEN.indexOf(achse)] - h.min[ACHSEN.indexOf(achse)], a: o(pa.x, pa.y), b: o(pb.x, pb.y), mitte: o(mx + nx * 10, my + ny * 10), n: { x: nx, y: ny } });
  }
  etikettenEntzerren(etiketten);
  const abbildung = ids.length === 1 ? abbildungVon(z.szene, ids[0]) : null;
  const was = (achse: MassAchse) => {
    const o = z.szene.objekte.get(ids[0]);
    if (o?.art === "netz") return "skaliert gleichmäßig";
    if (abbildung?.[achse]) return `parametrisch (${abbildung[achse]!.param})`;
    return "ebene Wände versetzen (macht flach), sonst gleichmäßig skalieren";
  };
  const uebernehmen = (achse: MassAchse, alt: boolean) => {
    const w = zahlLesen(text);
    setOffen(null);
    if (w === null || !(w > 0)) return;
    void starten(MASS_ID, { parameter: { id: ids[0], achse, wert: w, anker: alt && achse !== "z" ? "min" : standardAnker(achse) } });
  };
  return (
    <div class="masse" data-testid="masse">
      <svg class="masse-linien" aria-hidden="true">
        {etiketten.map((e) => (
          <g key={e.achse}>
            <line x1={e.a.x} y1={e.a.y} x2={e.b.x} y2={e.b.y} />
            <circle cx={e.a.x} cy={e.a.y} r={2} />
            <circle cx={e.b.x} cy={e.b.y} r={2} />
          </g>
        ))}
      </svg>
      {etiketten.map((e, i) =>
        offen === e.achse ? (
          <div key={e.achse} class="mass-feld" style={{ left: `${e.mitte.x}px`, top: `${e.mitte.y}px` }}>
            <input
              ref={eingabe}
              data-testid="mass-eingabe"
              value={text}
              onInput={(ev) => setText((ev.target as HTMLInputElement).value)}
              onKeyDown={(ev) => {
                ev.stopPropagation(); // keine Tastenkürzel der Ansicht
                if (ev.key === "Enter") uebernehmen(e.achse, ev.altKey);
                else if (ev.key === "Escape") setOffen(null);
                else if (ev.key === "Tab") {
                  ev.preventDefault();
                  const n = etiketten[(i + (ev.shiftKey ? etiketten.length - 1 : 1)) % etiketten.length];
                  setText(mmText(n.wert));
                  setOffen(n.achse);
                }
              }}
            />
            <span class="mass-was">{MASS_NAMEN[e.achse]}: {was(e.achse)}{e.achse !== "z" ? " · Alt+Enter: links/vorn bleibt" : " · wächst nach oben"}</span>
          </div>
        ) : (
          <button
            key={e.achse}
            type="button"
            class="mass-etikett"
            data-testid={`mass-${e.achse}`}
            style={{ left: `${e.mitte.x}px`, top: `${e.mitte.y}px` }}
            title={nurAnzeige ? "Mehrere Objekte – nur Anzeige" : `${MASS_NAMEN[e.achse]} ändern`}
            disabled={nurAnzeige}
            onClick={() => {
              setText(mmText(e.wert));
              setOffen(e.achse);
            }}
          >
            {mmText(e.wert)} mm
          </button>
        ),
      )}
    </div>
  );
}
