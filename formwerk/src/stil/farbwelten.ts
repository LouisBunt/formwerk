// Farbwelten: eine Quelle für CSS- und 3D-Farben. Eine Welt ist ein Satz CSS-Variablen, die am :root die
// Design-System-Tokens (tokens.css = Midnight) überschreiben – auch die 3D-Tokens `--ansicht-*`, die
// app/ansicht/farben.ts liest. Die Design-Vorlage zeigt zwei Varianten: „Midnight“ (tokens.css) und „Schwarz, Grau und
// Lavendel“. Schrift, Größen, Radien und Abstände bleiben in beiden gleich.
//   lavendel  „Schwarz, Grau und Lavendel“ (Standard) – Werte wörtlich übernommen (LAVENDEL_DESIGN)
//   midnight  das bisherige Violett: keine Überschreibung (tokens.css selbst)
//   hell · orange · rot  aus themen.css hierher umgezogen (orange und rot hießen bis 1.2 „zaribo“ und „voron“,
//   daten/schema.ts ALT_FARBWELTEN)
// Seit 1.0 dazu eigene Welten (Grundton + Akzent → alle Tokens, eigeneFarbwelt) und die Kontrast-Prüfung (WCAG AA:
// Beschriftungen ≥ 4,5:1 auf ihren Flächen, scripts/farbwelten-test.ts); zu schwache Werte der fünf Welten sind angepasst.
// Rein (kein DOM): Tests und Oberfläche lesen dieselbe Tabelle.

import { type EigeneWelt, type FarbweltId, FARBWELT_STANDARD, FARBWELTEN, type ThemaDaten } from "../daten/schema.ts";
import { tr } from "../sprache/sprache.ts";

export interface Farbwelt {
  id: FarbweltId;
  name: string;
  text: string; // ein Satz für die Karte in den Einstellungen
  tokens: Readonly<Record<string, string>>;
  hintergruende: readonly string[]; // Vorschläge für die 3D-Fläche, der erste ist der Standard
  speedLines: boolean; // diese Welt hat Speed-Lines am Rand der 3D-Fläche
  wortmarke: "graffiti" | "raute";
  hell: boolean;
  erhaben: boolean; // „erhabener“ Primärknopf mit Schatten (Lavendel); sonst flach in der Akzentfarbe
  muster: { flaeche: string; hintergrund: string; akzent: string }; // Skizze auf der Karte
}

// ── Lavendel-Design (die 35 Variablen wörtlich übernommen) ──────────────────────────────────────────────────────────────
export const LAVENDEL_DESIGN: Readonly<Record<string, string>> = Object.freeze({
  "--void": "#000000", "--title-top": "#000000", "--title-bot": "#000000", "--app": "#000000", "--panel": "#0d0d0d", "--bar": "#000000",
  "--card-alt": "#141414", "--card": "#1a1a1a", "--raised": "#242424", "--raised-2": "#2e2e2e", "--row-hover": "#1c1c1c",
  "--border": "#2c2c2c", "--border-2": "#1a1a1a",
  "--text": "#f4f4f4", "--text-soft": "#c8c8c8", "--text-quiet": "#dedede", "--muted": "#9a9996", "--dim": "#707070", "--faint": "#4a4a4a",
  "--meta": "#8e8e8e", "--menu-label": "#b4b4b4", "--brand-ink": "#e9e9ff",
  "--accent": "#5a4cff", "--accent-hi": "#afafde", "--accent-bg": "#1e1d3c", "--accent-border": "#4d4d9f", "--accent-sel": "#17162e",
  "--on-accent": "#ffffff", "--danger": "#f20000",
  "--surface-overlay": "#0d0d0d", "--surface-overlay-strong": "#111111",
  "--hairline": "1px solid #1a1a1a", "--stroke": "1px solid #2c2c2c", "--stroke-accent": "1px solid #4d4d9f", "--stroke-accent-hi": "1px solid #afafde",
});

