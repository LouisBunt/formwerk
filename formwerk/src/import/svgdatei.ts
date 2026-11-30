// SVG-Dokument lesen (wie Blender): Pfade (geometrie/svg.ts svgZuege – Bézier und
// Ellipsenbögen dort analytisch, als Sehnenzüge ≤ Toleranz), rect (auch gerundet), circle (exakt als Kreis, solange die
// Abbildung ähnlich bleibt), ellipse, line, polyline, polygon; Gruppen mit transform. Maße nach CSS: 1 px = 1/96 Zoll
// (keine 90-dpi-Altlast), physische width/height mit viewBox (preserveAspectRatio: xMidYMid meet, none) – das Ergebnis
// ist in mm, die Y-Achse zeigt nach oben (SVG: nach unten). Text, Bilder, <use> werden gezählt und gemeldet.

import { SEHNEN_TOLERANZ } from "../geometrie/kontur2d.ts";
import { svgZuege } from "../geometrie/svg.ts";
import { type Kurve2D, kurveGueltig, type P2 } from "./kurven.ts";
import { lokal, type XmlKnoten, xmlLesen } from "./xml.ts";
import { tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

const FORMEN = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);

// mm je CSS-Einheit
const MM: Record<string, number> = { px: 25.4 / 96, "": 25.4 / 96, mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, q: 0.25 };

export interface SvgErgebnis {
  kurven: Kurve2D[]; // in mm, Y oben
  physisch: boolean; // die Datei nennt echte Maße (width/height mit Einheit) – sonst 96 dpi angenommen
  warnungen: string[];
  elemente: number[]; // je Kurve die Nummer ihres Elements (path, rect, circle …) – Stempel füllt je Element
}

// Affine 2D-Matrix wie SVG: [a b c d e f] = x' = a x + c y + e, y' = b x + d y + f
type M = [number, number, number, number, number, number];
const EINS: M = [1, 0, 0, 1, 0, 0];
const mal = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const anw = (m: M, p: P2): P2 => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

