// Die Laufzeit der Zelle (docs/plugins.md#bausteine): läuft im Worker der Zelle, lädt das Plugin, reicht ihm das SDK
// (`fw`) und spricht mit dem Wirt (src/plugins/leitung.ts) über einen MessagePort.
//
// Die Funktion ist in sich geschlossen: die Zellen-Seite (zelle.js) baut den Worker aus ihrem Quelltext
// ("(" + zellenLaufzeit + ")()") und ruft sie selbst nie auf. scripts/zelle-test.ts ruft sie mit `probe` in Node.
// Alles hier ist Plugin-Gebiet: der Worker gehört dem Plugin, es kann diese Laufzeit verbiegen, wie es will.
// Vertrauen entsteht erst auf der anderen Seite des Ports – der Wirt prüft jede Nachricht.
//
// Nachrichten (Wirt → Zelle): { art: "ruf", id, m: "plan" | "fragen" | "normalisieren" | "kurz" | "migrieren" | "bauen", p }, { art: "abbruch", id },
//   Antworten auf Kern-Anfragen { art: "antwort", id, r } / { art: "fehler", id, text, code?, details? }.
// Nachrichten (Zelle → Wirt): { art: "bereit", erzeuger } oder { art: "fehler", text, stapel? } einmal nach dem Laden,
//   { art: "antwort", id, r } / { art: "fehler", id, text, feld?, code?, stapel? }, { art: "melde", zu, was: "fortschritt", … },
//   Kern-Anfragen { art: "ruf", id, m: "kern", zu, p: { art, daten } } – nur während eines Baus (`zu` = dessen Ruf-Id);
//   dazu die Anfragen werkzeug, cacheWerkzeug und cacheTeil/cacheAblegen/cacheVerwerfen, die der Vermittler
//   selbst beantwortet (src/plugins/vermittler.ts). Der Plan-Ruf bringt fragen(p) gleich mit.
function zellenLaufzeit(probe) {
  "use strict";

  const klartext = (e) => {
    try {
      return String(e !== null && typeof e === "object" && "message" in e ? e.message : e).slice(0, 2000);
    } catch {
      return "Fehler";
    }
  };
  const ART = /^(?!.*--)(?!.*-\d)[a-z](?:[a-z0-9-]{0,46}[a-z0-9])?$/; // wie src/plugins/bruecke.ts und leitung.ts

  // Stapel mit Zeilennummern für die Plugin-Konsole: der Code geht unverändert in den Blob, die Zeilen in
  // V8-Stapeln sind also die von plugin.js. Nur Rahmen aus dem Plugin-Code zählen (die Laufzeit selbst läuft aus einem
  // anderen Blob), höchstens 10, als „plugin.js:Z:S“ bzw. „plugin.js:Z:S in name“. Fehler des Kerns entstehen hier in
  // der Laufzeit – für sie zählt die Stelle im Plugin, die die Anfrage gestellt hat (`aufruf`, beim Senden gemerkt).
  // Der Wirt prüft jede Zeile noch einmal streng (leitung.ts stapelLesen) – hier ist Plugin-Gebiet.
  const RAHMEN = /^\s*at (?:(.{1,200}?) \()?(.+):(\d+):(\d+)\)?\s*$/;
  const stapel = (e, quelle) => {
    if (!quelle) return undefined;
    const zeilen = [];
    const sammeln = (s) => {
      if (typeof s !== "string") return;
      for (const z of s.split("\n")) {
        const m = RAHMEN.exec(z);
        if (!m || m[2] !== quelle) continue;
        const name = m[1] ? m[1].replace(/^async /, "").replace(/[^\w$.<>-]/g, "").slice(0, 60) : "";
        zeilen.push(`plugin.js:${m[3]}:${m[4]}${name ? ` in ${name}` : ""}`);
        if (zeilen.length >= 10) return;
      }
    };
    try {
      sammeln(e !== null && typeof e === "object" ? e.stack : undefined);
      if (!zeilen.length) sammeln(e !== null && typeof e === "object" ? e.aufruf : undefined);
    } catch {}
    return zeilen.length ? zeilen.join("\n") : undefined;
  };

  function starten(port, laden, quelle) {
    const erzeuger = new Map(); // art → Definition des Plugins (mit Funktionen; verlässt den Worker nie)
    const laufend = new Map(); // Ruf-Id des Wirts → AbortController
    const wartend = new Map(); // eigene Ruf-Id → { zu, ja, nein } (Kern-Anfragen)
    let anmeldenOffen = true;
    let naechste = 1;

    const param = (typ) => (start, o) => Object.freeze({ ...(o !== null && typeof o === "object" ? o : {}), typ, start });
    const fw = Object.freeze({
      api: 1,
      // Die Grundebene (Z = 0, Normale +Z) und eine Verschiebung als Matrix (spaltenweise, wie anordnung)
      bett: Object.freeze({ ursprung: Object.freeze([0, 0, 0]), normale: Object.freeze([0, 0, 1]), xRichtung: Object.freeze([1, 0, 0]) }),
      verschiebung: (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, Number(d[0]), Number(d[1]), Number(d[2]), 1],
      zahl: param("zahl"),
      mm: param("mm"),
      grad: param("grad"),
      anzahl: param("anzahl"),
      schalter: param("schalter"),
      text: param("text"),
      liste: param("liste"),
      wahl: (start, werte, o) => Object.freeze({ ...(o !== null && typeof o === "object" ? o : {}), typ: "wahl", start, werte }),
      // Eine Absage an den Nutzer (falsche Werte), kein Fehler im Plugin: ohne Stelle in plugin.js, nicht in die Konsole
      fehler(text, feld) {
        const e = new Error(String(text));
        if (feld !== undefined) e.feld = String(feld);
        e.fuerNutzer = true;
        return e;
      },
      erzeuger(d) {
        if (!anmeldenOffen) throw new Error("fw.erzeuger: Erzeuger meldet ein Plugin nur beim Start an");
        if (d === null || typeof d !== "object") throw new Error("fw.erzeuger: eine Definition { art, version, name, parameter, bauen } fehlt");
        if (typeof d.art !== "string" || !ART.test(d.art)) throw new Error("fw.erzeuger: art beginnt mit einem Kleinbuchstaben, nur Kleinbuchstaben, Ziffern und Bindestriche (nicht am Ende, nicht doppelt, keine Ziffer direkt danach), höchstens 48 Zeichen");
        if (!Number.isInteger(d.version) || d.version < 1) throw new Error(`fw.erzeuger ${d.art}: version muss eine ganze Zahl ab 1 sein`);
        if (typeof d.name !== "string" || !d.name) throw new Error(`fw.erzeuger ${d.art}: name fehlt`);
        if (d.parameter === null || typeof d.parameter !== "object") throw new Error(`fw.erzeuger ${d.art}: parameter fehlt`);
        if (typeof d.bauen !== "function") throw new Error(`fw.erzeuger ${d.art}: bauen(plan, kern, o) fehlt`);
        for (const f of ["plan", "kurz", "migrieren", "fragen", "normalisieren"]) if (d[f] !== undefined && typeof d[f] !== "function") throw new Error(`fw.erzeuger ${d.art}: ${f} muss eine Funktion sein`);
        if (erzeuger.has(d.art)) throw new Error(`fw.erzeuger: ${d.art} ist schon angemeldet`);
        erzeuger.set(d.art, d);
        return () => {
          if (anmeldenOffen && erzeuger.get(d.art) === d) erzeuger.delete(d.art);
        };
      },
    });

    // Was der Wirt von einem Erzeuger sieht: nur Daten. Funktionen bleiben hier, `hat` sagt, welche es gibt.
    const beschreibung = (d) =>
      JSON.parse(
        JSON.stringify({
          art: d.art,
          version: d.version,
          name: d.name,
          parameter: d.parameter,
          hinweis: d.hinweis,
          info: d.info,
          hilfe: d.hilfe,
          katalog: d.katalog,
          taste: d.taste,
          masse: d.masse,
          kopplung: d.kopplung,
          mehrteilVorschau: d.mehrteilVorschau,
          beispiele: d.beispiele,
          stufen: d.stufen === true,
          hat: { plan: typeof d.plan === "function", kurz: typeof d.kurz === "function", migrieren: typeof d.migrieren === "function", fragen: typeof d.fragen === "function", normalisieren: typeof d.normalisieren === "function" },
        }),
      );

    const abbruchFehler = () => Object.assign(new Error("abgebrochen"), { code: "abgebrochen" });

    // Kanten, die ganz in einer Ebene liegen (Anfang, Mitte und Ende im Abstand `hoehe` längs der Normale) – wie
    // werkzeuge/rundrechteck.ts kantenInEbene im Kern
    const kantenInEbene = (info, wahl) => {
      const e = wahl.ebene;
      const n = e && Array.isArray(e.normale) ? e.normale.map(Number) : null;
      const u = e && Array.isArray(e.ursprung) ? e.ursprung.map(Number) : null;
      const l = n ? Math.hypot(n[0], n[1], n[2]) : 0;
      if (!n || !u || !(l > 0)) throw new Error("kanten: { ebene: { ursprung, normale }, hoehe? } erwartet");
      const hoehe = wahl.hoehe === undefined ? 0 : Number(wahl.hoehe);
      const tol = wahl.toleranz === undefined ? 1e-6 : Number(wahl.toleranz);
      const ab = (p) => ((p[0] - u[0]) * n[0] + (p[1] - u[1]) * n[1] + (p[2] - u[2]) * n[2]) / l - hoehe;
      const tags = (info.kanten || []).filter((k) => Math.abs(ab(k.a)) <= tol && Math.abs(ab(k.b)) <= tol && Math.abs(ab(k.mitte)) <= tol).map((k) => k.tag);
      if (!tags.length) throw Object.assign(new Error("Keine Kanten in dieser Ebene"), { code: "ungueltige_eingabe" });
      return tags;
    };

    // Der Kern, wie ihn `bauen` sieht – gültig nur für diesen einen Ruf. Jede Methode ist eine Anfrage an den Wirt;
    // was ein Handle liefert, gibt nur das Handle zurück (die ganze Antwort gibt es über anfrage).
    function kernFuer(zu, signal) {
      const anfrage = (art, daten) =>
        new Promise((ja, nein) => {
          if (signal.aborted) return nein(abbruchFehler());
          const id = naechste++;
          // Wo im Plugin die Anfrage herkommt (für den Stapel, falls der Kern sie ablehnt)
          wartend.set(id, { zu, ja, nein, aufruf: quelle ? new Error().stack : undefined });
          try {
            port.postMessage({ art: "ruf", id, m: "kern", zu, p: { art, daten } });
          } catch (e) {
            wartend.delete(id);
            nein(e); // nicht übertragbare Daten (Funktion, Symbol …)
          }
        });
      const koerper = (art, daten) => anfrage(art, daten).then((r) => r.koerper);
      const primitiv = (art) => (d) => koerper("primitiv", { def: { ...d, art } });
      const verknuepfen = (art) => (ziel, werkzeuge) => koerper("boolean", { art, ziel, werkzeuge: Array.isArray(werkzeuge) ? werkzeuge : [werkzeuge] });
      // Kanten als Liste von Tags oder als Ebene: { ebene, hoehe } wählt alle Kanten darin (über info)
      const kanten = async (k, wahl) => (Array.isArray(wahl) ? wahl : kantenInEbene(await anfrage("info", { handle: k }), wahl !== null && typeof wahl === "object" ? wahl : {}));
      // Teil-Cache des Laufs: gleicher Schlüssel, gleicher Körper – ohne neuen Kernaufruf (auch über Vorschauen hinweg).
      // Fehlt der Eintrag, baut `bauen()` ihn hier und legt ihn ab; Körper aus dem Cache gehören dem Cache.
      const imBau = new Map(); // Schlüssel → Versprechen (gleichzeitige Rufe in diesem Bau warten aufeinander)
      const cacheTeil = (schluessel, bauen) => {
        if (typeof schluessel !== "string" || !schluessel) return Promise.reject(new Error("kern.cache.teil: der Schlüssel ist ein Text"));
        if (typeof bauen !== "function") return Promise.reject(new Error("kern.cache.teil: bauen() fehlt"));
        const da = imBau.get(schluessel);
        if (da) return da;
        const p = (async () => {
          const r = await anfrage("cacheTeil", { schluessel });
          if (!r.bauen) return r.handle;
          let h;
          try {
            h = await bauen();
          } catch (e) {
            await anfrage("cacheVerwerfen", { schluessel }).catch(() => {});
            throw e;
          }
          try {
            return (await anfrage("cacheAblegen", { schluessel, handle: h })).handle;
          } catch (e) {
            await anfrage("cacheVerwerfen", { schluessel }).catch(() => {}); // sonst wartete ein zweiter Versuch auf sich
            throw e;
          }
        })();
        imBau.set(schluessel, p);
        p.catch(() => imBau.delete(schluessel));
        return p;
      };
      return Object.freeze({
        anfrage,
        quader: primitiv("quader"),
        zylinder: primitiv("zylinder"),
        kugel: primitiv("kugel"),
        kegel: primitiv("kegel"),
        kurve: (def) => anfrage("kurve", { def }).then((r) => r.kurve),
        regionen: (ebene, kurven) => anfrage("regionen", { ebene, kurven }).then((r) => r.regionen),
        hochziehen: (profil, hoehe, o) => koerper("hochziehen", { ...o, profil, hoehe }),
        drehen: (profil, achse, o) => koerper("drehen", { ...o, profil, achse }),
        loft: (querschnitte, o) => koerper("loft", { ...o, querschnitte }),
        sweep: (profil, pfad, o) => koerper("sweep", { ...o, profil, pfad }),
        teilen: (k, ebene) => anfrage("teilen", { koerper: k, ebene }),
        entformen: (k, flaechen, richtung, ebene, winkel) => koerper("entformen", { koerper: k, flaechen, richtung, ebene, winkel }),
        projektion2d: (handles, richtung, oben, o) => anfrage("projektion2d", { ...o, handles, richtung, oben }),
        gewinde: (o) => koerper("gewinde", o),
        flaecheEntfernen: (k, flaechen) => koerper("flaecheEntfernen", { koerper: k, flaechen }),
        flaecheTeilen: (k, ebene, flaechen) => koerper("flaecheTeilen", { koerper: k, ebene, ...(flaechen ? { flaechen } : {}) }),
        verdicken: (k, dicke, o) => koerper("verdicken", { koerper: k, dicke, ...o }),
        aufwickeln: (o) => koerper("aufwickeln", o),
        blechFlansch: (o) => koerper("blechFlansch", o),
        blechAbwickeln: (o) => anfrage("blechAbwickeln", o),
        vereinen: verknuepfen("vereinen"),
        abziehen: verknuepfen("abziehen"),
        schneiden: verknuepfen("schneiden"),
        einbacken: (handle, matrix) => anfrage("einbacken", { handle, matrix }).then((r) => r.handle),
        fase: async (k, wahl, breite) => koerper("fase", { koerper: k, kanten: await kanten(k, wahl), breite }),
        rundung: async (k, wahl, radius) => koerper("rundung", { koerper: k, kanten: await kanten(k, wahl), radius }),
        schale: (k, offen, dicke, richtung) => koerper("schale", { koerper: k, offen, dicke, richtung: richtung === undefined ? "innen" : richtung }),
        info: (handle) => anfrage("info", { handle }),
        messen: (a, b) => anfrage("messen", { a, b }),
        netz: (handle, qualitaet) => anfrage("tessellieren", { handle, qualitaet: qualitaet === undefined ? "anzeige" : qualitaet }),
        freigeben: (handles) => anfrage("freigeben", { handles: Array.isArray(handles) ? handles : [handles] }).then(() => undefined),
        werkzeug: (w) => anfrage("werkzeug", { werkzeug: w }).then((r) => r.handle),
        cache: Object.freeze({
          teil: cacheTeil,
          werkzeug: (w) => anfrage("cacheWerkzeug", { werkzeug: w }).then((r) => r.handle),
        }),
      });
    }

    async function ausfuehren(n, signal) {
      const p = n.p !== null && typeof n.p === "object" ? n.p : {};
      const d = erzeuger.get(p.art);
      if (!d) throw new Error(`Erzeuger „${String(p.art)}“ gibt es in diesem Plugin nicht`);
      switch (n.m) {
        case "plan": {
          // fragen(p) gleich mit (der Rahmen fragt den Dialog erst, wenn der Plan zu diesen Werten steht) – nach dem
          // Plan, damit ein Fehler in fragen die Absage des Plans nicht verdeckt
          if (!d.plan) return { plan: p.p, fragen: d.fragen ? await d.fragen(p.p) : undefined };
          const r = await d.plan(p.p);
          if (r === null || typeof r !== "object" || !("plan" in r)) throw new Error(`${d.name}: plan(p) muss { plan } liefern`);
          return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.vorschau, fragen: d.fragen ? await d.fragen(p.p) : undefined };
        }
        case "fragen":
          // Nur der Dialog zu Werten, ohne Plan (Eigenschaften, Werte-Chips eines Objekts in der Szene)
          return d.fragen ? ((await d.fragen(p.p)) ?? null) : null;
        case "normalisieren":
          // Werte angleichen, bevor Formwerk plant (docs/plugins.md#normalisieren): die geänderten Werte (oder alle) – geprüft im Wirt
          return d.normalisieren ? ((await d.normalisieren(p.p)) ?? null) : null;
        case "kurz":
          return d.kurz ? String(await d.kurz(p.p)) : null;
        case "migrieren":
          return d.migrieren ? await d.migrieren(p.alt, p.von) : p.alt;
        case "bauen": {
          let zuletzt = 0;
          const o = Object.freeze({
            signal,
            stufe: p.stufe === "umriss" ? "umriss" : "voll",
            fortschritt(anteil, text) {
              if (signal.aborted) return;
              // gedrosselt: der Wirt zählt Meldungen und gibt ein Plugin auf, das ihn damit flutet
              const jetzt = Date.now();
              if (jetzt - zuletzt < 100) return;
              zuletzt = jetzt;
              port.postMessage({ art: "melde", zu: n.id, was: "fortschritt", anteil: Number(anteil), text: text === undefined ? undefined : String(text).slice(0, 200) });
            },
          });
          return await d.bauen(p.plan, kernFuer(n.id, signal), o);
        }
        default:
          throw new Error(`unbekannter Ruf „${String(n.m)}“`);
      }
    }

    async function ruf(n) {
      const ac = new AbortController();
      laufend.set(n.id, ac);
      let antwort;
      try {
        antwort = { art: "antwort", id: n.id, r: await ausfuehren(n, ac.signal) };
      } catch (e) {
        antwort = { art: "fehler", id: n.id, text: klartext(e) };
        const nutzer = e !== null && typeof e === "object" && e.fuerNutzer === true;
        if (e !== null && typeof e === "object") {
          if (typeof e.feld === "string") antwort.feld = e.feld;
          if (typeof e.code === "string") antwort.code = e.code;
        }
        if (nutzer) antwort.nutzer = true;
        const s = nutzer ? undefined : stapel(e, quelle);
        if (s) antwort.stapel = s;
      } finally {
        laufend.delete(n.id);
        // Kern-Anfragen dieses Rufs, die niemand mehr abholt
        for (const [id, w] of wartend) if (w.zu === n.id) (wartend.delete(id), w.nein(abbruchFehler()));
      }
      try {
        port.postMessage(antwort);
      } catch (e) {
        port.postMessage({ art: "fehler", id: n.id, text: `Das Ergebnis lässt sich nicht übertragen: ${klartext(e)}` });
      }
    }

    function empfangen(ev) {
      const n = ev.data;
      if (n === null || typeof n !== "object") return;
      if (n.art === "ruf") void ruf(n);
      else if (n.art === "abbruch") {
        laufend.get(n.id)?.abort();
        for (const [id, w] of wartend) if (w.zu === n.id) (wartend.delete(id), w.nein(abbruchFehler()));
      } else if (n.art === "antwort" || n.art === "fehler") {
        const w = wartend.get(n.id);
        if (!w) return;
        wartend.delete(n.id);
        if (n.art === "antwort") w.ja(n.r);
        else w.nein(Object.assign(new Error(String(n.text)), { code: n.code, details: n.details, aufruf: w.aufruf }));
      }
    }

    return (async () => {
      try {
        const modul = await laden();
        if (!modul || typeof modul.default !== "function") throw new Error("Das Plugin braucht einen Standard-Export: export default function (fw) { … }");
        await modul.default(fw);
        anmeldenOffen = false;
        const liste = [...erzeuger.values()].map(beschreibung);
        port.onmessage = empfangen;
        port.postMessage({ art: "bereit", erzeuger: liste });
      } catch (e) {
        anmeldenOffen = false;
        try {
          const s = stapel(e, quelle);
          port.postMessage({ art: "fehler", text: klartext(e), ...(s && { stapel: s }) });
        } catch {}
      }
    })();
  }

  if (probe) return starten(probe.port, probe.laden, probe.quelle);

  // Im Worker: die erste Nachricht der Zellen-Seite bringt den Plugin-Code und den Port zum Wirt
  self.onmessage = (e) => {
    const n = e.data;
    if (n === null || typeof n !== "object" || n.art !== "start" || typeof n.code !== "string" || !e.ports[0]) return;
    self.onmessage = null;
    Error.stackTraceLimit = 30; // genug Rahmen, um die des Plugins unter denen der Laufzeit zu finden
    const url = URL.createObjectURL(new Blob([n.code], { type: "text/javascript" }));
    // Die URL bleibt als Text zum Erkennen der Rahmen; freigegeben wird sie nach dem Laden
    void starten(e.ports[0], () => import(url).finally(() => URL.revokeObjectURL(url)), url);
  };
  self.postMessage({ art: "bereit" });
}
