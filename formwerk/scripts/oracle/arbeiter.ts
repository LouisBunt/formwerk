// Arbeiter der Referenzteile-Prüfung (Oracle): spielt die Fälle in EINEM Kern headless ab – über die echte Fern-Schicht
// (Verteiler, stapel.ausfuehren bzw. rezept.anlegen, messen) wie formwerk_stapel aus dem MCP –, misst alle Körper und
// Netzkörper der Szene und prüft den Export-Roundtrip (STEP, BREP, STL, 3MF-Projekt) über dieselben internen Methoden,
// die der Hauptprozess für export.datei, datei.importieren, projekt.speichern und projekt.oeffnen ruft.
// Gestartet von scripts/oracle.ts (je Kern ein eigener Prozess: Handle-Nummern und Caches beider Kerne mischen sich so
// nie); Auftrag und Ergebnis als JSON-Dateien.
//   node scripts/oracle/arbeiter.ts --kern=wasm|nativ --auftrag=<auftrag.json> --ergebnis=<ergebnis.json>

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Format, Kern, RezeptDatei, Vec3 } from "./fall.ts";

export interface ArbeiterAuftrag {
  kern: Kern;
  temp: string; // Ordner für Export-Dateien
  faelle: { name: string; rezept: RezeptDatei; eingabe?: string; roundtrip: Format[]; fehlerErwartet?: string }[];
}

export interface Messung {
  objekte: number; // Körper und Netzkörper der Szene
  koerper: number; // Volumenkörper (Solids; ein Netzkörper zählt 1)
  volumen: number;
  flaeche: number;
  schwerpunkt: Vec3 | null;
  huelle: { min: Vec3; max: Vec3 } | null;
  flaechen: number | null; // B-Rep-Flächen (null, sobald ein Netzkörper dabei ist)
  gueltig: boolean; // BRepCheck aller Körper; Netzkörper: geschlossen
  netz: boolean; // ein Netzkörper ist dabei
}

export interface RoundtripLauf {
  format: Format;
  ok: boolean;
  fehler?: string;
  mass?: Messung;
  bytes?: number;
  ms: number;
}

export interface KernLauf {
  fall: string;
  ok: boolean;
  fehler?: string;
  absturz?: true; // vom Läufer eingetragen: der Arbeiter stürzte bei diesem Fall ab, hing oder kam nicht dazu
  ms: { spielen: number; messen: number; roundtrip: number };
  mass?: Messung;
  netz?: { datei: string; toleranz: number }; // STL der Formwerk-Tessellierung (Export „fein“) für den Formabgleich
  roundtrip: RoundtripLauf[];
  warnungen: string[];
}

