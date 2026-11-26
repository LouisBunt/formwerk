// Dauerlauf: viele Operationen hintereinander mit eingestreuten Kern-Abschüssen ergeben genau dasselbe wie derselbe Lauf
// ohne Abschüsse – für den eingebauten WASM-Kern (Worker, Wiederherstellung aus dem Vorrat) und den nativen Kern (Host
// mit Sitzungs-Journal).
//   node scripts/dauerlauf.ts [--kern=wasm|nativ] [--schritte=10000] [--kills=200] [--saat=4711] [--kurz] [--bis=N]
//                             [--gegenprobe[=koerper|soll]] [--streng]
//   --kurz        300 Schritte, 6 Abschüsse (Stufe im normalen Testlauf)
//   --streng      auch die Dreieckszahl eines Netzes genau vergleichen (siehe unten)
//   --ohne-waechter  ohne die Prüfung „kein lebender Körper ändert sich“ (siehe unten); --waechter=N erst ab Schritt N
//   --bis=N       nach Schritt N aufhören, sonst alles wie angegeben (Nachstellen einer Abweichung: dieselbe Folge und
//                 dieselben Abschuss-Stellen, die von --schritte und --kills abhängen)
//   --gegenprobe  verfälscht absichtlich: nach dem ersten Abschuss fehlt im Ist ein Körper (koerper, Vorgabe) bzw. ein
//                 Sollabdruck in der Mitte der Folge ist verändert (soll) – der Lauf muss mit Exit 1 enden
// Ohne nativen Kern (FORMWERK_OHNE_NATIV=1 oder Addon fehlt) endet --kern=nativ mit einer Zeile und Exit 0.
//
// Aufbau: Soll und Ist laufen als zwei Kerninstanzen nebeneinander im selben Prozess, Schritt für Schritt im Gleichtakt
// (WASM gleichzeitig, nativ nacheinander: zwei native Kerne im selben Prozess teilen sich OpenCascade, und gleichzeitig
// gerechnet lieferte dieselbe Rundung auf demselben Körper mal ein Ergebnis, mal geometrie_fehlgeschlagen – nacheinander
// nie; in der App rechnet je Prozess nur ein Host).
// Jeder Schritt wird einmal geplant (Zufall mit Saat, nur aus Saat und Bestand) und in beiden Instanzen ausgeführt, dann
// sofort verglichen. Gewählt statt zweier Läufe nacheinander, weil so die erste Abweichung genau an ihrem Schritt anhält
// (mit dem Zustand beider Seiten in der Hand, ohne 10 000 Sollabdrücke zu speichern), weil beide Seiten dieselben
// Eingabe-Shapes über ihre eigenen Handles ansprechen (die Nummern dürfen auseinanderlaufen) und weil der Plan des
// nächsten Schritts nur vom gemeinsamen, schon verglichenen Bestand abhängt. Die Soll-Instanz wird nie abgeschossen und
// hat keinen Vorrat (ein PortKern bzw. ein Host, der nie stirbt). Im WASM-Kern erneuert sie aber wie die App ihren
// Speicher beim Aufräumen (geplanter Speicher-Neustart): der Heap des WASM-Kerns schrumpft nie, und ohne das scheiterte
// nach rund 9 500 Schritten ein Boolean, den ein frischer Kern auf denselben Bytes richtig rechnet. Die Ist-Instanz
// ist eingerichtet wie in der App (WASM: PortKern mit Vorrat, Ersatz-Worker und automatischem Speicher-Neustart; nativ:
// PortKern am Host, nach einem Absturz neuer Host auf demselben Sitzungsordner und verbinden(port, true)).
//
// Die Folge arbeitet auf einem Bestand von höchstens BESTAND_MAX lebenden Körpern: Grundkörper (Quader, Zylinder, Kugel,
// Kegel) anlegen, verschieben und drehen (einbacken), Booleans mit einem frischen Werkzeug, das sicher in der Hülle des
// Ziels liegt, und Booleans zweier Bestandskörper (die sich nicht überlappen müssen), Kanten runden und fasen, info,
// messen, vernetzen, verwerfen (freigeben), aufräumen, schreiben und wieder lesen. Ersetzte Stände bleiben bis zum
// nächsten aufraeumen im Kern (wie im Verlauf). Jeder Körper, der in den Bestand kommt, wird gesichert wie in der App
// (zustand.ts) – nur gesicherte Körper überleben einen Absturz des nativen Hosts.
//
// Verglichen wird je Schritt (Soll gegen Ist): der Text des Ergebnisses – bei neuen Körpern der Abdruck (Volumen,
// Oberfläche, Hülle aus info, gültig, Zahl der Volumenkörper, je Fläche Typ und Inhalt, je Kante Typ und Länge, alles auf
// 1e-6 gerundet und sortiert), bei messen der Abstand, beim Vernetzen Zahl der Flächen- und Kantenbereiche und die
// Toleranz genau, die Zahl der Dreiecke auf DREIECKE_SPIELRAUM (mit --streng genau), bei aufraeumen die Zahl der
// verbleibenden Handles, bei einer Ablehnung Fehlercode und Text.
// Zahlen gelten als gleich bis auf TOL_ABS + TOL_REL · Betrag (textGleich): ein wiederhergestellter Körper ist nicht
// bitgleich, und über Booleans mit Freiformflächen reicht das bis in die sechste Nachkommastelle eines Volumens.
// Grenzfälle der Numerik: an einer Grenze kann ein Ergebnis kippen – ein Boolean gelingt auf der einen Seite und
// scheitert auf der anderen. Dann rechnet der ungestörte Kern dieselbe Operation auf den Eingaben des Ist (als Bytes
// übertragen). Kommt dasselbe heraus wie im Ist, liegt es an den Eingaben, nicht an der Wiederherstellung: der Fall wird
// gezählt und gemeldet, das Ist übernimmt das Ergebnis des Soll, der Lauf geht weiter (höchstens 0,2 % der Schritte).
// Kommt etwas anderes heraus, rechnet das Ist falsch – Abweichung.
// Warum die Dreiecke nur ungefähr: ein wiederhergestellter WASM-Körper ist nicht bitgleich – beim Lesen normiert
// OpenCascade Richtungen neu (1 ULP, siehe brepGleich in client.ts), über Folgeoperationen wächst das auf ~1e-14 mm.
// Abdrücke auf 1e-6 merken davon nichts, die Vernetzung schon (gemessen: 1068 gegen 1072 Dreiecke, Saat 4711, 1500
// Schritte, 30 Abschüsse, Schritt 397). Eine solche Stelle zählt die Zusammenfassung mit.
// Nicht verglichen zwischen Soll und Ist: Handle-Nummern und Tag-Nummern (das Protokoll erlaubt, dass sie nach einer
// Wiederherstellung auseinanderlaufen; Kanten werden darum über ihre Lage gewählt, nicht über Tags), die Zahl
// freigegebener Handles bei aufraeumen (getroffene Schritte hinterlassen im Ist Reste, die das nächste aufraeumen nimmt),
// Fortschritt und Zeiten.
// Bei einer Abweichung zusätzlich: woher die Eingaben stammen (vor oder nach dem letzten Abschuss entstanden), dieselbe
// Operation im Soll auf Rundreise-Kopien (schreiben brep-bin → lesen) und eine Wiederholprobe (sechsmal in jeder
// Instanz – verschieden heißt: der Kern rechnet hier nicht deterministisch); die Eingaben landen als Dateien im
// Temp-Ordner.
// Nach jedem Schritt (Soll gegen sich selbst, der Wächter): jeder lebende Körper – der Bestand und die ersetzten
// Stände bis zum nächsten Aufräumen – hat noch den Abdruck von seiner Aufnahme. So fiel auf, dass eine abgelehnte Fase
// ihren Ausgangskörper verändert zurückließ (Saat 4711, Schritt 2130); der Lauf mit Abschüssen hatte den Körper aus
// dem Vorrat zurückbekommen und rechnete darum später anders als das Soll.
// Nach jedem Abschuss (Ist gegen sich selbst): jeder Körper des Bestands hat denselben Abdruck wie vorher, diesmal
// einschließlich seiner Tags in Kern-Reihenfolge; der Bericht der Wiederherstellung meldet nichts verloren.
//
// Abschüsse (--kills an Stellen aus der Saat, eine je gleich großem Abschnitt der Folge):
//   WASM (dieselben Störungen wie scripts/wasm-ausfall-test.ts – dessen Worker-Teil läuft hier als Worker):
//     zwischen  Worker beenden (terminate) zwischen zwei Anfragen
//     falle     echter Trap in OpenCascade in der ersten Anfrage des Schritts (Antwort kern_abgestuerzt)
//     haenger   die erste Anfrage des Schritts hängt im Worker, der dann beendet wird (die Anfrage rechnet gerade)
//     neustart  geplanter Speicher-Neustart läuft, der alte Worker stirbt, während der neue schon antwortet
//     doppelt   zwei Abschüsse kurz hintereinander (der zweite gleich nach der ersten Wiederherstellung)
//   Nativ (wie scripts/vertrag-worker-test.ts: der Host läuft in einem Worker, terminate wirkt wie kill -9):
//     zwischen  Host beenden zwischen zwei Anfragen
//     unterwegs Host beenden, kurz nachdem der Schritt seine erste Anfrage geschickt hat (die Antwort steht noch aus –
//               ob der Host sie schon gerechnet hatte, entscheidet der Zufall der Zeit)
//     doppelt   zwei Abschüsse kurz hintereinander
// Eine getroffene Anfrage endet wie in der App mit kern_abgestuerzt und wird vom Kern nie wiederholt (client.ts). Die
// Oberfläche meldet den Fehler; der Lauf verhält sich wie ein Nutzer, der es noch einmal versucht: nach der
// Wiederherstellung wird der ganze Schritt neu gestellt. Ein Schritt verändert seine Eingaben nie, darum geht das.
// Grenzen, die dieser Lauf bewusst nicht prüft (Absicht im Entwurf, kein Fehler): ein Abschuss, während ein Abzug in den
// Vorrat noch unterwegs ist (das Shape kommt dann nicht zurück und steht in `verloren`), ein Abschuss mitten in der
// Wiederherstellung (das gerade gelesene Shape wird als Schuldiges aussortiert) und die Startgrenze (stabilMs = 0 wie in
// der Dauerprobe von wasm-ausfall-test.ts, sonst zählten Abschüsse im Abstand von Sekunden als Fehlstarts).

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, Worker } from "node:worker_threads";
import { K6_ZUWACHS, type KernEndpunkt, PortKern, type WiederherstellungsBericht } from "../src/kern2/client.ts";
import { type BooleanArt, type Handle, type Info, KernFehler, type Matrix4, type Primitiv, type Vec3 } from "../src/kern2/protokoll.ts";

