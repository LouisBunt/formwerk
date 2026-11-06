// Satz, Paar, Serie (Plan „Ideen 1–10“ §1.3 Nr. 12, §2.1 G1; Paket W1-6): Teile eines Erzeugers, die zusammengehören –
// Gehäuse (Boden + Deckel), Bajonett (Hals + Deckel), Drehknopf-Serie. Gespeichert als erzeuger.satz {id, rolle, partner}
// plus eine Szenengruppe für den Outliner. Eine Serie darf sich ein Shape-Handle teilen (Shapes sind unveränderlich).
// Beim Nachrechnen gilt: Mitglied ist, wer in `partner` steht UND noch einen Erzeuger derselben Art mit derselben Satz-Id
// trägt. Fehlende (gelöscht), flache (Direktbearbeitung nahm den Erzeuger) und mehrdeutige Partner (gleiche Rolle
// doppelt – Kopie ohne nachDuplizieren) bleiben unangetastet; die Hinweise nennen sie.

import { neueId, type Szene, type SzObjekt } from "../szene/szene.ts";

export type SatzKoerper = Extract<SzObjekt, { art: "koerper" }>;

export interface SatzAufloesung {
  objekt: SatzKoerper; // das bearbeitete Teil
  satzId: string | null; // null: kein Satz
  mitglieder: SatzKoerper[]; // je Rolle genau eines, das bearbeitete eingeschlossen (zuerst)
  flach: SzObjekt[]; // Partner ohne (passenden) Erzeuger
  fehlend: string[]; // Partner-Ids, die es nicht mehr gibt
  mehrdeutig: SatzKoerper[]; // gleiche Rolle doppelt – nicht angefasst
  hinweise: string[];
}

const satzVon = (o: SzObjekt | undefined) => (o?.art === "koerper" ? o.erzeuger?.satz : undefined);

// Satz des Objekts `id` (ein Körper mit Erzeuger) in der Szene auflösen
export function satzAufloesen(s: Szene, id: string): SatzAufloesung {
  const o = s.objekte.get(id);
  if (o?.art !== "koerper" || !o.erzeuger) throw new Error(`Objekt ${id} ist kein Körper mit Erzeuger`);
  const satz = o.erzeuger.satz;
  const leer: SatzAufloesung = { objekt: o, satzId: null, mitglieder: [o], flach: [], fehlend: [], mehrdeutig: [], hinweise: [] };
  if (!satz) return leer;
  const art = o.erzeuger.art;
  const flach: SzObjekt[] = [];
  const fehlend: string[] = [];
  const kandidaten: SatzKoerper[] = [];
  for (const pid of new Set(satz.partner)) {
    if (pid === o.id) continue;
    const p = s.objekte.get(pid);
    if (!p) fehlend.push(pid);
    else if (p.art !== "koerper" || p.erzeuger?.art !== art || p.erzeuger.satz?.id !== satz.id) flach.push(p);
    else kandidaten.push(p);
  }
  // Rollen zählen über alle Körper mit dieser Satz-Id (auch nicht genannte Kopien): doppelt = mehrdeutig
  const jeRolle = new Map<string, SatzKoerper[]>();
  for (const x of s.objekte.values()) {
    if (x.art !== "koerper" || x.erzeuger?.art !== art || satzVon(x)?.id !== satz.id) continue;
    const r = satzVon(x)!.rolle;
    jeRolle.set(r, [...(jeRolle.get(r) ?? []), x]);
  }
  const eindeutig = (x: SatzKoerper) => (jeRolle.get(satzVon(x)!.rolle) ?? []).length <= 1;
  const mehrdeutig = [...jeRolle.values()].filter((l) => l.length > 1).flat().filter((x) => x.id !== o.id);
  const mitglieder = [o, ...kandidaten.filter(eindeutig)];
  const hinweise: string[] = [];
  for (const p of flach) hinweise.push(`Partner „${p.name}“ ist flach (ohne Erzeuger) – bleibt unverändert`);
  if (fehlend.length) hinweise.push(fehlend.length === 1 ? "Ein Partner wurde gelöscht – er wird nicht neu angelegt" : `${fehlend.length} Partner wurden gelöscht – sie werden nicht neu angelegt`);
  for (const p of mehrdeutig) hinweise.push(`„${p.name}“ hat die Rolle „${satzVon(p)!.rolle}“ doppelt im Satz – mehrdeutig, bleibt unverändert`);
  return { objekt: o, satzId: satz.id, mitglieder, flach, fehlend, mehrdeutig, hinweise };
}

// satz-Felder für die Teile eines Satzes: jeder nennt alle anderen als Partner
export function satzFelder(teile: readonly { id: string; rolle: string }[], satzId: string): Map<string, { id: string; rolle: string; partner: string[] }> {
  return new Map(teile.map((t) => [t.id, { id: satzId, rolle: t.rolle, partner: teile.filter((x) => x.id !== t.id).map((x) => x.id) }]));
}

// Duplizier-Haken (rein; Einbau in S2/W2): `kopien` sind die neuen Objekte, `zuordnung` alt → neu. Wurden Partner mit
// kopiert, bekommen die Kopien eines Satzes gemeinsam eine NEUE Satz-Id und zeigen aufeinander; eine Kopie ohne
// mitkopierte Partner verliert den Satz (eigenständiges Teil) – sonst wäre der Satz des Originals mehrdeutig.
export function nachDuplizieren(kopien: readonly SzObjekt[], zuordnung: ReadonlyMap<string, string>, neueSatzId: () => string = () => neueId("s")): SzObjekt[] {
  const neueIds = new Set(zuordnung.values());
  const satzNeu = new Map<string, string>(); // alte Satz-Id → neue
  return kopien.map((original) => {
    // Eine Kopie erhält keine Verbindung zum Original-Inlay (F8 W10), auch bei gemeinsamer Auswahl.
    let k = original;
    if (k.art === "koerper") {
      if (k.erzeuger?.art === "inlay") {
        const { erzeuger: _erzeuger, ...rest } = k;
        k = rest;
      }
      if (k.merkmale?.some((m) => m.art === "inlay-tasche"))
        k = { ...k, merkmale: k.merkmale.map((m) => {
          if (m.art !== "inlay-tasche") return m;
          const { inlay: _inlay, inlayIds: _inlayIds, ...parameter } = m.parameter;
          return { ...m, parameter };
        }) };
    }
    if (k.art !== "koerper" || !k.erzeuger?.satz) return k;
    const s = k.erzeuger.satz;
    const partner = s.partner.map((p) => zuordnung.get(p)).filter((p): p is string => p !== undefined && p !== k.id && neueIds.has(p));
    // Eine allein kopierte Satz-Kopie behält ihre Rolle: eigener Satz mit neuer Id ohne Partner. Sonst wird sie beim
    // Bearbeiten zum Boden bzw. zu einem neuen Deckel (W2-4, D1: Einzelkopie).
    if (!partner.length) return { ...k, erzeuger: { ...k.erzeuger, satz: { ...s, id: neueSatzId(), partner: [] } } };
    let id = satzNeu.get(s.id);
    if (!id) satzNeu.set(s.id, (id = neueSatzId()));
    return { ...k, erzeuger: { ...k.erzeuger, satz: { ...s, id, partner } } };
  });
}
