// Einziger Besitzer des Addons. OCCT läuft asynchron; der Nachrichtenthread nimmt Abbrüche weiter an.
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const addon = require(process.argv[2]);
const kern = new addon.Kernel();
const ordner = process.argv[3];
fs.mkdirSync(ordner, { recursive: true });
const datei = name => path.join(ordner, name);
// Repros überleben das normale Leeren der Sitzung; ihre Eingaben sind vollständig eingebettet.
const reproOrdner = path.join(path.dirname(ordner), 'kern-repros');
function atomar(name, daten) {
  fs.writeFileSync(datei(`${name}.tmp`), daten, { flush: true });
  fs.renameSync(datei(`${name}.tmp`), datei(name));
}
let journal = { next: 1, tagNext: 1, shapes: {} };
if (fs.existsSync(datei('journal.json'))) journal = JSON.parse(fs.readFileSync(datei('journal.json'), 'utf8'));
const schreibenJournal = () => {
  journal.tagNext = kern.tagZaehler();
  atomar('journal.json', JSON.stringify(journal));
};
const handles = new Map();
const fehler = (code, text) => Object.assign(new Error(text), { code });
const intern = h => {
  if (!handles.has(h)) throw fehler('nicht_gefunden', `Handle ${h} ist unbekannt oder freigegeben.`);
  return handles.get(h);
};
// Marker ist zugleich Repro-Paket. Nie eine beim Absturz laufende Operation erneut ausführen.
if (fs.existsSync(datei('operation.json'))) {
  fs.mkdirSync(reproOrdner, { recursive: true });
  fs.renameSync(datei('operation.json'), path.join(reproOrdner, `absturz-${Date.now()}.json`));
}
for (const [extern, hash] of Object.entries(journal.shapes)) {
  const tags = JSON.parse(fs.readFileSync(datei(`${hash}.tags.json`), 'utf8'));
  const daten = new Uint8Array(fs.readFileSync(datei(`${hash}.brep`)));
  const pruefsumme = createHash('sha256').update(daten).update(JSON.stringify(tags)).digest('hex');
  if (pruefsumme !== hash) throw new Error(`Beschädigter Sitzungs-Shape ${extern}`);
  const { handle } = kern.anfrage('lesen', { daten, format: 'brep-bin', ...tags });
  handles.set(Number(extern), handle);
  journal.next = Math.max(journal.next, Number(extern) + 1);
}

kern.tagZaehler(journal.tagNext || 1);

