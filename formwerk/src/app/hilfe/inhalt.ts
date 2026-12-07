// Inhalt des Hilfe-Fensters (1.0) ohne Oberfläche: fünf Abschnitte, durchsuchbar.
//   Erste Schritte · Drucken · Fernsteuerung   kurze Texte in Alltagssprache (hier)
//   Werkzeuge                                    aus dem Befehlskatalog (Name, Alltagsname, Beschreibung, Taste)
//   Tastenkürzel                                 aus der wirksamen Belegung (Standard + eigene, befehle/tasten.ts)
// Tasten stehen in den Texten nie fest: `{befehl.id}` wird beim Zeigen zur Taste, die gerade gebunden ist (ohne Taste:
// „Name“ über die Suche). So stimmt die Hilfe auch nach dem Umbelegen.
// „Erste Schritte“ und „Drucken“ liest ein Einsteiger: dort steht kein Fachwort (befehle/woerter.ts ist der Maßstab,
// scripts/alltagssprache-test.ts prüft es) – wer das Fachwort kennt, findet den Eintrag über `suchbegriffe`.

import { anleitungFuer } from "../../befehle/anleitungen.ts";
import { type Befehl, KATEGORIEN, normal } from "../../befehle/register.ts";
import type { Belegung, Ebene } from "../../befehle/tasten.ts";
import { THEMA_ZWECK, THEMEN } from "../../fern/hilfe-themen.ts";
import { tr } from "../../sprache/sprache.ts";

export type AbschnittId = "erste-schritte" | "werkzeuge" | "tasten" | "drucken" | "fern";
export const ABSCHNITTE: readonly { id: AbschnittId; name: string }[] = [
  { id: "erste-schritte", name: tr("Erste Schritte") },
  { id: "werkzeuge", name: tr("Werkzeuge") },
  { id: "tasten", name: tr("Tastenkürzel") },
  { id: "drucken", name: tr("Drucken") },
  { id: "fern", name: tr("Fernsteuerung/MCP") },
];

export interface HilfeEintrag {
  id: string; // eindeutig; Werkzeuge: „befehl:<id>“, Kürzel: „taste:<ebene>|<id>“
  abschnitt: AbschnittId;
  titel: string;
  unter?: string; // kleine Zeile unter dem Titel (Alltagsname, Kategorie, Ebene)
  gruppe?: string; // Zwischenüberschrift im Abschnitt (Kategorie der Werkzeuge, Ebene der Kürzel)
  text: string; // mit {befehl.id}-Platzhaltern für Tasten
  symbol?: string;
  befehl?: string; // Werkzeug: „Starten“ im Fenster; Kontext-Hilfe (F1) springt hierher
  tasten?: string[]; // Anzeige-Tasten (Werkzeuge, Kürzel)
  bald?: true; // noch nicht gebaut
  aktion?: "tour" | "einstellungen-tasten" | "uebung"; // Knopf im Eintrag
  suchbegriffe?: string[];
  schritte?: string[]; // Werkzeuge mit Anleitung: die Schritte in „Geführt“ (Texte mit Platzhaltern, befehle/anleitungen.ts)
  beispiel?: string; // … und ihr geprüftes Beispiel
}

// Namen der Tasten-Aktionen ohne Katalog-Eintrag (app/tastatur.ts AKTIONEN, Befehls-Ebene des Rahmens)
export const AKTION_NAMEN: Readonly<Record<string, string>> = Object.freeze({
  "befehle.suchen": tr("Befehlssuche"),
  "befehle.letztenWiederholen": tr("Letzten Befehl wiederholen"),
  "auswahl.modusKoerper": tr("Auswahl: Körper"),
  "auswahl.modusFlaeche": tr("Auswahl: Fläche"),
  "auswahl.modusKante": tr("Auswahl: Kante"),
  "auswahl.modusKurve": tr("Auswahl: Kurve"),
  "auswahl.alles": tr("Alles auswählen"),
  "auswahl.aufheben": tr("Auswahl aufheben"),
  "ansicht.aufAuswahl": tr("Auswahl zeigen"),
  "ansicht.ausblenden": tr("Ausblenden"),
  "ansicht.allesEinblenden": tr("Alles einblenden"),
  "ansicht.vorne": tr("Ansicht vorne"),
  "ansicht.oben": tr("Ansicht oben"),
  "ansicht.rechts": tr("Ansicht rechts"),
  "ansicht.iso": tr("Ansicht iso"),
  "ansicht.orthoPerspektive": tr("Ortho/Perspektive"),
  "ansicht.vollbild": tr("Vollbild"),
  "app.beenden": tr("Beenden"),
  "app.einstellungen": tr("Einstellungen"),
  "app.parameter": tr("Parameter"),
  "datei.projekte": tr("Meine Projekte"),
  "hilfe.zeigen": tr("Hilfe"),
  "bearbeiten.kopieren": tr("Kopieren"),
  "bearbeiten.einfuegen": tr("Einfügen"),
  "befehl.bestaetigen": tr("Bestätigen (OK)"),
  "befehl.abbrechen": tr("Abbrechen"),
  "befehl.naechstesFeld": tr("Nächstes Feld"),
  "befehl.achseX": tr("Achse X sperren"),
  "befehl.achseY": tr("Achse Y sperren"),
  "befehl.achseZ": tr("Achse Z sperren"),
});

