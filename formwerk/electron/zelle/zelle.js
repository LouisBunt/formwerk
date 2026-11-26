// Die Zellen-Seite (docs/plugins.md#bausteine): das Dokument im iframe einer Zelle. Es wertet nie Plugin-Code aus –
// das Plugin läuft nur im Worker. Deshalb bleibt die Seite vertrauenswürdig genug für zwei Aufgaben: den Worker
// starten (und beenden, wenn er hängt) und dem Wirt sagen, ob die Zelle noch lebt.
//
// Ohne `start` vom Wirt tut die Seite nichts. Der Wirt (src/plugins/wirt.ts) schickt es genau einmal je iframe, mit
// einem Steuer-Port. Danach, über den Steuer-Port:
//   { art: "ping", nr } → { art: "pong", nr }
//   { art: "laden", code } + [Port zum Wirt] → Worker starten (ein alter wird beendet); der Port geht samt Code an
//     die Laufzeit (laufzeit.js), die sich darüber selbst beim Wirt meldet
//   { art: "ende" } → Worker beenden
// Zurück: { art: "da" } einmal nach dem Start, { art: "worker-fehler", text } wenn der Worker nicht startet.
(() => {
  "use strict";
  const FRIST = 3000; // so lange darf ein Worker brauchen, bis seine Laufzeit steht
  let gestartet = false;
  let worker = null;
  let lauf = 0;

  const beenden = () => {
    lauf++;
    if (worker) worker.terminate();
    worker = null;
  };

  // Modul-Worker zuerst, klassisch als Rückfall (gemessen beim Bau der Zelle: ein Modul-Worker aus einer blob:-Adresse
  // startet nicht überall). Fertig ist der Worker, wenn seine Laufzeit „bereit“ meldet.
  function workerStarten(quelle, optionen) {
    return new Promise((ja, nein) => {
      let w;
      try {
        w = new Worker(quelle, optionen);
      } catch (e) {
        return nein(e);
      }
      const aus = (e) => {
        clearTimeout(uhr);
        w.terminate();
        nein(e);
      };
      const uhr = setTimeout(() => aus(new Error("Zeitüberschreitung")), FRIST);
      w.onerror = (e) => aus(new Error(e && e.message ? e.message : "Worker-Fehler"));
      w.onmessage = (e) => {
        if (!e.data || e.data.art !== "bereit") return;
        clearTimeout(uhr);
        w.onmessage = null;
        w.onerror = null;
        ja(w);
      };
    });
  }

  async function laden(code, port, steuer) {
    beenden();
    const meiner = lauf;
    const quelle = URL.createObjectURL(new Blob(["(" + zellenLaufzeit.toString() + ")();"], { type: "text/javascript" }));
    try {
      let w;
      try {
        w = await workerStarten(quelle, { type: "module" });
      } catch {
        w = await workerStarten(quelle, {});
      }
      if (meiner !== lauf) return w.terminate(); // inzwischen kam ein neues „laden“ oder „ende“
      worker = w;
      w.onerror = (e) => steuer.postMessage({ art: "worker-fehler", text: String(e && e.message ? e.message : "Worker-Fehler").slice(0, 500) });
      w.postMessage({ art: "start", code }, [port]);
    } catch (e) {
      if (meiner === lauf) steuer.postMessage({ art: "worker-fehler", text: String(e && e.message ? e.message : e).slice(0, 500) });
    } finally {
      URL.revokeObjectURL(quelle);
    }
  }

  addEventListener("message", (e) => {
    if (gestartet || e.source !== parent || !e.data || e.data.art !== "start" || e.data.api !== 1 || !e.ports[0]) return;
    gestartet = true;
    const steuer = e.ports[0];
    steuer.onmessage = (ev) => {
      const n = ev.data;
      if (!n || typeof n !== "object") return;
      if (n.art === "ping") steuer.postMessage({ art: "pong", nr: n.nr });
      else if (n.art === "laden" && typeof n.code === "string" && ev.ports[0]) void laden(n.code, ev.ports[0], steuer);
      else if (n.art === "ende") beenden();
    };
    steuer.postMessage({ art: "da" });
  });
})();
