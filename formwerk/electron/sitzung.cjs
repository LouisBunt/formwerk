// Sitzungsablage: der Autosave der laufenden Sitzung und die Wiederherstellungen, über die noch niemand entschieden hat.
//   <userData>/autosave/{projekt.3mf, info.json}              Autosave der laufenden Oberfläche (atomar geschrieben)
//   <userData>/autosave-vorher/<nr>/{projekt.3mf, info.json}  wartende Wiederherstellungen, höchste Nummer = jüngste
// Regel: Was eine frühere Sitzung hinterlassen hat, ersetzt oder löscht nur eine Entscheidung des Nutzers.
// - Meldet sich eine Oberfläche (lesen), wandert ein liegengebliebenes autosave/ nach autosave-vorher/<nr>/ – per
//   rename, also ganz oder gar nicht. Erst danach schreibt die neue Sitzung ihren eigenen Autosave nach autosave/.
//   Ein Autosave ersetzt so nie eine wartende Wiederherstellung, und ein zweiter Absturz vor der Entscheidung legt
//   höchstens eine weitere dazu. Das gilt auch für eine neu geladene Oberfläche im selben Hauptprozess: autosave/
//   gehört ihr erst nach dem Beiseitelegen; scheitert das, scheitern ihr Schreiben und Löschen mit dem Fehler, statt
//   den Autosave der vorigen zu ersetzen.
// - „Verwerfen“ löscht genau die eine wartende. „Wiederherstellen“ macht sie zum Autosave der laufenden Sitzung
//   (rename): stürzt die App gleich danach wieder ab, wird sie erneut angeboten. Hat die laufende Sitzung schon einen
//   eigenen Autosave, wird er dabei nicht gelöscht, sondern ebenso beiseitegelegt – er ist neuer als jede wartende und
//   wartet danach selbst (im Angebot mit beiseite: true). Eine zweite Entscheidung über dieselbe scheitert mit „nicht
//   mehr vorhanden“.
// - Nach jedem Verschieben eines Ordners werden beide Elternordner durchgeschrieben, bevor es weitergeht – erst dann
//   übersteht die neue Lage einen Stromausfall.
// - Nur „gibt es nicht“ (ENOENT) heißt fehlend. Jeder andere Fehler beim Nachsehen (EIO …) lässt den Zustand offen:
//   dann wird nichts gelöscht – Beiseitelegen, Schreiben und Löschen scheitern mit dem Fehler, das Aufräumen lässt
//   den Ordner stehen.
// - Marke: lesen und entscheiden liefern sie; neu wird sie, wenn sich eine Oberfläche meldet und wenn eine
//   Wiederherstellung zum Autosave wird. schreiben und loeschen nehmen sie mit – mit einer veralteten Marke (ein
//   Autosave, der vor dem Wiederherstellen begann, oder die Nachricht einer Oberfläche vor dem Neuladen) ändern sie
//   nichts und werfen. Ohne Marke (undefined) gilt keine Prüfung.
// - Fehlt info.json oder ist sie unlesbar, bleibt die Sicherung und wird ohne sie angeboten (info: null) – die
//   Oberfläche nennt dann, was die Datei selbst hergibt (Name, Zeit) und kennzeichnet sie als unvollständig. Ein
//   Autosave nimmt deshalb die alten Angaben weg, bevor er das neue Projekt einsetzt: bricht er danach ab, fehlen die
//   Angaben, statt dass die des vorigen Stands zum neuen Inhalt angeboten werden.
// - Nennen die Angaben einen Projektpfad, liefert das Angebot die Änderungszeit der Datei dort mit (dateiZeit) – so
//   sieht die Oberfläche, ob die Datei nach der Sicherung noch einmal gespeichert wurde.
// - Frist: eine Entscheidung, die erst nach ENTSCHEIDEN_FRIST_MS an die Reihe kommt (die Ablage war so lange mit
//   anderem belegt), ändert nichts und scheitert. Die Oberfläche wartet etwas länger auf die Antwort, höchstens 30 s
//   (src/app/projekt.ts fristen.entscheidung), und meldet danach, die Sicherung warte weiter – eine Entscheidung, die
//   erst dann ausgeführt würde, widerspräche dem, und ihre Antwort beachtet dort niemand mehr.
// Kein Electron-Import: main.cjs und die Tests (scripts/hauptprozess-test.mjs, atomar-test.mjs) rufen dieselben
// Funktionen.
"use strict";
const { tr } = require("./sprache.cjs");

