// Werkstoff-Zuweisung (objekt.werkstoff) und Stückliste / BOM (messen.stueckliste) für Körper, Netzkörper & Instanzen.

import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { masseInGramm, masseText, netzVolumenUndSchwerpunkt, WERKSTOFFE, werkstoffVon } from "../daten/werkstoffe.ts";
import type { KernV2, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { plattform } from "../plattform.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { instanzBlaetter, type BlattObjekt } from "../szene/komponenten.ts";
import { mitObjekt, type Szene, type SzObjekt } from "../szene/szene.ts";
import { weltHuelle } from "./masse.ts";

export const WERKSTOFF_ID = "objekt.werkstoff";
export const STUECKLISTE_ID = "messen.stueckliste";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const detAbs = (m: Matrix4) =>
  Math.abs(m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]));

export interface StuecklistenPosition {
  pos: number;
  name: string;
  anzahl: number;
  masseMm: [number, number, number];
  volumenCm3: number;
  werkstoffName: string;
  einzelMasseG: number | null;
  gesamtMasseG: number | null;
}

export interface StuecklistenBericht {
  positionen: StuecklistenPosition[];
  teileGesamt: number;
  volumenGesamtCm3: number;
  masseGesamtG: number | null;
}

function netzBox(positionen: Float32Array, m: Matrix4): [number, number, number] {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positionen.length; i += 3) {
    const x = positionen[i], y = positionen[i + 1], z = positionen[i + 2];
    const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
    if (wx < min[0]) min[0] = wx;
    if (wy < min[1]) min[1] = wy;
    if (wz < min[2]) min[2] = wz;
    if (wx > max[0]) max[0] = wx;
    if (wy > max[1]) max[1] = wy;
    if (wz > max[2]) max[2] = wz;
  }
  return Number.isFinite(min[0]) ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0, 0, 0];
}

export async function stuecklisteBerechnen(
  kern: KernV2,
  szene: Szene,
  ziele?: readonly string[],
  signal?: AbortSignal,
): Promise<StuecklistenBericht> {
  const eintraege: { objekt: BlattObjekt; platzierung: Matrix4; schluesselQuelle?: string }[] = [];
  const liste = ziele?.length
    ? ziele.map((id) => szene.objekte.get(id)).filter((o): o is SzObjekt => !!o)
    : [...szene.objekte.values()].filter((o) => o.sichtbar);

  for (const o of liste) {
    if (o.art === "koerper" || o.art === "netz") {
      eintraege.push({ objekt: o, platzierung: o.platzierung, schluesselQuelle: o.id });
    } else if (o.art === "instanz") {
      for (const b of instanzBlaetter(szene, o)) {
        eintraege.push({ objekt: b.objekt, platzierung: b.platzierung, schluesselQuelle: b.objekt.id });
      }
    }
  }

  const gruppen = new Map<
    string,
    { name: string; anzahl: number; masseMm: [number, number, number]; volumenCm3: number; werkstoffName: string; einzelMasseG: number | null }
  >();

  for (const { objekt: o, platzierung: m, schluesselQuelle } of eintraege) {
    let masseMm: [number, number, number] = [0, 0, 0];
    let volMm3 = 0;
    if (o.art === "koerper") {
      const info = await kern.anfrage("info", { handle: o.handle }, { signal });
      const h = weltHuelle(info, m);
      masseMm = [h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]];
      volMm3 = info.volumen * detAbs(m);
    } else {
      masseMm = netzBox(o.netz.positionen, m);
      volMm3 = netzVolumenUndSchwerpunkt(o.netz.positionen, o.netz.indizes, m)?.volumenMm3 ?? 0;
    }
    const volumenCm3 = volMm3 / 1000;
    const w = o.werkstoff;
    const werkstoffName = w ? (w.name ?? werkstoffVon(w.id)?.name ?? w.id) : "—";
    const einzelMasseG = w && volMm3 > 0 ? masseInGramm(volMm3, w.dichte) : null;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const sortMasse = [...masseMm].map(r1).sort((a, b) => a - b).join("x");
    const key = schluesselQuelle ? `id:${schluesselQuelle}|${sortMasse}|${r1(volMm3)}|${w?.id ?? ""}` : `${o.name}|${sortMasse}|${w?.id ?? ""}`;
    const da = gruppen.get(key);
    if (da) da.anzahl++;
    else gruppen.set(key, { name: o.name, anzahl: 1, masseMm, volumenCm3, werkstoffName, einzelMasseG });
  }

  let pos = 1;
  let teileGesamt = 0;
  let volumenGesamtCm3 = 0;
  let masseSumme = 0;
  let hatMasse = false;
  const positionen: StuecklistenPosition[] = [];
  for (const g of gruppen.values()) {
    const gesamtMasseG = g.einzelMasseG !== null ? g.einzelMasseG * g.anzahl : null;
    if (gesamtMasseG !== null) {
      masseSumme += gesamtMasseG;
      hatMasse = true;
    }
    teileGesamt += g.anzahl;
    volumenGesamtCm3 += g.volumenCm3 * g.anzahl;
    positionen.push({
      pos: pos++,
      name: g.name,
      anzahl: g.anzahl,
      masseMm: g.masseMm,
      volumenCm3: g.volumenCm3,
      werkstoffName: g.werkstoffName,
      einzelMasseG: g.einzelMasseG,
      gesamtMasseG,
    });
  }
  return { positionen, teileGesamt, volumenGesamtCm3, masseGesamtG: hatMasse ? masseSumme : null };
}

