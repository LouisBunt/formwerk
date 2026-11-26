// Ein mitgeliefertes Zell-Plugin (plugins/<id>/plugin.js) in Node laden – für Tests, die seinen Erzeuger über den
// echten Befehl brauchen. Derselbe Weg wie in der App, nur ohne iframe und Worker: die Laufzeit der Zelle
// (electron/zelle/laufzeit.js) läuft im selben Prozess am anderen Ende eines MessageChannel, davor stehen die echte
// Leitung, der Vermittler und die Brücke. Die Zelle selbst (Herkunft, CSP, Worker) prüfen e2e/zelle.spec.ts und
// e2e/bruecke.spec.ts.
//   const entladen = await zellenPluginLaden("vase");
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { type ZellenSeite, zellenPluginAnmelden } from "../src/plugins/bruecke.ts";
import { Leitung, MITGELIEFERT_RAHMEN, type ZellenPort } from "../src/plugins/leitung.ts";

const LAUFZEIT = join("electron", "zelle", "laufzeit.js");

// Auch aus einem Vite-SSR-Bündel (.ui-test/…) heraus: so weit nach oben, bis die Laufzeit der Zelle daneben liegt.
function wurzel(): string {
  let ordner = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(ordner, LAUFZEIT))) return ordner;
    ordner = dirname(ordner);
  }
  return process.cwd();
}

export const pluginOrdner = (id: string): string => join(wurzel(), "plugins", id);

let lfd = 0;

/** Meldet ab und beendet die Zelle; `leitung.offen` zählt laufende Rufe (Tests warten darauf). */
export type Entladen = (() => void) & { readonly leitung: Leitung };

/** Lädt plugins/<id> und meldet seine Erzeuger und Befehle an. Der Rückgabewert meldet ab und beendet die Zelle. */
export async function zellenPluginLaden(id: string): Promise<Entladen> {
  const ordner = pluginOrdner(id);
  const manifest = JSON.parse(readFileSync(join(ordner, "plugin.json"), "utf8")) as { id: string; name: string; version?: string };
  if (manifest.id !== id) throw new Error(`plugins/${id}/plugin.json nennt die Id „${manifest.id}“`);
  return zellenPluginAusCode({ ...manifest, code: readFileSync(join(ordner, "plugin.js"), "utf8"), mitgeliefert: true });
}

/** Wie zellenPluginLaden, aber mit Code aus dem Test (z. B. eine Probe für neue Zellen-Funktionen). */
export async function zellenPluginAusCode(o: { id: string; name: string; version?: string; code: string; mitgeliefert?: boolean }): Promise<Entladen> {
  const { id, code } = o;
  const manifest = { name: o.name, ...(o.version !== undefined && { version: o.version }) };
  const quelle = readFileSync(join(wurzel(), LAUFZEIT), "utf8");
  const zellenLaufzeit = new Function(`${quelle}\nreturn zellenLaufzeit;`)() as (probe: { port: MessagePort; laden: () => Promise<unknown>; quelle?: string }) => Promise<void>;

  const { port1, port2 } = new MessageChannel();
  // Mitgelieferte wie in der App (wirt.ts pluginLaden und Zelle): größere Mengen, längere Kappe, Absagen des Kerns ohne
  // Stelle in plugin.js
  const leitung = new Leitung(port1 as unknown as ZellenPort, { ...(o.mitgeliefert && { grenzen: { ...MITGELIEFERT_RAHMEN.grenzen }, fristen: { ...MITGELIEFERT_RAHMEN.fristen }, kernFehlerOhneOrt: true }), beiStoerung: (art, text) => console.error(`Plugin „${id}“ gestört (${art}): ${text}`) });
  const url = `data:text/javascript;base64,${Buffer.from(`${code}\n// ${++lfd}`).toString("base64")}`;
  void zellenLaufzeit({ port: port2, laden: () => import(/* @vite-ignore */ url), quelle: url });
  try {
    await leitung.bereit;
  } catch (e) {
    leitung.schliessen();
    port2.close();
    throw e;
  }

  // Die Ports halten den Prozess nur während eines Rufs am Leben – kein Test muss das Plugin eigens entladen.
  let rufe = 0;
  port1.unref();
  port2.unref();
  const halten = async <T>(f: () => Promise<T>): Promise<T> => {
    if (rufe++ === 0) {
      port1.ref();
      port2.ref();
    }
    try {
      return await f();
    } finally {
      if (--rufe === 0) {
        port1.unref();
        port2.unref();
      }
    }
  };
  const zelle: ZellenSeite = {
    plugin: { id, name: manifest.name, ...(manifest.version !== undefined && { version: manifest.version }), mitgeliefert: o.mitgeliefert ?? false },
    beschreibungen: () => leitung.bereit,
    plan: (art, p) => halten(() => leitung.plan(art, p)),
    fragen: (art, p) => halten(() => leitung.fragen(art, p)),
    normalisieren: (art, p) => halten(() => leitung.normalisieren(art, p)),
    bauen: (art, plan, o) => {
      if (!o?.kern) throw new Error("zellenPluginLaden: bauen braucht einen Kern");
      return halten(() => leitung.bauen(art, plan, { kern: o.kern!, signal: o.signal, stufe: o.stufe, cache: o.cache, fortschritt: o.fortschritt }));
    },
  };
  let abmelden: () => void;
  try {
    abmelden = await zellenPluginAnmelden(zelle);
  } catch (e) {
    leitung.schliessen();
    port2.close();
    throw e;
  }
  const entladen = () => {
    abmelden();
    leitung.schliessen();
    port2.close();
  };
  return Object.assign(entladen, { leitung });
}
