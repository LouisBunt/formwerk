// Freiform-Arbeitsmodus (analog src/skizze/modus.ts):
// Hält die aktive Modellier-Sitzung (Käfig formen vs. Pinsel), Pinsel-Einstellungen, Weichen Zug
// und die Live-3D-Pinselring-Vorschau als Preact-Signals.

import { effect, signal } from "@preact/signals";
import type { Vec3 } from "../kern2/protokoll.ts";
import { zustand } from "../app/zustand.ts";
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
  const modus: FreiformModus = untermodus ?? (ff?.kaefig ? ff.modus : "pinsel");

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
  };
  return true;
}

export function freiformVerlassen(): void {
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
    if (cur.untermodus === "kaefig" && !o.freiform?.kaefig) {
      freiformAktiv.value = { ...cur, untermodus: "pinsel" };
    }
  });
}
