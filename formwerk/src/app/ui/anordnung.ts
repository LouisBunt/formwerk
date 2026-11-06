// Gewählte Anordnung und gemerkter Reiter als Signale (Fach `layout`, leisten.ts) – Umschalten wirkt sofort.
// Die Panel-Layouts je Anordnung (panels.ts) liegen im selben Fach und bleiben beim Umschalten erhalten.
import { computed } from "@preact/signals";
import { einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import { type Anordnung, anordnung, layoutFach, panelsRoh, type ReiterId, reiterGemerkt } from "./leisten.ts";

export const anordnungAktiv = computed<Anordnung>(() => anordnung(einstellungen.value));
export const reiterAktiv = computed<ReiterId>(() => reiterGemerkt(einstellungen.value));

export function anordnungSetzen(a: Anordnung) {
  const e = einstellungen.peek();
  einstellen("oberflaeche", { ...e.oberflaeche, layout: layoutFach(a, reiterGemerkt(e), panelsRoh(e)) });
}
export function reiterSetzen(r: ReiterId) {
  const e = einstellungen.peek();
  if (reiterGemerkt(e) === r) return;
  einstellen("oberflaeche", { ...e.oberflaeche, layout: layoutFach(anordnung(e), r, panelsRoh(e)) });
}
// Panel-Layout einer Anordnung speichern (null = zurück auf den Standard)
export function panelsSpeichern(a: Anordnung, layout: unknown | null) {
  const e = einstellungen.peek();
  const panels = panelsRoh(e);
  if (layout === null) delete panels[a];
  else panels[a] = layout;
  einstellen("oberflaeche", { ...e.oberflaeche, layout: layoutFach(anordnung(e), reiterGemerkt(e), panels) });
}
