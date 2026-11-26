// Magnet: die tatsächlichen Seitenfelder als HTML prüfen, ohne Electron. Seit 0.8.6 (druckerfrei): Spiel, Luft und
// Decke im Abschnitt „Passung“ (eingeklappt, Werte mit Startwert), keine Drucker-, Material- oder Profilwahl.
import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import { magnetFragen, MAGNET_DEF } from "../src/erzeuger/magnet/befehl.ts";
import { fragenMitWerten } from "../src/erzeuger/ablauf.ts";
import { ReglerPanel } from "../src/app/ui/ReglerPanel.tsx";
import { einstellen } from "../src/zustand/einstellungen.ts";

const p = MAGNET_DEF.vorgaben();
let anzahl = 0;
// Klappknopf eines Abschnitts: aria-expanded (Reihenfolge der Attribute egal)
const klappe = (html: string, name: string) => {
  const i = html.indexOf(`data-testid="abschnitt-klappe-${name}"`);
  return i < 0 ? "" : html.slice(html.lastIndexOf("<button", i), html.indexOf(">", i) + 1);
};
const aufgeklappt = (html: string, name: string) => /aria-expanded="(true|false)"/.exec(klappe(html, name))?.[1];
const panel = (werte: typeof p) => {
  const f = fragenMitWerten(magnetFragen(werte), werte);
  return { f, html: render(<ReglerPanel f={{ ...f, punkt: false, fertigErlaubt: true, hinweis: "Magnettaschen", beantworten: () => {} }} />) };
};
for (const werte of [p, { ...p, g: "eigen", u: "magnet" as const }]) {
  einstellen("abschnitteOffen", []);
  const { f, html } = panel(werte);
  for (const text of ["Art A", "Sockel", "Gegenstück", "Passung"]) assert.ok(html.includes(text), text);
  for (const text of ["Slicer-Profil", "Drucker", "Material", "Abdeckung (0 = Profil)"]) assert.ok(!html.includes(text), `${text} gibt es seit 0.8.6 nicht mehr`);
  // Passung eingeklappt: Titel als Knopf, Felder erst aufgeklappt
  assert.equal(aufgeklappt(html, "Passung"), "false");
  assert.ok(!html.includes('data-testid="feld-spiel"'), "eingeklappt ohne Felder");
  einstellen("abschnitteOffen", ["Passung"]);
  const offen = panel(werte).html;
  assert.equal(aufgeklappt(offen, "Passung"), "true");
  for (const id of ["spiel", "luft", "decke"]) assert.ok(offen.includes(`data-testid="feld-${id}"`), id);
  // Startwerte eingeschlossen: Spiel 0,3 · Luft 0,3 · Decke 0,4
  const wert = (id: string) => f.felder.find((x) => x.id === id);
  assert.deepEqual([wert("spiel")?.wert, wert("luft")?.wert, wert("decke")?.wert], [0.3, 0.3, 0.4]);
  assert.deepEqual([wert("spiel")?.startwert, wert("luft")?.startwert, wert("decke")?.startwert], [0.3, 0.3, 0.4]);
  if (werte.g === "eigen") {
    for (const text of ["Magnet-Ø", "Magnethöhe", "Art B", "Druckstellung B"]) assert.ok(offen.includes(text), text);
    for (const id of ["spielB", "luftB"]) assert.ok(offen.includes(`data-testid="feld-${id}"`), id);
  } else assert.ok(!html.includes("Druckstellung B"));
  anzahl++;
}
einstellen("abschnitteOffen", []);
console.log(`${anzahl} Magnet-Oberflächentests bestanden (SSR).`);
