// Auto-Updater, Oberflächenseite (0.96, Plan §12/§13). Der Hauptprozess (electron/updater.cjs) sucht den Update-Ordner
// ab, prüft das Paket gegen SHA256SUMS und installiert per pkexec pacman – hier liegen nur Zustand und Ablauf:
//   - Suche beim Start (Einstellungen → Allgemein → Updates, abschaltbar) still: nichts Neues oder ein Fehler zeigt nichts.
//   - „Nach Updates suchen“ (Hilfe-Menü, Befehlssuche) meldet auch „aktuell“ und Fehler.
//   - Eine neuere Version zeigt einen unaufdringlichen Hinweis (UpdateHinweis.tsx) – installiert wird nur auf Klick,
//     nach der Bestätigung im Dialog und nachdem Ungespeichertes gesichert (oder bewusst verworfen) ist.
//   - „Überspringen“ merkt sich die Version: beim Start kein Hinweis mehr für genau sie (manuell schon).

import { signal } from "@preact/signals";
import { meldung } from "../befehle/rahmen.ts";
import { direktSetzen } from "../befehle/register.ts";
import { testmodus } from "../diagnose/testschnittstelle.ts";
import { type UpdateFund, type UpdateOrdnerStand, updatePlattform } from "../plattform.ts";
import { einstellen, einstellungen } from "../zustand/einstellungen.ts";
import { ungespeichertKlaeren } from "./projekt.ts";

export type { UpdateFund };
export const UPDATE_BEFEHL = "hilfe.updates";
export const updateHinweis = signal<UpdateFund | null>(null);
export type UpdatePhase = "frage" | "laeuft" | "fertig" | "fehler";
export const updateDialog = signal<{ fund: UpdateFund; phase: UpdatePhase; text?: string } | null>(null);
export const updateSucht = signal(false);
// Quellordner, wie der Hauptprozess ihn hält (nur Anzeige; ändern über seinen Ordner-Dialog)
export const updateOrdner = signal<UpdateOrdnerStand | null>(null);
export async function updateOrdnerLaden(): Promise<UpdateOrdnerStand | null> {
  const r = await updatePlattform.stand();
  updateOrdner.value = r.ok ? { ordner: r.ordner, standard: r.standard } : null;
  return updateOrdner.peek();
}
export async function updateOrdnerWaehlen(standard = false) {
  const r = standard ? await updatePlattform.ordnerStandard() : await updatePlattform.ordnerWaehlen();
  if (!r.ok) meldung.value = { text: `Update-Ordner: ${r.text}`, art: "fehler" };
  else updateOrdner.value = { ordner: r.ordner, standard: r.standard };
}

// Sucht im eingestellten Ordner. manuell: auch „aktuell“ und Fehler melden, übersprungene Versionen trotzdem zeigen.
export async function updateSuchen(o: { manuell: boolean }): Promise<UpdateFund | null> {
  if (!updatePlattform.moeglich) {
    if (o.manuell) meldung.value = { text: "Nach Updates suchen geht nur in der Desktop-App", art: "info" };
    return null;
  }
  if (updateSucht.peek()) return null;
  updateSucht.value = true;
  try {
    const e = einstellungen.peek().update;
    const r = await updatePlattform.suchen();
    if (!r.ok) {
      if (o.manuell) meldung.value = { text: `Nach Updates suchen: ${r.text}`, art: "fehler" };
      else console.warn(`[update] Suche beim Start: ${r.text}`);
      return null;
    }
    const f = r.fund;
    if (!f) {
      if (o.manuell) meldung.value = { text: `Formwerk ${r.jetzige} ist aktuell – keine neuere Version in ${r.ordner}`, art: "info" };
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
  if (!f.neu) return `Formwerk ${f.version} verfügbar`;
  const neu = f.neu.length > max ? `${f.neu.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : f.neu;
  return `Formwerk ${f.version} verfügbar – Neu: ${neu}`;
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
  if (!r.ok) meldung.value = { text: `Ordner zeigen: ${r.text}`, art: "fehler" };
}

// Installieren: erst Ungespeichertes klären (Speichern / Nicht speichern / Abbrechen), dann prüft und installiert der
// Hauptprozess. Abbrechen der Nachfrage lässt den Dialog offen.
export async function updateInstallieren(): Promise<void> {
  const d = updateDialog.peek();
  if (!d || d.phase !== "frage" || !d.fund.installierbar) return;
  if (!(await ungespeichertKlaeren("Update installieren"))) return;
  if (updateDialog.peek() !== d) return; // inzwischen geschlossen
  updateDialog.value = { ...d, phase: "laeuft" };
  const r = await updatePlattform.installieren(d.fund);
  updateDialog.value = r.ok ? { ...d, phase: "fertig" } : { ...d, phase: "fehler", text: r.text };
}
export function updateNeustarten() {
  void updatePlattform.neustarten();
}

// Befehl „Nach Updates suchen“ (Katalog: befehle/katalog.ts) und die stille Suche beim Start. Im E2E-Testmodus sucht
// der Start nie in Louis' Archiv (nur in einem Ordner, den ein Test eingestellt hat).
export function updaterAnmelden(verzoegerungMs = 4000): () => void {
  direktSetzen(UPDATE_BEFEHL, () => void updateSuchen({ manuell: true }));
  if (!einstellungen.peek().update.beimStart || !updatePlattform.moeglich) return () => {};
  let aus = false;
  const t = setTimeout(async () => {
    const o = await updateOrdnerLaden();
    if (!aus && o && !(testmodus() && o.standard)) void updateSuchen({ manuell: false });
  }, verzoegerungMs);
  return () => ((aus = true), clearTimeout(t));
}
