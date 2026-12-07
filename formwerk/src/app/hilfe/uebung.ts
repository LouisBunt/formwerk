// Mitmach-Übung „Dein erstes Teil“: Quader bauen, ein Loch bohren, für den Slicer speichern. Die Schritte kommen aus den
// Anleitungen (befehle/anleitungen.ts); jeder sagt mit `warten`, woran die Übung erkennt, dass er getan ist. Die Übung
// sperrt nichts und klickt nichts – sie schaut auf die Signale des Befehlsrahmens, des Exports und auf die Szene und rückt
// weiter, wenn der Nutzer den Schritt wirklich getan hat. Bricht er einen Befehl ab oder scheitert der, geht sie auf den
// ersten Schritt dieses Befehls zurück. Fehlt in der Szene, was ein früherer Befehl gebaut hat (das Teil, das Loch – etwa
// nach Rückgängig oder Löschen), geht sie an den Anfang dieses Befehls zurück und sagt, warum. Das Loch gilt erst, wenn
// das Teil danach noch ein Stück ist; hat es das Teil zerteilt, bleibt sie beim Loch und sagt das. Befehle der
// Fernsteuerung zählen nicht: solange einer läuft, wartet sie. Beim Start schaut sie auf die Szene: liegt genau ein
// sichtbares Teil da, macht sie mit ihm beim nächsten fehlenden Schritt weiter. Sie merkt sich nichts über einen Neustart
// hinaus. Rein bis auf die Signale `uebungStand`, `uebungGrund`, `uebungWartet` und den Beobachter.
import { effect, signal } from "@preact/signals";
import { type Anleitung, anleitungFuer, type Warten } from "../../befehle/anleitungen.ts";
import { EXPORT, exportiertBei } from "../naechster.ts";
import type { Anordnung } from "../ui/leisten.ts";
import { tr } from "../../sprache/sprache.ts";

export const UEBUNG_BEFEHLE = ["koerper.quader", "koerper.loch", "datei.exportieren"] as const;

export interface UebungsSchritt {
  text: string;
  zeigt: readonly string[];
  warten: Warten;
  befehl: string;
  anfang: number; // Index des ersten Schritts dieses Befehls
  index: number; // Index des Schritts in seiner Anleitung
}

// Schritte aus den Anleitungen in dieser Reihenfolge; wirft, wenn eine fehlt oder einem Schritt `warten` fehlt
export function schritteAus(anleitungen: readonly Anleitung[]): UebungsSchritt[] {
  const aus: UebungsSchritt[] = [];
  for (const a of anleitungen) {
    const anfang = aus.length;
    a.schritte.forEach((s, j) => {
      if (!s.warten) throw new Error(tr`Übung: Schritt ${j + 1} von „${a.befehl}“ hat kein „warten“`);
      aus.push({ text: s.text, zeigt: s.zeigt ?? [], warten: s.warten, befehl: a.befehl, anfang, index: j });
    });
  }
  const fehlt = UEBUNG_BEFEHLE.find((id) => !anleitungen.some((a) => a.befehl === id));
  if (fehlt) throw new Error(tr`Übung: die Anleitung für „${fehlt}“ fehlt`);
  return aus;
}

export function uebungsSchritte(): UebungsSchritt[] {
  return schritteAus(UEBUNG_BEFEHLE.flatMap((id) => anleitungFuer(id) ?? []));
}

// Die Anleitungen sprechen von der Anordnung „Geführt“. In den anderen (Werkstatt, Werkbank, Klassisch) gibt es
// „Fertige Teile“, „Was möchtest du tun?“ und „Für den Slicer speichern“ nicht, „Loch“ steht in keiner Leiste und die
// Werkbank hat keinen Quader-Knopf – dort gelten diese Texte und Ziele (je Befehl der Index seines Schritts). Die Suche
// mit der Leertaste und Strg+E gibt es überall. Dort stellt sie „Loch“ hinter alle übrigen Treffer (Befehl.nurAnordnung):
// „Loch“ getippt, stünde es zuletzt und Enter startete etwas anderes – „durchbohren“ findet nur das Loch.
const SUCHE = [".suche-eingabe", "[data-befehl-suche]"] as const;
const ANDERS: Readonly<Record<string, Readonly<Record<number, { text: string; zeigt: readonly string[] }>>>> = {
  "koerper.quader": {
    0: { text: tr("Klick auf „Quader“ – oder drück die Leertaste, tipp „Quader“ und drück Enter."), zeigt: ['[data-befehl="koerper.quader"]', ...SUCHE] },
  },
  "koerper.loch": {
    0: { text: tr("Drück die Leertaste, tipp „durchbohren“ und drück Enter – das startet „Rundes Loch bohren“."), zeigt: SUCHE },
  },
  "datei.exportieren": {
    0: { text: tr("Klick auf „Exportieren“ oder drück Strg+E."), zeigt: ['[data-testid="export-knopf"]', "[data-befehl-suche]"] },
    1: { text: tr("Lass „3MF“ eingestellt, klick auf „Anwenden“ und wähl, wo die Datei hin soll."), zeigt: [".befehlsleiste .ok"] },
  },
};