export const EBENE_NAMEN: Readonly<Record<Ebene, string>> = Object.freeze({ global: tr("Immer"), ansicht: tr("Ohne laufenden Befehl"), befehl: tr("Während eines Befehls") });
const EBENEN: readonly Ebene[] = ["global", "ansicht", "befehl"];

export const aktionName = (id: string, finden: (id: string) => Befehl | undefined) => finden(id)?.name ?? AKTION_NAMEN[id] ?? id;

// ── Tastenkürzel aus der Belegung ──────────────────────────────────────────────────────────────────────────────
export interface KuerzelZeile {
  befehl: string;
  name: string;
  tasten: string[]; // in der Reihenfolge der Belegung, in Anzeigeform
}
export interface KuerzelGruppe {
  ebene: Ebene;
  name: string;
  zeilen: KuerzelZeile[];
}

// Je Ebene alle gebundenen Befehle mit ihren Tasten – genau das, was die Tastatur jetzt auslöst (tastatur.ts liest
// dieselbe Belegung). Reihenfolge: wie in der Belegung (Standard zuerst, eigene danach), ohne leere Tasten.
export function kuerzelTabelle(belegung: readonly Belegung[], finden: (id: string) => Befehl | undefined, anzeige: (taste: string) => string = (t) => t): KuerzelGruppe[] {
  return EBENEN.flatMap((ebene) => {
    const zeilen = new Map<string, KuerzelZeile>();
    for (const b of belegung) {
      if (b.ebene !== ebene || !b.taste) continue;
      const z = zeilen.get(b.befehl) ?? { befehl: b.befehl, name: aktionName(b.befehl, finden), tasten: [] };
      const t = anzeige(b.taste);
      if (!z.tasten.includes(t)) z.tasten.push(t);
      zeilen.set(b.befehl, z);
    }
    return zeilen.size ? [{ ebene, name: EBENE_NAMEN[ebene], zeilen: [...zeilen.values()] }] : [];
  });
}

// ── Platzhalter {befehl.id} → Taste ───────────────────────────────────────────────────────────────────────────
export type TextTeil = { text: string } | { taste: string } | { befehlName: string };
// `taste(id)`: Anzeige-Taste oder "" (keine); `name(id)`: Name des Befehls für „über die Suche“
export function textTeile(text: string, taste: (id: string) => string, name: (id: string) => string): TextTeil[] {
  const aus: TextTeil[] = [];
  let rest = text;
  for (;;) {
    const m = /\{([a-zA-Z0-9]+\.[a-zA-Z0-9.]+)\}/.exec(rest);
    if (!m) break;
    if (m.index > 0) aus.push({ text: rest.slice(0, m.index) });
    const t = taste(m[1]);
    aus.push(t ? { taste: t } : { befehlName: name(m[1]) });
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) aus.push({ text: rest });
  return aus;
}
// Als reiner Text (Suche, Test): Taste bzw. „Name“
export const textFlach = (text: string, taste: (id: string) => string, name: (id: string) => string) =>
  textTeile(text, taste, name).map((t) => ("text" in t ? t.text : "taste" in t ? t.taste : `„${t.befehlName}“`)).join("");

