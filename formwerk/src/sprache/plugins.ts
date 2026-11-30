// Texte aus Plugins (1.3): Plugins laufen abgeschottet in ihrer Zelle und schreiben deutsch – auch ihre Meldungen mit
// eingesetzten Werten („Fuß: mindestens 0,15“). Die Brücke (plugins/bruecke.ts) und das Plugin-Regal geben jeden Text
// eines Plugins durch trPlugin: erst der genaue Eintrag (plugins-en.json, dann der Katalog der App), sonst die erste
// Vorlage mit Platzhaltern, die ganz passt – deren eingesetzte Werte werden ebenso übersetzt (ein Feldname, eine Zahl
// mit Dezimalkomma). Was nirgends passt, bleibt wie es ist. Neue Texte der mitgelieferten Plugins gehören in
// plugins-en.json (npm run test:sprache prüft sie).

import PLUGINS_EN from "./plugins-en.json" with { type: "json" };
import { sprache, trWenn } from "./sprache.ts";

const katalog = PLUGINS_EN as Readonly<Record<string, string>>;
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Vorlage {
  schluessel: string;
  muster: RegExp;
  nummern: number[];
}
let vorlagen: Vorlage[] | null = null;
function vorlagenLesen(): Vorlage[] {
  if (vorlagen) return vorlagen;
  vorlagen = Object.keys(katalog)
    .filter((k) => /\{\d+\}/.test(k) && k.replace(/\{\d+\}/g, "").trim().length > 0)
    .map((k) => ({ schluessel: k, muster: new RegExp(`^${k.split(/\{\d+\}/).map(esc).join("([\\s\\S]*?)")}$`), nummern: [...k.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])) }))
    // genauere Vorlagen (mehr fester Text) zuerst
    .sort((a, b) => b.schluessel.replace(/\{\d+\}/g, "").length - a.schluessel.replace(/\{\d+\}/g, "").length);
  return vorlagen;
}

// „0,15“, „−0,3 mm“, „12,5°“ → Dezimalpunkt
const zahlEnglisch = (t: string): string => (/^[-−+]?\d[\d.]*(,\d+)?\s?(mm|cm|°|%|×|g|cm³|mm²|mm³)?$/.test(t.trim()) ? t.replace(/(\d),(\d)/g, "$1.$2") : t);

export function trPlugin(text: string, tiefe = 0): string {
  if (sprache() === "de" || !text) return text;
  if (Object.hasOwn(katalog, text)) return katalog[text];
  const app = trWenn(text);
  if (app !== text) return app;
  if (tiefe > 3) return zahlEnglisch(text);
  for (const v of vorlagenLesen()) {
    const m = v.muster.exec(text);
    if (!m) continue;
    const werte: string[] = [];
    v.nummern.forEach((n, i) => (werte[n] = trPlugin(m[i + 1], tiefe + 1)));
    return katalog[v.schluessel].replace(/\{(\d+)\}/g, (_, n: string) => werte[Number(n)] ?? "");
  }
  return zahlEnglisch(text);
}
