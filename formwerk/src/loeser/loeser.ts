import type { Eckoptionen, Ergebnis, Fehler, Id, Modell, Position, Profilergebnis } from './typen.ts'
import initialisieren, * as wasm from './wasm/skizzenloeser.js'

let bereit = false
let ladevorgang: Promise<void> | undefined

/** Einmal laden, danach laufen alle Operationen synchron. Fehlgeschlagene Ladevorgänge sind wiederholbar. */
export function laden(): Promise<void> {
  if (bereit) return Promise.resolve()
  if (ladevorgang) return ladevorgang
  ladevorgang = (async () => {
    const url = new URL('./wasm/skizzenloeser_bg.wasm', import.meta.url)
    if (url.protocol === 'file:') {
      // Der variable Import verhindert, dass Vite Node-Module in die Browser-App zieht.
      const modul = 'node:fs/promises'
      const { readFile } = await import(/* @vite-ignore */ modul) as {
        readFile: (pfad: URL) => Promise<Uint8Array<ArrayBuffer>>
      }
      await initialisieren({ module_or_path: await readFile(url) })
    } else {
      await initialisieren({ module_or_path: url })
    }
    bereit = true
  })().catch((fehler: unknown) => {
    ladevorgang = undefined
    throw fehler
  })
  return ladevorgang
}

function aufrufen<T>(funktion: () => string, ersatz: (fehler: Fehler) => T): T {
  if (!bereit) return ersatz({ code: 'nicht_geladen', meldung: 'Zuerst await laden() aufrufen.', ids: [] })
  try {
    return JSON.parse(funktion()) as T
  } catch (ursache) {
    return ersatz({ code: 'schnittstelle', meldung: String(ursache), ids: [] })
  }
}

function ergebnis(modell: Modell, funktion: () => string): Ergebnis {
  const antwort = aufrufen<Ergebnis>(funktion, fehler => fehlgeschlagen(modell, fehler))
  return Object.assign({ modell, freiheitsgrade: 0, elemente: [], widerspruechlich: [], ueberzaehlig: [] }, antwort)
}

function fehlgeschlagen(modell: Modell, fehler: Fehler): Ergebnis {
  return { ok: false, modell, status: 'fehler', freiheitsgrade: 0, elemente: [],
    widerspruechlich: [], ueberzaehlig: [], fehler }
}

export function loesen(modell: Modell): Ergebnis {
  return ergebnis(modell, () => wasm.loesen(JSON.stringify(modell)))
}

/** Ein Punkt oder eine Kurve wird zum Ziel bewegt; bestehende Bedingungen bleiben erhalten. */
export function ziehen(modell: Modell, element: Id, ziel: Position): Ergebnis {
  return ergebnis(modell, () => wasm.ziehen(JSON.stringify(modell), element, JSON.stringify(ziel)))
}

export function profile(modell: Modell): Profilergebnis {
  const antwort = aufrufen<Profilergebnis>(() => wasm.profile(JSON.stringify(modell)),
    fehler => ({ ok: false, profile: [], fehler }))
  return Object.assign({ profile: [] }, antwort)
}

/** kontur nennt die Kurven-Ids eines geschlossenen Umrisses; Abstand in mm, vorzeichenbehaftet. */
export function versatz(modell: Modell, kontur: Id[], abstand: number): Ergebnis {
  return ergebnis(modell, () => wasm.versatz(JSON.stringify(modell), JSON.stringify(kontur), abstand))
}

/** Rundung oder Fase zwischen den beiden Linien am gemeinsamen Punkt. */
export function ecke(modell: Modell, punkt: Id, optionen: Eckoptionen): Ergebnis {
  return ergebnis(modell, () => wasm.ecke(JSON.stringify(modell), punkt, JSON.stringify(optionen)))
}

export type * from './typen.ts'
export { erkennen } from './erkennen.ts'
