// Stil-Tokens (1.0 Feinschliff): Abstände und Radien in den Stylesheets aus tokens.css statt als Zahl. Wandelt jeden Wert von
// padding*, margin*, gap und border-radius um, dessen px-Angaben alle einen Token haben (Radius 1–10 px → --r-N, 999 px →
// --r-full; Abstand 2/4/6/8/10/12/14/16/18/24 px → --space-1 … --space-10). Werte ohne passenden Token (3 px, 5 px …) bleiben.
// Schriftgrößen in px gehen auf die nächste --text-Stufe (höchstens 0,7 px daneben) – so wirkt die Einstellung „Schriftgröße“
// überall; größere Ziffern (28 px, Startfenster) bleiben.
//   node scripts/stil-tokens.ts            umwandeln (nach einem Merge erneut laufen lassen)
//   node scripts/stil-tokens.ts --pruefen  nur zählen; Exit 1, wenn noch etwas umzuwandeln ist (scripts/farbwelten-test.ts)
import { readFileSync, writeFileSync } from "node:fs";

export const DATEIEN = ["app2.css", "anordnungen.css", "live.css", "update.css"].map((n) => new URL(`../src/stil/${n}`, import.meta.url));
const RADIUS: Record<string, string> = Object.fromEntries([...Array.from({ length: 10 }, (_, i) => [`${i + 1}px`, `var(--r-${i + 1})`]), ["999px", "var(--r-full)"]]);
const ABSTAND: Record<string, string> = Object.fromEntries([2, 4, 6, 8, 10, 12, 14, 16, 18, 24].map((px, i) => [`${px}px`, `var(--space-${i + 1})`]));
const SCHRIFT: Record<string, string> = { "9px": "var(--text-7)", "10px": "var(--text-8)", "11px": "var(--text-8)", "12px": "var(--text-9)", "13px": "var(--text-10)", "17px": "var(--text-13)", "18px": "var(--text-14)" };
const EIGENSCHAFT = /(^|[;{\s])((?:padding|margin)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|gap|row-gap|column-gap|border-radius|font-size)\s*:\s*([^;{}]+?)(\s*!important)?\s*(?=;|})/g;

// Ein Wert umgewandelt – oder null, wenn eine px-Angabe keinen Token hat (oder nichts zu tun ist)
export function wertUmwandeln(eigenschaft: string, wert: string): string | null {
  const tabelle = eigenschaft === "border-radius" ? RADIUS : eigenschaft === "font-size" ? SCHRIFT : ABSTAND;
  const teile = wert.trim().split(/\s+/);
  if (!teile.some((t) => /^\d+px$/.test(t))) return null;
  if (!teile.every((t) => t === "0" || t === "auto" || tabelle[t] || /^var\(/.test(t))) return null;
  return teile.map((t) => tabelle[t] ?? t).join(" ");
}

export function umwandeln(css: string): { css: string; n: number } {
  let n = 0;
  const aus = css.replace(EIGENSCHAFT, (ganz: string, vor: string, eig: string, wert: string, wichtig = "") => {
    const neu = wertUmwandeln(eig, wert);
    if (neu === null) return ganz;
    n++;
    return `${vor}${eig}: ${neu}${wichtig}`;
  });
  return { css: aus, n };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pruefen = process.argv.includes("--pruefen");
  let summe = 0;
  for (const d of DATEIEN) {
    const { css, n } = umwandeln(readFileSync(d, "utf8"));
    summe += n;
    if (!pruefen && n) writeFileSync(d, css);
    console.log(`${d.pathname.split("/").pop()}: ${n} ${pruefen ? "offen" : "umgewandelt"}`);
  }
  if (pruefen && summe) process.exit(1);
}
