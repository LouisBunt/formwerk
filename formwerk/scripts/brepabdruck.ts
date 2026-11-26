// Abdruck einer Form aus ihrem BREP-Text (Anfrage schreiben, Format „brep-text“): alles, was die Form ausmacht – Kurven,
// Kurven auf Flächen, Flächen, Toleranzen, Orte und der Aufbau aus Teilformen –, Zeichen für Zeichen. Zwei Dinge gehören
// nicht dazu und werden herausgenommen, damit der Vergleich „ist das noch dieselbe Form?“ nicht an ihnen hängt:
// - das Dreiecksnetz. Der WASM-Kern vernetzt eine Form an Ort und Stelle und lässt das Netz an ihr hängen; der native
//   Kern vernetzt eine Kopie und schreibt ohnehin ohne Netz. Abschnitte Polygon3D, PolygonOnTriangulations und
//   Triangulations, an Kanten die Darstellungen 5 bis 7, an Flächen die Zeile „2 n“. Ein Netz bringt eigene Orte in die
//   Ortstabelle mit; darum steht im Abdruck an jeder Stelle der Ort selbst statt seiner Nummer, die Tabelle entfällt.
// - die ersten drei Kennzeichen jeder Teilform (frei, geändert, geprüft). Sie sind Buchführung von OpenCascade: „frei“
//   erlischt, sobald eine Form Teil einer anderen wird (ein Körper im Verbund für den Export, eine Kurve in einer
//   Fläche), „geprüft“ erlischt mit jedem Schreibzugriff. Was ein Schreibzugriff ändert, steht selbst im Text. Die
//   übrigen vier (orientierbar, geschlossen, unendlich, konvex) beschreiben die Form und bleiben.
// Aufbau des Texts: BRepTools_ShapeSet von OpenCascade, Fassung 3 (auch 1; Fassung 2 schreibt zu jeder Kurve auf einer
// Fläche eine weitere Zeile). Ist er nicht zu erkennen, gilt der Text unverändert als Abdruck – dann zählt jeder
// Unterschied.

const ARTEN = new Set(["Ve", "Ed", "Wi", "Fa", "Sh", "So", "CS", "Co"]);
const ABSCHNITTE = ["Locations", "Curve2ds", "Curves", "Polygon3D", "PolygonOnTriangulations", "Surfaces", "Triangulations", "TShapes"] as const;
type Abschnitt = (typeof ABSCHNITTE)[number];

function abschnitte(zeilen: string[]): Record<Abschnitt, number> | null {
  const aus = {} as Record<Abschnitt, number>;
  let ab = 0;
  for (const name of ABSCHNITTE) {
    const kopf = new RegExp(`^${name} \\d+\\s*$`);
    const i = zeilen.findIndex((l, j) => j >= ab && kopf.test(l));
    if (i < 0) return null;
    aus[name] = i;
    ab = i + 1;
  }
  return aus;
}

// Ortstabelle: „1“ und drei Zeilen (eine Bewegung) oder „2 i p … 0“ (Produkt früherer Orte hoch p). Jeder Ort
// ausgeschrieben, Nummer 0 ist „kein Ort“; null: nicht der erwartete Aufbau.
function orte(zeilen: string[]): string[] | null {
  const aus = ["0"];
  for (let i = 0; i < zeilen.length; ) {
    const t = zeilen[i].trim().split(/\s+/);
    if (t.length === 1 && t[0] === "1" && i + 3 < zeilen.length) {
      aus.push(`[${zeilen.slice(i + 1, i + 4).map((l) => l.trim().split(/\s+/).join(" ")).join(" | ")}]`);
      i += 4;
    } else if (t[0] === "2" && t.length % 2 === 0 && t[t.length - 1] === "0") {
      const teile: string[] = [];
      for (let j = 1; j + 1 < t.length; j += 2) {
        const ort = aus[Number(t[j])];
        if (ort === undefined) return null;
        teile.push(`${ort}^${t[j + 1]}`);
      }
      aus.push(`(${teile.join(" ")})`);
      i++;
    } else return null;
  }
  return aus;
}

