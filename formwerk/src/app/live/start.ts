// Live-Modus einhängen: Bühne und Haken (fern/live.ts), Einstellungen `live`, Vorrang des Nutzers (Auto-Pause bei
// Klick oder Taste, Esc bricht das Vorspiel ab) und die Übergabe. Nur im sichtbaren Fenster – die unsichtbare Instanz und der reine
// Browser bleiben ohne (niemand sähe den Zeiger).
import { effect } from "@preact/signals";
import { liveEsc, liveKonfig, liveNutzerWahlAusEinstellung, liveNutzerEingriff, liveStarten } from "../../fern/live.ts";
import { methodenLiveAnmelden } from "../../fern/methoden-live.ts";
import { einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import { domBuehne } from "./buehne.ts";
import { uebergabeEinhaengen } from "./uebergabe.ts";

const IM_SLOT = "[data-slot='agent']";
const NUR_MODIFIKATOR = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]); // sprache: fest

export function liveAppStarten(): () => void {
  if (typeof window === "undefined" || !window.formwerk || window.formwerkUnsichtbar) return () => {};
  methodenLiveAnmelden();
  uebergabeEinhaengen();
  let letzte = JSON.stringify(einstellungen.peek().live);
  liveKonfig.value = { ...einstellungen.peek().live };
  const aus = liveStarten(domBuehne(), {
    // nur die eigene Wahl des Nutzers über die gespeicherten Werte legen (Claudes flüchtige bleiben ungespeichert)
    speichern: (wahl) => {
      const neu = { ...einstellungen.peek().live, ...wahl };
      letzte = JSON.stringify(neu);
      einstellen("live", neu);
    },
  });
  liveNutzerWahlAusEinstellung(einstellungen.peek().live);
  // Änderungen in den Einstellungen (nicht die der Fernsteuerung) gelten sofort
  const e = effect(() => {
    const l = einstellungen.value.live;
    const json = JSON.stringify(l);
    if (json === letzte) return;
    letzte = json;
    liveKonfig.value = { ...l };
    liveNutzerWahlAusEinstellung(l);
  });
  // Der Nutzer hat Vorrang: ein Klick oder eine Taste außerhalb der Leiste friert Claude ein; Kamera drehen und zoomen zählt nicht
  const maus = (ev: PointerEvent) => {
    if (!ev.isTrusted || (ev.target as Element | null)?.closest?.(IM_SLOT)) return;
    const aufLeinwand = (ev.target as Element | null)?.closest?.(".ansicht2-canvas, canvas");
    if (ev.button !== 0 && aufLeinwand) return; // mittlere/rechte Taste auf der Leinwand: Kamera
    liveNutzerEingriff();
  };
  const taste = (ev: KeyboardEvent) => {
    if (!ev.isTrusted || (ev.target as Element | null)?.closest?.(IM_SLOT) || NUR_MODIFIKATOR.has(ev.key)) return;
    if (ev.key === "Escape") return void liveEsc();
    liveNutzerEingriff();
  };
  window.addEventListener("pointerdown", maus, true);
  window.addEventListener("keydown", taste, true);
  return () => {
    window.removeEventListener("pointerdown", maus, true);
    window.removeEventListener("keydown", taste, true);
    e();
    aus();
  };
}
