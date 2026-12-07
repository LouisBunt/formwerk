// Befehl „An Gliederpuppe anpassen“: ein Netzkörper mit Skelett (geskinnte FBX) und eine Cosplay-Gliederpuppe gewählt
// → ein neuer Netzkörper, über die Knochen auf die Maße und die Haltung der Puppe umgerechnet (cosplay/anpassen.ts).
// Ein Rückgängig-Schritt. Meldet sich selbst an (Eintrag + Ausführung) – netzBefehleAnmelden() (netz/befehle.ts) ruft cosplayBefehleAnmelden().

import { type Kontext, meldung } from "../befehle/rahmen.ts";
import { befehl, befehlAnmelden, type Befehl } from "../befehle/register.ts";
import { planen } from "../erzeuger/ablauf.ts";
import { erzeugerDef } from "../erzeuger/registry.ts";
import { hautSetzen, hautVerschweissen, hautVon } from "../netz/haut.ts";
import { netzObjekt, netzVorbereiten, type NetzObjekt } from "../netz/objekte.ts";
import type { ZellPlan } from "../plugins/bruecke.ts";
import { mitObjekt, type SzObjekt } from "../szene/szene.ts";
import { invers, matMal } from "../werkzeuge/mathe.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { type AnpassenErgebnis, AnpassenFehler, anpassenRechnen, type FigurPlan, HELDENHAFTIGKEIT_STANDARD } from "./anpassen.ts";
import { WOW_TABELLEN } from "./knochen-wow.ts";
import { tr } from "../sprache/sprache.ts";

export const ANPASSEN_BEFEHL = "netz.anGliederpuppe";
const FIGUR_ART = "cosplay--figur";
const SCHRITT = tr("An Gliederpuppe anpassen");

// Ablehnung des ganzen Befehls: der Rahmen zeigt die Meldung, nichts ändert sich
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
// Knochentabelle: männlich und weiblich sind (noch) gleich – keine Wahl anbieten, die nichts ändert (knochen-wow.ts)
const TABELLE = WOW_TABELLEN["mensch-maennlich"];

/** Startwert der Heldenhaftigkeit in %: der zuletzt vom Nutzer gewählte (oder bei Vorgaben „zuletzt“), sonst 50. */
export function anpassenStartwert(k: Pick<Kontext, "quelle" | "vorgaben">): number {
  if (k.quelle !== "nutzer" && k.vorgaben !== "zuletzt") return HELDENHAFTIGKEIT_STANDARD * 100;
  const w = vorgabenLesen(ANPASSEN_BEFEHL).heldenhaftigkeit;
  return typeof w === "number" && Number.isFinite(w) && w >= 0 && w <= 100 ? w : HELDENHAFTIGKEIT_STANDARD * 100;
}

