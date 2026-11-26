// Kennung des nativen Kerns: SHA-256 über die Quellen, aus denen gebaut wird (native/src/**, native/tests/** und
// CMakeLists.txt). Der Bau legt sie als Begleitdatei neben das Addon (formwerk_native.node.kennung.json) – zusammen mit
// der Prüfsumme des Addons und den gebündelten OpenCascade-Bibliotheken (Release/occt). Wer das Addon lädt oder
// paketiert, vergleicht alles mit dem Baum. So testet und paketiert niemand mit einem Kern, der nicht zu den Quellen
// passt – in Worktrees zeigt native/build oft als Symlink auf den Bau eines anderen Standes.
//
//   node kern2/kennung.mjs                                    Kennung der Quellen zeigen (und die des Standard-Addons)
//   node kern2/kennung.mjs --schreiben <addon> [--nativ <d>]  Begleitdatei schreiben (macht `npm run build` nach dem Bau;
//                                                             nach einem Bau von Hand selbst aufrufen). Nur, wenn der
//                                                             Bau-Ordner aus den Quellen unter <d> (Vorgabe: dieser Baum)
//                                                             eingerichtet wurde und keine Quelle jünger ist als das Addon
//   node kern2/kennung.mjs --pruefen [<addon>]                Exit 1 mit Grund, wenn Addon und Quellen nicht zusammenpassen
//
// FW_KERN_UNGEPRUEFT=1 schaltet die Prüfung ab (bewusst mit einem alten Bau arbeiten, z. B. beim Eingrenzen) – nicht
// beim Paketieren.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NATIV = fileURLToPath(new URL('..', import.meta.url));
export const STANDARD_ADDON = join(NATIV, 'build', 'Release', 'formwerk_native.node');
export const begleitdatei = addon => `${addon}.kennung.json`;
export const hatQuellen = (nativ = NATIV) => existsSync(join(nativ, 'src')) && existsSync(join(nativ, 'CMakeLists.txt'));

/** Das Addon, das ohne Angabe gilt: FW_ADDON_PATH (relativ zum Arbeitsverzeichnis), sonst native/build/Release. */
export const addonPfad = () => resolve(process.env.FW_ADDON_PATH || STANDARD_ADDON);

/** Die Quellen des Baus: Pfade relativ zu native/ (mit „/“), sortiert. */
export function quellDateien(nativ = NATIV) {
  const aus = [];
  const gehe = ordner => {
    for (const n of readdirSync(ordner)) {
      const p = join(ordner, n);
      if (statSync(p).isDirectory()) gehe(p);
      else aus.push(p);
    }
  };
  gehe(join(nativ, 'src'));
  if (existsSync(join(nativ, 'tests'))) gehe(join(nativ, 'tests')); // die C++-Tests (fwkern_test) entstehen im selben Bau
  aus.push(join(nativ, 'CMakeLists.txt'));
  return aus.map(p => relative(nativ, p).split(sep).join('/')).sort();
}

/** SHA-256 über Namen und Inhalt aller Quellen (Zeilenenden vereinheitlicht). */
export function quellKennung(nativ = NATIV) {
  const h = createHash('sha256');
  for (const d of quellDateien(nativ)) h.update(d).update('\0').update(readFileSync(join(nativ, d), 'utf8').replace(/\r\n/g, '\n')).update('\0');
  return h.digest('hex');
}

/** SHA-256 der Addon-Datei: bindet die Begleitdatei an genau diesen Bau (ein Neubau von Hand ohne Kennung fällt auf). */
export const addonSumme = addon => createHash('sha256').update(readFileSync(addon)).digest('hex');

/**
 * Die gebündelten OpenCascade-Bibliotheken neben dem Addon (Release/occt, occt-buendeln.mjs) als „name:größe“-Liste –
 * billig bei jedem Start zu prüfen; ein anderer OCCT-Stand hat andere Größen. Ohne Ordner: leere Liste.
 */
export function occtBestand(addon) {
  const ordner = join(dirname(addon), 'occt');
  if (!existsSync(ordner)) return [];
  return readdirSync(ordner).sort().map(n => `${n}:${statSync(join(ordner, n)).size}`);
}

/** Was der Bau neben das Addon gelegt hat – null, wenn nichts Lesbares da ist. */
export function gebautKennung(addon) {
  try {
    const d = JSON.parse(readFileSync(begleitdatei(addon), 'utf8'));
    return typeof d?.kennung === 'string' && /^[0-9a-f]{64}$/.test(d.kennung) ? d : null;
  } catch {
    return null;
  }
}

/**
 * Passt das Addon zu den Quellen in diesem Baum? { ok: true, addon, kennung } oder { ok: false, addon, grund, text }.
 * Ohne Quellen (Paket) gibt es nichts zu vergleichen – dann gilt, was der Bau dazugelegt hat.
 */