function zahlen(s: string): number[] {
  return (s.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
}

export function transformLesen(s: string | undefined): M {
  let m = EINS;
  if (!s) return m;
  for (const t of s.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const w = zahlen(t[2]);
    let n: M = EINS;
    switch (t[1]) {
      case "matrix":
        if (w.length === 6) n = w as M;
        break;
      case "translate":
        n = [1, 0, 0, 1, w[0] ?? 0, w[1] ?? 0];
        break;
      case "scale":
        n = [w[0] ?? 1, 0, 0, w[1] ?? w[0] ?? 1, 0, 0];
        break;
      case "rotate": {
        const a = ((w[0] ?? 0) * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
        const r: M = [c, si, -si, c, 0, 0];
        n = w.length >= 3 ? mal(mal([1, 0, 0, 1, w[1], w[2]], r), [1, 0, 0, 1, -w[1], -w[2]]) : r;
        break;
      }
      case "skewX":
        n = [1, 0, Math.tan(((w[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        n = [1, Math.tan(((w[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = mal(m, n);
  }
  return m;
}

// Länge mit Einheit → mm (null: Prozent oder unlesbar)
export function laengeMm(s: string | undefined): number | null {
  if (!s) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(s);
  if (!m || m[2] === "%") return null;
  const f = MM[m[2].toLowerCase()];
  return f === undefined ? null : Number(m[1]) * f;
}
// Länge innerhalb der Zeichnung in Nutzereinheiten (px); eine Einheit dort (selten) wird in px umgerechnet
const zahl = (s: string | undefined, vorgabe = 0): number => {
  const m = s === undefined ? null : /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(s);
  if (!m) return vorgabe;
  const u = m[2].toLowerCase();
  if (u === "" || u === "px") return Number(m[1]);
  const f = MM[u];
  return f === undefined ? vorgabe : (Number(m[1]) * f) / MM.px;
};

// Stil-Eigenschaft aus Attribut oder style="…"
function eigenschaft(k: XmlKnoten, name: string): string | undefined {
  const st = k.attr.style;
  if (st) {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(st);
    if (m) return m[1].trim();
  }
  return k.attr[name];
}

// viewBox → Viewport (Breite × Höhe in Einheiten des Elternteils), preserveAspectRatio wie SVG (Vorgabe xMidYMid meet)
function viewBoxMatrix(vb: number[], breite: number, hoehe: number, parRoh: string | undefined): M {
  let sx = breite / vb[2], sy = hoehe / vb[3];
  let tx = -vb[0] * sx, ty = -vb[1] * sy;
  const par = (parRoh ?? "xMidYMid meet").trim();
  if (!par.startsWith("none")) {
    const s = /slice/.test(par) ? Math.max(sx, sy) : Math.min(sx, sy);
    const ausrichtung = par.split(/\s+/)[0];
    const fx = /xMin/.test(ausrichtung) ? 0 : /xMax/.test(ausrichtung) ? 1 : 0.5;
    const fy = /YMin/.test(ausrichtung) ? 0 : /YMax/.test(ausrichtung) ? 1 : 0.5;
    tx = -vb[0] * s + (breite - vb[2] * s) * fx;
    ty = -vb[1] * s + (hoehe - vb[3] * s) * fy;
    sx = sy = s;
  }
  return [sx, 0, 0, sy, tx, ty];
}

export function svgDokumentLesen(text: string, wo = "SVG"): SvgErgebnis {
  const dok = xmlLesen(text, wo);
  const svg = dok.kinder.find((k) => lokal(k.name) === "svg");
  if (!svg) throw fehler(`„${wo}“ ist keine SVG-Datei – <svg> fehlt`);
  const warnungen: string[] = [];
  const uebersprungen = new Map<string, number>();
  const weg = (t: string) => uebersprungen.set(t, (uebersprungen.get(t) ?? 0) + 1);

  // Wurzel: Nutzereinheit → mm
  const vb = svg.attr.viewBox ? zahlen(svg.attr.viewBox) : null;
  const bw = laengeMm(svg.attr.width), bh = laengeMm(svg.attr.height);
  const mitEinheit = (x: string | undefined) => !!x && /\d\s*(mm|cm|in|pt|pc|q)\s*$/i.test(x);
  const physisch = mitEinheit(svg.attr.width) || mitEinheit(svg.attr.height);
  let wurzel: M = [MM.px, 0, 0, MM.px, 0, 0];
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    const breite = bw ?? (bh !== null ? (bh * vb[2]) / vb[3] : vb[2] * MM.px);
    const hoehe = bh ?? (bw !== null ? (bw * vb[3]) / vb[2] : vb[3] * MM.px);
    wurzel = viewBoxMatrix(vb, breite, hoehe, svg.attr.preserveAspectRatio);
  }
  // Y nach oben: am Ende spiegeln (y ↦ −y) – Bögen/Kreise bleiben dabei Kreise
  const spiegel: M = [1, 0, 0, -1, 0, 0];

  const kurven: Kurve2D[] = [];
  const elemente: number[] = [];
  let elementNr = -1;
  const dazu = (k: Kurve2D) => kurveGueltig(k) && kurven.push(k) && elemente.push(elementNr);
  const skala = (m: M) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

  const pfad = (d: string, m: M) => {
    const tol = SEHNEN_TOLERANZ / skala(m); // 0,01 mm am Ende
    let zuege;
    try {
      zuege = svgZuege(d, { toleranz: tol });
    } catch (e) {
      warnungen.push(tr`Pfad übersprungen: ${e instanceof Error ? e.message : e}`);
      return;
    }
    for (const z of zuege) {
      const pts = z.punkte.map((p) => anw(m, p));
      if (pts.length >= 2) dazu({ art: "polylinie", punkte: pts, geschlossen: z.geschlossen && pts.length >= 3 });
    }
  };
  const aehnlich = (m: M) => Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3])) <= 1e-9 * Math.hypot(m[0], m[1]) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * (m[0] ** 2 + m[1] ** 2);

  const element = (k: XmlKnoten, m0: M) => {
    const n = lokal(k.name);
    if (eigenschaft(k, "display") === "none") return;
    const m = mal(m0, transformLesen(k.attr.transform));
    if (FORMEN.has(n)) elementNr++;
    const a = (x: string, v = 0) => zahl(k.attr[x], v);
    switch (n) {
      case "svg":
      case "g":
      case "a":
      case "switch":
        {
          let mk = m;
          if (n === "svg" && k !== svg) {
            // Verschachteltes <svg>: eigener Viewport (x, y, width, height) mit eigener viewBox
            mk = mal(m, [1, 0, 0, 1, a("x"), a("y")]);
            const vbk = k.attr.viewBox ? zahlen(k.attr.viewBox) : null;
            if (vbk && vbk.length === 4 && vbk[2] > 0 && vbk[3] > 0) mk = mal(mk, viewBoxMatrix(vbk, a("width", vbk[2]), a("height", vbk[3]), k.attr.preserveAspectRatio));
          }
          for (const c of k.kinder) element(c, mk);
        }
        break;
      case "path":
        if (k.attr.d) pfad(k.attr.d, m);
        break;
      case "rect": {
        const x = a("x"), y = a("y"), w = a("width"), h = a("height");
        if (!(w > 0 && h > 0)) break;
        let rx = k.attr.rx !== undefined ? a("rx") : k.attr.ry !== undefined ? a("ry") : 0;
        let ry = k.attr.ry !== undefined ? a("ry") : rx;
        rx = Math.min(Math.max(rx, 0), w / 2);
        ry = Math.min(Math.max(ry, 0), h / 2);
        if (rx > 0 && ry > 0) pfad(`M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`, m);
        else dazu({ art: "polylinie", punkte: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((p) => anw(m, p as P2)), geschlossen: true });
        break;
      }
      case "circle": {
        const r = a("r");
        if (!(r > 0)) break;
        if (aehnlich(m)) dazu({ art: "kreis", mitte: anw(m, [a("cx"), a("cy")]), radius: r * Math.hypot(m[0], m[1]) });
        else pfad(`M${a("cx") - r} ${a("cy")}A${r} ${r} 0 1 0 ${a("cx") + r} ${a("cy")}A${r} ${r} 0 1 0 ${a("cx") - r} ${a("cy")}Z`, m);
        break;
      }
      case "ellipse": {
        const rx = a("rx"), ry = a("ry"), cx = a("cx"), cy = a("cy");
        if (!(rx > 0 && ry > 0)) break;
        if (Math.abs(rx - ry) < 1e-12 && aehnlich(m)) dazu({ art: "kreis", mitte: anw(m, [cx, cy]), radius: rx * Math.hypot(m[0], m[1]) });
        else pfad(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`, m);
        break;
      }
      case "line":
        dazu({ art: "linie", a: anw(m, [a("x1"), a("y1")]), b: anw(m, [a("x2"), a("y2")]) });
        break;
      case "polyline":
      case "polygon": {
        const w = zahlen(k.attr.points ?? "");
        const pts: P2[] = [];
        for (let i = 0; i + 1 < w.length; i += 2) pts.push(anw(m, [w[i], w[i + 1]]));
        if (pts.length >= 2) dazu({ art: "polylinie", punkte: pts, geschlossen: n === "polygon" && pts.length >= 3 });
        break;
      }
      case "text":
      case "image":
      case "use":
      case "foreignObject":
        weg(n);
        break;
      default:
        // defs, style, title, desc, metadata, clipPath, mask, symbol, pattern, marker, Inkscape-Namensräume: nichts zu zeichnen
        break;
    }
  };
  for (const c of svg.kinder) element(c, mal(spiegel, wurzel));
  if (!physisch) warnungen.push(tr("Keine echten Maße in der Datei – 96 px = 1 Zoll angenommen (Maßstab prüfen)"));
  if (uebersprungen.size) warnungen.push(tr`übersprungen: ${[...uebersprungen].map(([t, n]) => `${n}× <${t}>${t === "text" ? tr(" (Text erst in Pfade umwandeln)") : ""}`).join(", ")}`);
  if (!kurven.length) throw fehler(tr`„${wo}“ enthält keine Kurven`);
  return { kurven, physisch, warnungen, elemente };
}
