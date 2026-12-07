// Netz-Worker, Anfragen „schaleVorbereiten“, „schaleZuschnitt“ (Zerleger, offene Fläche) und „vorlage“ (Druckfertig,
// Vorwahl der Richtung): beide Rechnungen liefen im Hauptthread der Oberfläche und ließen sie bei großen Spielmodellen
// stocken. Geprüft über den Dienst selbst, auf beiden Wegen:
//   direkt  – so laufen alle Node-Tests (netzDienst() ohne window/Worker): gleiche Logik im selben Thread; die Rechnung
//             in Schritten gibt die Ereignisschleife frei, ein Abbruch greift zwischen den Schritten
//   Worker  – derselbe Ablauf wie netz/worker.ts (logik.ts nachrichtBearbeiten) in einem Node-Thread hinter dem echten
//             WorkerDienst: Ergebnis übertragen (nicht kopiert), Eingang bleibt heil, Abbruch beendet den Thread sofort
// Abnahme: Ergebnis gleich der direkten Rechnung, Fortschritt kommt (steigend, endet bei 1), Abbruch mitten in der
// Rechnung wirft „abgebrochen“ und hinterlässt nichts (keine offene Anfrage, Eingang unverändert, nächste Anfrage geht).
//   node scripts/netz-worker-schale-test.ts
import assert from "node:assert/strict";
import { isMainThread, parentPort, Worker as Faden } from "node:worker_threads";

// ── Als Worker-Thread gestartet: derselbe Ablauf wie netz/worker.ts, nur ohne Vite (?url) ──
if (!isMainThread) {
  const [{ nachrichtBearbeiten }, { manifoldLaden }] = await Promise.all([import("../src/netz/logik.ts"), import("../src/netz/manifold.ts")]);
  parentPort!.on("message", (n) => void nachrichtBearbeiten(n, () => manifoldLaden(), (antwort, transfer) => parentPort!.postMessage(antwort, transfer ?? []), 0));
} else await hauptteil();