export function pruefen(addon = addonPfad(), nativ = NATIV) {
  const pfad = resolve(addon);
  if (process.env.FW_KERN_UNGEPRUEFT === '1') return { ok: true, addon: pfad, kennung: gebautKennung(pfad)?.kennung ?? null, ungeprueft: true };
  if (!hatQuellen(nativ)) return { ok: true, addon: pfad, kennung: gebautKennung(pfad)?.kennung ?? null };
  const nein = (grund, text) => ({ ok: false, addon: pfad, grund, text });
  const schreibRat = `nach einem Bau von Hand aus diesen Quellen: node ${join(nativ, 'kern2', 'kennung.mjs')} --schreiben ${pfad}`;
  if (!existsSync(pfad)) return nein('fehlt', `Der native Kern ist nicht gebaut (${pfad}). Bauen: npm run build:kern`);
  const soll = quellKennung(nativ);
  const ist = gebautKennung(pfad);
  if (!ist) return nein('ohne-kennung', `Der native Kern unter ${pfad} trägt keine Kennung – er ist älter als die Kern-Kennung oder aus anderen Quellen gebaut. Neu bauen (npm run build:kern), FW_ADDON_PATH auf den passenden Bau setzen oder ${schreibRat}`);
  if (ist.addon !== addonSumme(pfad)) return nein('anderes-addon', `Die Kennung neben ${pfad} gehört nicht zu dieser Datei – das Addon ist seitdem neu gebaut oder ersetzt worden. Neu bauen (npm run build:kern) oder ${schreibRat}`);
  if (JSON.stringify(ist.occt ?? []) !== JSON.stringify(occtBestand(pfad))) return nein('andere-bibliotheken', `Die OpenCascade-Bibliotheken neben ${pfad} (occt/) sind nicht mehr die des Baus. Neu bauen: npm run build:kern`);
  if (ist.kennung !== soll) return nein('anders', `Der native Kern unter ${pfad} passt nicht zu den Quellen (gebaut aus ${ist.kennung.slice(0, 12)}, Quellen ${soll.slice(0, 12)}). Neu bauen (npm run build:kern) oder FW_ADDON_PATH auf den passenden Bau setzen.`);
  return { ok: true, addon: pfad, kennung: soll };
}

// Aus welchem Quellordner wurde der Bau-Ordner eingerichtet? (CMakeCache.txt, zwei Ebenen über dem Addon: <bau>/Release/…)
function bauQuelle(addon) {
  try {
    const cache = readFileSync(join(dirname(dirname(realpathSync(addon))), 'CMakeCache.txt'), 'utf8');
    return /^CMAKE_HOME_DIRECTORY:INTERNAL=(.+)$/m.exec(cache)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Begleitdatei neben das Addon legen: es ist aus den Quellen unter `nativ` gebaut. Zwei Belege müssen stimmen, sonst
 * wird nichts geschrieben: der Bau-Ordner des Addons wurde aus genau diesem Quellordner eingerichtet (kein fremder Bau,
 * kein hineinkopiertes Addon), und keine Quelle ist jünger als das Addon (nichts nach dem Bau geändert).
 */
export function schreiben(addon, nativ = NATIV) {
  const pfad = resolve(addon);
  if (!existsSync(pfad)) throw new Error(`Addon fehlt: ${pfad}`);
  const quelle = bauQuelle(pfad);
  if (quelle === null) throw new Error(`Keine Kennung geschrieben: neben ${pfad} liegt kein CMake-Bau-Ordner (CMakeCache.txt) – ein kopiertes Addon lässt sich nicht zuordnen. Neu bauen: npm run build:kern`);
  if (realpathSync(quelle) !== realpathSync(nativ)) throw new Error(`Keine Kennung geschrieben: der Bau unter ${dirname(dirname(pfad))} stammt aus ${quelle}, nicht aus ${nativ}. Hier bauen (npm run build:kern) oder FW_ADDON_PATH auf einen eigenen Bau setzen.`);
  const quellen = quellDateien(nativ);
  const gebaut = statSync(pfad).mtimeMs;
  const juenger = quellen.filter(d => statSync(join(nativ, d)).mtimeMs > gebaut);
  if (juenger.length) throw new Error(`Keine Kennung geschrieben: ${juenger.length} Quelle(n) sind jünger als das Addon (${juenger.slice(0, 3).join(', ')}${juenger.length > 3 ? ', …' : ''}) – neu bauen.`);
  const daten = { kennung: quellKennung(nativ), quellen: quellen.length, addon: addonSumme(pfad), occt: occtBestand(pfad), gebaut: new Date(gebaut).toISOString() };
  writeFileSync(begleitdatei(pfad), `${JSON.stringify(daten, null, 2)}\n`);
  return daten;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const wert = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const nativ = wert('--nativ') ? resolve(wert('--nativ')) : NATIV;
  try {
    if (args.includes('--schreiben')) {
      const addon = wert('--schreiben');
      if (!addon || addon.startsWith('--')) throw new Error('Addon-Pfad fehlt.');
      const d = schreiben(addon, nativ);
      console.log(`Kern-Kennung ${d.kennung.slice(0, 12)} (${d.quellen} Quellen, ${d.occt.length} Bibliotheken) → ${begleitdatei(resolve(addon))}`);
    } else if (args.includes('--pruefen')) {
      const addon = wert('--pruefen');
      const p = pruefen(addon && !addon.startsWith('--') ? addon : undefined, nativ);
      if (!p.ok) {
        console.error(p.text);
        process.exit(1);
      }
      console.log(`Kern passt zu den Quellen: ${p.kennung?.slice(0, 12) ?? '(ohne Kennung)'}${p.ungeprueft ? ' – ungeprüft (FW_KERN_UNGEPRUEFT=1)' : ''} · ${p.addon}`);
    } else {
      console.log(`Quellen:  ${hatQuellen(nativ) ? quellKennung(nativ) : '(keine Quellen)'}`);
      console.log(`Addon:    ${gebautKennung(addonPfad())?.kennung ?? '(keine Kennung)'} · ${addonPfad()}`);
    }
  } catch (e) {
    console.error(`kennung: ${e.message}`);
    process.exit(1);
  }
}