const LAVENDEL: Record<string, string> = {
  ...LAVENDEL_DESIGN,
  "--dim": "#858585", // ≥ 4,5:1 auf --panel
  "--danger": "#f53b3b", // 1.0 Kontrast: Fehlertext ≥ 4,5:1 auf --card (Design #f20000: 3,96)
  // nicht im Design, abgeleitet
  "--border-focus": "#4a4a4a", "--scroll-thumb": "#2c2c2c", "--tool-label": "#b4b4b4", "--scrub-track": "#0d0d0d", "--surface-overlay-accent": "rgba(30,29,60,.92)",
  // erhabener Primärknopf
  "--knopf-primaer-grund": "#d7d7ff", "--knopf-primaer-rand": "#e9e9ff", "--knopf-primaer-text": "#14123f", "--knopf-primaer-schatten": "0 3px 0 #4d4d9f, 0 5px 0 #241f4f",
  // 3D (Design-Viewport; Raster abweichend, weil der Raster-Shader mit Alpha mischt)
  "--ansicht-koerper": "#d7d7ff", "--ansicht-kante": "#353564", "--ansicht-auswahl": "#8f84ff", "--ansicht-hover": "#afafde", "--ansicht-hover-ton": "#afafde",
  "--ansicht-raster-fein": "#4a4a4a", "--ansicht-raster-grob": "#8e8e8e", "--ansicht-licht": "#5a4cff", "--ansicht-licht-staerke": "0.9", "--ansicht-schnitt": "#5a4cff",
  "--ansicht-fang": "#afafde", "--ansicht-lineal": "#8e8e8e", "--ansicht-lineal-grund": "rgba(0,0,0,.86)", "--ansicht-lineal-zeiger": "#afafde", "--ansicht-mass": "#afafde",
};

const HELL: Record<string, string> = {
  "color-scheme": "light",
  "--void": "#dfe3e8", "--title-top": "#f7f8fa", "--title-bot": "#eceef2", "--app": "#f4f5f7", "--panel": "#f7f8fa", "--bar": "#eef0f3",
  "--card-alt": "#e7eaee", "--card": "#ffffff", "--raised": "#e4e7ec", "--raised-2": "#d9dde3", "--row-hover": "#e9ecf0", "--scrub-track": "#e2e5ea",
  "--border": "#ccd2da", "--border-2": "#dde1e7", "--border-focus": "#9aa4b2", "--scroll-thumb": "#c3c9d2",
  // 1.0 Kontrast: --dim/--meta ≥ 4,5:1 auch auf --card-alt (vorher 4,47 bzw. 4,17), --danger als Text dunkler (vorher 3,1)
  "--text": "#15181d", "--text-soft": "#2d333b", "--text-quiet": "#353c46", "--muted": "#5a6370", "--dim": "#606976", "--faint": "#a3abb6", "--meta": "#5f6874", "--danger": "#bd3636",
  "--tool-label": "#4a525d", "--menu-label": "#3d4550", "--brand-ink": "#5b3a8c",
  "--accent": "#7c3aed", "--accent-hi": "#6d28d9", "--accent-bg": "#efe7fd", "--accent-border": "#c4a8f5", "--accent-sel": "#f3edfd",
  "--surface-overlay": "rgba(255, 255, 255, .88)", "--surface-overlay-strong": "rgba(255, 255, 255, .92)", "--surface-overlay-accent": "rgba(239, 231, 253, .94)",
  // Claude: auf hellem Grund dunkle Schrift in Agentenfarbe
  "--agent-text": "#5b21b6", "--agent-bg": "rgba(139, 92, 246, .12)", "--agent-rand": "rgba(109, 40, 217, .55)",
  "--ansicht-skizze-frei": "#0369a1", "--ansicht-skizze-fest": "#15181d", "--ansicht-fehler": "#dc2626", // Skizzen auf hellem Grund
};

