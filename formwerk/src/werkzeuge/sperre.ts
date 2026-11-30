// Objekt-Sperre der Oberfläche (1.0, szene/sperre.ts): Befehl „Sperren/Entsperren“ (Suche, Kontextmenü), das Schloss im
// Szenenbaum. Schritte des Nutzers – Fern sperrt über objekt.aendern {gesperrt: true}, entsperren kann es nicht.

import { aktiv, meldung } from "../befehle/rahmen.ts";
import { direktSetzen } from "../befehle/register.ts";
import { mitEntsperren, uebernehmen, zustand } from "../app/zustand.ts";
import { istGesperrt, mitSperre, SPERRBAR } from "../szene/sperre.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

// Die Werkstatt behält ihr Wort („Netzkörper“), „Geführt“ sagt „STL-Teile“ (befehle/fassung.ts) – der Wächter für die
// Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { nichts: tr("Sperren: erst Körper, Netzkörper, Kurven, Ebenen oder Skizzen wählen") } as const;

const namen = (n: readonly { name: string }[]) => (n.length === 1 ? `„${n[0]!.name}“` : tr`${n.length} Objekte`);

// Sperrt die Objekte – oder entsperrt sie, wenn alle schon gesperrt sind (wie das Schloss). Rückgabe: die Meldung
export function sperreUmschalten(ids: readonly string[], an?: boolean): string | null {
  if (aktiv.peek()?.quelle === "fern") return (meldung.value = { text: tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc"), art: "info" }), null;
  const z = zustand.peek();
  const objekte = ids.map((id) => z.szene.objekte.get(id)).filter((o) => o && SPERRBAR.has(o.art));
  if (!objekte.length) return (meldung.value = { text: inGefuehrt() ? tr("Sperren: erst Körper, STL-Teile, Kurven, Ebenen oder Skizzen wählen") : WERKSTATT_TEXTE.nichts, art: "info" }), null;
  const sperren = an ?? !objekte.every((o) => istGesperrt(o));
  const r = mitSperre(z.szene, objekte.map((o) => o!.id), sperren);
  if (!r.geaendert.length) return null;
  const name = `${namen(r.geaendert)} ${sperren ? "sperren" : "entsperren"}`;
  const schritt = () => uebernehmen(name, { ...z, szene: r.szene });
  if (sperren) schritt();
  else mitEntsperren(schritt);
  const text = sperren ? tr`${namen(r.geaendert)} gesperrt – lässt sich nicht löschen oder bewegen, auch nicht per Fern` : tr`${namen(r.geaendert)} entsperrt`;
  meldung.value = { text, art: "info" };
  return text;
}

export function sperreAnmelden(): void {
  direktSetzen("objekt.sperren", () => void sperreUmschalten(zustand.peek().auswahl.objekte));
}