// ── Feste Texte ─────────────────────────────────────────────────────────────────────────────────────────────────
// `maus`: Text des gewählten Maus-Presets („Mitte dreht · ⇧+Mitte schiebt …“)
function ersteSchritte(maus: string): HilfeEintrag[] {
  const e = (id: string, titel: string, text: string, rest: Partial<HilfeEintrag> = {}): HilfeEintrag => ({ id: `erste:${id}`, abschnitt: "erste-schritte", titel, text, ...rest });
  return [
    e("aufbau", tr("So ist Formwerk aufgebaut"), tr("Oben suchst du Befehle und findest die Werkzeuge, links stehen deine Teile, rechts die Eigenschaften der Auswahl. In der Mitte liegt das Modell auf einem endlosen Raster: ein Kästchen ist 1 cm. Die Anordnung wählst du unter Einstellungen → Aussehen."), { suchbegriffe: ["oberfläche", "layout", "anordnung", "raster", "teileliste", "szenenbaum"] }),
    e("suche", tr("Befehl suchen"), tr("{befehle.suchen} öffnet die Befehlssuche. Tipp einfach, was du vorhast – „Rechteck“, „Loch M3“, auch englisch wie „box“. Enter startet den Befehl, Esc schließt die Suche."), { suchbegriffe: ["suche", "befehl", "palette", "finden"] }),
    e("ansicht", tr("Ansicht bewegen"), tr`Maus: ${maus}. {ansicht.alles} zeigt alles, {ansicht.aufAuswahl} holt die Auswahl heran, {ansicht.iso} {ansicht.vorne} {ansicht.oben} sind die Standardansichten.`, { suchbegriffe: ["drehen", "zoomen", "kamera", "maus", "navigation"] }),
    e("erstes-teil", tr("Das erste Teil"), tr("Zeichne ein Rechteck auf den Boden: erste Ecke klicken, zweite Ecke klicken – oder gleich die Maße tippen („40 20“) und Enter. Dann die Fläche hochziehen ({koerper.hochziehen}): Höhe tippen, Enter. Fertige Teile wie Quader, Gehäuse oder Gridfinity-Behälter findest du unter „Fertige Teile“ (Werkstatt: „Erzeuger“) und in der Suche."), { suchbegriffe: ["anfangen", "start", "rechteck", "hochziehen", "push pull", "quader"] }),
    e("buchstaben", tr("Die Buchstaben neben den Einstellungen"), tr("Neben vielen Einstellungen in den Karten steht ein Buchstabe, auch unter „Mehr“ beim Speichern für den Slicer (zum Beispiel F oder W). Das ist eine Abkürzung für die Tastatur: Tippst du ihn, solange du nicht in einem Feld schreibst, wählt er die Einstellung; bei einer Gruppe schaltet er zur nächsten Möglichkeit, mit Umschalt zur vorigen. Du kommst auch ohne sie ans Ziel – jede Einstellung lässt sich anklicken."), { suchbegriffe: ["buchstabe", "taste", "mehr", "kürzel", "abkürzung", "einstellung", "karte"] }),
    e("masse-aendern", tr("Maße eines Teils später ändern"), tr("Quader, Zylinder, Gehäuse, Drehknopf und die anderen fertigen Teile merken sich ihre Maße. Klick das Teil an und drück {erzeuger.bearbeiten} oder doppelklick es in der Liste „Deine Teile“ (Werkstatt: „Szene“): dann änderst du Breite, Tiefe, Höhe und die übrigen Einstellungen, und das Teil wird neu gebaut."), { suchbegriffe: ["maße ändern", "größe ändern", "einstellungen", "parameter", "erzeuger", "doppelklick", "nachträglich"] }),
    e("uebung", tr("Übung: Dein erstes Teil"), tr("Mach mit: Quader bauen, ein Loch bohren, für den Slicer speichern. Die Übung zeigt dir, wo du klicken musst, und wartet, bis du jeden Schritt selbst gemacht hast."), { aktion: "uebung", suchbegriffe: ["übung", "üben", "lernen", "anfänger", "tutorial", "mitmachen"] }),
    e("auswahl", tr("Auswählen"), tr("Klick wählt, ⇧ nimmt dazu, Strg nimmt weg, Ziehen wählt im Rechteck. {auswahl.modusKoerper} {auswahl.modusFlaeche} {auswahl.modusKante} {auswahl.modusKurve} schalten auf Körper, Fläche, Kante oder Kurve. {auswahl.aufheben} hebt die Auswahl auf."), { suchbegriffe: ["wählen", "markieren", "fläche", "kante"] }),
    e("zahlen", tr("Zahlen tippen"), tr("Läuft ein Werkzeug, gehen getippte Zahlen direkt in sein Feld – ohne vorher hineinzuklicken. {befehl.naechstesFeld} springt ins nächste Feld, {befehl.bestaetigen} übernimmt, {befehl.abbrechen} bricht ab. Beim Verschieben sperren {befehl.achseX} {befehl.achseY} {befehl.achseZ} die Achse."), { suchbegriffe: ["maß", "eingabe", "wert", "genau", "exakt"] }),
    e("verlauf", tr("Rückgängig und Speichern"), tr("{bearbeiten.rueckgaengig} nimmt den letzten Schritt zurück, {bearbeiten.wiederholen} holt ihn wieder. {datei.speichern} speichert das Projekt als 3MF – zum Weiterbearbeiten, mit allen Einstellungen deiner Teile. Die Datei für den Slicer ist etwas anderes: die schreibt der Export, in „Geführt“ der Knopf „Für den Slicer speichern“, sonst „Exportieren“ ({datei.exportieren}). Autosave sichert zusätzlich alle paar Minuten im Nutzerordner."), { suchbegriffe: ["undo", "zurück", "sichern", "save"] }),
    e("tour", tr("Einführung"), tr("Die kurze Tour zeigt dir in sechs Schritten die wichtigsten Stellen: Suche, Zeichnen, Hochziehen, Teileliste, Export und diese Hilfe."), { aktion: "tour", suchbegriffe: ["tour", "einführung", "rundgang", "intro"] }),
  ];
}