const fmt = (v: number, s = 1) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });

export function stuecklisteMarkdown(b: StuecklistenBericht): string {
  const kopf = [
    `| ${tr("Pos.")} | ${tr("Teil")} | ${tr("Anzahl")} | ${tr("Maße (mm)")} | ${tr("Volumen (cm³)")} | ${tr("Werkstoff")} | ${tr("Einzelmasse")} | ${tr("Gesamtmasse")} |`,
    "|---:|---|---:|---|---:|---|---:|---:|",
  ];
  const zeilen = b.positionen.map((p) => {
    const masseStr = p.masseMm.map((v) => fmt(v, 1)).join(" × ");
    return `| ${p.pos} | ${p.name} | ${p.anzahl} | ${masseStr} | ${fmt(p.volumenCm3, 2)} | ${p.werkstoffName} | ${p.einzelMasseG !== null ? masseText(p.einzelMasseG) : "—"} | ${p.gesamtMasseG !== null ? masseText(p.gesamtMasseG) : "—"} |`;
  });
  const fuss = `\n${tr`Gesamt: ${b.teileGesamt} Teile · ${fmt(b.volumenGesamtCm3, 2)} cm³`}${b.masseGesamtG !== null ? ` · ${masseText(b.masseGesamtG)}` : ""}\n`;
  return [...kopf, ...zeilen].join("\n") + fuss;
}

export function stuecklisteCsv(b: StuecklistenBericht): string {
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const zeilen = [
    [tr("Pos."), tr("Teil"), tr("Anzahl"), tr("Breite (mm)"), tr("Tiefe (mm)"), tr("Höhe (mm)"), tr("Volumen (cm³)"), tr("Werkstoff"), tr("Einzelmasse (g)"), tr("Gesamtmasse (g)")].map(esc).join(";"),
    ...b.positionen.map((p) =>
      [
        String(p.pos),
        p.name,
        String(p.anzahl),
        p.masseMm[0].toFixed(2),
        p.masseMm[1].toFixed(2),
        p.masseMm[2].toFixed(2),
        p.volumenCm3.toFixed(3),
        p.werkstoffName,
        p.einzelMasseG !== null ? p.einzelMasseG.toFixed(2) : "",
        p.gesamtMasseG !== null ? p.gesamtMasseG.toFixed(2) : "",
      ]
        .map(esc)
        .join(";"),
    ),
  ];
  return zeilen.join("\n") + "\n";
}

// ── Befehl: Werkstoff zuweisen (objekt.werkstoff) ────────────────────────────────────────────────────────
async function werkstoffBefehl(k: Kontext) {
  const z = k.zustand();
  const ziele = z.auswahl.objekte
    .map((id) => z.szene.objekte.get(id))
    .filter((o): o is BlattObjekt => o?.art === "koerper" || o?.art === "netz");
  if (!ziele.length) throw fehler(tr("Erst mindestens einen Körper wählen"));
  const par = k.parameter as { werkstoff?: string | null; dichte?: number; name?: string } | undefined;

  const anwenden = (id: string | null, dichte?: number, name?: string) => {
    let s = k.zustand().szene;
    const eintrag = id ? werkstoffVon(id) : undefined;
    const neuWerkstoff =
      id === null || id === "keiner"
        ? undefined
        : eintrag
          ? { id: eintrag.id, name: eintrag.name, dichte: eintrag.dichte }
          : dichte && dichte > 0
            ? { id, name: name || id, dichte }
            : undefined;
    if (id && id !== "keiner" && !neuWerkstoff) throw fehler(tr`Unbekannter Werkstoff „${id}“`);
    for (const o of ziele) {
      if (o.gesperrt) continue;
      const { werkstoff: _alt, ...rest } = o;
      void _alt;
      s = mitObjekt(s, (neuWerkstoff ? { ...rest, werkstoff: neuWerkstoff } : rest) as SzObjekt);
    }
    k.uebernehmen(neuWerkstoff ? tr`Werkstoff ${neuWerkstoff.name ?? neuWerkstoff.id}` : tr("Werkstoff entfernt"), { szene: s, auswahl: k.zustand().auswahl });
  };

  if (par && "werkstoff" in par) {
    anwenden(par.werkstoff ?? null, par.dichte, par.name);
    return;
  }

  let wahl = ziele[0].werkstoff?.id ?? "pla";
  const gruppe = (): WahlGruppe => ({
    id: "werkstoff",
    name: tr("Werkstoff"),
    taste: "w",
    kompakt: true,
    optionen: [
      { wert: "keiner", name: tr("Kein Werkstoff"), an: wahl === "keiner" },
      ...WERKSTOFFE.map((w) => ({ wert: w.id, name: `${w.name} (${w.dichte} g/cm³)`, an: wahl === w.id })),
    ],
  });
  for (;;) {
    const r = await k.frage({
      hinweis: tr("Werkstoff für gewählte Teile wählen, Enter übernimmt"),
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      gruppen: [gruppe()],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "werkstoff") wahl = r.wert;
      continue;
    }
    if (r.art === "fertig") {
      anwenden(wahl === "keiner" ? null : wahl);
      return;
    }
  }
}

