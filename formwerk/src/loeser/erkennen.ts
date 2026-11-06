import type { Bedingung, Erkennungstoleranz, Linie, Modell, Punkt, Vorschlag } from './typen.ts'

/**
 * Unverbindliche Vorschläge ohne Modelländerung. Abstand in mm, Winkel in Radiant.
 * Null-Linien werden übersprungen, vorhandene gleichartige Bedingungen nicht erneut angeboten.
 * Erzeugte IDs sind deterministisch und kollidieren nicht mit vorhandenen IDs.
 */
export function erkennen(modell: Modell, toleranz: Erkennungstoleranz = {}): Vorschlag[] {
  const abstand = toleranz.abstand ?? 0.1
  const winkel = toleranz.winkel ?? Math.PI / 90
  if (!Number.isFinite(abstand) || abstand < 0 || !Number.isFinite(winkel) || winkel < 0 || winkel > Math.PI / 4) return []
  const punkte = new Map(modell.punkte.map(p => [p.id, p]))
  const vergeben = new Set([...modell.punkte, ...modell.elemente, ...modell.bedingungen].map(e => e.id))
  const vorschlaege: Vorschlag[] = []
  const schluessel = (bedingung: Bedingung): string => {
    const { id: _id, ...inhalt } = bedingung
    // Für diese symmetrischen Beziehungen ist die Auswahlreihenfolge bedeutungslos.
    const daten = inhalt as Record<string, unknown>
    if (['deckungsgleich', 'parallel', 'rechtwinklig', 'tangential'].includes(bedingung.typ)) {
      if (typeof daten.a === 'string' && typeof daten.b === 'string' && daten.a > daten.b) {
        [daten.a, daten.b] = [daten.b, daten.a]
      }
      if (typeof daten.p === 'string' && typeof daten.q === 'string' && daten.p > daten.q) {
        [daten.p, daten.q] = [daten.q, daten.p]
      }
    }
    // Nur geometrische Felder vergleichen; param/driven/text sind Darstellungsdaten.
    delete daten.param; delete daten.driven; delete daten.text
    return JSON.stringify(Object.keys(daten).sort().map(k => [k, daten[k]]))
  }
  const bekannt = new Set(modell.bedingungen.map(schluessel))
  function anbieten(bedingung: Bedingung, abweichung: number): void {
    const key = schluessel(bedingung)
    if (bekannt.has(key)) return
    bekannt.add(key)
    const basis = `vorschlag:${bedingung.typ}:${Object.entries(bedingung)
      .filter(([k]) => k !== 'id' && k !== 'typ').map(([, v]) => v).join(':')}`
    let id = basis
    for (let n = 2; vergeben.has(id); n++) id = `${basis}:${n}`
    vergeben.add(id)
    vorschlaege.push({ bedingung: { ...bedingung, id }, abweichung })
  }
  type LinieMitRichtung = { linie: Linie; a: Punkt; b: Punkt; x: number; y: number }
  const linien: LinieMitRichtung[] = []
  for (const element of modell.elemente) {
    if (element.typ !== 'linie') continue
    const a = punkte.get(element.a), b = punkte.get(element.b)
    if (!a || !b) continue
    const dx = b.x - a.x, dy = b.y - a.y, laenge = Math.hypot(dx, dy)
    if (!(laenge > 1e-9) || !Number.isFinite(laenge)) continue
    const x = dx / laenge, y = dy / laenge
    linien.push({ linie: element, a, b, x, y })
    const waagrecht = Math.asin(Math.min(1, Math.abs(y)))
    const senkrecht = Math.asin(Math.min(1, Math.abs(x)))
    if (waagrecht <= winkel) anbieten({ id: '', typ: 'waagrecht', l: element.id }, waagrecht)
    if (senkrecht <= winkel) anbieten({ id: '', typ: 'senkrecht', l: element.id }, senkrecht)
  }
  for (let i = 0; i < modell.punkte.length; i++) {
    const p = modell.punkte[i]!
    for (let j = i + 1; j < modell.punkte.length; j++) {
      const q = modell.punkte[j]!
      const entfernung = Math.hypot(p.x - q.x, p.y - q.y)
      if (entfernung <= abstand) anbieten({ id: '', typ: 'deckungsgleich', p: p.id, q: q.id }, entfernung)
    }
  }
  for (let i = 0; i < linien.length; i++) {
    const a = linien[i]!
    for (let j = i + 1; j < linien.length; j++) {
      const b = linien[j]!
      const parallel = Math.asin(Math.min(1, Math.abs(a.x * b.y - a.y * b.x)))
      const rechtwinklig = Math.asin(Math.min(1, Math.abs(a.x * b.x + a.y * b.y)))
      if (parallel <= winkel) anbieten({ id: '', typ: 'parallel', a: a.linie.id, b: b.linie.id }, parallel)
      if (rechtwinklig <= winkel) anbieten({ id: '', typ: 'rechtwinklig', a: a.linie.id, b: b.linie.id }, rechtwinklig)
    }
  }
  // Kreis–Linie-Tangenten: senkrechter Abstand des Mittelpunkts zur unendlichen Linie.
  for (const element of modell.elemente) {
    if (element.typ !== 'kreis') continue
    const c = punkte.get(element.mittelpunkt)
    if (!c || !(element.radius > 0)) continue
    for (const l of linien) {
      const fehler = Math.abs(Math.abs((c.x - l.a.x) * l.y - (c.y - l.a.y) * l.x) - element.radius)
      if (fehler <= abstand) anbieten({ id: '', typ: 'tangential', a: element.id, b: l.linie.id }, fehler)
    }
  }
  return vorschlaege
}