const ORANGE: Record<string, string> = {
  "--dim": "#858585",
  "--void": "#0b0a09", "--title-top": "#0e0c0a", "--title-bot": "#070605", "--app": "#0d0c0b", "--panel": "#11100e", "--bar": "#13110f",
  "--card-alt": "#171512", "--card": "#1a1815", "--raised": "#24211c", "--raised-2": "#2d2923", "--row-hover": "#1d1a16",
  "--border": "#2c2823", "--border-2": "#211e1a", "--border-focus": "#4a4238", "--scroll-thumb": "#2f2a24",
  "--brand-ink": "#ffb066",
  "--accent": "#ff7a00", "--accent-hi": "#ff9a3d", "--accent-bg": "#2b1705", "--accent-border": "#7a3d05", "--accent-sel": "#1f1206",
  "--on-accent": "#1a0f05", // 1.0 Kontrast: dunkle Schrift auf Orange (Weiß: 2,6:1)
  "--surface-overlay-accent": "rgba(43, 23, 5, .92)",
};

const ROT: Record<string, string> = {
  "--dim": "#858585",
  "--void": "#0a0a0a", "--title-top": "#0d0d0d", "--title-bot": "#060606", "--app": "#0c0c0c", "--panel": "#101010", "--bar": "#121212",
  "--card-alt": "#161616", "--card": "#191919", "--raised": "#232323", "--raised-2": "#2c2c2c", "--row-hover": "#1c1c1c",
  "--border": "#2a2a2a", "--border-2": "#1f1f1f", "--border-focus": "#474747", "--scroll-thumb": "#2e2e2e",
  "--brand-ink": "#f2a3a6",
  "--accent": "#e3262f", "--accent-hi": "#f05a61", "--accent-bg": "#2a0b0d", "--accent-border": "#7a1a1f", "--accent-sel": "#1e0a0b",
  "--surface-overlay-accent": "rgba(42, 11, 13, .92)",
};

export const FARBWELT: Readonly<Record<FarbweltId, Farbwelt>> = Object.freeze({
  lavendel: {
    id: "lavendel", name: tr("Schwarz & Lavendel"), text: tr("Schwarz und Grau, Lavendel als Akzent, Speed-Lines am Rand der 3D-Fläche"),
    tokens: Object.freeze(LAVENDEL), hintergruende: ["#000000", "#1a1a1a", "#2e2e2e", "#14123f"], speedLines: true, wortmarke: "graffiti", hell: false, erhaben: true,
    muster: { flaeche: "#0d0d0d", hintergrund: "#000000", akzent: "#5a4cff" },
  },
  midnight: {
    id: "midnight", name: tr("Violett"), text: tr("Das frühere Midnight mit violettem Akzent"),
    tokens: Object.freeze({ "--dim": "#858585", "--knopf-primaer-grund": "#994de1" }), hintergruende: ["#080a0d", "#0e1114", "#1a1226"], speedLines: false, wortmarke: "raute", hell: false, erhaben: false, // Knopf: Weiß auf #a855f7 nur 3,96:1
    muster: { flaeche: "#0e1114", hintergrund: "#080a0d", akzent: "#a855f7" },
  },
  hell: {
    id: "hell", name: tr("Hell"), text: tr("Helle Flächen, dunkle Schrift, Violett als Akzent"),
    tokens: Object.freeze(HELL), hintergruende: ["#dfe3e8", "#eceef2", "#ffffff"], speedLines: false, wortmarke: "raute", hell: true, erhaben: false,
    muster: { flaeche: "#f4f5f7", hintergrund: "#dfe3e8", akzent: "#7c3aed" },
  },
  orange: {
    id: "orange", name: tr("Schwarz & Orange"), text: tr("Schwarz mit Orange als Akzent"),
    tokens: Object.freeze(ORANGE), hintergruende: ["#0b0a09", "#14110d", "#1f1206"], speedLines: false, wortmarke: "raute", hell: false, erhaben: false,
    muster: { flaeche: "#121212", hintergrund: "#0b0a09", akzent: "#ff7a00" },
  },
  rot: {
    id: "rot", name: tr("Schwarz & Rot"), text: tr("Schwarz mit kräftigem Rot als Akzent"),
    tokens: Object.freeze(ROT), hintergruende: ["#0a0a0a", "#141414", "#1e0a0b"], speedLines: false, wortmarke: "raute", hell: false, erhaben: false,
    muster: { flaeche: "#111111", hintergrund: "#0a0a0a", akzent: "#e3262f" },
  },
});
export const FARBWELT_LISTE: readonly Farbwelt[] = FARBWELTEN.map((id) => FARBWELT[id]);