/** Text und Ziele eines Schritts in dieser Anordnung: in „Geführt“ die der Anleitung, sonst die eigenen, wo es sie gibt. */
export function schrittFuer(s: UebungsSchritt, anordnung: Anordnung): { text: string; zeigt: readonly string[] } {
  const anders = anordnung === "gefuehrt" ? undefined : ANDERS[s.befehl]?.[s.index];
  return anders ?? { text: s.text, zeigt: s.zeigt };
}

// Was die Übung von der App sieht
export interface UebungLage {
  laeuft: string | null; // Id des laufenden Befehls
  felder: readonly string[]; // Namen der Felder der offenen Frage
  schritt: number | null; // „Schritt n von …“ der offenen Frage
  zuletzt: string | null; // Befehl, der seit dem letzten Befehlsstart mit einem Verlaufsschritt fertig wurde, sonst null
  gespeichert: boolean; // der letzte Export hat wirklich eine Datei geschrieben, und darin steckt ein Teil mit Loch
  teil: boolean; // in der Szene steht ein sichtbares Teil
  loch: boolean; // eines davon hat ein gebohrtes Loch
  zerfallen: boolean | null; // das gebohrte Teil liegt in mehreren losen Stücken (lochZerfallen); null: noch nicht bekannt
}

export function erfuellt(w: Warten, l: UebungLage): boolean {
  switch (w.art) {
    case "laeuft":
      return l.laeuft === w.befehl;
    case "feld":
      return l.felder.includes(w.name);
    case "schritt":
      return l.schritt === w.nummer;
    case "fertig":
      return l.laeuft === null && l.zuletzt === w.befehl;
    case "gespeichert":
      return l.laeuft === null && l.gespeichert;
  }
}

// Was ein Befehl der Übung in der Szene hinterlässt. Fehlt es, gilt der Befehl als nicht getan.
const ERGEBNIS: Readonly<Record<string, "teil" | "loch">> = { "koerper.quader": "teil", "koerper.loch": "loch" };

// Was an der Szene nicht stimmt: das Teil fehlt, das Loch fehlt, oder das gebohrte Teil ist zerfallen
export type UebungFehlt = "teil" | "loch" | "zerfallen";

/**
 * Der erste frühere Befehl vor Schritt i (i = s.length: alle), dessen Ergebnis in der Szene fehlt – sonst null. Ein
 * zerfallenes Teil taugt nicht als Ergebnis des Lochs: ab dem Anfang des Lochs, solange es nicht gerade läuft, geht es
 * dorthin (auch wenn das Teil erst durch Wiederholen zurückkommt, während die Übung schon dort steht).
 */
export function fehlt(s: readonly UebungsSchritt[], i: number, l: UebungLage): { anfang: number; was: UebungFehlt } | null {
  const bis = i < s.length ? s[i].anfang : s.length;
  for (const x of s) {
    if (x.anfang >= bis) break;
    const was = ERGEBNIS[x.befehl];
    if (was && !l[was]) return { anfang: x.anfang, was };
  }
  const loch = s.findIndex((x) => ERGEBNIS[x.befehl] === "loch");
  if (l.zerfallen === true && loch >= 0 && bis >= loch && l.laeuft !== s[loch].befehl) return { anfang: loch, was: "zerfallen" };
  return null;
}

// Index des letzten Schritts des Lochs (ohne Loch: s.length)
const lochEnde = (s: readonly UebungsSchritt[]): number => s.reduce((e, x, j) => (ERGEBNIS[x.befehl] === "loch" ? j : e), s.length);

