// Reiner TypeScript Vektor-PDF-1.4-Writer (Etappe 4c Voll-CAD):
// Null externe Abhängigkeiten – funktioniert identisch in Browser, Electron und Node.
// Erzeugt maßhaltige A4/A3-Zeichnungsblätter (1 mm = 72 / 25,4 pt) mit Polylinien, Strichelmustern,
// Rechtecken, Texten in Helvetica / Helvetica-Bold (WinAnsi für äöüÄÖÜß×°±Ø) und korrekter xref-Tabelle.

export interface PdfLinie {
  punkte: readonly (readonly [number, number])[];
  breiteMm?: number;
  farbeRgb?: readonly [number, number, number]; // 0..1
  strichelMm?: readonly number[];
}

export interface PdfRechteck {
  x: number;
  y: number;
  w: number;
  h: number;
  breiteMm?: number;
  farbeRgb?: readonly [number, number, number];
}

export interface PdfText {
  x: number;
  y: number;
  text: string;
  groesseMm: number;
  fett?: boolean;
  farbeRgb?: readonly [number, number, number];
  ausrichtung?: "links" | "mitte" | "rechts";
}

export interface PdfKreis {
  cx: number;
  cy: number;
  r: number;
  breiteMm?: number;
  farbeRgb?: readonly [number, number, number];
  fuellRgb?: readonly [number, number, number];
  strichelMm?: readonly number[];
}

export interface PdfBlatt {
  breiteMm: number;
  hoeheMm: number;
  linien: readonly PdfLinie[];
  rechtecke: readonly PdfRechteck[];
  kreise?: readonly PdfKreis[];
  texte: readonly PdfText[];
}

const MM_ZU_PT = 72 / 25.4;
const p2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

// WinAnsi-Mapping für typische deutsche & technische Zeichen in PDF-Standard-Helvetica
const WINANSI_SONDER: Readonly<Record<number, number>> = {
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x201e: 0x84, // „
  0x201c: 0x93, // “
  0x2022: 0x95, // •
  0x2026: 0x85, // …
};

function winAnsiPdfString(s: string): string {
  let out = "(";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const b = c <= 0xff ? c : (WINANSI_SONDER[c] ?? 0x3f);
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += "\\" + String.fromCharCode(b);
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += "\\" + b.toString(8).padStart(3, "0");
  }
  return out + ")";
}