// ── Schalter ──────────────────────────────────────────────────────────────────────────────────────────────────
const wert = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const zahl = (name: string, standard: number) => {
  const w = wert(name);
  if (w === undefined) return standard;
  const n = Number(w);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name}=${w}: erwartet eine ganze Zahl ≥ 0`);
  return n;
};
const KURZ = process.argv.includes("--kurz");
const KERN = (wert("kern") ?? "wasm") as "wasm" | "nativ";
if (KERN !== "wasm" && KERN !== "nativ") throw new Error(`--kern=${KERN}: erwartet wasm oder nativ`);
const SCHRITTE = zahl("schritte", KURZ ? 300 : 10_000);
const KILLS = Math.min(zahl("kills", KURZ ? 6 : 200), SCHRITTE);
const SAAT = zahl("saat", 4711);
const BIS = zahl("bis", SCHRITTE);
const GEGENPROBE = process.argv.includes("--gegenprobe") ? "koerper" : (wert("gegenprobe") as "koerper" | "soll" | undefined);
if (GEGENPROBE && GEGENPROBE !== "koerper" && GEGENPROBE !== "soll") throw new Error(`--gegenprobe=${GEGENPROBE}: erwartet koerper oder soll`);
const STRENG = process.argv.includes("--streng");
// Wächter: nach jedem Schritt jeden lebenden Körper im Soll neu abdrücken – den Bestand und die ersetzten Stände, die
// bis zum nächsten Aufräumen weiterleben (wie im Verlauf der App). Ein Körper darf sich nie ändern (Shapes sind
// unveränderlich). --waechter=N beginnt erst bei Schritt N, --ohne-waechter schaltet ihn ab.
const WAECHTER = process.argv.includes("--ohne-waechter") ? -1 : zahl("waechter", 0);
const DREIECKE_SPIELRAUM = 0.05; // Anteil, um den die Dreieckszahl eines Netzes abweichen darf (Kopf)
const DREIECKE_MINDESTENS = 12; // … und bei kleinen Netzen so viele Dreiecke (gemessen: 72 gegen 76)
const FORTSCHRITT = KURZ || SCHRITTE <= 2000 ? 100 : 500;
const BESTAND_MAX = 8;
const ABFALL_MAX = 24; // ersetzte Stände, ab denen aufgeräumt wird

const AUSFALL_TEST = fileURLToPath(new URL("./wasm-ausfall-test.ts", import.meta.url)); // Worker-Teil: wasm.worker.ts mit Störungen
const VERTRAG_TEST = fileURLToPath(new URL("./vertrag-worker-test.ts", import.meta.url)); // Worker-Teil: kernhost.mjs wie im utilityProcess
const ADDON = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
const KERNHOST = process.env.FW_KERNHOST ?? fileURLToPath(new URL("../electron/kernhost.mjs", import.meta.url));

const befehl = (bis = BIS) =>
  `node scripts/dauerlauf.ts --kern=${KERN} --saat=${SAAT} --schritte=${SCHRITTE} --kills=${KILLS}${bis < SCHRITTE ? ` --bis=${bis}` : ""}${GEGENPROBE ? ` --gegenprobe=${GEGENPROBE}` : ""}${STRENG ? " --streng" : ""}`;

if (KERN === "nativ") {
  if (process.env.FORMWERK_OHNE_NATIV === "1") {
    console.log("dauerlauf: nativer Kern übersprungen (FORMWERK_OHNE_NATIV=1)");
    process.exit(0);
  }
  if (!existsSync(ADDON)) {
    console.log(`dauerlauf: nativer Kern übersprungen (kein Addon unter ${ADDON})`);
    process.exit(0);
  }
  // Nur ein Addon, das aus den Quellen dieses Baums gebaut ist (wie vertrag-worker-test.ts)
  const passt = (await import(new URL("../../native/kern2/kennung.mjs", import.meta.url).href)).pruefen(ADDON) as { ok: boolean; text?: string };
  if (!passt.ok) {
    console.error(`dauerlauf: ${passt.text}`);
    process.exit(1);
  }
}

// ── Zufall mit Saat (wie die Dauerprobe in wasm-ausfall-test.ts) ──────────────────────────────────────────────────
function zufall(start: number) {
  let a = start >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Zufall = () => number;
const waehle = <T>(z: Zufall, liste: readonly T[]): T => liste[Math.floor(z() * liste.length)];
const halb = (x: number) => Math.round(x * 2) / 2;
const r2 = (x: number) => Math.round(x * 100) / 100 + 0;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6 + 0;
const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bisDahin = async (bedingung: () => boolean, was: string, ms = 60_000) => {
  const ende = performance.now() + ms;
  while (!bedingung()) {
    if (performance.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await schlafen(1);
  }
};

// ── Abdruck ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Zwei Ergebnistexte gelten als gleich, wenn alles außer den Zahlen übereinstimmt und jede Zahl bis auf
// TOL_ABS + TOL_REL · Betrag gleich ist. Ein wiederhergestellter Körper ist nicht bitgleich (siehe Kopf); über Booleans
// mit Freiformflächen wächst das bis in die sechste Nachkommastelle eines Volumens (gemessen: 218,134250 gegen
// 218,134252 mm³). Echte Fehler liegen um Größenordnungen darüber.
const TOL_ABS = 2e-6, TOL_REL = 1e-6;
const ZAHL = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi;
function textGleich(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.replace(ZAHL, "#") !== b.replace(ZAHL, "#")) return false;
  const za = a.match(ZAHL) ?? [], zb = b.match(ZAHL) ?? [];
  return za.length === zb.length && za.every((x, i) => {
    const p = Number(x), q = Number(zb[i]);
    return Math.abs(p - q) <= TOL_ABS + TOL_REL * Math.max(Math.abs(p), Math.abs(q));
  });
}
interface Kurz { volumen: number; min: Vec3; max: Vec3; flaechen: number }
interface Abdruck { vergleich: string; tags: string; kurz: Kurz }
// Nach Typ, dann nach Größe geordnet (als Zahl, nicht als Text): so stehen fast gleiche Werte in Soll und Ist an derselben
// Stelle, auch wenn sie sich in der letzten Stelle unterscheiden
const geordnet = <T,>(liste: readonly T[], typ: (x: T) => string, wert: (x: T) => number) =>
  [...liste].sort((a, b) => (typ(a) < typ(b) ? -1 : typ(a) > typ(b) ? 1 : wert(a) - wert(b))).map((x) => `${typ(x)}:${r6(wert(x))}`);
function abdruckAus(i: Info): Abdruck {
  const fl = geordnet(i.flaechen, (f) => f.typ, (f) => f.flaeche);
  const ka = geordnet(i.kanten, (e) => e.typ, (e) => e.laenge);
  const vergleich = `V ${r6(i.volumen)} A ${r6(i.flaeche)} H [${[...i.min, ...i.max].map(r6).join(" ")}] ${i.gueltig ? "gültig" : "ungültig"} ${i.koerper} Körper` +
    ` · ${fl.length} Flächen {${fl.join(" ")}} · ${ka.length} Kanten {${ka.join(" ")}}`;
  const tags = JSON.stringify([i.flaechen.map((f) => [f.tag, f.typ, r6(f.flaeche)]), i.kanten.map((e) => [e.tag, e.typ, r6(e.laenge)])]);
  return { vergleich, tags, kurz: { volumen: i.volumen, min: i.min, max: i.max, flaechen: i.flaechen.length } };
}

// ── Plan eines Schritts ─────────────────────────────────────────────────────────────────────────────────────────
type Plan =
  | { op: "neu"; def: Primitiv }
  | { op: "schieben" | "drehen"; i: number; matrix: Matrix4 }
  | { op: "werkzeug"; art: BooleanArt; i: number; def: Primitiv }
  | { op: "paar"; art: BooleanArt; i: number; j: number }
  | { op: "rundung" | "fase"; i: number; wahl: number; wert: number }
  | { op: "info" | "netz" | "verwerfen" | "kopie"; i: number }
  | { op: "messen"; i: number; j: number }
  | { op: "aufraeumen" };
// Die erste Anfrage, die ein Schritt an den Kern stellt (für falle und haenger)
const ersteArt = (p: Plan): string =>
  ({ neu: "primitiv", schieben: "einbacken", drehen: "einbacken", werkzeug: "primitiv", paar: "boolean", rundung: "info", fase: "info", info: "info", netz: "tessellieren", verwerfen: "freigeben", kopie: "schreiben", messen: "messen", aufraeumen: "aufraeumen" })[p.op];

interface Koerper { id: number; soll: Handle; ist: Handle; a: Abdruck; tagsIst: string; schritt: number }

function grundkoerper(z: Zufall): Primitiv {
  const p = (s: number) => halb(z() * s);
  switch (waehle(z, ["quader", "quader", "zylinder", "zylinder", "kugel", "kegel"] as const)) {
    case "quader": return { art: "quader", ecke: [p(16), p(16), p(10)], groesse: [3 + p(10), 3 + p(10), 2 + p(8)] };
    case "zylinder": return { art: "zylinder", basis: [3 + p(14), 3 + p(14), p(8)], achse: waehle(z, [[0, 0, 1], [1, 0, 0], [0, 1, 0]] as Vec3[]), radius: 1.5 + p(4), hoehe: 3 + p(10) };
    case "kugel": return { art: "kugel", mitte: [3 + p(14), 3 + p(14), 3 + p(8)], radius: 2 + p(4) };
    default: return { art: "kegel", basis: [3 + p(14), 3 + p(14), p(8)], achse: [0, 0, 1], radius1: 2 + p(4), radius2: p(1.5), hoehe: 3 + p(8) };
  }
}
const mitte = (k: Kurz): Vec3 => [0, 1, 2].map((a) => r2((k.min[a] + k.max[a]) / 2)) as Vec3;
const schieben = (d: Vec3): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
function drehung(c: Vec3, achse: "x" | "z", grad: number): Matrix4 {
  const w = (grad * Math.PI) / 180, co = Math.cos(w), si = Math.sin(w);
  const [x, y, zz] = c;
  if (achse === "z") return [co, si, 0, 0, -si, co, 0, 0, 0, 0, 1, 0, x - (co * x - si * y), y - (si * x + co * y), 0, 1];
  return [1, 0, 0, 0, 0, co, si, 0, 0, -si, co, 0, 0, y - (co * y - si * zz), zz - (si * y + co * zz), 1];
}
// Werkzeug sicher in der Hülle des Ziels: Mitte im inneren Teil der Hülle, Größe ein Teil der Ausdehnung
function werkzeugIn(z: Zufall, k: Kurz): Primitiv {
  const ext = [0, 1, 2].map((a) => k.max[a] - k.min[a]);
  const c = [0, 1, 2].map((a) => r2(k.min[a] + ext[a] * (0.3 + 0.4 * z()))) as Vec3;
  const s = ext.map((e) => r2(Math.max(0.8, e * (0.3 + 0.5 * z())))) as Vec3;
  if (z() < 0.5) return { art: "quader", ecke: [0, 1, 2].map((a) => r2(c[a] - s[a] / 2)) as Vec3, groesse: s };
  return { art: "zylinder", basis: [c[0], c[1], r2(c[2] - s[2] / 2)], achse: [0, 0, 1], radius: r2(Math.max(0.5, 0.35 * Math.min(s[0], s[1]))), hoehe: s[2] };
}

function planen(z: Zufall, bestand: Koerper[], abfall: number): Plan {
  if (bestand.length === 0) return { op: "neu", def: grundkoerper(z) };
  if (abfall >= ABFALL_MAX) return { op: "aufraeumen" };
  // Leere oder teure Körper zuerst verwerfen (hält die Geometrie billig)
  const teuer = bestand.findIndex((b) => b.a.kurz.volumen < 1e-6 || b.a.kurz.flaechen > 40);
  if (teuer >= 0) return { op: "verwerfen", i: teuer };
  const i = Math.floor(z() * bestand.length);
  const j = bestand.length > 1 ? (i + 1 + Math.floor(z() * (bestand.length - 1))) % bestand.length : -1;
  const k = bestand[i].a.kurz;
  const w = z() * 100;
  if (w < 14) return bestand.length < BESTAND_MAX ? { op: "neu", def: grundkoerper(z) } : { op: "verwerfen", i };
  if (w < 21) {
    const c = mitte(k), ziel = [4 + halb(z() * 10), 4 + halb(z() * 10), 3 + halb(z() * 8)];
    return { op: "schieben", i, matrix: schieben([0, 1, 2].map((a) => r2(ziel[a] - c[a])) as Vec3) };
  }
  if (w < 28) return { op: "drehen", i, matrix: drehung(mitte(k), waehle(z, ["x", "z"] as const), waehle(z, [15, 30, 45, 90, 120])) };
  if (w < 46) return { op: "werkzeug", art: waehle(z, ["abziehen", "abziehen", "abziehen", "vereinen", "vereinen", "schneiden"] as const), i, def: werkzeugIn(z, k) };
  if (w < 56) return j < 0 ? { op: "neu", def: grundkoerper(z) } : { op: "paar", art: waehle(z, ["vereinen", "abziehen", "schneiden"] as const), i, j };
  if (w < 63) return { op: "rundung", i, wahl: Math.floor(z() * 4), wert: r2(0.2 + 0.8 * z()) };
  if (w < 70) return { op: "fase", i, wahl: Math.floor(z() * 4), wert: r2(0.2 + 0.8 * z()) };
  if (w < 76) return { op: "info", i };
  if (w < 81) return j < 0 ? { op: "info", i } : { op: "messen", i, j };
  if (w < 85) return { op: "netz", i };
  if (w < 91) return { op: "verwerfen", i };
  if (w < 95) return { op: "aufraeumen" };
  return { op: "kopie", i };
}
function beschreiben(p: Plan, bestand: Koerper[]): string {
  const id = (i: number) => `#${bestand[i]?.id ?? "?"}`;
  const zahlen = (m: number[]) => `[${m.map(r6).join(", ")}]`;
  switch (p.op) {
    case "neu": return `neu ${JSON.stringify(p.def)}`;
    case "schieben": case "drehen": return `${p.op} ${id(p.i)} Matrix ${zahlen(p.matrix)}`;
    case "werkzeug": return `${p.art} ${id(p.i)} mit Werkzeug ${JSON.stringify(p.def)}`;
    case "paar": return `${p.art} ${id(p.i)} mit ${id(p.j)}`;
    case "rundung": case "fase": return `${p.op} ${id(p.i)} Kante Nr. ${p.wahl} (Linien nach Länge) ${p.wert} mm`;
    case "messen": return `messen ${id(p.i)} ↔ ${id(p.j)}`;
    case "aufraeumen": return "aufräumen";
    default: return `${p.op} ${id(p.i)}`;
  }
}