// Speed-Lines des Designs (Rand der 3D-Fläche, wörtlich): Seite, Anteil von oben bzw. unten, Länge, Dicke, Farbe, Deckkraft
export interface SpeedLine {
  seite: "links" | "rechts";
  von: "oben" | "unten";
  prozent: number;
  laenge: number;
  dicke: number;
  farbe: string;
  deckkraft: number;
}
export const SPEED_LINES: readonly SpeedLine[] = Object.freeze([
  { seite: "links", von: "oben", prozent: 13, laenge: 130, dicke: 3, farbe: "#ffffff", deckkraft: 0.85 },
  { seite: "links", von: "oben", prozent: 15.5, laenge: 56, dicke: 2, farbe: "#e9e9ff", deckkraft: 0.6 },
  { seite: "rechts", von: "oben", prozent: 44, laenge: 150, dicke: 3, farbe: "#ffffff", deckkraft: 0.8 },
  { seite: "rechts", von: "oben", prozent: 46.5, laenge: 64, dicke: 2, farbe: "#d7d7ff", deckkraft: 0.55 },
  { seite: "links", von: "unten", prozent: 24, laenge: 190, dicke: 3, farbe: "#ffffff", deckkraft: 0.75 },
  { seite: "links", von: "unten", prozent: 21.5, laenge: 84, dicke: 2, farbe: "#afafde", deckkraft: 0.55 },
  { seite: "rechts", von: "unten", prozent: 30, laenge: 120, dicke: 3, farbe: "#ffffff", deckkraft: 0.7 },
]);

// ── Akzentfarbe ─────────────────────────────────────────────────────────────────────────────────────────────────
// „#a855f7“ mit Weiß bzw. Schwarz mischen (Anteil 0…1) → „#rrggbb“
export function mischen(farbe: string, mit: string, anteil: number): string {
  const z = (f: string) => [1, 3, 5].map((i) => Number.parseInt(f.slice(i, i + 2), 16));
  const a = z(farbe);
  const b = z(mit);
  return `#${a.map((x, i) => Math.round(x + (b[i] - x) * anteil).toString(16).padStart(2, "0")).join("")}`;
}

// Abgeleitete Akzent-Töne wie in tokens.css (hi heller; bg/border/sel dunkle Flächen mit Akzentstich)
export function akzentTokens(akzent: string, hell: boolean): Record<string, string> {
  return {
    "--accent": akzent,
    "--accent-hi": mischen(akzent, "#ffffff", 0.3),
    "--accent-bg": hell ? mischen(akzent, "#ffffff", 0.86) : mischen(akzent, "#000000", 0.82),
    "--accent-border": hell ? mischen(akzent, "#ffffff", 0.55) : mischen(akzent, "#000000", 0.55),
    "--accent-sel": hell ? mischen(akzent, "#ffffff", 0.9) : mischen(akzent, "#000000", 0.88),
  };
}

// Primärknopf aus einer eigenen Akzentfarbe: Grund = Akzent 80 % mit Weiß, Rand 90 %, Text = Akzent 85 % mit Schwarz,
// Schatten aus --accent-border (nur Welten mit erhabenem Knopf; sonst gilt wie bisher die Akzentfarbe selbst)
export function knopfTokens(akzent: string): Record<string, string> {
  const rand = mischen(akzent, "#000000", 0.55);
  return {
    "--knopf-primaer-grund": mischen(akzent, "#ffffff", 0.8),
    "--knopf-primaer-rand": mischen(akzent, "#ffffff", 0.9),
    "--knopf-primaer-text": mischen(akzent, "#000000", 0.85),
    "--knopf-primaer-schatten": `0 3px 0 ${rand}, 0 5px 0 ${mischen(rand, "#000000", 0.5)}`,
  };
}

