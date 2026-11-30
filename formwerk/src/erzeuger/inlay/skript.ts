import type { SkriptHilfe } from "../../api/erzeuger.ts";
import { tr } from "../../api/sprache.ts";

const GRUND = { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "9.95"], auswaehlen: false };
export const INLAY_SKRIPT: SkriptHilfe = {
  vorher: tr("Geschlossene Kurven oder Regionen auf einer waagrechten Körperfläche auswählen; I an Grundkörper oder Inlay bearbeitet gespeicherte Parameter"),
  ablauf: [tr("Ohne Vorauswahl: Regionen anklicken und fertig"), tr("Seitenfelder als name=wert; Tiefe, Überstand und Spalt als Zahlenliste; fertig übernimmt als einen Schritt")],
  hinweise: [tr("Spalt je Seite (Fuge): sitz=klemm|kleb|lose setzt 0,1 / 0,15 / 0,25, danach frei änderbar (spalt=…)"), tr("Tiefe und Überstand gelten wie eingegeben (Tiefe mindestens 0,4, Restboden 0,6). Umschalt+E ändert Parameter auch nach Löschen der Kurven.")],
  beispiele: [
    {
      aufbau: [GRUND, { id: "kurven.rechteck", antworten: ["@5,6,0", "8 6"], auswaehlen: true }, { id: "transform.verschieben", antworten: ["_ _ 9.95"] }],
      antworten: ["sitz=kleb", "1 0 0", "fertig"],
      // 20·20·9,95 − Tasche 8·6·1 + Einleger 8·6·(1 + 0) = 3980 (Spalt 0: Tasche = Einleger)
      ergebnis: tr("Tasche 8 × 6 × 1 und bündiger Einleger 1 mm; bewusst Spalt 0 als Maßbeispiel"),
      erwartet: { neu: 1, geaendert: 1, volumen: 3980, min: [0, 0, 0], max: [20, 20, 9.95] },
    },
    {
      aufbau: [GRUND, { id: "kurven.rechteck", antworten: ["@4,5,0", "10 8"], auswaehlen: true }, { id: "transform.verschieben", antworten: ["_ _ 9.95"] }],
      antworten: ["sitz=lose", "1 0.25 0", "fertig"],
      // 20·20·9,95 − Tasche 10·8·1 + Einleger 10·8·(1 + 0,25) = 4000; Oberkante 9,95 + 0,25
      ergebnis: tr("Tasche 10 × 8 × 1 und erhabener Einleger 1,25 mm, Oberkante 10,2 mm"),
      erwartet: { neu: 1, geaendert: 1, volumen: 4000, min: [0, 0, 0], max: [20, 20, 10.2] },
    },
  ],
};