/** Abdruck ohne Netz; die Buchführungs-Kennzeichen nur mit `kennzeichen`. */
export function brepAbdruck(text: string, kennzeichen = false): string {
  const z = text.split("\n");
  const a = abschnitte(z);
  if (!a || !z.slice(0, a.Locations).some((l) => /CASCADE Topology V[13],/.test(l))) return text;
  const ort = orte(z.slice(a.Locations + 1, a.Curve2ds));
  if (!ort) return text;
  let ok = true;
  // Zeile mit ausgeschriebenen Orten an den genannten Stellen
  const mitOrten = (zeile: string, stellen: number[]): string => {
    const t = zeile.trim().split(/\s+/);
    for (const s of stellen) {
      const o = ort[Number(t[s])];
      if (o === undefined) ok = false;
      else t[s] = o;
    }
    return t.join(" ");
  };
  // Teilformen einer Zeile: Paare aus Richtung mit Nummer und Ort, am Ende der Liste „*“
  const teilformen = (zeile: string): string => {
    const t = zeile.trim().split(/\s+/).filter((x) => x !== "");
    return mitOrten(zeile, t.flatMap((x, i) => (x !== "*" && i % 2 === 1 ? [i] : [])));
  };
  const aus = [...z.slice(0, a.Locations), ...z.slice(a.Curve2ds, a.Polygon3D), "Polygon3D 0", "PolygonOnTriangulations 0", ...z.slice(a.Surfaces, a.Triangulations), "Triangulations 0", "", z[a.TShapes]];
  let i = a.TShapes + 1;
  while (i < z.length && ARTEN.has(z[i].trim())) {
    const art = z[i].trim();
    aus.push(z[i++]);
    if (art === "Ve") {
      // Toleranz, Punkt, Darstellungen (Ort zuletzt) bis „0 0“
      while (i < z.length) {
        const t = z[i].trim().split(/\s+/);
        aus.push(t.length >= 4 ? mitOrten(z[i], [t.length - 1]) : z[i]);
        if (z[i++].trim() === "0 0") break;
      }
    } else if (art === "Ed") {
      aus.push(z[i++]); // Toleranz und drei Kennzahlen der Kante
      while (i < z.length) {
        const t = z[i].trim();
        // 1 Kurve, 2 Kurve auf einer Fläche, 3 auf einer geschlossenen Fläche, 4 Übergang; 5 bis 7: Polygone des Netzes
        if (t[0] === "1") aus.push(mitOrten(z[i], [2]));
        else if (t[0] === "2") aus.push(mitOrten(z[i], [3]));
        else if (t[0] === "3") aus.push(mitOrten(z[i], [4]));
        else if (t[0] === "4") aus.push(mitOrten(z[i], [3, 5]));
        else if (t === "0") aus.push(z[i]);
        else if (!/^[567]\s/.test(t)) ok = false;
        i++;
        if (t === "0") break;
      }
    } else if (art === "Fa") {
      aus.push(mitOrten(z[i++], [3]));
      // mit Netz steht „2 n“ an der Stelle der Leerzeile
      if (i < z.length && /^2\s+\d+$/.test(z[i].trim())) z[i] = "";
    }
    if (i < z.length && z[i] === "") aus.push(z[i++]);
    if (i >= z.length || !/^[01]{7}$/.test(z[i])) return text;
    aus.push(kennzeichen ? z[i] : `___${z[i].slice(3)}`);
    i++;
    while (i < z.length) {
      aus.push(teilformen(z[i]));
      if (z[i++].trimEnd().endsWith("*")) break;
    }
  }
  // danach die Wurzel: Richtung mit Nummer und Ort
  for (; i < z.length; i++) aus.push(z[i].trim() === "" ? z[i] : teilformen(z[i]));
  return ok ? aus.join("\n") : text;
}

/** Nur die Netz-Abschnitte einer geschriebenen Form – zum Unterscheiden, was außer dem Abdruck anders ist. */
export function brepNetz(text: string): string {
  const z = text.split("\n");
  const a = abschnitte(z);
  return a ? [...z.slice(a.Polygon3D, a.Surfaces), ...z.slice(a.Triangulations, a.TShapes)].join("\n") : "";
}

function zahlen(z: string[]): Record<string, number> {
  const aus: Record<string, number> = {};
  for (const l of z) {
    const m = /^(\w+) (\d+)\s*$/.exec(l);
    if (m && (ABSCHNITTE as readonly string[]).includes(m[1])) aus[m[1]] = Number(m[2]);
  }
  return aus;
}

// Je Kante: Toleranzzeile und die Arten ihrer Darstellungen (1 Kurve, 2/3 Kurve auf einer Fläche, 4 Übergang)
function kanten(z: string[]): string[] {
  const aus: string[] = [];
  for (let i = z.findIndex((l) => /^TShapes \d+/.test(l)) + 1; i > 0 && i < z.length; i++) {
    if (z[i].trim() !== "Ed") continue;
    const kopf = z[i + 1]?.trim() ?? "";
    let arten = "";
    let j = i + 2;
    for (; j < z.length && z[j].trim() !== "0"; j++) arten += z[j].trim()[0];
    aus.push(`${kopf} · ${arten}`);
    i = j;
  }
  return aus;
}

const NAMEN: Record<string, string> = { Curve2ds: "Kurven auf Flächen", Curves: "Kurven", Surfaces: "Flächen (Geometrie)", TShapes: "Teilformen" };

/** Was sich zwischen zwei Abdrücken geändert hat, in einem Satz – für die Meldung eines Tests. */
export function brepUnterschied(vorher: string, nachher: string): string {
  if (vorher === nachher) return "gleich";
  const a = vorher.split("\n"), b = nachher.split("\n");
  const za = zahlen(a), zb = zahlen(b);
  const teile: string[] = [];
  for (const [kopf, name] of Object.entries(NAMEN)) if (za[kopf] !== zb[kopf]) teile.push(`${name} ${za[kopf]} → ${zb[kopf]}`);
  const ka = kanten(a), kb = kanten(b);
  const anders = ka.length === kb.length ? ka.flatMap((k, i) => (k === kb[i] ? [] : [i])) : [];
  if (anders.length) teile.push(`${anders.length} Kante${anders.length === 1 ? "" : "n"} mit anderer Toleranz oder anderen Darstellungen (Kante ${anders[0] + 1}: „${ka[anders[0]]}“ → „${kb[anders[0]]}“)`);
  const i = a.findIndex((l, j) => l !== b[j]);
  const erste = i < 0 ? a.length : i;
  teile.push(`erste abweichende Zeile ${erste + 1}: „${(a[erste] ?? "").slice(0, 60)}“ → „${(b[erste] ?? "").slice(0, 60)}“`);
  return `${vorher.length} → ${nachher.length} Zeichen; ${teile.join("; ")}`;
}