// Nächster Stand und, wenn es deshalb zurückging, was in der Szene fehlt. Geschafft (s.length) bleibt geschafft: die
// Datei ist geschrieben. Sonst erst der Rücksprung im Befehl (er läuft nicht mehr und der Schritt ist nicht erfüllt →
// auf dessen ersten Schritt), dann vor, solange Schritte erfüllt sind – und zuletzt die Szene: fehlt das Ergebnis eines
// früheren Befehls, an dessen Anfang. Ob das gebohrte Teil noch ein Stück ist, steht erst mit der Info des Kerns fest:
// bis dahin kommt die Übung nicht über den letzten Schritt des Lochs hinaus (sie geht dann weder weiter noch zurück).
export function naechsterStand(s: readonly UebungsSchritt[], i: number, l: UebungLage): { i: number; fehlt: { anfang: number; was: UebungFehlt } | null } {
  if (i >= s.length) return { i, fehlt: null };
  if (i !== s[i].anfang && !erfuellt(s[i].warten, l) && l.laeuft !== s[i].befehl) i = s[i].anfang;
  const bis = l.zerfallen === null ? lochEnde(s) : s.length;
  while (i < s.length && i < bis && erfuellt(s[i].warten, l)) i++;
  const f = fehlt(s, i, l);
  return { i: f?.anfang ?? i, fehlt: f };
}

export const weiter = (s: readonly UebungsSchritt[], i: number, l: UebungLage): number => naechsterStand(s, i, l).i;

// Woran die Szene ein Teil und ein Loch erkennt. Ein Loch hinterlässt der Befehl „Loch“ als Rolle „bohrung-<n>.wand“ an
// den Wänden der Bohrung (werkzeuge/loch.ts) – nur, wenn der Kern diese Wände im fertigen Teil wirklich gefunden hat.
// Die Rolle steckt im Objekt der Szene: Rückgängig nimmt sie mit dem Loch zurück, und die Szene, die der Export
// geschrieben hat, trägt sie genauso. Kein Kernaufruf, kein Rechnen beim Zeichnen.
export interface UebungSzene {
  readonly objekte: ReadonlyMap<string, { readonly art: string; readonly handle?: number; readonly sichtbar?: boolean; readonly rollen?: readonly { readonly name: string }[] }>;
}
const LOCH_ROLLE = /^bohrung-\d+\.wand$/;
export function teilUndLoch(sz: UebungSzene | null): { teil: boolean; loch: boolean } {
  let teil = false;
  for (const o of sz?.objekte.values() ?? []) {
    if (o.art !== "koerper" || o.sichtbar === false) continue;
    teil = true;
    if (o.rollen?.some((r) => LOCH_ROLLE.test(r.name))) return { teil, loch: true };
  }
  return { teil, loch: false };
}

// Zahl der losen Stücke eines Teils je Handle, aus der Info des Kerns (app/infos.ts) – undefined, solange sie fehlt
export type Stuecke = (handle: number) => number | undefined;

/**
 * Ist das gebohrte Teil zerfallen? Ein Loch, das breiter ist als das Teil, schneidet es in Stücke. Woran: an der Zahl der
 * losen Stücke aus der Info des Kerns – dieselbe, aus der „Geführt“ den Hinweis „Das Teil ist zerfallen“ macht
 * (app/hinweise.ts). Gezählt werden die sichtbaren Teile mit gebohrtem Loch: ist eines davon ein Stück, ist nichts
 * zerfallen (false); fehlt bei einem die Zahl noch, ist es unbekannt (null); liegen alle in Stücken, true. Ohne
 * gebohrtes Teil false; ein Teil ohne Handle (gibt es nur in Tests) zählt als ein Stück.
 */
export function lochZerfallen(sz: UebungSzene | null, stuecke: Stuecke): boolean | null {
  let offen = false;
  let zerfallen = false;
  for (const o of sz?.objekte.values() ?? []) {
    if (o.art !== "koerper" || o.sichtbar === false || !o.rollen?.some((r) => LOCH_ROLLE.test(r.name))) continue;
    const n = o.handle === undefined ? 1 : stuecke(o.handle);
    if (n === undefined) offen = true;
    else if (n > 1) zerfallen = true;
    else return false;
  }
  return offen ? null : zerfallen;
}

/**
 * Wo die Übung beginnt, wenn schon etwas in der Szene liegt. „Passt“ heißt: genau ein sichtbares Teil. Bei keinem ist
 * nichts zu übernehmen; bei mehreren ließe sich nicht erraten, welches gemeint ist – dann der Anfang wie sonst, ohne
 * dem Nutzer ein Teil unterzuschieben. Verstecktes und Kurven zählen nicht (die Szene zeigt sie nicht als Teil). Das Teil
 * muss nicht der Quader der Übung sein: für das Loch und den Export genügt jedes Teil. Beginn ist der erste Schritt
 * des ersten Befehls, dessen Ergebnis noch fehlt (Loch); hat das Teil schon ein Loch, der Export.
 */
