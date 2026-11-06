// Zentrale Tastenbelegung (Fahrplan Abschnitt 3): eine Tabelle, frei belegbar, mit Konflikt-Prüfung.
// Angelehnt an Plasticity/Blender. Ebenen: „global“ gilt immer, „ansicht“ ohne laufenden Befehl,
// „befehl“ während eines Befehls (überdeckt „ansicht“). Konflikt = gleiche Taste in derselben Ebene
// oder in „global“ und einer anderen Ebene.

export type Ebene = "global" | "ansicht" | "befehl";

export interface Belegung {
  taste: string; // normiert, z. B. "Strg+Umschalt+z", "g", "Leertaste", "F3", "Entf"
  befehl: string; // Befehls-Id, z. B. "bearbeiten.rueckgaengig"
  ebene: Ebene;
}

const MOD = ["Strg", "Umschalt", "Alt"] as const;
const NAMEN: Record<string, string> = {
  " ": "Leertaste", space: "Leertaste", leertaste: "Leertaste", delete: "Entf", entf: "Entf", home: "Pos1", pos1: "Pos1",
  escape: "Escape", esc: "Escape", enter: "Enter", return: "Enter", tab: "Tab", backspace: "Rücktaste",
};

const b = (taste: string, befehl: string, ebene: Ebene = "ansicht"): Belegung => ({ taste: normieren(taste), befehl, ebene });

export const STANDARD: readonly Belegung[] = [
  // immer
  b("Strg+z", "bearbeiten.rueckgaengig", "global"),
  b("Strg+Umschalt+z", "bearbeiten.wiederholen", "global"),
  b("Strg+y", "bearbeiten.wiederholen", "global"),
  b("Strg+s", "datei.speichern", "global"),
  b("Strg+Umschalt+s", "datei.speichernUnter", "global"),
  b("Strg+o", "datei.oeffnen", "global"),
  b("Strg+i", "datei.importieren", "global"),
  b("Strg+n", "datei.neu", "global"),
  b("Strg+e", "datei.exportieren", "global"),
  b("Strg+q", "app.beenden", "global"),
  b("F1", "hilfe.zeigen", "global"),
  b("F3", "ansicht.leistungsHud", "global"),
  b("Strg+,", "app.einstellungen", "global"), // Datei → Einstellungen … (F0-4)
  b("F11", "ansicht.vollbild", "global"),
  // Ansicht ohne laufenden Befehl
  b("Leertaste", "befehle.suchen"),
  b("Strg+k", "befehle.suchen"), // 1.0: wie die Befehlspalette anderer Programme
  b("Umschalt+r", "befehle.letztenWiederholen"),
  b("1", "auswahl.modusKoerper"),
  b("2", "auswahl.modusFlaeche"),
  b("3", "auswahl.modusKante"),
  b("4", "auswahl.modusKurve"),
  b("Strg+a", "auswahl.alles"),
  b("Escape", "auswahl.aufheben"),
  b("g", "transform.verschieben"),
  b("r", "transform.drehen"),
  b("s", "transform.skalieren"),
  b("e", "koerper.hochziehen"),
  b("Umschalt+e", "erzeuger.bearbeiten"), // E wie Erzeuger (Plan §5.6; Umschalt+e ist frei)
  b("b", "bearbeiten.rundung"),
  b("c", "bearbeiten.fase"),
  b("q", "koerper.boolean"),
  b("a", "kurven.bogen"), // F11 B4: Bogen (in der Polylinie schaltet a das nächste Segment auf Bogen)
  b("x", "kurven.trimmen"), // F11 B5: Trimmen (Schere), nur im Skizzenmodus
  b("o", "bearbeiten.versatz"),
  b("m", "messen.abstand"),
  b("Umschalt+m", "messen.mass"), // F11 B3: Skizzenmaß im Skizzenmodus, sonst Körpermaß
  b("l", "koerper.bohrung"), // L wie Loch – H ist Ausblenden
  b("i", "koerper.inlay"), // F8: Inlay (Plan §5.6)
  b("j", "druck.scharnier"), // F7: Scharnier (Plan §5.6)
  b("p", "bearbeiten.ausschnitt"), // P: Ausschnitt (F13, früher Passprobe)
  b("k", "bauteile.drehknopf"), // F3: Drehknopf (Plan §5.6)
  b("Umschalt+g", "gridfinity.behaelter"), // F4: Gridfinity-Behälter (Plan §5.6, §9 Frage 8)
  b("t", "erzeuger.text"), // TX: Text zu Objekt (Plan §9 Frage 8)
  b("d", "transform.aufBett"), // D: aufs Bett (greifen-synthese §3.13)
  b("u", "koerper.vereinen"), // U wie Union: Vereinen mit einem Klick (greifen-synthese §3.7 G5)
  b("Entf", "bearbeiten.loeschen"),
  b("Umschalt+d", "bearbeiten.duplizieren"),
  b("Strg+c", "bearbeiten.kopieren"),
  b("Strg+v", "bearbeiten.einfuegen"),
  b("h", "ansicht.ausblenden"),
  b("Alt+h", "ansicht.allesEinblenden"),
  b("f", "ansicht.aufAuswahl"),
  b("Pos1", "ansicht.alles"),
  b("Strg+1", "ansicht.vorne"),
  b("Strg+7", "ansicht.oben"),
  b("Strg+3", "ansicht.rechts"),
  b("Strg+0", "ansicht.iso"),
  b("Strg+5", "ansicht.orthoPerspektive"),
  // während eines Befehls
  b("Enter", "befehl.bestaetigen", "befehl"),
  b("Escape", "befehl.abbrechen", "befehl"),
  b("Tab", "befehl.naechstesFeld", "befehl"),
  b("x", "befehl.achseX", "befehl"),
  b("y", "befehl.achseY", "befehl"),
  b("z", "befehl.achseZ", "befehl"),
];

