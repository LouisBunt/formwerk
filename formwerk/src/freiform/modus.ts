// Freiform-Arbeitsmodus (analog src/skizze/modus.ts):
// Hält die aktive Modellier-Sitzung (Käfig formen, Gummi-Gitter, Pinsel), Pinsel-Einstellungen,
// Weichen Zug, Schutzmaske, Formkern-Schutzschild und die Live-3D-Pinselring-Vorschau als Preact-Signals.

import { effect, signal } from "@preact/signals";
import type { Vec3 } from "../kern2/protokoll.ts";
import { zustand } from "../app/zustand.ts";
import type { Szene } from "../szene/szene.ts";
import type { ElementArt, FalloffKurve, FreiformModus, PinselArt } from "./typen.ts";

export interface FreiformSitzung {
  objektId: string;
  untermodus: FreiformModus;
  auswahlArt: ElementArt;
  weicherZugAktiv: boolean;
  weicherZugRadius: number;
  kurve: FalloffKurve;
  pinselArt: PinselArt;
  pinselRadius: number;
  pinselStaerke: number;
  symmetrieX: boolean;
  neuVernetzenMm: number;
  schaerfeWert: number; // 0..1 für den Kantenschärfe-Regler
  gitterAufloesung: [number, number, number]; // Standard [3, 3, 3]
  hindernisModus: "keins" | "puppe" | string; // "keins", "puppe" (alle cosplay--figur-Teile) oder Objekt-Id
  schutzAbstandMm: number; // Polster-Abstand in mm (Standard 4)
  schutzAktiv: boolean; // Live-Körper-Schutzschild beim Ziehen/Verformen
}

export interface FreiformPinselVorschau {
  objektId: string;
  punkt: Vec3; // lokal im Objekt
  normale: Vec3; // lokal im Objekt
  radius: number;
  symmetrieX: boolean;
}

export const freiformAktiv = signal<FreiformSitzung | null>(null);
export const freiformPinselVorschau = signal<FreiformPinselVorschau | null>(null);
export const freiformMaske = signal<{ objektId: string; werte: Float32Array } | null>(null);

export function puppenIdsInSzene(szene: Szene, ohneId?: string): string[] {
  const ids: string[] = [];
  for (const o of szene.objekte.values()) {
    if (o.id === ohneId || !o.sichtbar) continue;
    if ((o.art === "koerper" || o.art === "netz") && o.erzeuger?.art === "cosplay--figur") {
      ids.push(o.id);
    }
  }
  return ids;
}

export function hindernisIdsFuerSitzung(szene: Szene, sitzung: FreiformSitzung): string[] {
  if (sitzung.hindernisModus === "keins") return [];
  if (sitzung.hindernisModus === "puppe") return puppenIdsInSzene(szene, sitzung.objektId);
  const o = szene.objekte.get(sitzung.hindernisModus);
  if (o && o.id !== sitzung.objektId && o.sichtbar && (o.art === "koerper" || o.art === "netz")) {
    return [o.id];
  }
  return [];
}

export function maskeHolen(objektId: string, punktAnzahl: number): Float32Array {
  const cur = freiformMaske.peek();
  if (cur && cur.objektId === objektId && cur.werte.length === punktAnzahl) return cur.werte;
  const neu = new Float32Array(punktAnzahl);
  freiformMaske.value = { objektId, werte: neu };
  return neu;
}

export function maskeHatSchutz(objektId: string, punktAnzahl?: number): boolean {
  const cur = freiformMaske.value;
  if (!cur || cur.objektId !== objektId) return false;
  if (punktAnzahl !== undefined && cur.werte.length !== punktAnzahl) return false;
  for (let i = 0; i < cur.werte.length; i++) if (cur.werte[i]! > 0.02) return true;
  return false;
}

let zugAbbruchHaken: (() => void) | null = null;

export function freiformZugAbbruchSetzen(haken: (() => void) | null): void {
  zugAbbruchHaken = haken;
}

export function freiformZugAbbrechen(): boolean {
  if (!zugAbbruchHaken) return false;
  zugAbbruchHaken();
  return true;
}

export function maskeLeeren(): void {
  freiformMaske.value = null;
}