function drucken(): HilfeEintrag[] {
  const e = (id: string, titel: string, text: string, rest: Partial<HilfeEintrag> = {}): HilfeEintrag => ({ id: `drucken:${id}`, abschnitt: "drucken", titel, text, ...rest });
  return [
    e("export", tr("Für den Slicer speichern"), tr("Der große Knopf rechts unten heißt in „Geführt“ „Für den Slicer speichern“: Eine Karte fragt, wohin die 3MF-Datei mit allen sichtbaren Teilen soll; was du sonst einstellen kannst, steht unter „Mehr“. In den anderen Anordnungen heißt er „Exportieren“ ({datei.exportieren}) und fragt nach dem Format. 3MF ist für Slicer die beste Wahl (Millimeter, je Teil ein Objekt), STL geht überall. Ohne Auswahl gehen alle sichtbaren Teile mit, bei denen „Im Export“ an ist. Das Projekt (zum Weiterbearbeiten) und die Datei für den Slicer (zum Drucken) sind zweierlei: {datei.speichern} sichert das Projekt, der Export schreibt die Druckdatei."), { befehl: "datei.exportieren", suchbegriffe: ["slicer", "stl", "3mf", "orca", "prusa", "export"] }),
    e("drucker", tr("Kein Drucker eingestellt"), tr("Formwerk kennt keinen Drucker: Maße gelten genau so, wie du sie eingibst. Spiel und Passungen (Loch +0,2 mm, Spiel 0,2 mm …) sind normale Felder mit Startwert. Gleicht dein Slicer schon etwas aus, stell das Feld auf 0."), { suchbegriffe: ["passung", "toleranz", "spiel", "zugabe", "düse"] }),
    e("flach", tr("Flach aufs Bett"), tr("{transform.aufBett} legt die Auswahl auf den Boden (Z = 0). Im Export legt „Flach legen“ (l) jedes Teil auf seine größte Fläche – die Szene bleibt dabei, wie sie ist."), { befehl: "transform.aufBett", suchbegriffe: ["bett", "boden", "auflegen", "drucklage"] }),
    e("feinheit", tr("Glatte Rundungen"), tr("Netzformate (3MF, STL, OBJ …) gehen in „normal“, „fein“ oder „sehr fein“ hinaus (n im Export). Feiner heißt glattere Rundungen und größere Dateien."), { suchbegriffe: ["auflösung", "facetten", "fein", "qualität"] }),
    e("gross", tr("Zu groß fürs Bett"), tr("Der STL-Zerleger schneidet ein großes Teil in Stücke, die ins Bett passen, mit Dübellöchern an den Schnittflächen. Lange, flache Teile wie ein Schwert teilt er auf Wunsch zusätzlich in der Mittelebene – beide Hälften liegen flach, die Fugen sind versetzt wie bei einer Mauer, ein Stab läuft durch alle Fugen. Die Armierung zieht einen Kanal für einen Stab durch mehrere Teile."), { befehl: "druck.zerleger", suchbegriffe: ["zerlegen", "teilen", "dübel", "armierung", "cosplay", "mittelebene", "schwert", "passstift"] }),
    e("pause", tr("Einlagen und Pausen"), tr("Hat ein Teil Einlagen (Magnet, Mutter), nennt der Export die Höhe, bei der der Slicer anhalten soll („Pause bei Z 7,6 mm“). Die Pause selbst stellst du im Slicer ein."), { suchbegriffe: ["magnet", "mutter", "einlage", "pause", "farbwechsel"] }),
  ];
}