export function erzeugePdfZeichnung(blatt: PdfBlatt): Uint8Array {
  const wPt = blatt.breiteMm * MM_ZU_PT;
  const hPt = blatt.hoeheMm * MM_ZU_PT;
  const sx = (mm: number) => mm * MM_ZU_PT;
  // SVG-Koordinaten haben Y nach unten, PDF hat Y nach oben
  const sy = (mm: number) => (blatt.hoeheMm - mm) * MM_ZU_PT;

  const ops: string[] = ["1 J", "1 j"]; // runde Linienenden & -verbindungen

  for (const r of blatt.rechtecke) {
    const [cr, cg, cb] = r.farbeRgb ?? [0.1, 0.1, 0.1];
    ops.push(`${p2(cr)} ${p2(cg)} ${p2(cb)} RG`);
    ops.push(`${p2((r.breiteMm ?? 0.35) * MM_ZU_PT)} w`);
    ops.push("[] 0 d");
    ops.push(`${p2(sx(r.x))} ${p2(sy(r.y + r.h))} ${p2(r.w * MM_ZU_PT)} ${p2(r.h * MM_ZU_PT)} re S`); // sprache: fest
  }

  for (const l of blatt.linien) {
    if (l.punkte.length < 2) continue;
    const [cr, cg, cb] = l.farbeRgb ?? [0.1, 0.1, 0.1];
    ops.push(`${p2(cr)} ${p2(cg)} ${p2(cb)} RG`);
    ops.push(`${p2((l.breiteMm ?? 0.35) * MM_ZU_PT)} w`);
    if (l.strichelMm?.length) {
      ops.push(`[${l.strichelMm.map((d) => p2(d * MM_ZU_PT)).join(" ")}] 0 d`);
    } else {
      ops.push("[] 0 d");
    }
    ops.push(`${p2(sx(l.punkte[0][0]))} ${p2(sy(l.punkte[0][1]))} m`);
    for (let i = 1; i < l.punkte.length; i++) {
      ops.push(`${p2(sx(l.punkte[i][0]))} ${p2(sy(l.punkte[i][1]))} l`);
    }
    ops.push("S");
  }

  for (const k of blatt.kreise ?? []) {
    if (!(k.r > 0)) continue;
    const [cr, cg, cb] = k.farbeRgb ?? [0.1, 0.1, 0.1];
    ops.push(`${p2(cr)} ${p2(cg)} ${p2(cb)} RG`);
    ops.push(`${p2((k.breiteMm ?? 0.3) * MM_ZU_PT)} w`);
    if (k.strichelMm?.length) {
      ops.push(`[${k.strichelMm.map((d) => p2(d * MM_ZU_PT)).join(" ")}] 0 d`);
    } else {
      ops.push("[] 0 d");
    }
    if (k.fuellRgb) ops.push(`${p2(k.fuellRgb[0])} ${p2(k.fuellRgb[1])} ${p2(k.fuellRgb[2])} rg`);
    const cx = sx(k.cx), cy = sy(k.cy), r = k.r * MM_ZU_PT, c = r * 0.55228475;
    ops.push(`${p2(cx + r)} ${p2(cy)} m`);
    ops.push(`${p2(cx + r)} ${p2(cy + c)} ${p2(cx + c)} ${p2(cy + r)} ${p2(cx)} ${p2(cy + r)} c`);
    ops.push(`${p2(cx - c)} ${p2(cy + r)} ${p2(cx - r)} ${p2(cy + c)} ${p2(cx - r)} ${p2(cy)} c`);
    ops.push(`${p2(cx - r)} ${p2(cy - c)} ${p2(cx - c)} ${p2(cy - r)} ${p2(cx)} ${p2(cy - r)} c`);
    ops.push(`${p2(cx + c)} ${p2(cy - r)} ${p2(cx + r)} ${p2(cy - c)} ${p2(cx + r)} ${p2(cy)} c`);
    ops.push(k.fuellRgb ? "B" : "S");
  }

  for (const t of blatt.texte) {
    const [cr, cg, cb] = t.farbeRgb ?? [0.1, 0.1, 0.1];
    const fsPt = t.groesseMm * MM_ZU_PT;
    // Grobe Breitenabschätzung für zentrierte/rechtsbündige Beschriftungen (Helvetica ~0.52 * Schriftgröße je Zeichen)
    const breitePt = t.text.length * fsPt * 0.52;
    let xPt = sx(t.x);
    if (t.ausrichtung === "mitte") xPt -= breitePt / 2;
    else if (t.ausrichtung === "rechts") xPt -= breitePt;
    const yPt = sy(t.y);
    ops.push("BT");
    ops.push(`${p2(cr)} ${p2(cg)} ${p2(cb)} rg`);
    ops.push(`${t.fett ? "/F2" : "/F1"} ${p2(fsPt)} Tf`); // sprache: fest
    ops.push(`1 0 0 1 ${p2(xPt)} ${p2(yPt)} Tm`);
    ops.push(`${winAnsiPdfString(t.text)} Tj`); // sprache: fest
    ops.push("ET");
  }

  const stream = ops.join("\n") + "\n";
  const enc = new TextEncoder();
  const streamBytes = enc.encode(stream);

  const objekte: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", // sprache: fest
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", // sprache: fest
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p2(wPt)} ${p2(hPt)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n", // sprache: fest
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n", // sprache: fest
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${stream}endstream\nendobj\n`,
  ];

  const teile: Uint8Array[] = [];
  const kopf = enc.encode("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  teile.push(kopf);
  let offset = kopf.length;
  const offsets: number[] = [0];

  for (const obj of objekte) {
    offsets.push(offset);
    const b = enc.encode(obj);
    teile.push(b);
    offset += b.length;
  }

  const xrefOffset = offset;
  const xrefZeilen = [`xref\n0 ${objekte.length + 1}\n`, "0000000000 65535 f \n"]; // sprache: fest
  for (let i = 1; i < offsets.length; i++) {
    xrefZeilen.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  xrefZeilen.push(`trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  teile.push(enc.encode(xrefZeilen.join("")));

  const gesamt = teile.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(gesamt);
  let pos = 0;
  for (const b of teile) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}