function eingabe(art, d) {
  switch (art) {
    case 'regionen': return { ...d, kurven: d.kurven.map(intern) };
    case 'hochziehen': return { ...d, profil: intern(d.profil), ...(d.boolean ? { boolean: { ...d.boolean, ziel: intern(d.boolean.ziel) } } : {}) };
    case 'drehen': return { ...d, profil: intern(d.profil) };
    case 'boolean': return { ...d, ziel: intern(d.ziel), werkzeuge: d.werkzeuge.map(intern) };
    case 'rundung': case 'fase': case 'flaechenVersetzen': case 'schale': return { ...d, koerper: intern(d.koerper) };
    case 'einbacken': case 'tessellieren': case 'info': case 'schreiben': return { ...d, handle: intern(d.handle) };
    case 'messen': return Object.fromEntries(['a', 'b'].map(k => [k, 'handle' in d[k] ? { ...d[k], handle: intern(d[k].handle) } : d[k]]));
    case 'exportieren': return { ...d, handles: d.handles.map(intern) };
    case 'status': case 'primitiv': case 'kurve': case 'lesen': case 'importieren': return d; // ohne Handles
    // Unbekannt: nie durchreichen – externe Nummern kämen sonst als interne beim Kern an (fremde Shapes)
    default: throw fehler('nicht_unterstuetzt', `Der Kern-Host kennt die Anfrage „${art}“ nicht.`);
  }
}
function ausgabe(art, r, neue) {
  const ablegen = h => { const e = journal.next++; handles.set(e, h); neue.push(e); return e; };
  switch (art) {
    case 'primitiv': case 'hochziehen': case 'drehen': case 'boolean': case 'rundung': case 'fase': case 'flaechenVersetzen': case 'schale': r.koerper = ablegen(r.koerper); break;
    case 'kurve': r.kurve = ablegen(r.kurve); break;
    case 'einbacken': case 'lesen': r.handle = ablegen(r.handle); break;
    case 'regionen': r.regionen = r.regionen.map(ablegen); break;
    case 'importieren': r.koerper = r.koerper.map(ablegen); break;
    case 'status': r.handles = handles.size; break;
  }
  // Auch ungesicherte Handle-Nummern dürfen nach einem Neustart nie wieder vergeben werden.
  if (neue.length) schreibenJournal();
  return r;
}
function dateienAufraeumen() {
  const behalten = new Set(Object.values(journal.shapes));
  for (const name of fs.readdirSync(ordner)) {
    if (/^[a-f0-9]{64}\.(brep|tags\.json)$/.test(name) && !behalten.has(name.slice(0, 64))) fs.rmSync(datei(name));
  }
}
// Ein Repro enthält auch ungesicherte Eingabe-Shapes; TypedArrays sind verlustfrei als Base64 kodiert.
function operationMarkieren(a) {
  const hs = new Set();
  function sammeln(d) {
    if (!d || typeof d !== 'object' || ArrayBuffer.isView(d)) return;
    for (const [k, v] of Object.entries(d)) {
      if (['handle', 'koerper', 'profil', 'ziel'].includes(k) && typeof v === 'number') hs.add(v);
      else if (['werkzeuge', 'kurven', 'handles'].includes(k) && Array.isArray(v)) v.forEach(h => hs.add(h));
      else if (!Array.isArray(v)) sammeln(v);
    }
  }
  sammeln(a.daten);
  const eingaben = [...hs].filter(h => handles.has(h)).map(h => ({
    handle: h, ...kern.anfrage('schreiben', { handle: intern(h), format: 'brep-bin' }),
  }));
  atomar('operation.json', JSON.stringify({ anfrage: a, eingaben }, (_k, v) =>
    v instanceof Uint8Array ? { typ: 'Uint8Array', base64: Buffer.from(v).toString('base64') } : v));
}
function sichern(liste) {
  if (!Array.isArray(liste)) throw fehler('ungueltige_eingabe', 'sichern erwartet handles.');
  const hs = [...new Set(liste)];
  hs.forEach(intern); // vor dem ersten Schreiben vollständig prüfen
  const shapes = { ...journal.shapes };
  for (const h of hs) {
    if (shapes[h]) continue; // Shapes sind unveränderlich
    const { daten, flaechenTags, kantenTags } = kern.anfrage('schreiben', { handle: intern(h), format: 'brep-bin' });
    const tags = JSON.stringify({ flaechenTags, kantenTags });
    const hash = createHash('sha256').update(daten).update(tags).digest('hex');
    atomar(`${hash}.brep`, daten);
    atomar(`${hash}.tags.json`, tags);
    shapes[h] = hash;
  }
  journal.shapes = shapes;
  schreibenJournal();
  return { gesichert: hs.length };
}