async function hauptteil() {
  const { netzDienst, netzZaehler, workerDienst } = await import("../src/netz/dienst.ts");
  const { NetzFehler } = await import("../src/netz/typen.ts");
  const { vorlageMessen } = await import("../src/netz/druckfertig.ts");
  const { aufbereiten } = await import("../src/netz/netz.ts");
  const { schalePlanen, schaleVorbereiten, schaleZerlegen } = await import("../src/zerleger/schale.ts");
  type NetzDaten = import("../src/netz/typen.ts").NetzDaten;
  type NetzWorker = import("../src/netz/dienst.ts").NetzWorker;

  let n = 0;
  const test = async (name: string, f: () => Promise<void> | void) => {
    const t0 = performance.now();
    try {
      await f();
    } catch (e) {
      console.error(`✗ ${name}`);
      throw e;
    }
    n++;
    console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
  };

  // ── Netze von Hand ──
  // Offene Halbkugel-Schale (z ≥ 0, Rand in z = 0), Radius R, Windung nach außen (wie zerleger-schale-test)
  function halbkugel(R: number, nu = 96, nv = 24): NetzDaten {
    const p: number[] = [0, 0, R];
    for (let j = 1; j <= nv; j++) {
      const th = ((Math.PI / 2) * j) / nv;
      for (let i = 0; i < nu; i++) {
        const ph = (2 * Math.PI * i) / nu;
        p.push(R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th));
      }
    }
    const ix: number[] = [];
    const ring = (j: number, i: number) => 1 + (j - 1) * nu + (i % nu);
    for (let i = 0; i < nu; i++) ix.push(0, ring(1, i), ring(1, i + 1));
    for (let j = 1; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
        ix.push(a, d, c, a, c, b);
      }
    return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
  }
  // Geschlossene dünne Platte a × a × d mit fein unterteilten Flächen (wie netz-druckfertig-vorwahl-test)
  function feinePlatte(k: number, a: number, d: number): NetzDaten {
    const t: number[] = [];
    const flaeche = (o: number[], u: number[], v: number[], nu: number, nv: number) => {
      const P = (i: number, j: number) => [0, 1, 2].map((c) => o[c] + (u[c] * i) / nu + (v[c] * j) / nv);
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) t.push(...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1), ...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1));
    };
    flaeche([0, 0, 0], [0, a, 0], [a, 0, 0], k, k);
    flaeche([0, 0, d], [a, 0, 0], [0, a, 0], k, k);
    flaeche([0, 0, 0], [a, 0, 0], [0, 0, d], k, 1);
    flaeche([0, a, 0], [0, 0, d], [a, 0, 0], 1, k);
    flaeche([0, 0, 0], [0, 0, d], [0, a, 0], 1, k);
    flaeche([a, 0, 0], [0, a, 0], [0, 0, d], k, 1);
    return aufbereiten(new Float32Array(t)).netz;
  }
  const kopie = (m: NetzDaten): NetzDaten => ({ positionen: m.positionen.slice(), indizes: m.indizes.slice() });
  const gleichesNetz = (a: NetzDaten, b: NetzDaten, was: string) => {
    assert.deepEqual(a.positionen, b.positionen, `${was}: Punkte`);
    assert.deepEqual(a.indizes, b.indizes, `${was}: Dreiecke`);
  };
  const istAbbruch = (e: unknown) => e instanceof NetzFehler && e.art === "abgebrochen";
  type Lauf = { anteil: number; text: string }[];
  const steigend = (l: Lauf, was: string) => {
    assert.ok(l.length >= 2, `${was}: ${l.length} Fortschrittsmeldungen`);
    for (let i = 1; i < l.length; i++) assert.ok(l[i].anteil >= l[i - 1].anteil - 1e-12, `${was}: Fortschritt fällt (${l[i - 1].anteil} → ${l[i].anteil})`);
    assert.equal(l[l.length - 1].anteil, 1, `${was}: endet bei 1`);
    assert.ok(l.every((x) => x.text.length > 0 && x.anteil >= 0 && x.anteil <= 1), `${was}: Anteil 0…1 mit Text`);
  };

  // Bezug: die direkte Rechnung (wie bisher im Hauptthread)
  const schale = halbkugel(200);
  const v0 = schaleVorbereiten(schale, "Schale");
  const plan = schalePlanen(v0, { bett: [220, 220, 220] });
  const erg0 = schaleZerlegen(v0, plan);
  const gross = halbkugel(200, 600, 200); // 239 400 Dreiecke
  const gv = schaleVorbereiten(gross, "Groß");
  const gp = schalePlanen(gv, { bett: [80, 80, 80] }); // 147 Zellen
  const platte = feinePlatte(60, 40, 0.3);

  // Ergebnisse beider Wege mit dem Bezug vergleichen
  async function gleichWieDirekt(d: ReturnType<typeof netzDienst>, weg: string) {
    const eingang = kopie(schale);
    const lv: Lauf = [];
    const v = await d.anfrage("schaleVorbereiten", { netz: eingang, name: "Schale" }, { fortschritt: (anteil, text) => lv.push({ anteil, text }) });
    gleichesNetz(v.netz, v0.netz, `${weg}, Vorbereitung`);
    assert.deepEqual({ ...v, netz: null }, { ...v0, netz: null }, `${weg}: Hülle, Fläche, offene Kanten, Löcher`);
    steigend(lv, `${weg}, Vorbereitung`);
    gleichesNetz(eingang, schale, `${weg}: Eingang unverändert`);

    const lz: Lauf = [];
    const vorbereitung = { ...v0, netz: kopie(v0.netz) };
    const e = await d.anfrage("schaleZuschnitt", { vorbereitung, plan }, { fortschritt: (anteil, text) => lz.push({ anteil, text }) });
    assert.equal(e.teile.length, erg0.teile.length, `${weg}: Zahl der Stücke`);
    e.teile.forEach((t, i) => {
      gleichesNetz(t.netz, erg0.teile[i].netz, `${weg}, Stück ${t.nr}`);
      assert.deepEqual({ ...t, netz: null }, { ...erg0.teile[i], netz: null }, `${weg}, Stück ${t.nr}: Fläche, Hülle, Drucklage`);
    });
    assert.deepEqual(e.flaeche, erg0.flaeche, `${weg}: Bilanz`);
    assert.deepEqual(e.fugen, erg0.fugen, `${weg}: Fugen`);
    assert.deepEqual([e.fehler, e.warnungen], [erg0.fehler, erg0.warnungen]);
    steigend(lz, `${weg}, Zuschnitt`);
    gleichesNetz(vorbereitung.netz, v0.netz, `${weg}: Eingang des Zuschnitts unverändert`);

    const lm: Lauf = [];
    const m = await d.anfrage("vorlage", { netz: platte, mindest: 0.9 }, { fortschritt: (anteil, text) => lm.push({ anteil, text }) });
    const bezug = vorlageMessen({ positions: platte.positionen, indices: platte.indizes }, 0.9);
    assert.ok(bezug !== null && bezug > 0.9, `Bezug ${bezug}`);
    assert.deepEqual(m, { anteil: bezug, dreiecke: platte.indizes.length / 3 }, `${weg}: Vorlage`);
    steigend(lm, `${weg}, Vorlage`);
    // Maßstab 4: Netz im Worker ins Weltmaß – wie netzImWeltmass (skalieren, neu verschweißen)
    const p2 = new Float32Array(platte.positionen.length).map((_, i) => platte.positionen[i] * 4);
    const w2 = aufbereiten(p2, platte.indizes).netz;
    const m2 = await d.anfrage("vorlage", { netz: platte, mindest: 0.9, massstab: 4 });
    assert.equal(m2.anteil, vorlageMessen({ positions: w2.positionen, indices: w2.indizes }, 0.9), `${weg}: Vorlage im Weltmaß`);
    assert.ok(m2.anteil !== null && m2.anteil < 0.5, `${weg}: viermal so dick (1,2 mm) ist kaum noch etwas dünner als 0,9 mm: ${m2.anteil}`);
  }

  // ══ direkt (so laufen die Node-Tests) ══
  const direkt = netzDienst();
  await test("1. Direkt (Node, ohne Worker): Vorbereitung, Zuschnitt und Vorlage wie die direkte Rechnung, Fortschritt kommt", () => gleichWieDirekt(direkt, "direkt"));

  await test("2. Direkt: Abbruch mitten im Zuschnitt wirft „abgebrochen“ und hinterlässt nichts; die Ereignisschleife bleibt frei", async () => {
    const ac = new AbortController();
    const vorbereitung = { ...gv, netz: kopie(gv.netz) };
    let letzter = 0, takte = 0;
    const uhr = setInterval(() => void takte++, 0);
    const t0 = performance.now();
    let abbruchBei = 0, geplant = false;
    try {
      await assert.rejects(
        direkt.anfrage("schaleZuschnitt", { vorbereitung, plan: gp }, {
          signal: ac.signal,
          fortschritt: (anteil) => {
            letzter = anteil;
            // „Esc“ von außen (ein Zeitgeber), nicht aus der Rechnung heraus
            if (anteil > 0.3 && !geplant) (geplant = true), setTimeout(() => ((abbruchBei = performance.now()), ac.abort()), 0);
          },
        }),
        istAbbruch,
      );
    } finally {
      clearInterval(uhr);
    }
    const nachAbbruch = performance.now() - abbruchBei;
    assert.ok(letzter > 0.3 && letzter < 0.9, `abgebrochen bei ${letzter}`);
    assert.ok(takte > 3, `die Ereignisschleife lief zwischen den Schritten (${takte} Takte)`);
    assert.ok(nachAbbruch < 200, `Abbruch griff nach ${nachAbbruch.toFixed(0)} ms`);
    gleichesNetz(vorbereitung.netz, gv.netz, "Eingang unverändert");
    // gleich danach: dieselbe Anfrage läuft durch
    const e = await direkt.anfrage("schaleZuschnitt", { vorbereitung, plan: gp });
    assert.equal(e.teile.length, schaleZerlegen(gv, gp).teile.length);
    console.log(`   abgebrochen bei ${(100 * letzter).toFixed(0)} %, ${nachAbbruch.toFixed(0)} ms nach dem Abbruch, gesamt ${(performance.now() - t0).toFixed(0)} ms`);
  });

  await test("3. Direkt: schon abgebrochen → sofort „abgebrochen“, auch Vorbereitung und Vorlage; Abbruch vor dem Messen greift", async () => {
    const ac = new AbortController();
    ac.abort();
    for (const r of [
      direkt.anfrage("schaleVorbereiten", { netz: schale, name: "Schale" }, { signal: ac.signal }),
      direkt.anfrage("schaleZuschnitt", { vorbereitung: v0, plan }, { signal: ac.signal }),
      direkt.anfrage("vorlage", { netz: platte, mindest: 0.9 }, { signal: ac.signal }),
    ])
      await assert.rejects(r, istAbbruch);
    // Abbruch nach dem ersten Fortschritt der Vorlage (großes Stück, Messung über eine Sekunde): vor dem Messen ist eine
    // Pause, dort greift er – nicht erst nach der Messung
    const breit = feinePlatte(230, 40, 0.3);
    const ac2 = new AbortController();
    let gemeldet = 0;
    const t0 = performance.now();
    await assert.rejects(direkt.anfrage("vorlage", { netz: breit, mindest: 0.9 }, { signal: ac2.signal, fortschritt: () => (gemeldet++, queueMicrotask(() => ac2.abort())) }), istAbbruch);
    const dauer = performance.now() - t0;
    assert.equal(gemeldet, 1, "nur der Start wurde gemeldet");
    assert.ok(dauer < 200, `Abbruch griff erst nach ${dauer.toFixed(0)} ms – gemessen wurde trotzdem`);
  });

  // ══ Worker: derselbe Ablauf in einem Node-Thread hinter dem echten WorkerDienst ══
  let threads = 0, beendet = 0;
  const erzeugen = (): NetzWorker => {
    threads++;
    const f = new Faden(new URL(import.meta.url));
    const w: NetzWorker = {
      onmessage: null, onerror: null, onmessageerror: null,
      postMessage: (nachricht: unknown, transfer?: unknown) => f.postMessage(nachricht, (Array.isArray(transfer) ? transfer : []) as ArrayBuffer[]),
      terminate: () => void (beendet++, f.terminate()),
    } as NetzWorker;
    f.on("message", (data) => w.onmessage?.call(null as never, { data } as MessageEvent));
    f.on("error", (e) => w.onerror?.call(null as never, { message: e.message } as ErrorEvent));
    return w;
  };
  const faden = workerDienst(erzeugen);

  await test("4. Worker (Thread): Vorbereitung, Zuschnitt und Vorlage wie die direkte Rechnung, Fortschritt kommt, Eingang bleibt heil", () => gleichWieDirekt(faden, "Worker"));

  await test("5. Worker: Ergebnis-Arrays werden übertragen, nicht kopiert – der Eingang wird kopiert (Szenen-Netze bleiben nutzbar)", async () => {
    const eingang = kopie(schale);
    const v = await faden.anfrage("schaleVorbereiten", { netz: eingang, name: "Schale" });
    assert.equal(eingang.positionen.length, schale.positionen.length, "Eingang nicht übertragen (nicht „detached“)");
    // logik.ts nennt die Puffer zur Übertragung: je Stück Punkte und Dreiecke, bei der Vorbereitung das Netz
    const { ausfuehren } = await import("../src/netz/logik.ts");
    const { manifoldLaden } = await import("../src/netz/manifold.ts");
    const z = await ausfuehren("schaleZuschnitt", { vorbereitung: v, plan }, () => manifoldLaden());
    assert.deepEqual(z.transfer, z.ergebnis.teile.flatMap((t) => [t.netz.positionen.buffer, t.netz.indizes.buffer]));
    const vb = await ausfuehren("schaleVorbereiten", { netz: kopie(schale), name: "Schale" }, () => manifoldLaden());
    assert.deepEqual(vb.transfer, [vb.ergebnis.netz.positionen.buffer, vb.ergebnis.netz.indizes.buffer]);
    // Übertragen leert die Puffer auf der Senderseite (so wie im Worker) – kein doppelter oder fremder Puffer dabei
    const { port1, port2 } = new MessageChannel();
    port1.postMessage(z.ergebnis, z.transfer);
    assert.ok(z.ergebnis.teile.every((t) => t.netz.positionen.length === 0 && t.netz.indizes.length === 0), "übertragen, nicht kopiert");
    port1.close();
    port2.close();
    // über den Thread: die Antwort kommt vollständig an
    const e = await faden.anfrage("schaleZuschnitt", { vorbereitung: v, plan });
    assert.equal(e.teile.length, erg0.teile.length);
    assert.ok(e.teile.every((t, i) => t.netz.positionen.length === erg0.teile[i].netz.positionen.length));
    assert.equal(v.netz.positionen.length, v0.netz.positionen.length, "Eingang des Zuschnitts bleibt nutzbar (nächster Plan)");
  });

  await test("6. Worker: Abbruch mitten im Zuschnitt greift sofort (Thread beendet), hinterlässt nichts; eine zweite offene Anfrage läuft auf dem frischen Thread zu Ende", async () => {
    const ac = new AbortController();
    const vorher = { threads, beendet, neustarts: netzZaehler.neustarts };
    let abbruchBei = 0, letzter = 0;
    const lauf = faden.anfrage("schaleZuschnitt", { vorbereitung: gv, plan: gp }, {
      signal: ac.signal,
      fortschritt: (anteil) => {
        letzter = anteil;
        if (anteil > 0.2 && !abbruchBei) (abbruchBei = performance.now()), ac.abort();
      },
    });
    const daneben = faden.anfrage("vorlage", { netz: platte, mindest: 0.9 }); // offen, während abgebrochen wird
    await assert.rejects(lauf, istAbbruch);
    const nachAbbruch = performance.now() - abbruchBei;
    assert.ok(letzter < 0.9, `abgebrochen bei ${letzter}`);
    assert.ok(nachAbbruch < 50, `Abbruch griff nach ${nachAbbruch.toFixed(1)} ms`);
    assert.equal(beendet, vorher.beendet + 1, "Thread beendet");
    assert.equal(netzZaehler.neustarts, vorher.neustarts + 1);
    const m = await daneben;
    assert.equal(m.anteil, vorlageMessen({ positions: platte.positionen, indices: platte.indizes }, 0.9), "die andere Anfrage lief auf dem frischen Thread zu Ende");
    assert.equal(threads, vorher.threads + 1, "genau ein frischer Thread");
    assert.equal(netzZaehler.offen, 0, "keine offene Anfrage");
    gleichesNetz(gv.netz, schaleVorbereiten(gross, "Groß").netz, "Eingang unverändert");
    const e = await faden.anfrage("schaleZuschnitt", { vorbereitung: v0, plan });
    assert.equal(e.teile.length, erg0.teile.length, "danach geht es normal weiter");
    console.log(`   abgebrochen bei ${(100 * letzter).toFixed(0)} %, ${nachAbbruch.toFixed(1)} ms nach dem Abbruch`);
  });

  await test("7. Worker: Abbruch mitten in der Vorlagen-Messung eines großen Stücks (sonst Sekunden) greift sofort", async () => {
    const riesig = feinePlatte(350, 40, 0.3); // ≈ 490 000 Dreiecke
    // Dauer ohne Abbruch (im Thread, Oberfläche frei)
    let t0 = performance.now();
    const ganz = await faden.anfrage("vorlage", { netz: riesig, mindest: 0.9 });
    const dauer = performance.now() - t0;
    assert.ok(ganz.anteil !== null && ganz.anteil > 0.9, `${ganz.anteil}`);
    console.log(`   Vorlage ${ganz.dreiecke.toLocaleString("de-DE")} Dreiecke: ${(dauer / 1000).toFixed(2)} s im Worker`);
    const ac = new AbortController();
    let abbruchBei = 0, geplant = false;
    t0 = performance.now();
    // 50 ms nach dem Start der Messung „Esc“
    const lauf = faden.anfrage("vorlage", { netz: riesig, mindest: 0.9 }, {
      signal: ac.signal,
      fortschritt: () => {
        if (!geplant) (geplant = true), setTimeout(() => ((abbruchBei = performance.now()), ac.abort()), 50);
      },
    });
    await assert.rejects(lauf, istAbbruch);
    const nachAbbruch = performance.now() - abbruchBei;
    assert.ok(nachAbbruch < 50, `Abbruch griff nach ${nachAbbruch.toFixed(1)} ms`);
    assert.ok(performance.now() - t0 < dauer / 2, "nicht erst nach der Messung");
    assert.equal(netzZaehler.offen, 0);
  });

  console.log(`\n${n} Prüfungen „Netz-Worker: offene Fläche und Vorlage“ bestanden.`);
  process.exit(0);
}
