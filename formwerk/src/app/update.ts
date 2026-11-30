// Auto-Updater, Oberflächenseite (0.96). Der Hauptprozess (electron/updater.cjs) sucht den Update-Ordner ab, prüft
// das Paket gegen SHA256SUMS und installiert per pkexec pacman – hier liegen nur Zustand und Ablauf:
//   - Den Ordner wählt der Nutzer (Einstellungen → Allgemein → Updates); eine Vorgabe gibt es nicht. Ohne Ordner wird
//     nicht gesucht, auch nicht beim Start – „Nach Updates suchen“ meldet das dann.
//   - Suche beim Start (dort abschaltbar) still: nichts Neues oder ein Fehler zeigt nichts.
//   - „Nach Updates suchen“ (Hilfe-Menü, Befehlssuche) meldet auch „aktuell“ und Fehler.
//   - Eine neuere Version zeigt einen unaufdringlichen Hinweis (UpdateHinweis.tsx) – installiert wird nur auf Klick,
//     nach der Bestätigung im Dialog und nachdem Ungespeichertes gesichert (oder bewusst verworfen) ist.
//   - „Überspringen“ merkt sich die Version: beim Start kein Hinweis mehr für genau sie (manuell schon).

import { signal } from "@preact/signals";
import { meldung } from "../befehle/rahmen.ts";
import { direktSetzen } from "../befehle/register.ts";
import { testmodus } from "../diagnose/testschnittstelle.ts";
import { type UpdateAntwort, type UpdateFund, type UpdateOrdnerStand, updatePlattform } from "../plattform.ts";
import { einstellen, einstellungen } from "../zustand/einstellungen.ts";
import { ungespeichertKlaeren } from "./projekt.ts";
import { tr } from "../sprache/sprache.ts";

export type { UpdateFund };
export const UPDATE_BEFEHL = "hilfe.updates";
export const updateHinweis = signal<UpdateFund | null>(null);
export type UpdatePhase = "frage" | "laeuft" | "fertig" | "fehler";
export const updateDialog = signal<{ fund: UpdateFund; phase: UpdatePhase; text?: string } | null>(null);
export const updateSucht = signal(false);
declare global {
  interface Window {
    __fwUpdateStart?: { abgeschlossen: boolean };
  }
}
// Quellordner, wie der Hauptprozess ihn hält (nur Anzeige; ändern über seinen Ordner-Dialog). null: nicht geladen bzw.
// nicht in der Desktop-App; { ordner: null }: kein Ordner gewählt
export const updateOrdner = signal<UpdateOrdnerStand | null>(null);
export async function updateOrdnerLaden(): Promise<UpdateOrdnerStand | null> {
  const r = await updatePlattform.stand();
  updateOrdner.value = r.ok ? { ordner: r.ordner } : null;
  return updateOrdner.peek();
}
function ordnerUebernehmen(r: UpdateAntwort<UpdateOrdnerStand>) {
  if (!r.ok) meldung.value = { text: tr`Update-Ordner: ${r.text}`, art: "fehler" };
  else updateOrdner.value = { ordner: r.ordner };
}
// Ordner wählen (nativer Ordner-Dialog im Hauptprozess) bzw. zurücksetzen: kein Ordner, dann wird nicht gesucht
export async function updateOrdnerWaehlen() {
  ordnerUebernehmen(await updatePlattform.ordnerWaehlen());
}
export async function updateOrdnerZuruecksetzen() {
  ordnerUebernehmen(await updatePlattform.ordnerZuruecksetzen());
}

