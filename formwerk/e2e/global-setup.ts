// Vor dem ersten E2E-Test: Läuft die App mit nativem Kern, dann nur mit einem, der aus den Quellen dieses Baums gebaut
// ist (native/kern2/kennung.mjs). Zeigt native/build als Symlink auf einen älteren Bau, liefe die
// Reihe sonst grün gegen alte Kern-Semantik. Das Addon ist dasselbe, das die App ungepackt lädt (electron/kernprozess.cjs:
// FW_ADDON_PATH, sonst native/build/Release). Ohne Addon oder mit FORMWERK_OHNE_NATIV=1 rechnet der WASM-Kern.
import { existsSync } from "node:fs";

interface Kennung {
  STANDARD_ADDON: string;
  pruefen(addon?: string): { ok: true; addon: string; kennung: string | null; ungeprueft?: boolean } | { ok: false; addon: string; grund: string; text: string };
}

export default async function kernPassend(): Promise<void> {
  if (process.env.FORMWERK_OHNE_NATIV === "1") return;
  const k = (await import(new URL("../../native/kern2/kennung.mjs", import.meta.url).href)) as Kennung;
  const addon = process.env.FW_ADDON_PATH || k.STANDARD_ADDON;
  if (!existsSync(addon)) return;
  const p = k.pruefen(addon);
  if (!p.ok) throw new Error(`E2E: ${p.text}\n(Nur den WASM-Kern prüfen: FORMWERK_OHNE_NATIV=1 npm run e2e)`);
  console.log(`E2E mit nativem Kern ${p.kennung?.slice(0, 12) ?? "(ohne Kennung)"}${p.ungeprueft ? " – UNGEPRÜFT (FW_KERN_UNGEPRUEFT=1)" : ""}: ${p.addon}`);
}
