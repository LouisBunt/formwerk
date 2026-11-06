// Die Menüleiste als Ausklappliste (Werkbank, Geführt): ein Knopf „☰“ klappt sie auf; auch Alt allein (Menue.tsx) zeigt sie.
// Klick daneben klappt sie wieder ein. Die Leiste selbst ist immer eingehängt (Menue.tsx hört auf Alt), nur unsichtbar.
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { menueOffen } from "../tastatur.ts";

export const menueAuf = signal(false);

// `huelle`: CSS-Auswahl des Rahmens, in dem Klicks die Leiste nicht schließen
export function useMenueAuf(huelle: string): boolean {
  const auf = menueAuf.value || menueOffen.value !== null;
  useEffect(() => {
    const zu = (e: PointerEvent) => {
      if (menueAuf.peek() && !(e.target as HTMLElement | null)?.closest?.(huelle)) menueAuf.value = false;
    };
    window.addEventListener("pointerdown", zu, true);
    return () => {
      window.removeEventListener("pointerdown", zu, true);
      menueAuf.value = false;
    };
  }, [huelle]);
  return auf;
}

export const menueUmschalten = (auf: boolean) => {
  menueAuf.value = !auf;
  menueOffen.value = null;
};