function fernsteuerung(): HilfeEintrag[] {
  const e = (id: string, titel: string, text: string, rest: Partial<HilfeEintrag> = {}): HilfeEintrag => ({ id: `fern:${id}`, abschnitt: "fern", titel, text, ...rest });
  return [
    e("was", tr("Was ist das?"), tr("Claude Code, Codex oder dein Terminal können Formwerk bedienen – mit denselben Befehlen und Fragen wie Maus und Tastatur, nur ohne Klicks. Sie arbeiten in deinem offenen Fenster, und du siehst live zu."), { suchbegriffe: ["mcp", "claude", "codex", "ki", "agent", "fern"] }),
    e("vorrang", tr("Du hast Vorrang"), tr("Bedient ein Client einen Befehl, steht „⌁ ferngesteuert“ in der Leiste. Esc bricht ihn ab; die Ansicht kannst du dabei weiter drehen. Ein Klick oder eine Taste von dir hält die KI an, bis du „Weiter“ drückst."), { suchbegriffe: ["abbrechen", "stopp", "esc", "vorrang"] }),
    e("live", tr("Live-Leiste und Zeiger"), tr("Arbeitet Claude in deinem Fenster, fährt ein violetter Zeiger zum Werkzeug, und unten zeigt die Leiste „Claude arbeitet: …“ mit Pause, Stopp, Tempo und den Schritten – jeder mit ↶ „bis hier zurück“."), { suchbegriffe: ["live", "zeiger", "pause", "tempo"] }),
    e("terminal", tr("Terminal"), tr("formwerk-cli status zeigt die Verbindung, formwerk-cli befehle quader die Befehle mit Beispielen, formwerk-cli einrichten den MCP-Eintrag für Claude Code und Codex (ändert nichts)."), { suchbegriffe: ["cli", "terminal", "formwerk-cli", "einrichten"] }),
    e("status", tr("Wer ist verbunden?"), tr("Die Statusleiste zeigt verbundene Clients (⌁). Die Verbindung läuft nur über einen Socket für deinen Nutzer, ohne Netzwerk-Port; FORMWERK_FERN=0 schaltet sie ab."), { suchbegriffe: ["socket", "verbindung", "sicherheit", "abschalten"] }),
    e("themen", tr("Hilfe-Themen für KI-Agenten"), tr`Agenten lesen über formwerk_hilfe eigene Leitfäden: ${THEMEN.map((t) => `${t} (${THEMA_ZWECK[t]})`).join(" · ")}.`, { suchbegriffe: ["formwerk_hilfe", "thema", "leitfaden"] }),
  ];
}

// ── Werkzeuge aus dem Katalog ──────────────────────────────────────────────────────────────────────────────────
// Alle nicht-internen Befehle, nach Kategorie (Reihenfolge wie KATEGORIEN), darin nach Katalog-Reihenfolge
export function werkzeugEintraege(befehle: readonly Befehl[], tasten: (id: string) => string[]): HilfeEintrag[] {
  return KATEGORIEN.flatMap((k) =>
    befehle
      .filter((b) => !b.intern && b.kategorie === k.id)
      .map((b): HilfeEintrag => {
        const t = tasten(b.id);
        const alltag = b.alltag && b.alltag !== b.name ? b.alltag : "";
        const aus: HilfeEintrag = { id: `befehl:${b.id}`, abschnitt: "werkzeuge", titel: b.name, gruppe: k.name, unter: [alltag, k.name].filter(Boolean).join(" · "), text: b.beschreibung, symbol: b.symbol, befehl: b.id, suchbegriffe: b.suchbegriffe };
        if (t.length) aus.tasten = t;
        if (!(b.ausfuehren || b.direkt)) aus.bald = true;
        const a = anleitungFuer(b.id);
        if (a) {
          aus.schritte = a.schritte.map((x) => x.text);
          aus.beispiel = a.beispiel.text;
        }
        return aus;
      }),
  );
}