// ── Ausführen auf einer Seite ───────────────────────────────────────────────────────────────────────────────────
interface Ausgang {
  text: string; // wird zwischen Soll und Ist verglichen
  neu?: { handle: Handle; a: Abdruck };
  ersetzt?: number; // Bestandsindex, an dessen Stelle `neu` tritt
  weg?: number; // Bestandsindex, der den Bestand verlässt (freigegeben oder vereint)
  abgelehnt?: boolean;
  aufgeraeumt?: boolean;
  dreiecke?: number; // beim Vernetzen: verglichen mit Spielraum DREIECKE_SPIELRAUM (Kopf), mit --streng genau im Text
}
const abgestuerzt = (e: unknown) => e instanceof KernFehler && e.code === "kern_abgestuerzt";

async function ausfuehren(k: PortKern, p: Plan, h: (i: number) => Handle, alle: () => Handle[]): Promise<Ausgang> {
  // Ein Körper, der in den Bestand kommt: sichern wie die App, dann der Abdruck
  const aufnehmen = async (x: Handle) => {
    await k.anfrage("sichern", { handles: [x] });
    return { handle: x, a: abdruckAus(await k.anfrage("info", { handle: x })) };
  };
  const ersetzen = async (x: Handle, was: string): Promise<Ausgang> => {
    const neu = await aufnehmen(x);
    return { text: `${was} → ${neu.a.vergleich}`, neu, ersetzt: (p as { i: number }).i };
  };
  try {
    switch (p.op) {
      case "neu": {
        const neu = await aufnehmen((await k.anfrage("primitiv", { def: p.def })).koerper);
        return { text: `neu → ${neu.a.vergleich}`, neu };
      }
      case "schieben": case "drehen":
        return await ersetzen((await k.anfrage("einbacken", { handle: h(p.i), matrix: p.matrix })).handle, p.op);
      case "werkzeug": {
        const w = (await k.anfrage("primitiv", { def: p.def })).koerper;
        try {
          return await ersetzen((await k.anfrage("boolean", { art: p.art, ziel: h(p.i), werkzeuge: [w] })).koerper, p.art);
        } finally {
          await k.anfrage("freigeben", { handles: [w] }).catch((e) => { if (abgestuerzt(e)) throw e; });
        }
      }
      case "paar": {
        const aus = await ersetzen((await k.anfrage("boolean", { art: p.art, ziel: h(p.i), werkzeuge: [h(p.j)] })).koerper, p.art);
        return p.art === "vereinen" ? { ...aus, weg: p.j } : aus;
      }
      case "rundung": case "fase": {
        // Kante über ihre Lage wählen, nicht über Tags: Linien nach Länge, dann nach Mitte
        const kanten = (await k.anfrage("info", { handle: h(p.i) })).kanten.filter((e) => e.typ === "linie");
        if (!kanten.length) return { text: `${p.op}: keine gerade Kante` };
        kanten.sort((a, b) => r6(b.laenge) - r6(a.laenge) || r6(a.mitte[0]) - r6(b.mitte[0]) || r6(a.mitte[1]) - r6(b.mitte[1]) || r6(a.mitte[2]) - r6(b.mitte[2]));
        const kante = kanten[p.wahl % Math.min(kanten.length, 4)].tag;
        const r = p.op === "rundung"
          ? await k.anfrage("rundung", { koerper: h(p.i), kanten: [kante], radius: p.wert })
          : await k.anfrage("fase", { koerper: h(p.i), kanten: [kante], breite: p.wert });
        return await ersetzen(r.koerper, p.op);
      }
      case "info": return { text: `info → ${abdruckAus(await k.anfrage("info", { handle: h(p.i) })).vergleich}` };
      case "messen": {
        const m = await k.anfrage("messen", { a: { handle: h(p.i) }, b: { handle: h(p.j) } });
        return { text: `messen → Abstand ${r6(m.abstand)}${m.innen ? " innen" : ""}` };
      }
      case "netz": {
        const n = await k.anfrage("tessellieren", { handle: h(p.i), qualitaet: "vorschau" });
        const dreiecke = n.indizes.length / 3;
        return { text: `netz → ${STRENG ? `${dreiecke} Dreiecke, ` : ""}${n.flaechen.length} Flächen, ${n.kanten.length} Kanten, Toleranz ${r6(n.toleranz)}`, dreiecke };
      }
      case "verwerfen":
        await k.anfrage("freigeben", { handles: [h(p.i)] });
        return { text: "verworfen", weg: p.i };
      case "aufraeumen": {
        const r = await k.anfrage("aufraeumen", { lebend: alle() });
        return { text: `aufgeräumt → ${r.verbleibend} verbleibend`, aufgeraeumt: true };
      }
      case "kopie": {
        const s = await k.anfrage("schreiben", { handle: h(p.i), format: "brep-bin" });
        const l = await k.anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags });
        return await ersetzen(l.handle, "geschrieben und gelesen");
      }
    }
  } catch (e) {
    if (e instanceof KernFehler && !abgestuerzt(e)) return { text: `abgelehnt ${e.code}: ${e.message}`, abgelehnt: true };
    throw e;
  }
}