const fs = require("node:fs/promises");
const path = require("node:path");
const atomar = require("./atomar.cjs");

const PROJEKT = "projekt.3mf";
const INFO = "info.json";
const INFO_MAX = 64 * 1024;
const KENNUNG = /^[1-9]\d{0,8}$/;
// Kürzer als die Frist der Oberfläche: was bis hierhin begonnen hat, kommt dort noch an (Verschieben, Durchschreiben,
// die nächste Sicherung lesen)
const ENTSCHEIDEN_FRIST_MS = 20_000;

// entscheidenFristMs: für Tests
function sitzungsAblage({ ordner, protokoll = () => {}, entscheidenFristMs = ENTSCHEIDEN_FRIST_MS }) {
  const laufend = path.join(ordner, "autosave");
  const vorher = path.join(ordner, "autosave-vorher");
  // Alles nacheinander: Schreiben, Übernehmen und Entscheiden greifen in dieselben Ordner
  let kette = Promise.resolve();
  const nacheinander = (f) => {
    const p = kette.then(f);
    kette = p.catch(() => {});
    return p;
  };
  // Gehört autosave/ der laufenden Oberfläche? Erst nach dem Übernehmen – vorher liegt dort vielleicht die Sicherung
  // einer früheren, und die ersetzt niemand
  let eigen = false;
  let marke = 0;
  const veraltet = (m) => {
    if (m !== undefined && m !== marke)
      throw Object.assign(new Error(tr("Abgewiesen: inzwischen gilt eine andere Sicherung als Autosave dieser Sitzung (veraltete Marke) – nichts geändert")), { code: "SITZUNG_VERALTET" });
  };
  const grund = (e) => atomar.fehlerGrund(e);

  // true: eine normale Datei · false: gibt es nicht (oder ist keine normale Datei) · wirft bei allem anderen
  async function istDatei(p) {
    try {
      return (await fs.lstat(p)).isFile();
    } catch (e) {
      if (e?.code === "ENOENT") return false;
      throw e;
    }
  }
  // Die Projektdatei zuerst: bricht das Löschen ab, bleibt kein Rest liegen, der wie eine Sicherung aussieht
  async function ordnerWeg(o) {
    await fs.rm(path.join(o, PROJEKT), { force: true });
    await fs.rm(o, { recursive: true, force: true });
  }
  async function unterordner() {
    try {
      return (await fs.readdir(vorher)).filter((n) => KENNUNG.test(n));
    } catch (e) {
      if (e?.code === "ENOENT") return [];
      throw e;
    }
  }
  // Nummern der wartenden Wiederherstellungen (mit Projektdatei), aufsteigend – unklare zählen mit (naechste()
  // versucht sie und lässt sie liegen, wenn sie nicht lesbar sind)
  async function wartende() {
    const aus = [];
    for (const n of await unterordner()) if (await istDatei(path.join(vorher, n, PROJEKT)).catch(() => true)) aus.push(Number(n));
    return aus.sort((a, b) => a - b);
  }
  // Nummernordner ohne Projektdatei sind Reste eines abgebrochenen Löschens; ein leerer autosave-vorher/ fällt weg.
  // Pflege: wirft nie, und was sich nicht sicher als Rest erkennen lässt, bleibt stehen
  async function aufraeumen() {
    let namen;
    try {
      namen = await unterordner();
    } catch (e) {
      return void protokoll("[sitzung]", "Aufräumen übersprungen:", grund(e));
    }
    for (const n of namen) {
      const rest = await istDatei(path.join(vorher, n, PROJEKT)).then((da) => !da, () => false);
      if (rest) await fs.rm(path.join(vorher, n), { recursive: true, force: true }).catch(() => {});
    }
    await fs.rmdir(vorher).catch(() => {}); // nur, wenn leer
  }
  // Beide Elternordner eines Verschiebens durchschreiben (der eine verlor einen Namen, der andere bekam ihn)
  async function verschobenDurchschreiben(von, nach) {
    await atomar.ordnerDurchschreiben(path.dirname(nach));
    if (path.dirname(von) !== path.dirname(nach)) await atomar.ordnerDurchschreiben(path.dirname(von));
  }

  // autosave/ als jüngste wartende Wiederherstellung beiseitelegen (Nummer nach der höchsten, auch über Lücken) → Nummer
  async function beiseitelegen() {
    await atomar.ordnerAnlegen(vorher);
    const nr = Math.max(0, ...(await unterordner()).map(Number)) + 1;
    const ziel = path.join(vorher, String(nr));
    await fs.rename(laufend, ziel);
    await verschobenDurchschreiben(laufend, ziel);
    return nr;
  }
  async function uebernehmen() {
    if (await istDatei(path.join(laufend, PROJEKT))) {
      const nr = await beiseitelegen();
      protokoll("[sitzung]", `Autosave der vorigen Sitzung wartet als Wiederherstellung ${nr}`);
    } else {
      await fs.rm(laufend, { recursive: true, force: true }); // höchstens Reste: Angaben ohne Projekt, Temp-Dateien
    }
    eigen = true;
  }

  // Änderungszeit der Projektdatei, die die Angaben einer Sicherung nennen – undefined, wenn sie keine nennen oder es die
  // Datei nicht (lesbar) gibt
  async function dateiZeitVon(info) {
    try {
      const pfad = JSON.parse(info)?.pfad;
      if (typeof pfad !== "string" || !path.isAbsolute(pfad)) return undefined;
      const st = await fs.stat(pfad);
      return st.isFile() ? st.mtime.toISOString() : undefined;
    } catch {
      return undefined;
    }
  }
  // Die jüngste lesbare wartende Wiederherstellung oder null
  async function naechste() {
    const liste = await wartende();
    for (let i = liste.length - 1; i >= 0; i--) {
      const o = path.join(vorher, String(liste[i]));
      try {
        const datei = path.join(o, PROJEKT);
        const [daten, st] = await Promise.all([fs.readFile(datei), fs.stat(datei)]);
        let info = null;
        try {
          const text = await fs.readFile(path.join(o, INFO), "utf8");
          if (text.length <= INFO_MAX) info = text;
        } catch {
          /* fehlt oder unlesbar: die Sicherung bleibt und wird als unvollständig angeboten */
        }
        const dateiZeit = info === null ? undefined : await dateiZeitVon(info);
        return { daten: new Uint8Array(daten), info, kennung: String(liste[i]), zeit: st.mtime.toISOString(), datei: PROJEKT, weitere: liste.length - 1, ...(dateiZeit && { dateiZeit }) };
      } catch (e) {
        protokoll("[sitzung]", `Wiederherstellung ${liste[i]} ist nicht lesbar und bleibt liegen:`, String(e?.message ?? e));
      }
    }
    return null;
  }
  const angebotLesen = () =>
    naechste().catch((e) => {
      protokoll("[sitzung]", "Wartende Wiederherstellungen nicht lesbar:", grund(e));
      return null;
    });

  return {
    // Eine Oberfläche meldet sich (Start, Neuladen): neue Marke, Liegengebliebenes beiseite, dann die jüngste wartende
    // → { marke, angebot | null }. Wirft nie: scheitert das Beiseitelegen, bleibt autosave/, wo es ist (und gehört
    // der neuen Oberfläche nicht) – ihr erstes Schreiben oder Löschen versucht es erneut.
    lesen: () =>
      nacheinander(async () => {
        eigen = false;
        const m = ++marke;
        try {
          await uebernehmen();
        } catch (e) {
          protokoll("[sitzung]", "Autosave der vorigen Sitzung lässt sich nicht beiseitelegen und bleibt liegen:", grund(e));
        }
        await aufraeumen();
        return { marke: m, angebot: await angebotLesen() };
      }),
    // Autosave der laufenden Sitzung: das Projekt, dann die Angaben – beides atomar; direkt vor dem Einsetzen des neuen
    // Projekts gehen die alten Angaben (durchgeschrieben). Bricht es danach ab, fehlen die Angaben, und die Sicherung gilt
    // als unvollständig – nie stehen die Angaben des vorigen Stands beim neuen Inhalt
    schreiben: (daten, info, m) =>
      nacheinander(async () => {
        veraltet(m);
        if (!eigen) await uebernehmen();
        await atomar.ordnerAnlegen(laufend);
        // Die alten Angaben gehen erst, wenn das neue Projekt vollständig bereitliegt: scheitert das Schreiben vorher
        // (voller Datenträger), bleibt der vorige Autosave ganz
        const angabenWeg = async () => {
          if (!(await istDatei(path.join(laufend, INFO)))) return;
          await fs.rm(path.join(laufend, INFO), { force: true });
          await atomar.ordnerDurchschreiben(laufend);
        };
        await atomar.atomarSchreiben(path.join(laufend, PROJEKT), daten, { vorEinsetzen: angabenWeg });
        await atomar.atomarSchreiben(path.join(laufend, INFO), String(info).slice(0, INFO_MAX));
      }),
    // Der Autosave der laufenden Sitzung ist überholt (alles gespeichert, bewusst beendet) – Wartende bleiben
    loeschen: (m) =>
      nacheinander(async () => {
        veraltet(m);
        if (!eigen) await uebernehmen();
        await ordnerWeg(laufend);
      }),
    // Über die wartende Wiederherstellung `kennung` ist entschieden → { marke, angebot | null, warnung? } mit der
    // nächsten wartenden. Wirft, solange nichts geschehen ist (die Sicherung wartet weiter). Hat das Verschieben
    // geklappt, aber der Datenträger es nicht bestätigt, nennt `warnung` das – die Marke ist dann schon neu.
    // Wartet `kennung` nicht (mehr) – eine andere Entscheidung war schneller, oder es gab sie nie –, wirft es mit
    // „nicht mehr vorhanden“ (code SITZUNG_WEG) und ändert nichts: kein stiller Erfolg, sonst hielte die Oberfläche
    // einen Stand für gesichert, den es nur noch in ihr gibt. Ist die Frist um, bevor sich etwas ändert (code
    // SITZUNG_ZU_SPAET), ebenso.
    entscheiden: (kennung, wahl) => {
      const bis = performance.now() + entscheidenFristMs; // ohne Uhrzeit: die darf springen
      const rechtzeitig = () => {
        if (performance.now() <= bis) return;
        const frist = entscheidenFristMs >= 1000 ? `${Math.round(entscheidenFristMs / 1000)} s` : `${entscheidenFristMs} ms`;
        throw Object.assign(new Error(tr`zu lange gewartet (über ${frist}) – nichts geändert`), { code: "SITZUNG_ZU_SPAET" });
      };
      return nacheinander(async () => {
        if (typeof kennung !== "string" || !KENNUNG.test(kennung)) throw new Error(tr("Unbekannte Wiederherstellung"));
        if (wahl !== "wiederherstellen" && wahl !== "verwerfen") throw new Error(tr("Wahl muss „wiederherstellen“ oder „verwerfen“ sein"));
        const o = path.join(vorher, kennung);
        if (!(await istDatei(path.join(o, PROJEKT)))) throw Object.assign(new Error(`Die Sicherung ${kennung} ist nicht mehr vorhanden – über sie ist schon entschieden`), { code: "SITZUNG_WEG" }); // sprache: fest (Oberfläche erkennt die Meldung)
        rechtzeitig();
        let warnung = null;
        let beiseite = null;
        if (wahl === "verwerfen") await ordnerWeg(o);
        else {
          if (!eigen) await uebernehmen(); // legt nur die Sicherung einer früheren Oberfläche beiseite – geht nichts verloren
          rechtzeitig();
          // Der eigene Autosave dieser Sitzung ist neuer als jede wartende: beiseitelegen statt löschen
          if (await istDatei(path.join(laufend, PROJEKT))) {
            beiseite = await beiseitelegen();
            protokoll("[sitzung]", `Autosave dieser Sitzung wartet als Wiederherstellung ${beiseite}`);
          }
          await ordnerWeg(laufend); // höchstens Reste: Angaben ohne Projekt, Temp-Dateien
          await fs.rename(o, laufend);
          marke++; // ein Autosave, der vorher begann, gehört nicht mehr hierher
          try {
            await verschobenDurchschreiben(o, laufend);
          } catch (e) {
            protokoll("[sitzung]", `Wiederherstellung ${kennung}: verschoben, aber nicht durchgeschrieben:`, grund(e));
            warnung = tr`Die Sicherung ist jetzt der Autosave dieser Sitzung, aber der Datenträger hat das nicht bestätigt: ${grund(e)}. Bitte bald speichern.`;
          }
        }
        protokoll("[sitzung]", `Wiederherstellung ${kennung}: ${wahl}`);
        await aufraeumen();
        const angebot = await angebotLesen();
        if (angebot && beiseite !== null && angebot.kennung === String(beiseite)) angebot.beiseite = true;
        return { marke, angebot, ...(warnung && { warnung }) };
      });
    },
  };
}

module.exports = { sitzungsAblage };
