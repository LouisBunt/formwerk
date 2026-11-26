// Band „Berechnung“ über der Ansicht: sagt, wenn die Berechnung neu startet, ausgefallen ist oder
// lange rechnet – und was jetzt geht. Dazu nach einem Neustart, welche Teile nicht zurückkamen. Solange alles läuft wie
// gewohnt, steht hier nichts. Lagen, Texte und Auswege: app/berechnung.ts.
// Ohne eigene Unterkomponenten und Hooks: scripts/kernband-ui-test.tsx ruft BerechnungsBand() direkt auf und drückt die
// Knöpfe über ihr onClick.

import { auswegeFuer, auswegeVerloren, type Ausweg, lageText, sicherungsZiel, verlorenJetzt, verlorenText } from "../berechnung.ts";
import { kernPlattform } from "../../plattform.ts";
import { berechnung, berechnungArt, kernBereit } from "../zustand.ts";
import "./auswege.css";

const knoepfe = (liste: readonly Ausweg[]) =>
  liste.length > 0 && (
    <span class="bb-knoepfe">
      {liste.map((a) => (
        <button key={a.id} type="button" class={a.primaer ? "primaer" : undefined} data-testid={`berechnung-${a.id}`} title={a.titel} onClick={a.tun}>
          {a.text}
        </button>
      ))}
    </span>
  );

export function BerechnungsBand() {
  const l = berechnung.value;
  // Beim ersten Start zeigt die Ansicht „startet …“ – das Band nur, wenn der Start ganz gescheitert ist
  const lage = l.art !== "bereit" && (kernBereit.value || l.art === "ausgefallen");
  const verloren = verlorenJetzt();
  if (!lage && !verloren.length) return null;
  const ziel = sicherungsZiel();
  return (
    <div class="berechnung-band" data-testid="berechnung-band" data-lage={lage ? l.art : "bereit"}>
      {lage && (
        <div class={`bb-zeile ${l.art}`} role={l.art === "ausgefallen" ? "alert" : "status"} data-testid="berechnung-lage">
          <span class="bb-text">{lageText(l)}</span>
          {knoepfe(auswegeFuer(l, { art: berechnungArt.value, ziel, eingebautMoeglich: kernPlattform.eingebautMoeglich }))}
        </div>
      )}
      {verloren.length > 0 && (
        <div class="bb-zeile verloren" role="status" data-testid="berechnung-verloren">
          <span class="bb-text">{verlorenText(verloren)}</span>
          {knoepfe(auswegeVerloren(verloren, ziel))}
        </div>
      )}
    </div>
  );
}