// "umschalt+STRG+Z" → "Strg+Umschalt+z"; Tasten klein, benannte Tasten in fester Schreibweise
export function normieren(taste: string): string {
  const teile = taste === " " ? [" "] : taste.split("+").map((t) => (t === " " ? t : t.trim())).filter(Boolean);
  const mods = new Set<string>();
  let haupt = "";
  for (const t of teile) {
    const m = MOD.find((x) => x.toLowerCase() === t.toLowerCase() || (x === "Strg" && /^(ctrl|control|meta|cmd)$/i.test(t)) || (x === "Umschalt" && /^shift$/i.test(t)));
    if (m) mods.add(m);
    else haupt = t;
  }
  if (!haupt) throw new Error(`Taste ohne Haupttaste: „${taste}“`);
  const name = NAMEN[haupt.toLowerCase()] ?? (/^f\d{1,2}$/i.test(haupt) ? haupt.toUpperCase() : haupt.length === 1 ? haupt.toLowerCase() : haupt);
  return [...MOD.filter((m) => mods.has(m)), name].join("+");
}

// Aus einem Tastatur-Ereignis. `code` statt `key` für Ziffern/Buchstaben: so ist Umschalt+1 nicht „!“
// und das deutsche Layout (y/z) wird trotzdem nach Beschriftung behandelt (key, wenn es ein Buchstabe ist).
export function ausEreignis(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)) return null;
  let haupt = e.key;
  if (/^Digit\d$/.test(e.code)) haupt = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) haupt = e.code.slice(6);
  else if (/^Key[A-Z]$/.test(e.code) && !/^[a-zäöü]$/i.test(e.key)) haupt = e.code.slice(3); // z. B. Alt+Taste liefert Sonderzeichen
  const mods = [e.ctrlKey || e.metaKey ? "Strg" : "", e.shiftKey ? "Umschalt" : "", e.altKey ? "Alt" : ""].filter(Boolean);
  return normieren([...mods, haupt].join("+"));
}

export interface Konflikt {
  taste: string;
  a: Belegung;
  b: Belegung;
}

export function konflikte(belegung: readonly Belegung[]): Konflikt[] {
  const aus: Konflikt[] = [];
  for (let i = 0; i < belegung.length; i++)
    for (let j = i + 1; j < belegung.length; j++) {
      const [x, y] = [belegung[i], belegung[j]];
      if (x.taste !== y.taste || x.befehl === y.befehl) continue;
      if (x.ebene === y.ebene || x.ebene === "global" || y.ebene === "global") aus.push({ taste: x.taste, a: x, b: y });
    }
  return aus;
}

// Welcher Befehl gilt jetzt? Befehls-Ebene vor Ansicht, global immer.
export function nachschlagen(belegung: readonly Belegung[], taste: string, befehlLaeuft: boolean): string | null {
  const reihenfolge: Ebene[] = befehlLaeuft ? ["global", "befehl"] : ["global", "ansicht"];
  for (const ebene of reihenfolge) {
    const t = belegung.find((x) => x.ebene === ebene && x.taste === taste);
    if (t) return t.befehl;
  }
  return null;
}