let port, kette = Promise.resolve();
const jobs = new Set();
function verbinden(neu) {
  for (const j of jobs) Atomics.store(j.control, 0, 1);
  port?.close();
  port = neu;
  const anfragen = new Map();
  const fertig = new Map(); // spät eintreffender Abbruch: genau diese Allokationen verwerfen
  neu.on('close', () => { for (const j of anfragen.values()) Atomics.store(j.control, 0, 1); });
  neu.on('message', ({ data: a }) => {
    if (a.abbrechen) {
      const job = anfragen.get(a.id);
      if (job) Atomics.store(job.control, 0, 1);
      else if (fertig.has(a.id)) {
        const r = fertig.get(a.id); fertig.delete(a.id);
        kette = kette.then(() => {
          kern.verwerfen(...r.neu);
          for (const h of r.externe) handles.delete(h);
        });
      }
      return;
    }
    const job = { control: new Int32Array(new SharedArrayBuffer(8)) };
    jobs.add(job); anfragen.set(a.id, job);
    kette = kette.then(async () => {
      const t = performance.now();
      let timer, result;
      const externe = [];
      try {
        if (Atomics.load(job.control, 0)) throw fehler('abgebrochen', 'Die Anfrage wurde abgebrochen.');
        if (a.art !== 'freigeben') operationMarkieren(a); // Freigeben braucht kein Repro, und Schreiben kostet
        let ergebnis;
        if (a.art === 'sichern') ergebnis = sichern(a.daten.handles);
        else if (a.art === 'freigeben') {
          // K0: sofort, idempotent. Erst prüfen, dann Journal (nach kill -9 darf ein freigegebener Shape nicht
          // wiederkommen), dann Kern – mit eigenem Abbruchfeld, damit Host und Kern nie auseinanderlaufen.
          const liste = a.daten.handles;
          if (!Array.isArray(liste) || !liste.every(h => Number.isInteger(h) && h >= 1 && h <= 0xffffffff))
            throw fehler('ungueltige_eingabe', 'freigeben erwartet eine Liste von Handles (positive ganze Zahlen).');
          const frei = new Set(liste.filter(h => handles.has(h)));
          const interne = [...frei].map(intern);
          // Den Sitzungsordner nur durchsuchen, wenn sich das Journal geändert hat: verdrängte Vorschauen sind nie
          // gesichert, ein readdirSync je Vorschau im Nachrichtenfaden wäre reine Last.
          const journalGeaendert = [...frei].some(h => journal.shapes[h]);
          if (journalGeaendert) {
            const vorher = journal.shapes; // Schreiben gescheitert (Platte voll)? Dann gilt der alte Stand weiter.
            journal.shapes = Object.fromEntries(Object.entries(vorher).filter(([h]) => !frei.has(Number(h))));
            try { schreibenJournal(); } catch (e) { journal.shapes = vorher; throw e; }
          }
          for (const h of frei) handles.delete(h);
          for (const [id, r] of fertig) if (r.externe.every(h => !handles.has(h))) fertig.delete(id);
          await kern.anfrageAsync('freigeben', { handles: interne }, new Int32Array(new SharedArrayBuffer(8)));
          if (journalGeaendert) dateienAufraeumen();
          ergebnis = { freigegeben: frei.size, verbleibend: handles.size };
        }
        else if (a.art === 'aufraeumen') {
          const lebend = new Set(a.daten.lebend);
          const interne = [...lebend].filter(h => handles.has(h)).map(intern);
          // Journal zuerst: nach kill -9 darf ein freigegebener Shape nicht wieder auftauchen. Scheitert das
          // Schreiben (Platte voll), gilt der alte Stand weiter – wie bei freigeben.
          const vorher = journal.shapes;
          journal.shapes = Object.fromEntries(Object.entries(vorher).filter(([h]) => lebend.has(Number(h))));
          try { schreibenJournal(); } catch (e) { journal.shapes = vorher; throw e; }
          for (const h of handles.keys()) if (!lebend.has(h)) handles.delete(h);
          for (const [id, r] of fertig) if (r.externe.every(h => !handles.has(h))) fertig.delete(id);
          ergebnis = await kern.anfrageAsync('aufraeumen', { lebend: interne }, job.control).then(r => r.ergebnis);
          dateienAufraeumen();
        } else {
          timer = setInterval(() => {
            const fortschritt = Atomics.load(job.control, 1) / 1e6;
            if (fortschritt > 0) neu.postMessage({ id: a.id, fortschritt });
          }, 20);
          result = await kern.anfrageAsync(a.art, eingabe(a.art, a.daten), job.control);
          // Lässt bereits wartende Abbruchnachrichten vor Veröffentlichung ans Ziel.
          await new Promise(r => setImmediate(r));
          if (Atomics.load(job.control, 0)) {
            kern.verwerfen(...result.neu); result = undefined;
            throw fehler('abgebrochen', 'Die Anfrage wurde abgebrochen.');
          }
          ergebnis = ausgabe(a.art, result.ergebnis, externe);
        }
        if (externe.length) fertig.set(a.id, { neu: result.neu, externe });
        neu.postMessage({ id: a.id, fortschritt: 1 });
        neu.postMessage({ id: a.id, ok: true, ergebnis, ms: performance.now() - t });
        fs.rmSync(datei('operation.json'), { force: true });
      } catch (e) {
        if (result && !externe.length) kern.verwerfen(...result.neu);
        // Ungültige Eingaben und OCCT-Fehler bleiben als Repro erhalten.
        if (fs.existsSync(datei('operation.json'))) {
          if (e.code === 'abgebrochen') fs.rmSync(datei('operation.json'), { force: true });
          else {
            fs.mkdirSync(reproOrdner, { recursive: true });
            fs.renameSync(datei('operation.json'), path.join(reproOrdner, `fehler-${Date.now()}-${a.id}.json`));
          }
        }
        neu.postMessage({ id: a.id, ok: false, fehler: { code: e.code || 'kern_abgestuerzt', text: e.message }, ms: performance.now() - t });
      } finally {
        clearInterval(timer); jobs.delete(job); anfragen.delete(a.id);
      }
    }).catch(e => { console.error(e); process.exit(1); });
  });
  neu.start();
}
process.parentPort.on('message', ({ ports }) => { if (ports[0]) verbinden(ports[0]); });
process.parentPort.postMessage({ bereit: true, wiederhergestellt: handles.size });