export function startStand(s: readonly UebungsSchritt[], sz: UebungSzene | null): { i: number; grund: UebungGrund | null } {
  let anzahl = 0;
  for (const o of sz?.objekte.values() ?? []) if (o.art === "koerper" && o.sichtbar !== false) anzahl++;
  if (anzahl !== 1) return { i: 0, grund: null };
  const l = { ...teilUndLoch(sz) };
  const offen = s.find((x) => (ERGEBNIS[x.befehl] ? !l[ERGEBNIS[x.befehl]] : true));
  const i = offen?.anfang ?? 0;
  return i === 0 ? { i: 0, grund: null } : { i, grund: l.loch ? "weiter-loch" : "weiter-teil" };
}

// Was die Karte über dem Schritt sagt: was in der Szene fehlte oder nicht taugte, als die Übung zurückging – oder was
// sie beim Start im vorhandenen Teil gefunden hat und woran sie anknüpft
export type UebungGrund = UebungFehlt | "weiter-teil" | "weiter-loch";

// Ist wieder da bzw. behoben, was der Grund nennt (zerfallen: kein gebohrtes Teil liegt mehr in Stücken)?
const fehlendDa = (g: UebungGrund | null, l: UebungLage): boolean => (g === "teil" ? l.teil : g === "loch" ? l.loch : g === "zerfallen" ? l.zerfallen === false : false);

export const uebungStand = signal<number | null>(null); // null = keine Übung
export const uebungGrund = signal<UebungGrund | null>(null); // gilt, bis die Übung wieder vorankommt
export const uebungWartet = signal(false); // ein Befehl der Fernsteuerung läuft
let laeufe = 0; // zählt jeden Start: der Beobachter fängt dann frisch an
const startMarke = signal(0); // ändert sich mit jedem Start, auch wenn der Stand gleich bleibt: der Beobachter wertet dann sofort aus

export function uebungStarten(): void {
  exportiertBei.value = null; // ein alter Export zählt nicht
  laeufe++;
  startMarke.value = laeufe;
  uebungGrund.value = null;
  uebungWartet.value = false;
  uebungStand.value = 0;
}

export function uebungBeenden(): void {
  uebungStand.value = null;
  uebungGrund.value = null;
  uebungWartet.value = false;
}

export interface UebungQuellen {
  aktiv: { readonly value: { id: string; quelle?: string } | null; peek(): { id: string; quelle?: string } | null };
  anforderung: { readonly value: { felder: readonly { name: string }[]; schritt?: { nummer: number } } | null; peek(): { felder: readonly { name: string }[]; schritt?: { nummer: number } } | null };
  zuletzt: { readonly value: readonly string[]; peek(): readonly string[] };
  // Erfolgssignal des Exports (export/befehl.ts exportGeschrieben): die Szene, deren Export zuletzt wirklich geschrieben
  // wurde – Abbruch und Fehler lassen es stehen
  geschrieben: { readonly value: UebungSzene | null; peek(): UebungSzene | null };
  szene: { readonly value: UebungSzene; peek(): UebungSzene }; // die Szene jetzt
  // Lose Stücke je Teil (lochZerfallen); das Signal ändert sich, sobald eine neue Zahl da ist. Ohne diese Quelle prüft die
  // Übung nicht, ob das gebohrte Teil zerfallen ist.
  stuecke?: { readonly value: Stuecke; peek(): Stuecke };
}

