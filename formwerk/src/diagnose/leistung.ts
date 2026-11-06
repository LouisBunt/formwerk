// Leistungsmessung für HUD und Tests: Bildzeiten der Ansicht und Dauer der Kern-Anfragen.
// Ringpuffer statt Arrays, die wachsen – das HUD läuft ständig mit.

export interface Leistungsdaten {
  fps: number;
  bildMs: { median: number; p95: number; max: number };
  zeichenaufrufe: number;
  dreiecke: number;
  kern: { letzte: { art: string; ms: number } | null; p95: number; anzahl: number };
  speicherMb: number | null; // nur Chromium (performance.memory)
}

class Ring {
  private werte: Float64Array;
  private pos = 0;
  private voll = false;
  constructor(groesse: number) {
    this.werte = new Float64Array(groesse);
  }
  dazu(v: number) {
    this.werte[this.pos] = v;
    this.pos = (this.pos + 1) % this.werte.length;
    if (this.pos === 0) this.voll = true;
  }
  sortiert(): Float64Array {
    return (this.voll ? this.werte.slice() : this.werte.slice(0, this.pos)).sort();
  }
  get anzahl() {
    return this.voll ? this.werte.length : this.pos;
  }
}

const quantil = (s: Float64Array, q: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0);

const bilder = new Ring(240); // Abstand zwischen zwei Bildern (ms)
const arbeit = new Ring(240); // Renderzeit je Bild (ms)
const kernZeiten = new Ring(200);
let letztesBild = 0;
let letzteKern: { art: string; ms: number } | null = null;
let kernAnzahl = 0;
let info = { zeichenaufrufe: 0, dreiecke: 0 };

// Aus der Render-Schleife: Start und Ende eines Bildes, dazu renderer.info.render
export function bildGezeichnet(start: number, ende: number, renderInfo: { calls: number; triangles: number }) {
  if (letztesBild) bilder.dazu(start - letztesBild);
  letztesBild = start;
  arbeit.dazu(ende - start);
  info = { zeichenaufrufe: renderInfo.calls, dreiecke: renderInfo.triangles };
}

export function kernGemessen(art: string, ms: number) {
  letzteKern = { art, ms };
  kernZeiten.dazu(ms);
  kernAnzahl++;
}

export function leistung(): Leistungsdaten {
  const abstand = bilder.sortiert();
  const zeit = arbeit.sortiert();
  const median = quantil(abstand, 0.5);
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return {
    fps: median > 0 ? 1000 / median : 0,
    bildMs: { median: quantil(zeit, 0.5), p95: quantil(zeit, 0.95), max: zeit.length ? zeit[zeit.length - 1] : 0 },
    ...info,
    kern: { letzte: letzteKern, p95: quantil(kernZeiten.sortiert(), 0.95), anzahl: kernAnzahl },
    speicherMb: mem ? mem.usedJSHeapSize / 2 ** 20 : null,
  };
}
