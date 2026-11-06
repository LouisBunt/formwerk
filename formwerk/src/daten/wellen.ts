// F03 (Endfassung), Maße in mm. Datenblattwerte und unbelegte Vorgaben sind getrennt;
// alle Zeilen sind Startwerte, keine Druck- oder Passungsfreigabe.
export type WellenId = "d6" | "t18" | "t24" | "gemessen";
export interface Welle {
  id: WellenId;
  name: string;
  durchmesser: number;
  flaeche: number; // Abstand Flachseite ↔ Gegenseite; Ø = rundes Pressloch
  dLaenge: number;
  fase: number;
  frei: number; // L − LB
  sitz: number; // auf den Ø, Bestandteil der Basis
  zeigerwinkel: number;
  winkelBelegt: boolean;
  quelle: string;
  unsicher: string;
}
export const WELLEN: Readonly<Record<WellenId, Readonly<Welle>>> = Object.freeze({
  d6: Object.freeze({ id: "d6", name: "D 6", durchmesser: 6, flaeche: 4.5, dLaenge: 7, fase: 0.5, frei: 10, sitz: 0, zeigerwinkel: 0, winkelBelegt: false, quelle: "Bourns PEC11R, Zeichnung: Ø6, Fläche 4,5, F=7, C=0,5, L=15/LB=5; Same Sky PTN09X (F03 parameter)", unsicher: "Zeigerwinkel unbelegt; an der Welle prüfen" }),
  t18: Object.freeze({ id: "t18", name: "Rändel 18 Z", durchmesser: 6, flaeche: 6, dLaenge: 7, fase: 0.5, frei: 10, sitz: -0.3, zeigerwinkel: 0, winkelBelegt: false, quelle: "Alpha 9 mm / Thonk T18, 18 Zähne, Ø6, L=15/LB=5 (F03 parameter)", unsicher: "Fase 0,5 und Pressloch −0,30 sind Startannahmen; keine modellierten Zähne" }),
  t24: Object.freeze({ id: "t24", name: "Rändel 24 Z ¼ Zoll", durchmesser: 6.35, flaeche: 6.35, dLaenge: 7, fase: 0.5, frei: 10, sitz: -0.3, zeigerwinkel: 0, winkelBelegt: false, quelle: "CTS fine knurl 24 / Davies 1900H, ¼ Zoll = 6,35 (F03 parameter)", unsicher: "Fase, freie Länge und Pressloch sind Startannahmen; konkrete Welle nachmessen" }),
  gemessen: Object.freeze({ id: "gemessen", name: "gemessen", durchmesser: 6, flaeche: 4.5, dLaenge: 7, fase: 0.5, frei: 10, sitz: 0, zeigerwinkel: 0, winkelBelegt: false, quelle: "Benutzermessung; Vorgaben aus F03 parameter, D6", unsicher: "Ohne Eingabe keine tatsächliche Messung" }),
});
export type KnopfVorlageId = "s" | "m" | "l" | "pedal";
export interface KnopfVorlage {
  durchmesser: number; hoehe: number; schuerzeDurchmesser: number; schuerzeHoehe: number;
  rippen: number; welle: WellenId; quelle: string;
}
export const KNOPF_VORLAGEN: Readonly<Record<KnopfVorlageId, Readonly<KnopfVorlage>>> = Object.freeze({
  s: Object.freeze({ durchmesser: 10, hoehe: 11, schuerzeDurchmesser: 0, schuerzeHoehe: 0, rippen: 15, welle: "t18", quelle: "F03 Vorlage S, Thonk Stubby T18 Ø9,85×11; Ø10 gerundet" }),
  m: Object.freeze({ durchmesser: 12, hoehe: 16, schuerzeDurchmesser: 14.5, schuerzeHoehe: 2.5, rippen: 18, welle: "d6", quelle: "F03 Vorlage M; Rogan PT-1S Schürze Ø14,5, Höhe nach sdiy.info ≈16" }),
  l: Object.freeze({ durchmesser: 20, hoehe: 16, schuerzeDurchmesser: 24, schuerzeHoehe: 3, rippen: 24, welle: "d6", quelle: "F03 Vorlage L, RS PRO Ø20×17; Höhe/Schürze Entwurfsvorgabe" }),
  pedal: Object.freeze({ durchmesser: 25, hoehe: 16, schuerzeDurchmesser: 0, schuerzeHoehe: 0, rippen: 30, welle: "t18", quelle: "F03 Vorlage Pedal; Entwurfsvorgabe Ø25×16" }),
});
export const WELLEN_MUTTER = Object.freeze({ gewinde: "M7×0,75", sw: 10, swToleranz: 0.5, hoehe: 2, scheibeDurchmesser: 12, scheibeHoehe: 0.5, quelle: "Bourns PEC11R, Mutter/Scheibe (F03 parameter)" });
export const KNOPF_TASCHEN = Object.freeze({
  keine: Object.freeze({ durchmesser: 0, tiefe: 0, quelle: "F03: keine Tasche" }),
  rogan: Object.freeze({ durchmesser: 10.4, tiefe: 2.3, quelle: "Rogan PT-1S, Senkung Ø10,4×2,3 (F03)" }),
  m7: Object.freeze({ durchmesser: 12.5, tiefe: 2.5, quelle: "F03: M7-Mutter ganz, Entwurf einschließlich Scheibe/Freiraum" }),
});