// Sucht im eingestellten Ordner. manuell: auch „aktuell“ und Fehler melden, übersprungene Versionen trotzdem zeigen.
export async function updateSuchen(o: { manuell: boolean }): Promise<UpdateFund | null> {
  if (!updatePlattform.moeglich) {
    if (o.manuell) meldung.value = { text: tr("Nach Updates suchen geht nur in der Desktop-App"), art: "info" };
    return null;
  }
  if (updateSucht.peek()) return null;
  updateSucht.value = true;
  try {
    const e = einstellungen.peek().update;
    const r = await updatePlattform.suchen();
    if (!r.ok) {
      if (o.manuell) meldung.value = { text: tr`Nach Updates suchen: ${r.text}`, art: "fehler" };
      else console.warn(`[update] Suche beim Start: ${r.text}`);
      return null;
    }
    const f = r.fund;
    if (!f) {
      if (o.manuell) meldung.value = { text: tr`Formwerk ${r.jetzige} ist aktuell – keine neuere Version in ${r.ordner}`, art: "info" };
      return null;
    }
    if (!o.manuell && f.version === e.uebersprungen) return null;
    updateHinweis.value = f;
    return f;
  } finally {
    updateSucht.value = false;
  }
}

// Text des Hinweises: „Formwerk 0.96 verfügbar – Neu: …“ (gekürzt; der Dialog zeigt alles)
export function hinweisText(f: UpdateFund, max = 140): string {
  if (!f.neu) return tr`Formwerk ${f.version} verfügbar`;
  const neu = f.neu.length > max ? `${f.neu.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : f.neu;
  return tr`Formwerk ${f.version} verfügbar – Neu: ${neu}`;
}

export function updateDialogOeffnen(f: UpdateFund) {
  updateHinweis.value = null;
  updateDialog.value = { fund: f, phase: "frage" };
}
export function updateDialogSchliessen() {
  if (updateDialog.peek()?.phase !== "laeuft") updateDialog.value = null;
}
export function updateUeberspringen(f: UpdateFund) {
  einstellen("update", { ...einstellungen.peek().update, uebersprungen: f.version });
  updateHinweis.value = null;
}
export async function updateOrdnerZeigen(f: UpdateFund) {
  const r = await updatePlattform.ordnerZeigen(f);
  if (!r.ok) meldung.value = { text: tr`Ordner zeigen: ${r.text}`, art: "fehler" };
}

// Installieren: erst Ungespeichertes klären (Speichern / Nicht speichern / Abbrechen), dann prüft und installiert der
// Hauptprozess. Abbrechen der Nachfrage lässt den Dialog offen.
export async function updateInstallieren(): Promise<void> {
  const d = updateDialog.peek();
  if (!d || d.phase !== "frage" || !d.fund.installierbar) return;
  if (!(await ungespeichertKlaeren(tr("Update installieren")))) return;
  if (updateDialog.peek() !== d) return; // inzwischen geschlossen
  updateDialog.value = { ...d, phase: "laeuft" };
  const r = await updatePlattform.installieren(d.fund);
  updateDialog.value = r.ok ? { ...d, phase: "fertig" } : { ...d, phase: "fehler", text: r.text };
}
export function updateNeustarten() {
  void updatePlattform.neustarten();
}

// Befehl „Nach Updates suchen“ (Katalog: befehle/katalog.ts) und die stille Suche beim Start, diese nur mit gewähltem
// Ordner (E2E-Läufe haben einen eigenen Nutzerordner, dort also nur in einem Ordner, den ein Test eingestellt hat).
export function updaterAnmelden(verzoegerungMs = 4000): () => void {
  direktSetzen(UPDATE_BEFEHL, () => void updateSuchen({ manuell: true }));
  // Im Testmodus sucht der Start sofort und meldet, wann er durch ist – die Tests warten darauf statt auf die Uhr
  const start: { abgeschlossen: boolean } | null = testmodus() ? { abgeschlossen: false } : null;
  if (start) window.__fwUpdateStart = start;
  if (!einstellungen.peek().update.beimStart || !updatePlattform.moeglich) {
    if (start) start.abgeschlossen = true;
    return () => {};
  }
  let aus = false;
  const t = setTimeout(async () => {
    try {
      const o = await updateOrdnerLaden();
      if (!aus && o?.ordner) await updateSuchen({ manuell: false });
    } catch (e) {
      // Die stille Suche beim Start meldet nichts – ein Fehler soll aber nicht als unbehandelte Ablehnung liegen bleiben
      console.warn("Update-Suche beim Start gescheitert:", e);
    } finally {
      if (start) start.abgeschlossen = true;
    }
  }, start ? 0 : verzoegerungMs);
  return () => ((aus = true), clearTimeout(t));
}