export function kuerzelEintraege(gruppen: readonly KuerzelGruppe[]): HilfeEintrag[] {
  return gruppen.flatMap((g) => g.zeilen.map((z): HilfeEintrag => ({ id: `taste:${g.ebene}|${z.befehl}`, abschnitt: "tasten", titel: z.name, gruppe: g.name, unter: g.name, text: "", tasten: z.tasten, befehl: z.befehl })));
}

export interface HilfeQuellen {
  befehle: readonly Befehl[];
  belegung: readonly Belegung[];
  finden: (id: string) => Befehl | undefined;
  anzeige: (taste: string) => string; // „Strg+Umschalt+s“ → „Strg+⇧S“
  maus: string; // Text des Maus-Presets
}

// Alle Einträge in Abschnitts-Reihenfolge
export function hilfeEintraege(q: HilfeQuellen): HilfeEintrag[] {
  const tasten = (id: string) => [...new Set(q.belegung.filter((b) => b.befehl === id && b.taste && b.ebene !== "befehl").map((b) => q.anzeige(b.taste)))];
  return [...ersteSchritte(q.maus), ...werkzeugEintraege(q.befehle, tasten), ...kuerzelEintraege(kuerzelTabelle(q.belegung, q.finden, q.anzeige)), ...drucken(), ...fernsteuerung()];
}

// Erste Taste eines Befehls in Anzeigeform für die Platzhalter (Befehls-Ebene zuletzt), "" = keine
export function platzhalterTaste(belegung: readonly Belegung[], anzeige: (taste: string) => string): (id: string) => string {
  return (id) => {
    const rang = (e: Ebene) => (e === "befehl" ? 1 : 0);
    const t = belegung.filter((b) => b.befehl === id && b.taste).sort((a, b) => rang(a.ebene) - rang(b.ebene))[0];
    return t ? anzeige(t.taste) : "";
  };
}

// ── Suche ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Jedes Wort der Anfrage muss irgendwo vorkommen (Titel, Unterzeile, Text, Tasten, Suchbegriffe, Befehls-Id); Treffer im
// Titel zuerst. `flach` macht aus dem Text mit Platzhaltern den angezeigten Text.
// Beide Seiten ohne Umlaut-e: „einfuhrung“, „einfuehrung“ und „Einführung“ sind gleich
const glatt = (t: string) => normal(t).replaceAll("ae", "a").replaceAll("oe", "o").replaceAll("ue", "u");
export function hilfeSuchen(eintraege: readonly HilfeEintrag[], anfrage: string, flach: (text: string) => string = (t) => t): HilfeEintrag[] {
  const woerter = glatt(anfrage).split(" ").filter(Boolean);
  if (!woerter.length) return [...eintraege];
  const bewertet = eintraege.flatMap((e) => {
    const titel = glatt(e.titel);
    const rest = glatt([e.unter ?? "", flach(e.text), ...(e.tasten ?? []), ...(e.suchbegriffe ?? []), e.befehl ?? "", ...(e.schritte ?? []).map(flach), e.beispiel ?? ""].join(" "));
    let punkte = 0;
    for (const w of woerter) {
      if (titel.split(" ").some((x) => x.startsWith(w))) punkte += 3;
      else if (titel.includes(w)) punkte += 2;
      else if (rest.includes(w)) punkte += 1;
      else return [];
    }
    return [{ e, punkte }];
  });
  const rang = (a: AbschnittId) => ABSCHNITTE.findIndex((x) => x.id === a);
  return bewertet.sort((a, b) => b.punkte - a.punkte || rang(a.e.abschnitt) - rang(b.e.abschnitt)).map((x) => x.e);
}

// Kontext-Hilfe: Eintrag zu einem Befehl (Werkzeug-Abschnitt), sonst null
export const eintragFuerBefehl = (eintraege: readonly HilfeEintrag[], id: string | null | undefined) => (id ? (eintraege.find((e) => e.id === `befehl:${id}`) ?? null) : null);
