// Kleiner XML-Leser für 3MF, AMF und SVG: Node hat keinen DOMParser, und die Formate brauchen nur Elemente,
// Attribute und Text. Kein DTD, keine Entitäten außer den fünf vordefinierten und Zeichenreferenzen. CDATA wird als Text
// gelesen, Kommentare und Verarbeitungsanweisungen übersprungen. Namensräume bleiben im Namen („p:path“); lokal() schneidet
// den Präfix ab.

import { tr } from "../sprache/sprache.ts";

export interface XmlKnoten {
  name: string;
  attr: Record<string, string>;
  kinder: XmlKnoten[];
  text: string; // zusammengefügter Text direkt in diesem Element
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export function entitaeten(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e];
  });
}

export function attribute(s: string): Record<string, string> {
  const a: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s=/]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[m[1]] = entitaeten(m[3] ?? m[4] ?? "");
  return a;
}

export const lokal = (name: string) => name.slice(name.indexOf(":") + 1);

export function xmlLesen(text: string, wo = "XML"): XmlKnoten {
  const wurzel: XmlKnoten = { name: "#dokument", attr: {}, kinder: [], text: "" };
  const stapel: XmlKnoten[] = [wurzel];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<(\/?)([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/gy;
  let m: RegExpExecArray | null;
  while (re.lastIndex < text.length && (m = re.exec(text))) {
    const oben = stapel[stapel.length - 1];
    if (m[1] !== undefined) oben.text += m[1];
    else if (m[6] !== undefined) {
      if (stapel.length > 1) oben.text += entitaeten(m[6]);
    } else if (m[3] !== undefined) {
      if (m[2] === "/") {
        if (stapel.length <= 1 || oben.name !== m[3]) throw fehler(tr`${wo}: </${m[3]}> passt nicht`);
        stapel.pop();
      } else {
        const k: XmlKnoten = { name: m[3], attr: attribute(m[4]), kinder: [], text: "" };
        oben.kinder.push(k);
        if (m[5] !== "/") stapel.push(k);
      }
    }
  }
  if (re.lastIndex < text.length && text.slice(re.lastIndex).trim()) throw fehler(tr`${wo}: unlesbar ab Zeichen ${re.lastIndex}`);
  if (stapel.length > 1) throw fehler(tr`${wo}: <${stapel[stapel.length - 1].name}> nicht geschlossen (Datei abgeschnitten?)`);
  if (!wurzel.kinder.length) throw fehler(tr`${wo}: kein Element gefunden`);
  return wurzel;
}

// Erstes/alle Kinder mit lokalem Namen
export const kind = (k: XmlKnoten, name: string) => k.kinder.find((x) => lokal(x.name) === name);
export const kinderMit = (k: XmlKnoten, name: string) => k.kinder.filter((x) => lokal(x.name) === name);
export function* alle(k: XmlKnoten, name: string): Generator<XmlKnoten> {
  for (const x of k.kinder) {
    if (lokal(x.name) === name) yield x;
    yield* alle(x, name);
  }
}