// Hält `uebungStand` aktuell, solange eine Übung läuft. Ausgewertet wird gesammelt nach den Änderungen eines Augenblicks
// (Mikroaufgabe): der Rahmen leert am Ende eines Laufs erst `aktiv` und trägt danach in `zuletzt` ein – einzeln
// gelesen sähe das wie ein Abbruch aus. Gibt das Abmelden zurück. Die Signale kommen als Parameter (Tests).
export function uebungBeobachten(q: UebungQuellen): () => void {
  const schritte = uebungsSchritte();
  let lauf = -1; // Start, zu dem der Stand unten gehört
  let lief: string | null = null; // Befehl bei der letzten Auswertung
  let basis: readonly string[] = []; // `zuletzt` beim letzten Befehlsstart
  let gespeichert: UebungSzene | null = null; // was der letzte Export dieses Laufs geschrieben hat
  let vorExport: object | null = null; // `geschrieben` beim Start des Exports
  let fern = false; // bei der letzten Auswertung lief ein Befehl der Fernsteuerung
  // Zurück, weil etwas fehlte: wohin es wieder geht, wenn genau das zurückkommt (↶ Rückgängig nach dem Löschen,
  // Wiederholen nach Rückgängig), solange der Nutzer seitdem keinen Befehl begonnen hat
  let zurueck: { nach: number } | null = null;
  // Am letzten Schritt des Lochs angehalten (naechsterStand), bis die Info des Kerns sagt, ob das Teil ein Stück ist: dabei
  // bleibt es, auch wenn inzwischen ein anderer Befehl beginnt – mit der Zahl geht es weiter, als wäre der Schritt getan
  let gehalten = false;
  const ende = lochEnde(schritte);
  let geplant = false;
  let aus = false;
  const auswerten = () => {
    geplant = false;
    let i = uebungStand.peek();
    if (aus || i === null) return;
    const a = q.aktiv.peek();
    const z = q.zuletzt.peek();
    if (lauf !== laeufe) {
      [lauf, lief, basis, gespeichert, vorExport, fern, zurueck, gehalten] = [laeufe, a?.id ?? null, z, null, q.geschrieben.peek(), false, null, false];
      // Neuer Start ohne laufenden Befehl: ein vorhandenes Teil nehmen, wo es passt
      if (!a) {
        const start = startStand(schritte, q.szene.peek());
        if (start.i !== i) [i, uebungStand.value, uebungGrund.value] = [start.i, start.i, start.grund];
      }
    }
    // Fernsteuerung: nichts zählt, bis sie fertig ist – auch ihr Eintrag in `zuletzt` danach nicht
    if (a?.quelle === "fern") {
      fern = true;
      uebungWartet.value = true;
      return;
    }
    if (fern) [fern, lief, basis, uebungWartet.value] = [false, null, z, false];
    const jetzt = a?.id ?? null;
    if (jetzt !== lief) {
      // gespeichert nur, wenn der Export selbst meldet, dass er während dieses Laufs geschrieben hat
      if (lief === EXPORT) {
        const g = q.geschrieben.peek();
        gespeichert = g !== null && g !== vorExport ? g : null;
      }
      if (jetzt !== null) [basis, zurueck] = [z, null];
      if (jetzt === EXPORT) [gespeichert, vorExport] = [null, q.geschrieben.peek()];
      lief = jetzt;
    }
    const an = q.anforderung.peek();
    const sz = q.szene.peek();
    const l: UebungLage = {
      laeuft: jetzt,
      felder: an?.felder.map((f) => f.name) ?? [],
      schritt: an?.schritt?.nummer ?? null,
      zuletzt: z !== basis ? (z[0] ?? null) : null,
      gespeichert: teilUndLoch(gespeichert).loch,
      ...teilUndLoch(sz),
      zerfallen: q.stuecke ? lochZerfallen(sz, q.stuecke.peek()) : false,
    };
    if (gehalten && l.zerfallen === null) return; // die Zahl der Stücke fehlt noch
    // Seit dem Rückschritt kein Befehl begonnen: von dort aus prüfen, wo die Übung war – ist zurück, was fehlte, geht es
    // dort weiter, sonst führt die Szene wieder hierher
    const { i: neu, fehlt: f } = naechsterStand(schritte, gehalten ? ende + 1 : (zurueck?.nach ?? i), l);
    // Der Grund gilt, bis es wieder vorangeht; ein neuer Rückschritt wegen der Szene ersetzt ihn
    if (f) {
      uebungGrund.value = f.was;
      zurueck = { nach: zurueck?.nach ?? schritte[i]?.anfang ?? i };
    } else if (neu > i || fehlendDa(uebungGrund.peek(), l)) uebungGrund.value = null; // weiter, oder es ist wieder da
    if (neu !== i) uebungStand.value = neu;
    gehalten = l.zerfallen === null && neu === ende && ende < schritte.length && erfuellt(schritte[ende].warten, l);
  };
  const ab = effect(() => {
    if (uebungStand.value === null) return; // ohne Übung hört er auf nichts sonst
    void startMarke.value;
    const gelesen = [q.aktiv.value, q.anforderung.value, q.zuletzt.value, q.geschrieben.value, q.szene.value, q.stuecke?.value]; // anmelden
    void gelesen;
    if (!geplant) {
      geplant = true;
      queueMicrotask(auswerten);
    }
  });
  return () => {
    aus = true;
    ab();
  };
}