// ── Kerninstanzen ───────────────────────────────────────────────────────────────────────────────────────────────
interface WasmWorker {
  endpunkt: KernEndpunkt;
  bis(art: string): Promise<void>; // bis der Kern ab jetzt eine Operation dieser Art beginnt
  falle(art: string): Promise<void>;
  haenger(art: string): Promise<void>;
  toeten(): Promise<void>;
  tot: boolean;
}
const wasmWorkers: WasmWorker[] = [];
function wasmWorker(): WasmWorker {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(AUSFALL_TEST, { workerData: { formwerkAusfall: {}, port: port2 }, transferList: [port2] });
  worker.unref();
  const wartend: { art: string; ok(): void }[] = [];
  const quittungen: (() => void)[] = [];
  const w: WasmWorker = {
    tot: false,
    endpunkt: Object.assign(port1, { terminate: () => void w.toeten() }) as unknown as KernEndpunkt,
    bis: (art) => new Promise<void>((ok) => wartend.push({ art, ok })),
    falle: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ falle: art }))),
    haenger: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ haenger: art }))),
    toeten: async () => { w.tot = true; await worker.terminate(); },
  };
  worker.on("message", (m: { laeuft?: string; quittung?: true }) => {
    if (m.quittung) quittungen.shift()?.();
    if (m.laeuft) for (const x of wartend.splice(0)) if (x.art === m.laeuft) x.ok(); else wartend.push(x);
  });
  worker.on("error", () => { /* ein beendeter Worker meldet nichts weiter */ });
  wasmWorkers.push(w);
  return w;
}
const aktiverWorker = (k: PortKern) => {
  const e = (k as unknown as { endpunkt: KernEndpunkt | null }).endpunkt;
  const w = wasmWorkers.find((x) => x.endpunkt === e);
  if (!w) throw new Error("kein aktiver WASM-Worker");
  return w;
};