export interface ArbeiterErgebnis {
  kern: Kern;
  kernVersion: string;
  ladenMs: number;
  faelle: KernLauf[];
  laeuft?: string; // Zwischenstand: dieser Fall lief gerade (fehlt, wenn der Arbeiter fertig wurde)
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

async function main() {
  const kernArt = (arg("kern") ?? "wasm") as Kern;
  const auftrag = JSON.parse(readFileSync(arg("auftrag")!, "utf8")) as ArbeiterAuftrag;
  const t0 = performance.now();

  // ── Kern und Module wie die App (src/app/start.tsx) – nur was ohne Oberfläche läuft ───────────────────────
  const { kernSetzen, zustand, k } = await import("../../src/app/zustand.ts");
  async function kernLaden() {
    if (kernArt === "nativ") return (await import(new URL("../../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
    const { setOC } = await import("replicad");
    setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
    return new (await import("../../src/kern2/wasm/wasmkern.ts")).WasmKern();
  }
  kernSetzen(await kernLaden());
  (await import("../../src/befehle/katalog.ts")).katalogAnmelden();
  (await import("../../src/netz/befehle.ts")).netzBefehleAnmelden();
  (await import("../../src/werkzeuge/grundwerkzeuge.ts")).grundwerkzeugeAnmelden();
  (await import("../../src/werkzeuge/datei.ts")).dateiAnmelden();
  (await import("../../src/werkzeuge/transform.ts")).transformAnmelden();
  (await import("../../src/werkzeuge/export.ts")).exportAnmelden();
  (await import("../../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
  // dieselben Module wie scripts/fern-befehl-test.ts (alle laufen ohne Oberfläche), dazu Rezept-Ergebnisse
  (await import("../../src/erzeuger/magnet/befehl.ts")).magnetAnmelden();
  (await import("../../src/erzeuger/bajonett/befehl.ts")).bajonettAnmelden();
  (await import("../../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
  await (await import("../zellen-plugin.ts")).zellenPluginLaden("vase"); // Zell-Plugin (plugins/vase)
  (await import("../../src/stempel/befehl.ts")).stempelAnmelden();
  (await import("../../src/erzeuger/inlay/befehl.ts")).inlayAnmelden();
  (await import("../../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
  (await import("../../src/relief/befehl.ts")).reliefAnmelden();
  await (await import("../zellen-plugin.ts")).zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
  (await import("../../src/werkzeuge/ausschnitt.ts")).ausschnittAnmelden();
  (await import("../../src/werkzeuge/armierung.ts")).armierungAnmelden();
  (await import("../../src/zerleger/befehl.ts")).zerlegerAnmelden();
  (await import("../../src/erzeuger/rezept/befehl.ts")).rezeptErzeugerAnmelden();
  (await import("../../src/werkzeuge/ebenen.ts")).ebenenBefehleAnmelden();
  (await import("../../src/skizze/befehle.ts")).skizzenBefehleAnmelden();
  if (!(await (await import("../../src/skizze/modell.ts")).loeserLaden())) throw new Error("Skizzen-Löser lädt nicht");
  (await import("../../src/app/regionen.ts")).regionenStarten();
  (await import("../../src/app/ebenen.ts")).ebenenStarten();
  const { methodenSzeneAnmelden } = await import("../../src/fern/methoden-szene.ts");
  methodenSzeneAnmelden();
  (await import("../../src/fern/methoden-befehl.ts")).methodenBefehlAnmelden();
  (await import("../../src/fern/methoden-stapel.ts")).methodenStapelAnmelden();
  (await import("../../src/fern/methoden-messen.ts")).methodenMessenAnmelden();
  (await import("../../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
  (await import("../../src/fern/methoden-rezept.ts")).methodenRezeptAnmelden();
  const { ausfuehren, internAnmelden, fehlerBild } = await import("../../src/fern/verteiler.ts");
  internAnmelden("_intern.dateiImport", true, (await import("../../src/import/ablauf.ts")).importFern); // wie app/fernsteuerung.ts
  const { infoVon } = await import("../../src/app/infos.ts");
  // Einstellungen samt „zuletzt benutzt“ (Bohrung, Befehlsvorgaben) vor jedem Fall auf die Vorgaben: ein Fall hängt so
  // nie davon ab, welche Fälle vorher liefen (--nur=10 rechnet wie der volle Lauf)
  const { einstellungen } = await import("../../src/zustand/einstellungen.ts");
  const { einstellungenLesen } = await import("../../src/daten/schema.ts");
  const { teile: netzTeile } = await import("../../src/netz/netz.ts");
  // Körper eines Netzkörpers: Zusammenhangskomponenten mit positivem Volumen (ein Hohlraum ist eine eigene, nach innen
  // gewundene Schale und zählt nicht)
  const netzKoerper = (n: { positionen: ArrayLike<number>; indizes: ArrayLike<number> }): number => {
    const { teil, anzahl } = netzTeile(n as never);
    const v = new Float64Array(anzahl);
    const P = n.positionen, I = n.indizes;
    for (let t = 0; t < teil.length; t++) {
      const a = 3 * I[3 * t]!, b = 3 * I[3 * t + 1]!, c = 3 * I[3 * t + 2]!;
      v[teil[t]!]! += (P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) - P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) + P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!)) / 6;
    }
    return v.filter((x) => x > 0).length;
  };
  const kernVersion = (await k().anfrage("status", {})).version;

  const kontext = () => ({ methode: "oracle", signal: new AbortController().signal, client: { id: 1, name: "formwerk-oracle", cwd: null }, zeitlimitMs: 0 });
  const rufen = <T = Record<string, unknown>>(m: string, p: Record<string, unknown>) => ausfuehren(m, p, kontext()) as Promise<T>;
  const text = (e: unknown) => {
    const f = fehlerBild(e);
    return `${f.kuerzel}: ${f.text}`;
  };

  // Was der Hauptprozess für die Datei-Methoden tut (electron/fernsteuerung.cjs mainMethoden) – ohne Pfadprüfung und
  // Sicherungskopien: prüfen, Daten von der Oberfläche holen bzw. ihr geben, Datei schreiben bzw. lesen
  const haupt = {
    async export(pfad: string, ids: string[]) {
      const params = { pfad, ids };
      await rufen("_intern.pruefen", { methode: "export.datei", params });
      const d = await rufen<{ daten: Uint8Array }>("_intern.exportDaten", { params });
      writeFileSync(pfad, d.daten);
      return d.daten.byteLength;
    },
    async importieren(pfad: string, extra: Record<string, unknown> = {}) {
      const params = { pfad, ablage: "datei", aufsBett: false, ...extra };
      await rufen("_intern.pruefen", { methode: "datei.importieren", params });
      return rufen<{ objekte?: { id: string }[]; warnungen: string[] }>("_intern.dateiImport", { params, daten: new Uint8Array(readFileSync(pfad)) });
    },
    async speichern(pfad: string) {
      const params = { pfad, ueberschreiben: true };
      await rufen("_intern.pruefen", { methode: "projekt.speichern", params });
      const d = await rufen<{ daten: Uint8Array; marke: number }>("_intern.projektDaten", { params });
      writeFileSync(pfad, d.daten);
      await rufen("_intern.projektGespeichert", { pfad, marke: d.marke });
      return d.daten.byteLength;
    },
    async oeffnen(pfad: string) {
      const params = { pfad, verwerfen: true };
      await rufen("_intern.pruefen", { methode: "projekt.oeffnen", params });
      return rufen("_intern.projektLaden", { params, daten: new Uint8Array(readFileSync(pfad)) });
    },
  };

  const teilObjekte = () => [...zustand.peek().szene.objekte.values()].filter((o) => o.art === "koerper" || o.art === "netz");

  // Alle Körper und Netzkörper messen – über die Fern-Methode messen (Volumen und Fläche aus dem Kern, Hülle, Schwerpunkt
  // aus dem feinen Netz); Flächen, Solids und Gültigkeit aus der Kern-Info
  async function messenSzene(): Promise<Messung> {
    const m: Messung = { objekte: 0, koerper: 0, volumen: 0, flaeche: 0, schwerpunkt: null, huelle: null, flaechen: 0, gueltig: true, netz: false };
    const sp: Vec3 = [0, 0, 0];
    let spV = 0;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const o of teilObjekte()) {
      m.objekte++;
      const a = (await rufen<{ a: { volumen?: number; flaeche?: number; min?: Vec3; max?: Vec3; schwerpunkt?: Vec3 } }>("messen", { a: { objekt: o.id } })).a;
      m.volumen += a.volumen ?? 0;
      m.flaeche += a.flaeche ?? 0;
      if (a.schwerpunkt && a.volumen) {
        for (let i = 0; i < 3; i++) sp[i]! += a.schwerpunkt[i]! * a.volumen;
        spV += a.volumen;
      }
      if (a.min && a.max) for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i]!, a.min[i]!)), (max[i] = Math.max(max[i]!, a.max[i]!));
      if (o.art === "koerper") {
        const info = await infoVon(o.handle);
        m.koerper += info.koerper;
        if (m.flaechen !== null) m.flaechen += info.flaechen.length;
        m.gueltig &&= info.gueltig;
      } else {
        m.netz = true;
        m.koerper += netzKoerper(o.netz);
        m.flaechen = null;
        if (a.volumen === undefined) m.gueltig = false; // offenes Netz: messen nennt kein Volumen
      }
    }
    if (spV > 0) m.schwerpunkt = sp.map((v) => v / spV) as Vec3;
    if (min.every(Number.isFinite)) m.huelle = { min, max };
    return m;
  }

  // Sehnentoleranz des Exports „fein“ in Welt-mm (die größte über alle Körper; ein skalierter Körper wird lokal
  // vernetzt, sein Fehler wächst mit dem Maßstab) – für die Toleranz des Formabgleichs
  const { massstabVon } = await import("../../src/werkzeuge/export.ts");
  async function feinToleranz(): Promise<number> {
    let t = 0;
    for (const o of teilObjekte()) if (o.art === "koerper") t = Math.max(t, (await k().anfrage("tessellieren", { handle: o.handle, qualitaet: "fein" })).toleranz * massstabVon(o.platzierung as never));
    return t;
  }

  const ergebnis: ArbeiterErgebnis = { kern: kernArt, kernVersion, ladenMs: Math.round(performance.now() - t0), faelle: [] };
  // Zwischenstand nach jedem Fall: stürzt der Kern ab (das native Addon nimmt den Prozess mit), weiß der Läufer, bis
  // wohin es ging und bei welchem Fall es geschah (laeuft), und macht mit dem Rest in einem neuen Arbeiter weiter
  const sichern = (laeuft?: string) => writeFileSync(arg("ergebnis")!, JSON.stringify({ ...ergebnis, ...(laeuft && { laeuft }) }));
  // Nur für den Selbsttest (scripts/oracle-test.ts): FORMWERK_ORACLE_ABSTURZ=<kern>:<fall>[:0|:haengt], mehrere mit
  // Komma – der Prozess endet mitten in diesem Fall wie bei einem Absturz (Code 70), endet still mit Code 0 oder hängt
  const stoerungen = new Map((process.env.FORMWERK_ORACLE_ABSTURZ ?? "").split(",").filter(Boolean).map((x) => {
    const [kern, name, wie] = x.split(":");
    return [`${kern}:${name}`, wie ?? "70"] as const;
  }));
  for (const fall of auftrag.faelle) {
    sichern(fall.name);
    const stoerung = stoerungen.get(`${kernArt}:${fall.name}`);
    if (stoerung === "haengt") await new Promise(() => setInterval(() => {}, 60_000));
    if (stoerung) process.exit(Number(stoerung));
    const lauf: KernLauf = { fall: fall.name, ok: false, ms: { spielen: 0, messen: 0, roundtrip: 0 }, roundtrip: [], warnungen: [] };
    ergebnis.faelle.push(lauf);
    const t1 = performance.now();
    try {
      einstellungen.value = einstellungenLesen({});
      await rufen("projekt.neu", { verwerfen: true });
      const r = fall.rezept;
      const aliase: Record<string, string> = {};
      if (fall.eingabe) {
        const im = await haupt.importieren(fall.eingabe, { einheit: "mm", teile: "zusammen" });
        const id = im.objekte?.[0]?.id;
        if (!id) throw new Error("Eingabe-STL ergab kein Objekt");
        aliase.$eingabe = id;
        lauf.warnungen.push(...(im.warnungen ?? []).map((w) => `Eingabe: ${w}`));
      }
      if (r.ergebnis) {
        await rufen("rezept.anlegen", { name: r.name ?? fall.name, ...(r.parameter && { parameter: r.parameter }), schritte: r.schritte, ergebnis: r.ergebnis, ausgabe: "kurz" });
        if (r.danach) await rufen("stapel.ausfuehren", { schritte: r.danach, name: `Oracle ${fall.name} danach`, ausgabe: "kurz" });
      } else {
        const s = await rufen<{ warnungen?: string[] }>("stapel.ausfuehren", { schritte: r.schritte, name: `Oracle ${fall.name}`, ausgabe: "kurz", ...(Object.keys(aliase).length && { aliase }) });
        lauf.warnungen.push(...(s.warnungen ?? []));
      }
    } catch (e) {
      lauf.fehler = `Abspielen: ${text(e)}`;
      lauf.ms.spielen = Math.round(performance.now() - t1);
      if (fall.fehlerErwartet && lauf.fehler.includes(fall.fehlerErwartet)) console.error(`  · ${fall.name} (${kernArt}): erwarteter Fehler „${fall.fehlerErwartet}“`);
      else console.error(`  ✗ ${fall.name} (${kernArt}): ${lauf.fehler}`);
      continue;
    }
    lauf.ms.spielen = Math.round(performance.now() - t1);
    const t2 = performance.now();
    try {
      lauf.mass = await messenSzene();
      lauf.ok = true;
    } catch (e) {
      lauf.fehler = `Messen: ${text(e)}`;
      continue;
    } finally {
      lauf.ms.messen = Math.round(performance.now() - t2);
    }

    // ── Export-Roundtrip: erst alle Dateien aus der Szene, dann je Datei neu laden und messen ─────────────────
    const t3 = performance.now();
    const ids = teilObjekte().map((o) => o.id);
    const stamm = join(auftrag.temp, `${fall.name}-${kernArt}`);
    const formate: Format[] = [...new Set<Format>(["stl", ...fall.roundtrip])]; // STL immer: Netz für den Formabgleich
    const dateien = new Map<Format, { pfad: string; bytes: number }>();
    for (const f of formate) {
      const t = performance.now();
      try {
        const pfad = `${stamm}.${f}`;
        const bytes = f === "3mf" ? await haupt.speichern(pfad) : await haupt.export(pfad, ids);
        dateien.set(f, { pfad, bytes });
      } catch (e) {
        if (fall.roundtrip.includes(f)) lauf.roundtrip.push({ format: f, ok: false, fehler: `Export: ${text(e)}`, ms: Math.round(performance.now() - t) });
        else lauf.warnungen.push(`STL für den Formabgleich: ${text(e)}`);
      }
    }
    if (dateien.has("stl")) lauf.netz = { datei: dateien.get("stl")!.pfad, toleranz: await feinToleranz() };
    for (const f of fall.roundtrip) {
      const d = dateien.get(f);
      if (!d) continue;
      const t = performance.now();
      try {
        await rufen("projekt.neu", { verwerfen: true });
        if (f === "3mf") await haupt.oeffnen(d.pfad);
        else await haupt.importieren(d.pfad, f === "stl" ? { einheit: "mm", teile: "einzeln" } : {});
        lauf.roundtrip.push({ format: f, ok: true, mass: await messenSzene(), bytes: d.bytes, ms: Math.round(performance.now() - t) });
      } catch (e) {
        lauf.roundtrip.push({ format: f, ok: false, fehler: `Import: ${text(e)}`, bytes: d.bytes, ms: Math.round(performance.now() - t) });
      }
    }
    lauf.ms.roundtrip = Math.round(performance.now() - t3);
    console.error(`  · ${fall.name} (${kernArt}) ${lauf.ms.spielen + lauf.ms.messen + lauf.ms.roundtrip} ms`);
  }
  await rufen("projekt.neu", { verwerfen: true });
  sichern();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`oracle-arbeiter: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exit(2);
  },
);