// Eigene Belegung über den Standard legen: gleiche Befehl+Ebene ersetzt, `taste: ""` entfernt
export function zusammenfuehren(standard: readonly Belegung[], eigene: readonly Belegung[]): Belegung[] {
  const schluessel = (x: Belegung) => `${x.ebene}|${x.befehl}`;
  const ersetzt = new Set(eigene.map(schluessel));
  return [...standard.filter((x) => !ersetzt.has(schluessel(x))), ...eigene.filter((x) => x.taste).map((x) => ({ ...x, taste: normieren(x.taste) }))];
}

// ── Eigene Belegung bearbeiten (Einstellungen → Tastenkürzel, F0-4) ─────────────────────────────────────────────
// `eigene` ist der Unterschied zum Standard (je Ebene + Befehl höchstens ein Eintrag, siehe zusammenfuehren).

// Alle Tasten eines Befehls in der wirksamen Belegung – Ebene „befehl“ zuletzt (Menü und Suche zeigen die erste)
export function tastenFuer(belegung: readonly Belegung[], befehl: string, ebene?: Ebene): string[] {
  const rang = (e: Ebene) => (e === "befehl" ? 1 : 0);
  return belegung
    .filter((x) => x.befehl === befehl && (ebene === undefined || x.ebene === ebene))
    .sort((x, y) => rang(x.ebene) - rang(y.ebene))
    .map((x) => x.taste);
}

const gleich = (x: Belegung, befehl: string, ebene: Ebene) => x.befehl === befehl && x.ebene === ebene;

// Eine Taste setzen (`taste: ""` = keine Taste). Gleich dem Standard (genau eine Standardtaste) → eigener Eintrag fällt weg.
export function tasteSetzen(eigene: readonly Belegung[], befehl: string, ebene: Ebene, taste: string): Belegung[] {
  const t = taste === "" ? "" : normieren(taste);
  const rest = eigene.filter((x) => !gleich(x, befehl, ebene));
  const std = STANDARD.filter((x) => gleich(x, befehl, ebene)).map((x) => x.taste);
  if ((std.length === 1 && std[0] === t) || (std.length === 0 && t === "")) return rest;
  return [...rest, { taste: t, befehl, ebene }];
}

// Zurück auf den Standard (eigener Eintrag weg)
export const tasteZuruecksetzen = (eigene: readonly Belegung[], befehl: string, ebene: Ebene): Belegung[] => eigene.filter((x) => !gleich(x, befehl, ebene));

// Konflikte, an denen dieser Befehl (in dieser Ebene) beteiligt ist – gegen die wirksame Belegung
export function konflikteVon(eigene: readonly Belegung[], befehl: string, ebene: Ebene): Konflikt[] {
  return konflikte(zusammenfuehren(STANDARD, eigene)).filter((k) => gleich(k.a, befehl, ebene) || gleich(k.b, befehl, ebene));
}

// Taste setzen und Konflikte auflösen: die Taste wird bei den anderen Befehlen entfernt (deren übrige Tasten bleiben,
// soweit eine eigene Belegung sie halten kann – je Ebene + Befehl eine Taste)
export function tasteUebernehmen(eigene: readonly Belegung[], befehl: string, ebene: Ebene, taste: string): Belegung[] {
  return konflikteAufloesen(tasteSetzen(eigene, befehl, ebene, taste), befehl, ebene);
}
// Zurück auf den Standard und Konflikte genauso auflösen (die Standardtaste kann inzwischen ein anderer haben)
export const zuruecksetzenUebernehmen = (eigene: readonly Belegung[], befehl: string, ebene: Ebene): Belegung[] =>
  konflikteAufloesen(tasteZuruecksetzen(eigene, befehl, ebene), befehl, ebene);
function konflikteAufloesen(belegt: Belegung[], befehl: string, ebene: Ebene): Belegung[] {
  let neu = belegt;
  for (const k of konflikteVon(neu, befehl, ebene)) {
    const anderer = gleich(k.a, befehl, ebene) ? k.b : k.a;
    const wirksam = zusammenfuehren(STANDARD, neu);
    const uebrig = tastenFuer(wirksam, anderer.befehl, anderer.ebene).filter((t) => t !== k.taste);
    neu = tasteSetzen(neu, anderer.befehl, anderer.ebene, uebrig[0] ?? "");
  }
  return neu;
}