export function maskeUmkehren(objektId: string, punktAnzahl: number): void {
  const alt = maskeHolen(objektId, punktAnzahl);
  const neu = new Float32Array(punktAnzahl);
  for (let i = 0; i < punktAnzahl; i++) neu[i] = 1 - Math.max(0, Math.min(1, alt[i]!));
  freiformMaske.value = { objektId, werte: neu };
}

let gestartet = false;

export function freiformBetreten(objektId?: string, untermodus?: FreiformModus): boolean {
  const z = zustand.peek();
  let zielId = objektId;
  if (!zielId) {
    zielId = z.auswahl.objekte.find((id) => {
      const o = z.szene.objekte.get(id);
      return o?.art === "netz";
    });
  }
  if (!zielId) return false;
  const o = z.szene.objekte.get(zielId);
  if (!o || o.art !== "netz") return false;

  const alt = freiformAktiv.peek();
  const ff = o.freiform;
  const modus: FreiformModus = untermodus ?? (ff?.kaefig ? ff.modus : ff?.gitter ? "gitter" : "pinsel");
  const hatPuppe = puppenIdsInSzene(z.szene, zielId).length > 0;

  freiformAktiv.value = {
    objektId: zielId,
    untermodus: modus,
    auswahlArt: ff?.auswahl?.art ?? alt?.auswahlArt ?? "flaeche",
    weicherZugAktiv: alt?.weicherZugAktiv ?? false,
    weicherZugRadius: alt?.weicherZugRadius ?? 25,
    kurve: alt?.kurve ?? "glatt",
    pinselArt: alt?.pinselArt ?? "auftragen",
    pinselRadius: alt?.pinselRadius ?? 18,
    pinselStaerke: alt?.pinselStaerke ?? 0.45,
    symmetrieX: ff?.symmetrie.x ?? alt?.symmetrieX ?? true,
    neuVernetzenMm: alt?.neuVernetzenMm ?? 3,
    schaerfeWert: alt?.schaerfeWert ?? 0.5,
    gitterAufloesung: ff?.gitter?.aufloesung ?? alt?.gitterAufloesung ?? [3, 3, 3],
    hindernisModus: alt?.hindernisModus ?? (hatPuppe ? "puppe" : "keins"),
    schutzAbstandMm: alt?.schutzAbstandMm ?? 4,
    schutzAktiv: alt?.schutzAktiv ?? false,
  };
  return true;
}

export function freiformVerlassen(): void {
  freiformZugAbbrechen();
  freiformAktiv.value = null;
  freiformPinselVorschau.value = null;
}

export function freiformAktualisieren(teil: Partial<FreiformSitzung>): void {
  const cur = freiformAktiv.peek();
  if (!cur) return;
  freiformAktiv.value = { ...cur, ...teil };
}

// Synchronisiert die Freiform-Sitzung mit der Szene (schließt sie, falls das Objekt gelöscht/per Undo entfernt wurde)
export function freiformStarten(): void {
  if (gestartet) return;
  gestartet = true;
  effect(() => {
    const s = zustand.value.szene;
    const cur = freiformAktiv.peek();
    if (!cur) return;
    const o = s.objekte.get(cur.objektId);
    if (!o || o.art !== "netz") {
      freiformVerlassen();
      return;
    }
    const punktAnzahl = Math.floor(o.netz.positionen.length / 3);
    const m = freiformMaske.peek();
    if (m && m.objektId === cur.objektId && m.werte.length !== punktAnzahl) {
      freiformMaske.value = null;
    }
    let aktualisiert: FreiformSitzung | null = null;
    if (cur.untermodus === "kaefig" && !o.freiform?.kaefig) {
      aktualisiert = { ...cur, untermodus: o.freiform?.gitter ? "gitter" : "pinsel" };
    }
    const basis = aktualisiert ?? cur;
    if (basis.hindernisModus === "puppe" && puppenIdsInSzene(s, basis.objektId).length === 0) {
      aktualisiert = { ...basis, hindernisModus: "keins", schutzAktiv: false };
    } else if (basis.hindernisModus !== "keins" && basis.hindernisModus !== "puppe") {
      const ho = s.objekte.get(basis.hindernisModus);
      if (!ho || ho.id === basis.objektId || !ho.sichtbar || (ho.art !== "koerper" && ho.art !== "netz")) {
        aktualisiert = { ...basis, hindernisModus: "keins", schutzAktiv: false };
      }
    }
    if (aktualisiert) {
      freiformAktiv.value = aktualisiert;
    }
  });
}