interface Host { worker: Worker; port: KernEndpunkt; bereit: { wiederhergestellt?: number; verloren?: number[]; journalVerloren?: boolean } }
async function hostStarten(ordner: string): Promise<Host> {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(VERTRAG_TEST, { workerData: { formwerkVertrag: { art: "nativ", addon: ADDON, ordner, host: KERNHOST } } });
  const bereit = await new Promise<Host["bereit"]>((ok, nein) => {
    worker.once("error", nein);
    worker.on("message", (m: { bereit?: boolean }) => { if (m?.bereit) ok(m as Host["bereit"]); });
  });
  worker.on("error", () => { /* beendet */ });
  worker.postMessage({ port: port2 }, [port2]);
  worker.unref();
  return { worker, port: port1 as unknown as KernEndpunkt, bereit };
}

// Eine Seite des Vergleichs. Nur das Ist wird abgeschossen.
interface Seite {
  kern: PortKern;
  bereit(): Promise<void>; // nach einem Abschuss: bis wieder gerechnet wird (Abweichung, wenn das scheitert)
  wiederherstellungen: number;
  wiederherstellungMs: number;
}
let sitzungsBasis: string | undefined;
process.on("exit", () => { if (sitzungsBasis) rmSync(sitzungsBasis, { recursive: true, force: true }); });

class Abweichung extends Error {}
const kurzText = (t: string) => (t.length > 90 ? `${t.slice(0, 90)} …` : t);

async function wasmSeite(ist: boolean) {
  const erzeugen = () => wasmWorker().endpunkt;
  const kern = ist
    ? new PortKern(erzeugen(), { neustart: { erzeugen, zuwachs: K6_ZUWACHS }, ausfall: { stabilMs: 0, pauseMs: 1 } })
    : new PortKern(erzeugen(), { neustart: { erzeugen, zuwachs: K6_ZUWACHS } }); // wie in der App: der Heap des WASM-Kerns schrumpft nie
  await (ist ? kern.startbereit() : kern.anfrage("status", {}).then(() => {}));
  const berichte: WiederherstellungsBericht[] = [];
  const wartende: ((b: WiederherstellungsBericht) => void)[] = [];
  kern.onWiederhergestellt = (b) => { berichte.push(b); for (const f of wartende.splice(0)) f(b); };
  kern.nachNeustart = (b) => { if (b.ok) seite.geplanteNeustarts++; };
  const seite: Seite & { naechsteWiederherstellung(): Promise<WiederherstellungsBericht>; berichte: WiederherstellungsBericht[]; geplanteNeustarts: number } = {
    kern, berichte, wiederherstellungen: 0, wiederherstellungMs: 0, geplanteNeustarts: 0,
    naechsteWiederherstellung: () => new Promise((ok) => wartende.push(ok)),
    async bereit() {
      while (kern.laufendeWiederherstellung) await kern.laufendeWiederherstellung;
      if (kern.zustand !== "bereit") throw new Abweichung(`Der WASM-Kern ist nach einem Abschuss im Zustand „${kern.zustand}“ statt bereit.`);
    },
  };
  return seite;
}

async function nativSeite(name: string) {
  const ordner = join(sitzungsBasis!, name, "sitzung");
  mkdirSync(ordner, { recursive: true });
  let host = await hostStarten(ordner);
  const kern = new PortKern(host.port);
  await kern.anfrage("status", {});
  let neustart: Promise<void> | null = null;
  const seite: Seite & { abschiessen(): Promise<void>; letzterStart(): Host["bereit"] } = {
    kern, wiederherstellungen: 0, wiederherstellungMs: 0,
    letzterStart: () => host.bereit,
    async bereit() { while (neustart) await neustart; },
    // Wie der Hauptprozess (kernprozess.cjs): der Host stirbt, die Oberfläche bekommt „abgestürzt“ (start.ts:
    // ausgefallen), ein neuer Host liest dasselbe Journal, die Oberfläche hängt den neuen Port an denselben PortKern
    abschiessen() {
      const alt = host;
      const t0 = performance.now();
      const lauf = (async () => {
        await alt.worker.terminate();
        kern.ausgefallen();
        host = await hostStarten(ordner);
        const b = host.bereit;
        if (b.journalVerloren || (b.verloren?.length ?? 0) > 0)
          throw new Abweichung(`Der neue Host meldet verlorene Körper: ${JSON.stringify(b)}`);
        kern.verbinden(host.port, true);
        await kern.anfrage("status", {});
        seite.wiederherstellungen++;
        seite.wiederherstellungMs += performance.now() - t0;
      })();
      neustart = lauf.finally(() => { neustart = null; });
      neustart.catch(() => {});
      return lauf;
    },
  };
  return seite;
}

// ── Lauf ────────────────────────────────────────────────────────────────────────────────────────────────────────
const LAGEN = KERN === "wasm" ? (["zwischen", "falle", "haenger", "neustart", "doppelt"] as const) : (["zwischen", "unterwegs", "doppelt"] as const);
type Lage = (typeof LAGEN)[number];

