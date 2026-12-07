// Knochen-Zuordnung für Skelette aus dem Spiel (WoW-Modelle, Export aus einem Modell-Betrachter als FBX).
//
// Die Exporte nennen Knochen „bone_<Nummer>“, Schlüsselknochen tragen dazu ihren festen Namen als Endung
// („bone_27_ArmR“, „bone_40_Head“). Die Nummern unterscheiden sich je Rasse und Modell, die Schlüsselnamen nicht – darum
// ordnet diese Tabelle nur über die Schlüsselnamen zu; Ellbogen, Handgelenk und die Beine (ohne Schlüsselnamen) leitet
// cosplay/anpassen.ts aus dem Aufbau des Skeletts ab. Was keiner Rolle zugeordnet werden kann, nennt die Umrechnung als
// „unbekannt“ und hängt es an den nächsten bekannten Elternknochen.
//
// Abgelesen an einem echten Export (Ork, männlich – noch kein Mensch): Root, SpineLow, ShoulderL/R (Schlüsselbein),
// ArmL/R (Schultergelenk), Head, Jaw und die Finger je Seite. Menschen (männlich/weiblich) benutzen dieselben
// Schlüsselnamen; bis ein Menschen-Export geprüft ist, sind beide Tabellen gleich.
// „links“ und „rechts“ sind die Seiten der Figur selbst (wie an der Gliederpuppe).

export type WowRolle =
  | "wurzel"
  | "wirbel-unten"
  | "schluesselbein-links"
  | "schluesselbein-rechts"
  | "schulter-links"
  | "schulter-rechts"
  | "kopf"
  | "kiefer"
  | "finger-links"
  | "finger-rechts";

export type WowTabelle = Readonly<Record<string, WowRolle>>;

const MENSCH: WowTabelle = Object.freeze({
  Root: "wurzel",
  SpineLow: "wirbel-unten",
  ShoulderL: "schluesselbein-links",
  ShoulderR: "schluesselbein-rechts",
  ArmL: "schulter-links",
  ArmR: "schulter-rechts",
  Head: "kopf",
  Jaw: "kiefer",
  ThumbL: "finger-links",
  IndexFingerL: "finger-links",
  MiddleFingerL: "finger-links",
  RingFingerL: "finger-links",
  PinkyFingerL: "finger-links",
  ThumbR: "finger-rechts",
  IndexFingerR: "finger-rechts",
  MiddleFingerR: "finger-rechts",
  RingFingerR: "finger-rechts",
  PinkyFingerR: "finger-rechts",
});

export const WOW_TABELLEN: Readonly<Record<"mensch-maennlich" | "mensch-weiblich", WowTabelle>> = Object.freeze({
  "mensch-maennlich": MENSCH,
  "mensch-weiblich": MENSCH,
});

/** Schlüsselname eines Exportknochens („bone_27_ArmR“ → „ArmR“, „ArmR“ → „ArmR“); ohne Schlüsselnamen null. */
export function wowSchluessel(name: string): string | null {
  const m = /^bone_\d+_(.+)$/.exec(name);
  if (m) return m[1];
  return /^bone_\d+$/.test(name) ? null : name;
}

/** Rolle eines Knochens nach Tabelle, sonst null. */
export function wowRolle(name: string, tabelle: WowTabelle = MENSCH): WowRolle | null {
  const s = wowSchluessel(name);
  return s !== null && Object.hasOwn(tabelle, s) ? tabelle[s] : null;
}
