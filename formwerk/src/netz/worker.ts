// Netz-Worker: manifold-3d und die Netz-Logik abseits der Oberfläche. Ein Absturz oder ein volles WASM
// trifft nur diesen Worker – dienst.ts startet dann einen frischen.

import wasmUrl from "manifold-3d/manifold.wasm?url";
import { nachrichtBearbeiten, type NetzNachricht } from "./logik.ts";
import { manifoldLaden } from "./manifold.ts";
import { gefuehrtQuelle } from "../befehle/fassung.ts";

// Texte in zwei Fassungen: es gilt die Anordnung der jüngsten Anfrage
let gefuehrt = false;
gefuehrtQuelle(() => gefuehrt);

const modul = () => manifoldLaden(wasmUrl);

// Fortschritt je Schritt höchstens alle 100 ms (ein neuer Schritt und das Ende sofort, logik.ts); Abbrechen beendet den
// ganzen Worker (dienst.ts)
const FORTSCHRITT_MS = 100;

self.onmessage = async (ev: MessageEvent<NetzNachricht>) => {
  gefuehrt = ev.data.gefuehrt === true;
  await nachrichtBearbeiten(ev.data, modul, (antwort, transfer) => (self as unknown as Worker).postMessage(antwort, transfer ?? []), FORTSCHRITT_MS);
};