// ── Befehl: Stückliste / BOM (messen.stueckliste) ────────────────────────────────────────────────────────
async function stuecklisteBefehl(k: Kontext) {
  const par = k.parameter as { format?: "csv" | "markdown"; umfang?: "sichtbar" | "auswahl" | "alle" } | undefined;
  let format: "csv" | "markdown" = par?.format ?? "csv";
  const z0 = k.zustand();
  const hatAuswahl = z0.auswahl.objekte.length > 0;
  let umfang: "sichtbar" | "auswahl" | "alle" = par?.umfang ?? (hatAuswahl ? "auswahl" : "sichtbar");

  const idsFuer = (u: "sichtbar" | "auswahl" | "alle") => {
    const z = k.zustand();
    if (u === "auswahl") return z.auswahl.objekte;
    if (u === "alle") return [...z.szene.objekte.keys()];
    return undefined;
  };

  const ausfuehrenExport = async () => {
    const bericht = await stuecklisteBerechnen(k.kern, k.zustand().szene, idsFuer(umfang), k.signal);
    if (!bericht.positionen.length) throw fehler(tr("Keine Teile für die Stückliste vorhanden"));
    const inhalt = format === "csv" ? stuecklisteCsv(bericht) : stuecklisteMarkdown(bericht);
    if (k.quelle === "nutzer") {
      const endung = format === "csv" ? "csv" : "md";
      const ziel = await plattform.speichern(`stueckliste.${endung}`, new TextEncoder().encode(inhalt), null);
      if (ziel) {
        meldung.value = {
          text: tr`Stückliste gespeichert (${bericht.positionen.length} Positionen, ${bericht.teileGesamt} Teile${bericht.masseGesamtG !== null ? `, ${masseText(bericht.masseGesamtG)}` : ""})`,
          art: "info",
        };
      }
      return;
    }
    meldung.value = {
      text: tr`Stückliste: ${bericht.positionen.length} Positionen, ${bericht.teileGesamt} Teile${bericht.masseGesamtG !== null ? `, ${masseText(bericht.masseGesamtG)}` : ""}`,
      art: "info",
    };
  };

  if (par?.format || k.quelle !== "nutzer") return ausfuehrenExport();

  for (;;) {
    const bericht = await stuecklisteBerechnen(k.kern, k.zustand().szene, idsFuer(umfang), k.signal);
    const r = await k.frage({
      hinweis: tr("Stückliste (BOM) – Format und Umfang wählen, Enter speichert"),
      punkt: false,
      felder: [],
      fertigErlaubt: bericht.positionen.length > 0,
      info: [
        { name: tr("Positionen"), wert: String(bericht.positionen.length) },
        { name: tr("Teile gesamt"), wert: String(bericht.teileGesamt) },
        { name: tr("Volumen gesamt"), wert: `${fmt(bericht.volumenGesamtCm3, 2)} cm³` },
        ...(bericht.masseGesamtG !== null ? [{ name: tr("Gesamtmasse"), wert: masseText(bericht.masseGesamtG) }] : []),
      ],
      gruppen: [
        {
          id: "format",
          name: tr("Format"),
          taste: "f",
          optionen: [
            { wert: "csv", name: "CSV", an: format === "csv" },
            { wert: "markdown", name: "Markdown", an: format === "markdown" }, // sprache: fest
          ],
        },
        {
          id: "umfang",
          name: tr("Was"),
          taste: "w",
          optionen: [
            { wert: "sichtbar", name: tr("alles Sichtbare"), an: umfang === "sichtbar" },
            { wert: "auswahl", name: tr("Auswahl"), an: umfang === "auswahl", gesperrt: !hatAuswahl },
            { wert: "alle", name: tr("alles"), an: umfang === "alle" },
          ],
        },
      ],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "format") format = r.wert === "markdown" ? "markdown" : "csv";
      if (r.gruppe === "umfang" && (r.wert === "sichtbar" || r.wert === "auswahl" || r.wert === "alle")) umfang = r.wert;
      continue;
    }
    if (r.art === "fertig") return ausfuehrenExport();
  }
}

let angemeldet = false;
export function stuecklisteAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(WERKSTOFF_ID, werkstoffBefehl);
  ausfuehrungSetzen(STUECKLISTE_ID, stuecklisteBefehl);
}