// ── Kontrast (WCAG 2.x) ─────────────────────────────────────────────────────────────────────────────────────
// Relative Leuchtdichte und Kontrastverhältnis zweier „#rrggbb“ (1 … 21)
export function leuchtdichte(hex: string): number {
  const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
export function kontrast(a: string, b: string): number {
  const x = leuchtdichte(a);
  const y = leuchtdichte(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const AA = 4.5; // Text (WCAG AA, normale Größe)
// Die Farbe so wenig wie nötig Richtung Weiß bzw. Schwarz gemischt, dass sie auf allen Flächen ≥ ziel erreicht
// (richtung fehlt: Richtung Schwarz, wenn die Farbe heller ist als die Flächen im Mittel – sonst Richtung Weiß)
export function lesbar(farbe: string, flaechen: readonly string[], ziel = AA + 0.1, richtung?: "#000000" | "#ffffff"): string {
  const mittel = flaechen.reduce((s, f) => s + leuchtdichte(f), 0) / Math.max(1, flaechen.length);
  const hell = richtung ? richtung === "#000000" : mittel > 0.4;
  for (let i = 0; i <= 100; i++) {
    const c = mischen(farbe, hell ? "#000000" : "#ffffff", i / 100);
    if (flaechen.every((f) => kontrast(c, f) >= ziel)) return c;
  }
  return hell ? "#000000" : "#ffffff";
}
// Schrift auf einer Fläche: Weiß, sonst fast Schwarz – eins von beiden erreicht immer ≥ 4,58:1
export const schriftAuf = (grund: string): string => (kontrast("#ffffff", grund) >= AA ? "#ffffff" : "#120f0c");

// ── Eigene Farbwelt (1.0) ─────────────────────────────────────────────────────────────────────────────────────
// Aus Grundton (die Fläche des Fensters, --app) und Akzent alle Tokens: Flächen-Leiter wie in tokens.css (dunkel: zum Weiß
// hin heller, hell: Fläche weiß, Fenster und Leisten etwas dunkler), Schrift aus dem Grundton gemischt und auf jeder
// Textfläche lesbar gemacht (≥ 4,6:1), Akzent-Töne wie akzentTokens, 3D-Fläche aus dem Grundton.
// Hell heißt: dunkle Schrift ist darauf lesbarer als weiße
export const istHell = (grundton: string) => kontrast("#000000", grundton) > kontrast("#ffffff", grundton);
// Ein mittlerer Grundton trägt keine lesbare Schrift auf allen Flächen der Leiter – er wird so wenig wie nötig dunkler
// (dunkle Welt) bzw. heller (helle Welt), bis weiße bzw. schwarze Schrift auf der hellsten bzw. dunkelsten Textfläche ≥ 5:1 hat
export function grundtonLesbar(grundton: string): string {
  const hell = istHell(grundton);
  const probe = (g: string) => (hell ? kontrast("#000000", mischen(g, "#000000", 0.08)) : kontrast("#ffffff", mischen(g, "#ffffff", 0.11)));
  for (let i = 0; i <= 100; i++) {
    const g = mischen(grundton, hell ? "#ffffff" : "#000000", i / 100);
    if (probe(g) >= 5) return g;
  }
  return hell ? "#ffffff" : "#000000";
}
export function eigeneFarbwelt(e: EigeneWelt): Farbwelt {
  const g = grundtonLesbar(e.grundton);
  const hell = istHell(g);
  const zu = hell ? "#000000" : "#ffffff"; // Richtung „mehr Kontrast“
  const weg = hell ? "#ffffff" : "#000000";
  const m = (anteil: number) => mischen(g, zu, anteil);
  const flaechen = hell
    ? { "--void": mischen(g, "#000000", 0.1), "--title-top": mischen(g, "#ffffff", 0.4), "--title-bot": mischen(g, "#000000", 0.02), "--app": g, "--panel": mischen(g, "#ffffff", 0.45), "--bar": mischen(g, "#000000", 0.03), "--card-alt": mischen(g, "#000000", 0.06), "--card": "#ffffff", "--raised": mischen(g, "#000000", 0.08), "--raised-2": mischen(g, "#000000", 0.13), "--row-hover": mischen(g, "#000000", 0.05), "--scrub-track": mischen(g, "#000000", 0.07) }
    : { "--void": mischen(g, weg, 0.3), "--title-top": mischen(g, weg, 0.15), "--title-bot": mischen(g, weg, 0.4), "--app": g, "--panel": m(0.02), "--bar": m(0.035), "--card-alt": m(0.055), "--card": m(0.075), "--raised": m(0.11), "--raised-2": m(0.15), "--row-hover": m(0.065), "--scrub-track": mischen(g, weg, 0.2) };
  const text = [flaechen["--panel"], flaechen["--app"], flaechen["--bar"], flaechen["--card"], flaechen["--card-alt"]];
  const knopf = [flaechen["--raised"], flaechen["--raised-2"]];
  const t = (anteil: number, auf = text) => lesbar(m(anteil), auf, AA + 0.1, zu);
  const l = (farbe: string, auf: readonly string[]) => lesbar(farbe, auf, AA + 0.1, zu);
  const akzent = akzentTokens(e.akzent, hell);
  const tokens: Record<string, string> = {
    ...(hell && { "color-scheme": "light" }),
    ...flaechen,
    "--border": m(hell ? 0.16 : 0.13), "--border-2": m(hell ? 0.1 : 0.08), "--border-focus": m(hell ? 0.32 : 0.24), "--scroll-thumb": m(hell ? 0.2 : 0.15),
    "--text": t(0.92, [...text, ...knopf]), "--text-soft": t(0.78, [...text, ...knopf]), "--text-quiet": t(0.85, [...text, ...knopf]), "--muted": t(0.6), "--dim": t(0.55), "--meta": t(0.55),
    "--faint": m(hell ? 0.32 : 0.3), "--tool-label": t(0.66), "--menu-label": t(0.66), "--brand-ink": l(mischen(e.akzent, zu, 0.5), text),
    ...akzent,
    "--accent-hi": l(hell ? mischen(e.akzent, "#000000", 0.3) : akzent["--accent-hi"]!, [...text, akzent["--accent-bg"]!]),
    "--on-accent": schriftAuf(e.akzent),
    "--danger": l(hell ? "#c62828" : "#f05252", text),
    "--surface-overlay": `${mischen(flaechen["--panel"], weg, 0)}e0`, "--surface-overlay-strong": `${flaechen["--panel"]}eb`, "--surface-overlay-accent": `${akzent["--accent-bg"]}eb`,
    "--ansicht-auswahl": e.akzent, "--ansicht-hover": akzent["--accent-hi"]!, "--ansicht-fang": akzent["--accent-hi"]!, "--ansicht-lineal-zeiger": akzent["--accent-hi"]!, "--ansicht-mass": akzent["--accent-hi"]!,
    "--ansicht-raster-fein": m(hell ? 0.18 : 0.16), "--ansicht-raster-grob": m(hell ? 0.4 : 0.42), "--ansicht-lineal": t(0.55), "--ansicht-lineal-grund": `${flaechen["--void"]}db`,
    ...(hell && { "--agent-text": "#5b21b6", "--agent-bg": "rgba(139, 92, 246, .12)", "--agent-rand": "rgba(109, 40, 217, .55)", "--ansicht-skizze-frei": "#0369a1", "--ansicht-skizze-fest": "#15181d", "--ansicht-fehler": "#dc2626", "--ansicht-koerper": "#9aa3b2", "--ansicht-kante": "#3d4550" }),
  };
  return {
    id: FARBWELT_STANDARD, name: e.name, text: tr`Eigene Welt: Grundton ${e.grundton}${g !== e.grundton ? tr` (für lesbare Schrift ${g})` : ""}, Akzent ${e.akzent}`, tokens: Object.freeze(tokens),
    hintergruende: [flaechen["--void"], g, mischen(e.akzent, weg, 0.85)], speedLines: false, wortmarke: "raute", hell, erhaben: false,
    muster: { flaeche: g, hintergrund: flaechen["--void"], akzent: e.akzent },
  };
}

// Die Welt für die Anzeige: eine eigene oder eine der fünf
export const weltVon = (t: Pick<ThemaDaten, "farbwelt" | "eigen">): Farbwelt => (t.eigen ? eigeneFarbwelt(t.eigen) : (FARBWELT[t.farbwelt] ?? FARBWELT[FARBWELT_STANDARD]));

// 3D-Auswahlfarben der Welt: eine eigene Akzentfarbe entfernt sie, dann greift die Rückfallkette auf --accent
const AKZENT_ABHAENGIG_3D = ["--ansicht-auswahl", "--ansicht-hover", "--ansicht-hover-ton", "--ansicht-fang", "--ansicht-lineal-zeiger", "--ansicht-mass"];

// Alle Variablen, die eine Welt setzen kann – themaAnwenden räumt sie vor jedem Wechsel weg
export const WELT_VARIABLEN: readonly string[] = [
  ...new Set([
    ...FARBWELT_LISTE.flatMap((w) => Object.keys(w.tokens)),
    ...Object.keys(eigeneFarbwelt({ id: "x", name: "x", grundton: "#101418", akzent: "#3b82f6" }).tokens),
    ...Object.keys(eigeneFarbwelt({ id: "x", name: "x", grundton: "#f4f5f7", akzent: "#3b82f6" }).tokens),
    "--on-accent",
    ...Object.keys(akzentTokens("#000000", false)),
    ...Object.keys(knopfTokens("#000000")),
    "--ansicht-hintergrund",
    "--ansicht-koerper", "--ansicht-kante", "--ansicht-raster-fein", "--ansicht-raster-grob", "--ansicht-licht-staerke",
  ]),
];

// Die Variablen am :root für diese Wahl: Tokens der Welt + eigene Akzentfarbe + 3D-Fläche
export function farbweltVariablen(t: Pick<ThemaDaten, "farbwelt" | "akzent" | "farben" | "eigen"> & { speedLines?: boolean }): Record<string, string> {
  if (t.eigen) {
    const e = eigeneFarbwelt(t.eigen);
    return { ...e.tokens, "--ansicht-hintergrund": t.eigen.hintergrund ?? e.hintergruende[0]! };
  }
  const w = FARBWELT[t.farbwelt] ?? FARBWELT[FARBWELT_STANDARD];
  const v: Record<string, string> = { ...w.tokens };
  if (t.akzent) {
    for (const k of AKZENT_ABHAENGIG_3D) delete v[k];
    Object.assign(v, akzentTokens(t.akzent, w.hell));
    if (w.erhaben) Object.assign(v, knopfTokens(t.akzent), { "--ansicht-licht": t.akzent, "--ansicht-schnitt": t.akzent }); // Fülllicht und Schnittfläche folgen dem Akzent
    else {
      // flacher Knopf in der Akzentfarbe: Schrift weiß oder dunkel, je nachdem, was lesbar ist (1.0 Kontrast)
      delete v["--knopf-primaer-grund"];
      v["--on-accent"] = schriftAuf(t.akzent);
    }
  }
  v["--ansicht-hintergrund"] = t.farben?.hintergrund ?? w.hintergruende[0];
  return v;
}

// ── Schriftgröße (1.0) ───────────────────────────────────────────────────────────────────────────────────────
// Die Schrift-Tokens aus tokens.css (pt × 1,333) mit Faktor; null = Standard (Variable am :root entfernen)
export const SCHRIFT_TOKENS: Readonly<Record<string, number>> = Object.freeze({ "--text-7": 9.33, "--text-8": 10.67, "--text-9": 12, "--text-10": 13.33, "--text-13": 17.33, "--text-14": 18.67 });
export function schriftVariablen(faktor: number): Record<string, string | null> {
  return Object.fromEntries(Object.entries(SCHRIFT_TOKENS).map(([k, px]) => [k, faktor === 1 ? null : `${Math.round(px * faktor * 100) / 100}px`]));
}