async function anpassenBefehl(k: Kontext) {
  const z = k.zustand();
  const gewaehlt = z.auswahl.objekte.map((id) => z.szene.objekte.get(id)).filter((o): o is SzObjekt => !!o);
  const netz = gewaehlt.find((o): o is NetzObjekt => o.art === "netz" && !!hautVon(o.netz));
  const figur = gewaehlt.find((o) => o.art === "koerper" && o.erzeuger?.art === FIGUR_ART);
  if (!netz) throw fehler(tr("Ein Netzteil mit Skelett wählen (aus einer FBX mit Knochen) – dazu ein Teil der Gliederpuppe"));
  if (!figur || figur.art !== "koerper" || !figur.erzeuger) throw fehler(tr("Dazu ein Teil der Cosplay-Gliederpuppe wählen"));
  const haut = hautVon(netz.netz)!;
  let held = anpassenStartwert(k);
  for (;;) {
    const r = await k.frage({
      hinweis: tr`„${netz.name}“ an die Gliederpuppe anpassen – Heldenhaftigkeit 0 % (deine Maße) bis 100 % (Spiel-Look), Enter rechnet`,
      punkt: false,
      felder: [{ name: tr("Heldenhaftigkeit in %"), id: "heldenhaftigkeit", wert: held, min: 0, max: 100, schritt: 5 }],
      fertigErlaubt: true,
    });
    // Regler bewegt (ohne Enter): Wert übernehmen und weiter fragen
    const neu = r.art === "werte" ? r.werte[0] : r.art === "feld" && r.feld === "heldenhaftigkeit" ? r.wert : undefined;
    if (typeof neu === "number" && Number.isFinite(neu)) {
      if (!(neu >= 0 && neu <= 100)) {
        k.ablehnen(tr("Heldenhaftigkeit: eine Zahl von 0 bis 100 eingeben"));
        continue;
      }
      held = neu;
      if (r.art === "feld") continue;
    } else if (r.art !== "werte" && r.art !== "fertig") {
      k.ablehnen(tr("Hier nur die Heldenhaftigkeit eingeben – Enter rechnet"));
      continue;
    }
    break;
  }
  // nur die Wahl des Nutzers merken – Fernsteuerung und Rezepte ändern seine Vorgabe nicht
  if (k.quelle === "nutzer") vorgabenMerken(ANPASSEN_BEFEHL, { heldenhaftigkeit: held });
  const def = erzeugerDef(FIGUR_ART);
  if (!def) throw fehler(tr("Das Cosplay-Plugin ist nicht geladen – im Plugin-Regal einschalten"));
  const p = await planen(def, figur.erzeuger.parameter);
  if (!p.ok) throw fehler(tr`Die Gliederpuppe lässt sich nicht planen: ${p.fehler}`);
  const plan = ((p.plan as ZellPlan).roh ?? p.plan) as FigurPlan;
  // Figur in die Koordinaten der Netzpunkte
  const figurLage = matMal(invers(netz.platzierung), figur.platzierung);
  let erg;
  try {
    erg = anpassenRechnen(netz.netz.positionen, haut, plan, figurLage, { heldenhaftigkeit: held / 100, tabelle: TABELLE });
  } catch (e) {
    if (e instanceof AnpassenFehler) throw fehler(e.message);
    throw e;
  }
  // Haut (netz/haut.ts): das angepasste Netz liegt in der Pose der Figur, die Bindepose der Quelle gilt dort nicht mehr – ohne Haut
  const { netz: neu } = await netzVorbereiten(erg.positionen, netz.netz.indizes, { signal: k.signal });
  // die umgerechnete Haut mitgeben: so lässt sich das Ergebnis noch einmal anpassen
  hautSetzen(neu, hautVerschweissen(erg.positionen, erg.haut, neu.positionen));
  const ob = netzObjekt(tr`${netz.name} angepasst`, neu, { platzierung: netz.platzierung, ...(netz.gruppe !== undefined && { gruppe: netz.gruppe }) });
  const jetzt = k.zustand();
  k.uebernehmen(SCHRITT, { ...jetzt, szene: mitObjekt(jetzt.szene, ob), auswahl: { objekte: [ob.id], teile: [] } });
  meldung.value = { text: [tr`„${ob.name}“ angelegt (Heldenhaftigkeit ${Math.round(held)} %)`, ...anpassenMeldungen(erg), ...erg.hinweise].join(" · "), art: "info" };
}

/** Was beim Anpassen von selbst korrigiert wurde – je eine Zeile in Alltagssprache mit mm-Zahl. */
export function anpassenMeldungen(erg: Pick<AnpassenErgebnis, "fuesse" | "helm">): string[] {
  const aus: string[] = [];
  const fuss = Object.values(erg.fuesse).filter((x): x is number => x !== undefined && Math.abs(x) >= 1);
  if (fuss.length) {
    // die Seite mit der größeren Korrektur nennen
    const d = fuss.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
    aus.push(d > 0 ? tr`Füße um ${Math.round(d)} mm angehoben, damit die Sohlen auf dem Boden der Puppe stehen` : tr`Füße um ${Math.round(-d)} mm abgesenkt, damit die Sohlen auf dem Boden der Puppe stehen`);
  }
  if (erg.helm) {
    const { umfang, ziel, kopfumfang, unsicher } = erg.helm;
    // ganzer Körper mit Kopf: ob ein Helm drauf sitzt, ist nicht sicher – dann nicht „Helm“ sagen
    if (unsicher) aus.push(tr`Kopfbereich auf innen ${Math.round(umfang)} mm Umfang gebracht (Kopfumfang ${Math.round(kopfumfang)} mm + ${Math.round(ziel - kopfumfang)} mm Spiel)`);
    else aus.push(Math.abs(umfang - ziel) < 1
      ? tr`Helm auf deinen Kopf gebracht: innen ${Math.round(umfang)} mm Umfang (Kopfumfang ${Math.round(kopfumfang)} mm + ${Math.round(ziel - kopfumfang)} mm für Polster)`
      : tr`Helm innen ${Math.round(umfang)} mm Umfang – für deinen Kopf mit Polster wären es ${Math.round(ziel)} mm (Heldenhaftigkeit 0 %)`);
  }
  return aus;
}

export const COSPLAY_BEFEHLE: Befehl[] = [
  {
    id: ANPASSEN_BEFEHL, name: tr("An Gliederpuppe anpassen"), gruppe: "koerper", typ: "werkzeug", kategorie: "netz", symbol: "♙", braucht: ["koerper"],
    suchbegriffe: ["cosplay", "rüstung", "gliederpuppe", "skelett", "knochen", "anpassen", "retarget", "skinning", "armor", "fit to body"],
    beschreibung: tr("Rüstungsteil mit Skelett (FBX mit Knochen) über die Knochen auf Maße und Haltung der gewählten Gliederpuppe umrechnen – als neues Netzteil"),
    ausfuehren: anpassenBefehl,
  },
];

let angemeldet = false;
export function cosplayBefehleAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  for (const b of COSPLAY_BEFEHLE) if (!befehl(b.id)) befehlAnmelden(b);
}