async function main() {
  const t0 = performance.now();
  const zp = zufall(SAAT), zk = zufall(SAAT ^ 0x5eed);
  // Abschuss-Stellen: je Abschnitt der Folge eine, Lage aus der Saat
  const abschuesse = new Map<number, Lage>();
  for (let n = 0; n < KILLS; n++) {
    const von = Math.max(1, Math.floor((n * SCHRITTE) / KILLS)), bis = Math.max(von + 1, Math.floor(((n + 1) * SCHRITTE) / KILLS));
    let s = von + Math.floor(zk() * (bis - von));
    while (abschuesse.has(s)) s++;
    abschuesse.set(s, waehle(zk, LAGEN));
  }
  if (KERN === "nativ") sitzungsBasis = mkdtempSync(join(tmpdir(), "fw-dauerlauf-"));
  const wSoll = KERN === "wasm" ? await wasmSeite(false) : null;
  const wIst = KERN === "wasm" ? await wasmSeite(true) : null;
  const nSoll = KERN === "nativ" ? await nativSeite("soll") : null;
  const nIst = KERN === "nativ" ? await nativSeite("ist") : null;
  const soll: Seite = (wSoll ?? nSoll)!, ist: Seite = (wIst ?? nIst)!;
  console.log(`dauerlauf (${KERN}): ${SCHRITTE} Schritte${BIS < SCHRITTE ? ` (bis ${BIS})` : ""}, ${KILLS} Abschüsse, Saat ${SAAT}${GEGENPROBE ? `, Gegenprobe ${GEGENPROBE}` : ""}`);

  const bestand: Koerper[] = [];
  const ersetzt: Koerper[] = []; // frühere Stände, die bis zum nächsten Aufräumen im Kern leben (nur für den Wächter)
  let naechsteId = 1, abfall = 0, abgelehnt = 0, getroffen = 0, abschussZahl = 0, netzUngleich = 0;
  let grenzfaelle = 0, unterwegsGetroffen = 0; // unterwegsGetroffen: Abschüsse, die eine laufende Anfrage wirklich trafen
  const GRENZFAELLE_MAX = Math.max(3, Math.ceil(BIS / 500)); // höchstens 0,2 % der Schritte
  const lagen: Record<string, number> = {};
  const ops: Record<string, number> = {};
  const verlauf = stand.verlauf;
  let n = 0, planText = "", letzterAbschussSchritt = -1;

  const abweichung = (was: string, sollText: string, istText: string) => {
    throw new Abweichung([
      `${was}`,
      `  Operation: ${planText}`,
      `  Soll: ${sollText}`,
      `  Ist:  ${istText}`,
    ].join("\n"));
  };

  // Nach einem Abschuss: jeder Körper des Bestands im Ist wie vorher (samt Tags)
  // `ohne`: der Körper, den der getroffene Schritt selbst verworfen hat (der Host kann die Freigabe vor dem Abschuss noch
  // ausgeführt haben – dann fehlt er zu Recht)
  const nachAbschuss = async (lage: string, ohne?: number) => {
    if (GEGENPROBE === "koerper" && abschussZahl === 1 && bestand.length) {
      // Verfälschung: dieser Körper „kam nicht zurück“
      await ist.kern.anfrage("freigeben", { handles: [bestand[0].ist] });
    }
    for (const [x, b] of bestand.entries()) {
      if (x === ohne) continue;
      let a: Abdruck;
      try {
        a = abdruckAus(await ist.kern.anfrage("info", { handle: b.ist, frisch: true }));
      } catch (e) {
        const text = e instanceof KernFehler ? `${e.code}: ${e.message}` : String(e);
        return abweichung(`Körper #${b.id} fehlt nach Abschuss ${abschussZahl} (Lage ${lage}) im Ist`, b.a.vergleich, `fehlt – ${text}`);
      }
      if (!textGleich(a.vergleich, b.a.vergleich)) abweichung(`Körper #${b.id} nach Abschuss ${abschussZahl} (Lage ${lage}) verändert`, b.a.vergleich, a.vergleich);
      if (!textGleich(a.tags, b.tagsIst)) abweichung(`Körper #${b.id} nach Abschuss ${abschussZahl} (Lage ${lage}): Tags verändert`, b.tagsIst, a.tags);
    }
  };
  const wiederherstellungPruefen = (b: WiederherstellungsBericht, lage: string) => {
    if (!b.ok) throw new Abweichung(`Wiederherstellung nach Abschuss ${abschussZahl} (Lage ${lage}) gescheitert: ${b.fehler}`);
    if (b.verloren.length) throw new Abweichung(`Wiederherstellung nach Abschuss ${abschussZahl} (Lage ${lage}) meldet verloren: ${b.verloren.join(", ")}`);
    wIst!.wiederherstellungen++;
    wIst!.wiederherstellungMs += b.ms;
  };
  // Abschuss zwischen zwei Anfragen, bis die Ist-Seite wieder rechnet
  const zwischen = async (lage: string) => {
    if (wIst) {
      const kommt = wIst.naechsteWiederherstellung();
      await aktiverWorker(wIst.kern).toeten();
      wiederherstellungPruefen(await kommt, lage);
    } else await nIst!.abschiessen();
  };

  const kernLage = async (seite: Seite) => {
    const st = (await seite.kern.anfrage("status", {})) as { handles: number; heap?: number };
    return `${st.handles} Handles${st.heap === undefined ? "" : `, Heap ${(st.heap / 2 ** 20).toFixed(0)} MB`}`;
  };
  // Unterscheiden sich Soll und Ist in einem Schritt, obwohl ihre Eingaben denselben Abdruck haben: rechnet der
  // ungestörte Kern auf den Eingaben des Ist (als Bytes übertragen) dasselbe wie das Ist, liegt es an den Eingaben. Sie
  // sind nach einer Wiederherstellung nicht bitgleich, und an einer Grenze kippt ein Ergebnis (gelingt oder scheitert,
  // eine Fläche mehr). Das ist kein Fehler der Wiederherstellung: das Ist übernimmt das Ergebnis des Soll, damit beide
  // Seiten weiter denselben Bestand haben, und der Lauf zählt den Fall. Liefert der ungestörte Kern auf denselben
  // Eingaben etwas anderes als das Ist, rechnet das Ist falsch – eine echte Abweichung (null).
  const grenzfall = async (plan: Plan, s: Ausgang, i: Ausgang, eingaben: number[]): Promise<Ausgang | null> => {
    if (!eingaben.length) return null;
    const kopie = new Map<number, Handle>();
    try {
      // Erst die Eingaben selbst: frisch gerechnet müssen sie auf beiden Seiten noch den Abdruck ihrer Aufnahme haben.
      // Hätte eine frühere Operation eine Eingabe im Ist beschädigt, rechnete auch der ungestörte Kern auf ihr „dasselbe
      // wie das Ist“ – das wäre kein Rauschen, sondern der Fehler selbst
      for (const x of eingaben)
        for (const [seite, hx] of [[soll, bestand[x].soll], [ist, bestand[x].ist]] as const)
          if (!textGleich(abdruckAus(await seite.kern.anfrage("info", { handle: hx, frisch: true })).vergleich, bestand[x].a.vergleich)) return null;
      for (const x of eingaben) {
        const w = await ist.kern.anfrage("schreiben", { handle: bestand[x].ist, format: "brep-bin" });
        kopie.set(x, (await soll.kern.anfrage("lesen", { daten: w.daten, format: w.format, flaechenTags: w.flaechenTags, kantenTags: w.kantenTags })).handle);
      }
      const r = await ausfuehren(soll.kern, plan, (x) => kopie.get(x) ?? bestand[x].soll, () => [...bestand.map((b) => b.soll), ...kopie.values()]);
      if (r.neu) await soll.kern.anfrage("freigeben", { handles: [r.neu.handle] });
      if (!textGleich(r.text, i.text)) return null;
    } catch {
      return null;
    } finally {
      if (kopie.size) await soll.kern.anfrage("freigeben", { handles: [...kopie.values()] }).catch(() => {});
    }
    if (i.neu) await ist.kern.anfrage("freigeben", { handles: [i.neu.handle] });
    if (!s.neu) return { ...s };
    const w = await soll.kern.anfrage("schreiben", { handle: s.neu.handle, format: "brep-bin" });
    const h = (await ist.kern.anfrage("lesen", { daten: w.daten, format: w.format, flaechenTags: w.flaechenTags, kantenTags: w.kantenTags })).handle;
    await ist.kern.anfrage("sichern", { handles: [h] });
    return { ...s, neu: { handle: h, a: abdruckAus(await ist.kern.anfrage("info", { handle: h })) } };
  };

  const istSchritt = async (plan: Plan, lage: Lage | undefined): Promise<Ausgang> => {
    const h = (i: number) => bestand[i].ist;
    const alle = () => bestand.map((b) => b.ist);
    const los = () => ausfuehren(ist.kern, plan, h, alle);
    let erster: Promise<Ausgang> | null = null;
    let nachher: ((aus: Ausgang) => Promise<void>) | null = null; // auf die Wiederherstellung warten (Abschuss während des Schritts)
    if (lage) {
      abschussZahl++;
      lagen[lage] = (lagen[lage] ?? 0) + 1;
      stand.abschuss = `${abschussZahl} (zuletzt vor bzw. in Schritt ${n}, Lage ${lage})`;
      letzterAbschussSchritt = n;
      if (lage === "zwischen") {
        await zwischen(lage);
        await nachAbschuss(lage);
      } else if (lage === "doppelt") {
        await zwischen(lage);
        await zwischen(lage);
        await nachAbschuss(lage);
      } else if (lage === "falle" || lage === "haenger") {
        const w = aktiverWorker(wIst!.kern);
        const kommt = wIst!.naechsteWiederherstellung();
        const art = ersteArt(plan);
        if (lage === "falle") await w.falle(art);
        else {
          await w.haenger(art);
          const haengt = w.bis(art);
          erster = los();
          erster.catch(() => {});
          await haengt;
          // Abzüge früherer Anfragen sind beantwortet, bevor der Worker stirbt (siehe Kopf: Grenzen)
          await bisDahin(() => wIst!.kern.vorratStand!.unterwegs === 0, "Abzüge vor dem Abschuss");
          await w.toeten();
        }
        nachher = async (aus) => {
          wiederherstellungPruefen(await kommt, lage);
          await nachAbschuss(lage, plan.op === "verwerfen" ? aus.weg : undefined);
        };
      } else if (lage === "neustart") {
        const w = aktiverWorker(wIst!.kern);
        const kommt = wIst!.naechsteWiederherstellung();
        const vor = wasmWorkers.length;
        const wechsel = wIst!.kern.neustarten(alle());
        await bisDahin(() => wasmWorkers.length > vor, "neuer Worker des geplanten Neustarts");
        await wasmWorkers[vor].bis("status");
        await w.toeten();
        const b = await wechsel;
        if (b.ok) {
          // Der Neustart war schon durch (leerer Bestand): stattdessen den neuen Worker abschießen
          const neu = aktiverWorker(wIst!.kern);
          await neu.toeten();
        }
        wiederherstellungPruefen(await kommt, lage);
        await nachAbschuss(lage);
      } else if (lage === "unterwegs") {
        erster = los();
        erster.catch(() => {});
        await schlafen(Math.floor(zk() * 4));
        await nIst!.abschiessen();
        nachher = (aus) => nachAbschuss(lage, plan.op === "verwerfen" ? aus.weg : undefined);
      }
    }
    let aus: Ausgang;
    for (let versuch = 0; ; versuch++) {
      try {
        aus = await (erster ?? los());
        break;
      } catch (e) {
        erster = null;
        if (!abgestuerzt(e) || versuch >= 3) throw e;
        getroffen++;
        if (lage === "unterwegs" && versuch === 0) unterwegsGetroffen++;
        await ist.bereit();
      }
    }
    if (nachher) await nachher(aus);
    return aus;
  };

  for (n = 0; n < BIS; n++) {
    stand.n = n;
    const plan = planen(zp, bestand, abfall);
    planText = beschreiben(plan, bestand);
    const sollSchritt = () => ausfuehren(soll.kern, plan, (x) => bestand[x].soll, () => bestand.map((b) => b.soll));
    // WASM: beide Seiten gleichzeitig (getrennte Worker mit eigenem Heap). Nativ nacheinander: zwei Hosts im selben
    // Prozess teilen sich OpenCascade, und gleichzeitig gerechnet schlug dieselbe Rundung mal fehl, mal nicht (Kopf)
    const [s, istAus] = KERN === "wasm" ? await Promise.all([sollSchritt(), istSchritt(plan, abschuesse.get(n))]) : [await sollSchritt(), await istSchritt(plan, abschuesse.get(n))];
    let i = istAus;
    if (GEGENPROBE === "soll" && n === Math.floor(BIS / 2)) s.text += " (verfälscht)";
    const eingaben = [...new Set(["i", "j"].map((x) => (plan as { i?: number; j?: number })[x as "i"]).filter((x): x is number => x !== undefined && x >= 0))];
    const uebernommen = !textGleich(s.text, i.text) && GEGENPROBE !== "soll" ? await grenzfall(plan, s, i, eingaben) : null;
    if (uebernommen) {
      grenzfaelle++;
      console.log(`  Grenzfall der Numerik in Schritt ${n} (${planText}): Soll „${kurzText(s.text)}“, Ist „${kurzText(i.text)}“ – der ungestörte Kern rechnet auf den Eingaben des Ist dasselbe wie das Ist; das Ist übernimmt das Ergebnis des Soll`);
      if (grenzfaelle > GRENZFAELLE_MAX) abweichung(`Schritt ${n}: mehr als ${GRENZFAELLE_MAX} Grenzfälle der Numerik – das ist kein Rauschen mehr`, s.text, i.text);
      i = uebernommen;
    }
    if (!textGleich(s.text, i.text)) {
      // Woher die Eingaben kommen – und dieselbe Operation im Soll auf Rundreise-Kopien (schreiben brep-bin → lesen,
      // wie Vorrat und Journal): trifft sie das Ist, liegt es an der Rundreise, nicht am Abschuss selbst
      const herkunft = eingaben.map((x) => `#${bestand[x].id} aus Schritt ${bestand[x].schritt}${bestand[x].schritt < letzterAbschussSchritt ? " (vor dem letzten Abschuss entstanden, im Ist also wiederhergestellt)" : ""}`);
      let probe = "";
      if (eingaben.length && GEGENPROBE !== "soll") try {
        probe += `\n  Kernzustand: Soll ${await kernLage(soll)}; Ist ${await kernLage(ist)}`;
        // Stand der Eingaben auf beiden Seiten, jetzt
        for (const x of eingaben) {
          const jetzt = async (seite: Seite, hx: Handle) => abdruckAus(await seite.kern.anfrage("info", { handle: hx, frisch: true })).vergleich;
          probe += `\n  Eingabe #${bestand[x].id} jetzt im Soll: ${await jetzt(soll, bestand[x].soll)}\n  Eingabe #${bestand[x].id} jetzt im Ist:  ${await jetzt(ist, bestand[x].ist)}\n  Eingabe #${bestand[x].id} bei der Aufnahme: ${bestand[x].a.vergleich}`;
        }
        const kopie = new Map<number, Handle>();
        for (const x of eingaben) {
          const w = await soll.kern.anfrage("schreiben", { handle: bestand[x].soll, format: "brep-bin" });
          kopie.set(x, (await soll.kern.anfrage("lesen", { daten: w.daten, format: w.format, flaechenTags: w.flaechenTags, kantenTags: w.kantenTags })).handle);
        }
        const r = await ausfuehren(soll.kern, plan, (x) => kopie.get(x) ?? bestand[x].soll, () => [...bestand.map((b) => b.soll), ...kopie.values()]);
        probe += `\n  Probe im Soll auf Rundreise-Kopien der Eingaben: ${r.text === i.text ? "gleich dem Ist" : r.text === s.text ? "gleich dem Soll" : `weder noch: ${r.text}`}`;
        // Wiederholprobe: dieselbe Operation auf denselben Eingaben noch einige Male in jeder Instanz – liefert eine
        // Instanz selbst verschiedene Ergebnisse, rechnet der Kern hier nicht deterministisch (kein Fehler der
        // Wiederherstellung)
        const wiederholt = async (seite: Seite, h: (x: number) => Handle, alle: () => Handle[]) => {
          const texte = new Map<string, number>();
          for (let w = 0; w < 6; w++) {
            const t = (await ausfuehren(seite.kern, plan, h, alle)).text;
            texte.set(t, (texte.get(t) ?? 0) + 1);
          }
          return texte;
        };
        const zeigen = (m: Map<string, number>) => [...m].map(([t, z]) => `${z}× ${t === s.text ? "wie Soll" : t === i.text ? "wie Ist" : kurzText(t)}`).join(", ");
        const ws = await wiederholt(soll, (x) => bestand[x].soll, () => bestand.map((b) => b.soll));
        const wi = await wiederholt(ist, (x) => bestand[x].ist, () => bestand.map((b) => b.ist));
        probe += `\n  Wiederholprobe (6× dieselbe Operation): Soll ${zeigen(ws)}; Ist ${zeigen(wi)}`;
        if (ws.size > 1 || wi.size > 1) probe += "\n  → Der Kern rechnet diese Operation nicht deterministisch (schon ohne Abschuss verschieden).";
        // Eingaben für ein Nachstellen ohne den ganzen Lauf
        const ordner = mkdtempSync(join(tmpdir(), `fw-dauerlauf-abweichung-${KERN}-`));
        for (const x of eingaben) {
          const w = await soll.kern.anfrage("schreiben", { handle: bestand[x].soll, format: "brep-bin" });
          writeFileSync(join(ordner, `koerper-${bestand[x].id}.brep`), w.daten);
          writeFileSync(join(ordner, `koerper-${bestand[x].id}.tags.json`), JSON.stringify({ flaechenTags: w.flaechenTags, kantenTags: w.kantenTags }));
          const wi = await ist.kern.anfrage("schreiben", { handle: bestand[x].ist, format: "brep-bin" });
          writeFileSync(join(ordner, `koerper-${bestand[x].id}-ist.brep`), wi.daten);
          writeFileSync(join(ordner, `koerper-${bestand[x].id}-ist.tags.json`), JSON.stringify({ flaechenTags: wi.flaechenTags, kantenTags: wi.kantenTags }));
          // dazu beide Seiten als Text (zum Vergleichen von Hand)
          for (const [name, seite, hx] of [["soll", soll, bestand[x].soll], ["ist", ist, bestand[x].ist]] as const) {
            const t = await seite.kern.anfrage("schreiben", { handle: hx, format: "brep-text" }).catch(() => null);
            if (t) writeFileSync(join(ordner, `koerper-${bestand[x].id}-${name}.brep.txt`), t.daten);
          }
        }
        writeFileSync(join(ordner, "plan.json"), JSON.stringify({ plan, eingaben: eingaben.map((x) => bestand[x].id), soll: s.text, ist: i.text }, null, 1));
        probe += `\n  Eingaben (brep-bin, Tags, Plan) liegen in ${ordner}`;
      } catch (e) {
        probe += `\n  Diagnose abgebrochen: ${e instanceof KernFehler ? `${e.code}: ${e.message}` : String(e)}`;
      }
      abweichung(`Schritt ${n}: Soll und Ist unterscheiden sich\n  Eingaben: ${herkunft.join("; ") || "keine"}${probe}`, s.text, i.text);
    }
    if (s.dreiecke !== undefined && i.dreiecke !== undefined && Math.abs(s.dreiecke - i.dreiecke) > Math.max(DREIECKE_MINDESTENS, DREIECKE_SPIELRAUM * s.dreiecke))
      abweichung(`Schritt ${n}: Netz mit zu verschiedener Dreieckszahl`, `${s.dreiecke} Dreiecke`, `${i.dreiecke} Dreiecke`);
    if (s.dreiecke !== i.dreiecke) netzUngleich++;
    if (s.abgelehnt) abgelehnt++;
    const name = plan.op === "werkzeug" || plan.op === "paar" ? `${plan.art}${plan.op === "paar" ? " (Paar)" : ""}` : plan.op;
    ops[name] = (ops[name] ?? 0) + 1;
    verlauf.push(`${n} ${planText} → ${s.text.length > 160 ? `${s.text.slice(0, 160)} …` : s.text}`);
    if (verlauf.length > 8) verlauf.shift();
    // Bestand fortschreiben (beide Seiten gleich)
    if (s.neu && i.neu) {
      const k: Koerper = { id: naechsteId++, soll: s.neu.handle, ist: i.neu.handle, a: s.neu.a, tagsIst: i.neu.a.tags, schritt: n };
      if (s.ersetzt !== undefined) { ersetzt.push(bestand[s.ersetzt]); bestand[s.ersetzt] = k; abfall++; }
      else bestand.push(k);
    }
    if (s.weg !== undefined) {
      if (plan.op === "paar") { abfall++; ersetzt.push(bestand[s.weg]); } // vereint: lebt bis zum Aufräumen weiter
      bestand.splice(s.weg, 1);
    }
    if (s.aufgeraeumt) { abfall = 0; ersetzt.length = 0; }
    if (WAECHTER >= 0 && n >= WAECHTER) for (const b of [...bestand, ...ersetzt]) {
      const jetzt = abdruckAus(await soll.kern.anfrage("info", { handle: b.soll, frisch: true })).vergleich; // am Gemerkten des Kerns vorbei
      if (!textGleich(jetzt, b.a.vergleich)) abweichung(`Schritt ${n}: Körper #${b.id} (aus Schritt ${b.schritt}) hat sich im Soll verändert, ohne dass ihn eine Operation ersetzt hat`, b.a.vergleich, jetzt);
    }
    if ((n + 1) % FORTSCHRITT === 0)
      console.log(`  Schritt ${n + 1}/${BIS} · Abschüsse ${abschussZahl} · lebende Körper ${bestand.length} · ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  const s = (performance.now() - t0) / 1000;
  const lagenText = Object.entries(lagen).map(([l, z]) => `${z}× ${l}`).join(", ");
  console.log(`dauerlauf (${KERN}): ${BIS} Schritte, ${abschussZahl} Abschüsse${lagenText ? ` (${lagenText})` : ""}, ${abgelehnt} abgelehnte Operationen (in Soll und Ist gleich), ` +
    `${getroffen} getroffene Anfragen neu gestellt, ${netzUngleich ? `${netzUngleich} Netze mit leicht anderer Dreieckszahl, ` : ""}${ist.wiederherstellungen} Wiederherstellungen (im Mittel ${(ist.wiederherstellungMs / Math.max(1, ist.wiederherstellungen)).toFixed(0)} ms)${wIst ? `, ${wIst.geplanteNeustarts} geplante Speicher-Neustarts im Ist und ${wSoll!.geplanteNeustarts} im Soll` : ""}, ${grenzfaelle ? `${grenzfaelle} Grenzfälle der Numerik (belegt), ` : ""}${s.toFixed(1)} s – ohne Abweichung`);
  // Die Lage „unterwegs“ soll laufende Anfragen treffen – ob sie es tat, entscheidet die Zeit. Trifft bei vielen
  // Versuchen kein einziger, beweist der Lauf dafür nichts
  if ((lagen.unterwegs ?? 0) >= 20 && unterwegsGetroffen === 0) throw new Abweichung(`Von ${lagen.unterwegs} Abschüssen der Lage „unterwegs“ traf keiner eine laufende Anfrage.`);
  if (lagen.unterwegs) console.log(`  Lage „unterwegs“: ${unterwegsGetroffen} von ${lagen.unterwegs} Abschüssen trafen eine laufende Anfrage, die übrigen kamen danach`);
  console.log(`  Operationen: ${Object.entries(ops).sort((a, b) => b[1] - a[1]).map(([o, z]) => `${z}× ${o}`).join(", ")}`);
  process.exit(0);
}

// Für die Meldung bei einer Abweichung: wo der Lauf stand
const stand = { n: -1, verlauf: [] as string[], abschuss: "0" };
try {
  await main();
} catch (e) {
  const kopf = e instanceof Abweichung
    ? `✗ Abweichung (Kern ${KERN}, Saat ${SAAT}, Schritt ${stand.n} von ${SCHRITTE})\n${e.message}`
    : `✗ Lauf abgebrochen (Kern ${KERN}, Saat ${SAAT}, Schritt ${stand.n} von ${SCHRITTE}): ${e instanceof Error ? e.stack : String(e)}`;
  console.error([
    kopf,
    `  Abschüsse bis hier: ${stand.abschuss}`,
    "  Letzte verglichene Schritte (Schritt, Operation → Soll = Ist):",
    ...(stand.verlauf.length ? stand.verlauf.map((z) => `    ${z}`) : ["    (keine)"]),
    `  Nachstellen: ${befehl(stand.n + 1)}`,
  ].join("\n"));
  process.exit(1);
}
