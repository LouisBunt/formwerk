// Übergabe aus der unsichtbaren Instanz: der Nutzer wählt in der Leiste, die App führt die Wahl selbst aus – sofort
// oder später, auch wenn der Aufruf des Agenten längst „wartet“ geantwortet hat.
import { meldung } from "../../befehle/rahmen.ts";
import { uebergabeAusfuehrerSetzen } from "../../fern/live.ts";
import { szenenEinfuegen } from "../../fern/methoden-szene.ts";
import { rahmenPlattform } from "../../plattform.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { projektLesen } from "../projekt.ts";
import { kernBereit, stand, uebernehmen, zustand } from "../zustand.ts";
import { zuletztOeffnen } from "../ui/Startfenster.tsx";
import { tr } from "../../sprache/sprache.ts";

export function uebergabeEinhaengen(): void {
  uebergabeAusfuehrerSetzen(async (wahl, u) => {
    if (wahl === "oeffnen") {
      // wie „Zuletzt geöffnet“: fragt bei Ungespeichertem (speichern/verwerfen/abbrechen)
      // Abgebrochen (Nachfrage) oder nicht zu öffnen: nichts ist geschehen – die Frage bleibt in der Leiste stehen
      if (!(await zuletztOeffnen({ pfad: u.pfad, name: u.name } as never))) throw new Error(tr`„${u.name}“ nicht geöffnet – die Übergabe wartet weiter`);
      return { stand: stand.peek() };
    }
    if (!kernBereit.peek()) throw new Error(tr("Der Kern startet noch – gleich noch einmal"));
    const d = await rahmenPlattform.projektLesenPfad(u.pfad);
    const quelle = await projektLesen(d.daten, { verlauf: false });
    const ein = szenenEinfuegen(zustand.peek().szene, quelle);
    // ein Schritt des Nutzers (er hat gewählt)
    uebernehmen(tr`Von Claude übernommen: ${u.name}`, { szene: ein.szene, auswahl: { objekte: ein.neu, teile: [] } });
    for (const w of ein.warnungen) meldung.value = { text: w, art: "info" };
    setTimeout(() => void aktiveAnsicht2()?.kameraSetzen({ einpassen: ein.neu }, true), 100);
    return { neu: ein.neu, stand: stand.peek() };
  });
}
