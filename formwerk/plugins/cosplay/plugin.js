// Cosplay: Gliederpuppe und Rüstungsgrundformen aus eigenen Körpermaßen, ohne fremde Modelle oder Netze.
// Z nach oben, Blick nach −Y, links der Figur ist +X. Eigene anatomische Spline-Lofts,
// runde Drehkörper als Rückfall. Alle Lagen sind starre Matrizen, niemals eine Skalierung.
// Anthropometrische Grundlage (im Folgenden „Recherche“): ANSUR II (US Army 2012,
// Verhältnisse aus den Rohdaten berechnet, [B]), Drillis & Contini 1966 über D. A. Winter, Biomechanics and Motor
// Control of Human Movement, 4. Aufl., 2009, Abb. 4.1 [V], AAOS-Bewegungsumfänge (goniometer.io) [V]. Zusätzlich zur
// Orientierung: NASA Anthropometric Source Book, RP-1024 (1978), https://ntrs.nasa.gov/citations/19790003563.
// Segmente sind Anteile der Körperhöhe H (Recherche §1/§6), geschlechtsneutral = Mittel aus männlich und weiblich,
// solange der Parameter „Körperbau“ (koerperbau) auf neutral steht. Fehlende Umfänge folgen den Regressionen der
// Recherche §2 (Rest-Streuung 5–21 mm), Ellipsenachsen entstehen aus Umfang und Breite/Tiefe-Verhältnis k nach Ramanujan
// (Recherche §3: niemals aus Breite × Tiefe), Gelenkzentren nach Recherche §4, Haut–Schale-Abstände nach §5 (Annahmen [A]).
// Gemessene Werte haben immer Vorrang; alle Schätzungen sind Modellannahmen, keine individuellen Messwerte.
// Referenzverhältnisse (Recherche §3/§6) bestimmen die Grundproportionen. Anatomische Asymmetrien sind
// eigene Annahmen [A]; Konturen werden auf den Messumfang normiert. Ramanujan-Maße bleiben als Referenz erhalten.
// segmentBauen baut mit kern.loft durch anatomische Spline-Querschnitte (loftSchnitte), wenn typeof kern.loft === "function"
// (Merkmalserkennung); sonst bleibt der bisherige runde Drehkörper mit r = U/(2π). Dichte, gerade verbundene
// Spline-Ringe vermeiden globale Loft-Überschwinger und OCCT-Abstürze bei wechselnden anatomischen Profilen.
// Die Querschnitte stehen senkrecht zur Segmentachse
// der gesetzten Lage (normale = Segmentrichtung, xAchse = Breitenrichtung nach der Pose), Gliedmaßen behalten ihre Form beim Beugen.
// Schalen: Abstand und Wand radial vom jeweiligen Profilzentrum (keine exakten Normalabstände an schrägen Flächen). Der Helm hat
// bei Ende 100 % einen geschlossenen Scheitel; die übrigen Schalen sind an beiden Höhenenden offen. Zum Drucken Stützen vorsehen.
// Teilung durch waagrechte und radiale Ebenen; außen angesetzte Lager tragen Ø3,2-Bohrungen (6 mm je Schnittseite).
// Maße speichern: Rezepte für einzelne Schalen können Maßsätze „Louis“/„Olli“ im Regal ablegen.
// Die ganze Figur (29 Teile) überschreitet die 20 Rezept-Ergebnisse: als Projekt speichern. Kein Profilknopf.
// Anleitung in LIESMICH.md; docs/fernsteuerung.md#rezepte. Kein neues Speicherformat; die Kernerweiterung kern.loft ist optional.
// Die digitale Geometrie ersetzt keine Anprobe: keine physische Pass-, Last- oder Sicherheitsprüfung.
// Stand der Überarbeitung (siehe FIXES.md): Plausibilitätsprüfungen der Maße beim Planen (massePruefen, koerperRechnen),
// Beingeometrie an den Hüftgelenkzentren, Gelenkkugeln mindestens so groß wie die angrenzenden Segmentenden,
// Teilung mit flachen Schnitthöhen und Bauraumprüfung im Plan.
/** @typedef {import('../formwerk').Formwerk} Formwerk */
/** @typedef {import('../formwerk').Kern} Kern */

// [Start, Minimum, Maximum, Anzeigename]; eine Quelle für beide Arten und reine Eingabeprüfung.
export const MASS_FELDER = Object.freeze({
  koerpergroesse: [1750, 900, 2300, 'Körpergröße'],
  brustumfang: [1000, 400, 2000, 'Brustumfang'],
  taillenumfang: [850, 350, 2000, 'Taillenumfang'],
  hueftumfang: [1000, 400, 2000, 'Hüftumfang'],
  schulterbreite: [440, 200, 800, 'Schulterbreite'],
  armlaenge: [580, 250, 1000, 'Armlänge bis Handgelenk'],
  beinlaenge: [800, 350, 1300, 'Schritthöhe'],
  kopfumfang: [570, 350, 800, 'Kopfumfang'],
  halsumfang: [0, 0, 800, 'Halsumfang'],
  oberarmumfang: [0, 0, 900, 'Oberarmumfang'],
  unterarmumfang: [0, 0, 700, 'Unterarmumfang'],
  handgelenkumfang: [0, 0, 500, 'Handgelenkumfang'],
  oberschenkelumfang: [0, 0, 1300, 'Oberschenkelumfang'],
  wadenumfang: [0, 0, 900, 'Wadenumfang'],
  knoechelumfang: [0, 0, 600, 'Knöchelumfang'],
  handlaenge: [0, 0, 350, 'Handlänge'],
  fusslaenge: [0, 0, 450, 'Fußlänge'],
});
// Plausible Grenzen als Anteil der Körpergröße H [von, bis] (Annahmen [A], bewusst weit; typisch bei H = 1750 mm:
// Hals 0,21 H, Bizeps 0,18 H, Unterarm 0,15 H, Handgelenk 0,094 H, Oberschenkel 0,33 H, Wade 0,22 H, Knöchel 0,13 H,
// Hand 0,11 H, Fuß 0,15 H, Armlänge Schulter–Handgelenk 0,344 H, Schritthöhe 0,48 H). Die Mindestwerte sind etwa die Hälfte
// der Typwerte; ein Zusatzmaß ist 0 (= schätzen) oder mindestens so groß.
export const ZUSATZ_RELATIV = Object.freeze({
  halsumfang: [0.10, Infinity], oberarmumfang: [0.07, Infinity], unterarmumfang: [0.06, Infinity],
  handgelenkumfang: [0.05, Infinity], oberschenkelumfang: [0.12, Infinity], wadenumfang: [0.08, Infinity],
  knoechelumfang: [0.06, Infinity], handlaenge: [0.06, 0.18], fusslaenge: [0.10, 0.25],
});
// Pflichtlängen: gleiche Idee, beidseitig begrenzt.
export const LAENGE_RELATIV = Object.freeze({ beinlaenge: [0.38, 0.58], armlaenge: [0.25, 0.50] });
// Körperbau (Recherche §6): neutral = Mittel aus männlich und weiblich. Der Schlüssel ist neu; fehlt er in einem
// gespeicherten Projekt, gilt der Startwert neutral.
export const KOERPERBAU = Object.freeze(['neutral', 'maennlich', 'weiblich']);
// Pose-Grenzen sind Eingabegrenzen und nur erweitert, nie verengt (gespeicherte Projekte bleiben lesbar).
// Anatomische Bewegungsumfänge: GELENK_ROM; Überschreitungen erscheinen als Hinweis.
export const POSE_FELDER = Object.freeze({
  schulterLinks: [20, 0, 180, 'Arm links seitlich heben'],
  schulterRechts: [20, 0, 180, 'Arm rechts seitlich heben'],
  ellbogenLinks: [0, 0, 150, 'Ellbogen links beugen'],
  ellbogenRechts: [0, 0, 150, 'Ellbogen rechts beugen'],
  huefteLinks: [0, 0, 60, 'Bein links seitlich heben'],
  huefteRechts: [0, 0, 60, 'Bein rechts seitlich heben'],
  huefteVorLinks: [0, -30, 120, 'Bein links nach vorn'],
  huefteVorRechts: [0, -30, 120, 'Bein rechts nach vorn'],
  knieLinks: [0, 0, 145, 'Knie links beugen'],
  knieRechts: [0, 0, 145, 'Knie rechts beugen'],
});
// Vordefinierte Haltungen sind Modellannahmen; alle Winkel bleiben innerhalb der Eingabegrenzen.
export const POSEN = Object.freeze(['a-pose', 't-pose', 'arme-hoch', 'hocke', 'gehen', 'eigene']);
const HALTUNG_RUHE = Object.freeze(Object.fromEntries(Object.entries(POSE_FELDER).map(([k, v]) => [k, v[0]])));
export const POSE_VORGABEN = Object.freeze({
  'a-pose': HALTUNG_RUHE,
  't-pose': Object.freeze({ ...HALTUNG_RUHE, schulterLinks: 90, schulterRechts: 90 }),
  'arme-hoch': Object.freeze({ ...HALTUNG_RUHE, schulterLinks: 180, schulterRechts: 180 }),
  hocke: Object.freeze({ ...HALTUNG_RUHE, huefteVorLinks: 90, huefteVorRechts: 90, knieLinks: 120, knieRechts: 120 }),
  gehen: Object.freeze({ ...HALTUNG_RUHE, ellbogenLinks: 20, ellbogenRechts: 20, huefteVorLinks: 30, huefteVorRechts: -20, knieLinks: 15, knieRechts: 30 }),
});
// Nur ein Wechsel setzt Winkel: der Marker startet ebenfalls mit a-pose. Ergänzt der Rahmen in einem alten
// Projekt die neuen Parameter, bleiben dadurch dessen vorhandene Winkel auch beim ersten Bearbeiten erhalten.
export function poseNormalisieren(roh) {
  const pose = roh.pose === undefined ? 'eigene' : roh.pose;
  if (!POSEN.includes(pose)) throw new PlanFehler('Bitte wähle eine Haltung aus der Liste', 'pose');
  const geaendert = {};
  // Alte eigene Winkel und von Hand geänderte Vorgaben bleiben frei, statt unter einem falschen Posenamen zu stehen.
  if (pose !== 'eigene' && pose === (roh.poseAngewandt ?? 'a-pose') &&
      Object.entries(POSE_VORGABEN[pose]).some(([k, wert]) => Object.hasOwn(roh, k) && roh[k] !== wert)) {
    return { pose: 'eigene', poseAngewandt: 'eigene' };
  }
  if (roh.pose === undefined) geaendert.pose = pose;
  if (pose !== (roh.poseAngewandt ?? 'a-pose')) {
    if (pose !== 'eigene') Object.assign(geaendert, POSE_VORGABEN[pose]);
    geaendert.poseAngewandt = pose;
  }
  return Object.keys(geaendert).length ? geaendert : undefined;
}
// Anatomischer Normbereich je Pose-Feld in Grad [von, bis] (Recherche §4, AAOS, Sekundärquelle goniometer.io [V]):
// Schulter Abduktion 180°, Adduktion 40°; Ellbogen Flexion 150°; Hüfte Abduktion 45°, Adduktion 30°, Flexion 120°,
// Extension 30°; Knie Flexion 135°. Das ist maximale Beweglichkeit, kein funktionaler Rüstungsbereich [A].
export const GELENK_ROM = Object.freeze({
  schulterLinks: [-40, 180], schulterRechts: [-40, 180],
  ellbogenLinks: [0, 150], ellbogenRechts: [0, 150],
  huefteLinks: [-30, 45], huefteRechts: [-30, 45],
  huefteVorLinks: [-30, 120], huefteVorRechts: [-30, 120],
  knieLinks: [0, 135], knieRechts: [0, 135],
});
export const SCHALEN_FELDER = Object.freeze({
  abstand: [0, 0, 30, 'Abstand zur Haut (0 = Vorgabe des Körperbereichs)'], wandstaerke: [2.4, 0.8, 12, 'Wandstärke'],
  untergrenze: [0, 0, 99, 'Beginn (% der Länge)'], obergrenze: [100, 1, 100, 'Ende (% der Länge)'],
  oeffnungswinkel: [60, 15, 160, 'Öffnungswinkel hinten'], bauraum: [220, 80, 1000, 'Größte Druckstück-Kante'],
});
export const ZONEN = Object.freeze([
  ['unterarm-links', 'Unterarm links'], ['unterarm-rechts', 'Unterarm rechts'],
  ['oberarm-links', 'Oberarm links'], ['oberarm-rechts', 'Oberarm rechts'],
  ['brust', 'Brust'], ['ruecken', 'Rücken'], ['bauch', 'Bauch'],
  ['oberschenkel-links', 'Oberschenkel links'], ['oberschenkel-rechts', 'Oberschenkel rechts'],
  ['schienbein-links', 'Schienbein links'], ['schienbein-rechts', 'Schienbein rechts'], ['helm', 'Helm'],
]);
export const MASS_VORGABEN = Object.freeze({ ...Object.fromEntries(Object.entries(MASS_FELDER).map(([k, v]) => [k, v[0]])), koerperbau: 'neutral' });
export const FIGUR_VORGABEN = Object.freeze({ ...MASS_VORGABEN, ...HALTUNG_RUHE, pose: 'a-pose', poseAngewandt: 'a-pose' });
export const SCHALE_VORGABEN = Object.freeze({ ...FIGUR_VORGABEN, ...Object.fromEntries(Object.entries(SCHALEN_FELDER).map(([k, v]) => [k, v[0]])), zone: 'unterarm-links', offenHinten: true, teilen: true, ausschnitte: true });
export const RUESTUNG_AUSWAHL = Object.freeze([
  ['komplett', 'Komplette Plattenrüstung (14 Teile)'],
  ['helm', 'Kronenhelm'],
  ['brust', 'Brust- und Rückenpanzer'],
  ['schultern', 'Stachel-Schulterplatten'],
  ['guertel', 'Runengürtel und Hüftplatten'],
  ['arme', 'Stulpen-Armschienen'],
  ['beine', 'Beinpanzer und Kniekacheln'],
]);
export const RUESTUNG_AUSLAGE = Object.freeze([
  ['puppe', 'An der Figur'],
  ['druckbett', 'Auf dem Druckbett'],
]);
export const RUESTUNG_FELDER = Object.freeze({
  abstand: [14, 4, 30, 'Abstand zur Haut'],
  wandstaerke: [3.6, 1.6, 10, 'Wandstärke'],
  dornen: [100, 0, 150, 'Stachel- und Kronenhöhe (%)'],
});
export const RUESTUNG_VORGABEN = Object.freeze({
  ...FIGUR_VORGABEN,
  ...Object.fromEntries(Object.entries(RUESTUNG_FELDER).map(([k, v]) => [k, v[0]])),
  auswahl: 'komplett',
  auslage: 'puppe',
  runen: true,
});
const rad = (grad) => grad * Math.PI / 180;
const mm = (x) => String(Math.round(x * 10) / 10).replace('.', ',');

// ── Forschungstabellen (Recherche §1, §2, §3, §5, §6) ──
// Segment- und Höhenanteile an der Körperhöhe H, ANSUR II Mittelwerte [B]; Kinnhöhe 0,870 H nach Drillis [V].
// bicristal und hueftbreite (hipbreadth) dienen nur dem Hüftgelenk (§4).
const ANTEILE = Object.freeze({
  maennlich: Object.freeze({ kinn: 0.870, c7: 0.864, schulter: 0.820, brust: 0.735, taille: 0.601, troch: 0.513, schritt: 0.482, knie: 0.280, knoechel: 0.042, oberarm: 0.191, unterarm: 0.153, hand: 0.110, oberschenkel: 0.233, unterschenkel: 0.238, fuss: 0.154, fussbreite: 0.058, hueftbreite: 0.197, bicristal: 0.157 }),
  weiblich: Object.freeze({ kinn: 0.870, c7: 0.857, schulter: 0.820, brust: 0.719, taille: 0.602, troch: 0.519, schritt: 0.480, knie: 0.286, knoechel: 0.039, oberarm: 0.191, unterarm: 0.148, hand: 0.111, oberschenkel: 0.233, unterschenkel: 0.248, fuss: 0.151, fussbreite: 0.057, hueftbreite: 0.217, bicristal: 0.168 }),
});
// Lineare Regressionen y = a + b·x in mm, dritter Wert = Rest-Streuung (SD) in mm; Recherche §2 [B].
// Kette: Hals(Brust), Bizeps(Brust), Unterarm(Bizeps), Handgelenk(Unterarm), Oberschenkel(Hüfte), Wade(Oberschenkel), Knöchel(Wade).
const REGRESSION = Object.freeze({
  maennlich: Object.freeze({ hals: [150.2, 0.234, 15.7], oberarm: [28.5, 0.311, 21.4], unterarm: [110.1, 0.558, 10.5], handgelenk: [84.5, 0.295, 6.2], oberschenkel: [-107.7, 0.719, 19.4], wade: [136.9, 0.408, 17.7], knoechel: [71.5, 0.402, 8.5] }),
  weiblich: Object.freeze({ hals: [169.4, 0.169, 13.2], oberarm: [42.8, 0.278, 20.5], unterarm: [107.3, 0.513, 9.7], handgelenk: [72.3, 0.312, 5.3], oberschenkel: [-89.4, 0.691, 19.1], wade: [131.9, 0.392, 18.3], knoechel: [66.4, 0.400, 9.6] }),
});
// Breite/Tiefe-Verhältnis k je Rumpfhöhe und Kopf (ANSUR II [B], Recherche §3). Gliedmaßen: Annahme 1,0–1,15 [A].
const QUERSCHNITT = Object.freeze({
  maennlich: Object.freeze({ brust: 1.148, taille: 1.383, huefte: 1.415, kopf: 0.774 }),
  weiblich: Object.freeze({ brust: 1.096, taille: 1.418, huefte: 1.527, kopf: 0.779 }),
});
const K_GLIED = Object.freeze({ hals: 1, arm: 1.1, oberschenkel: 1.15, unterschenkel: 1.15 });
// Haut–Schale-Abstand radial je Körperbereich in mm [von, bis], Recherche §5 (Annahmen [A], nur Gelenkspalt 10–15 mm
// stammt aus einem Hersteller-Blog [V]); Vorgabe = Mitte. Vor Gebrauch am Mockup prüfen.
export const SCHALEN_ABSTAND = Object.freeze({
  'unterarm-links': [8, 12], 'unterarm-rechts': [8, 12], 'oberarm-links': [10, 15], 'oberarm-rechts': [10, 15],
  brust: [15, 25], ruecken: [15, 25], bauch: [10, 20],
  'oberschenkel-links': [10, 20], 'oberschenkel-rechts': [10, 20], 'schienbein-links': [8, 15], 'schienbein-rechts': [8, 15], helm: [10, 20],
});
// Schultergelenkzentrum ≈ 30–50 mm unter dem Acromion (Recherche §4 [A]): 40 mm bei 1750 mm Körperhöhe.
const SCHULTER_UNTER_ACROMION = 40 / 1750;
// Hüftzentrum: Trochanterhöhe + 0–40 mm (§4 [A]) → 20 mm bei 1750 mm; seitlich 0,36 × ASIS-Abstand (Bell/Brand/Pedersen 1990, §4).
const HUEFTE_UEBER_TROCHANTER = 20 / 1750;
const HUEFTE_SEITLICH = 0.36;
// Werte der Männlich/Weiblich-Tabellen mitteln (rekursiv über Zahlen, Listen, Objekte).
function mitteln(v) {
  const a = v[0];
  if (typeof a === 'number') return v.reduce((s, x) => s + x, 0) / v.length;
  if (Array.isArray(a)) return a.map((_, i) => mitteln(v.map((x) => x[i])));
  return Object.fromEntries(Object.keys(a).map((k) => [k, mitteln(v.map((x) => x[k]))]));
}
const nachBau = (tabelle, bau) => mitteln(Object.hasOwn(tabelle, bau) ? [tabelle[bau]] : Object.values(tabelle));
/** Anteile an der Körperhöhe (Recherche §6) für neutral (Mittel), maennlich, weiblich. Zusätzlich halsbasis, kopfhoehe. */
export function segmentAnteile(bau = 'neutral') {
  const a = nachBau(ANTEILE, bau);
  // Halsansatz zwischen Acromion und C7 (Cervicale–Acromion-Abfall 0,037–0,044 H, §1): Mitte [A].
  return { ...a, halsbasis: (a.c7 + a.schulter) / 2, kopfhoehe: 1 - a.kinn };
}
/** Verhältnis Breite/Tiefe je Querschnitt (Recherche §3/§6); nur Umfang + k bestimmen die Ellipse. */
export function querschnittVerhaeltnis(bau = 'neutral') {
  return { ...nachBau(QUERSCHNITT, bau), ...K_GLIED };
}
/** Standardabstand Haut–Schale in mm für einen Körperbereich (Mitte der Spanne aus Recherche §5). */
export function zonenAbstand(zone) {
  const s = SCHALEN_ABSTAND[zone];
  if (!s) throw new PlanFehler('Bitte wähle einen Körperbereich', 'zone');
  return (s[0] + s[1]) / 2;
}
/** Hinweise zu Pose-Winkeln außerhalb des anatomischen Normbereichs (GELENK_ROM). Rein beratend. */
export function romHinweise(p) {
  const h = [];
  for (const [k, [von, bis]] of Object.entries(GELENK_ROM)) {
    if (typeof p[k] === 'number' && (p[k] < von || p[k] > bis)) h.push(`${POSE_FELDER[k][3]}: ${mm(p[k])}° liegt außerhalb des üblichen Bewegungsumfangs (${von}° bis ${bis}°)`);
  }
  return h;
}
/** Fehlende Zusatzmaße (Wert 0) aus den gegebenen schätzen: Regressionskette der Recherche §2, Längen nach §1. Gemessenes bleibt. */
export function umfaengeSchaetzen(p) {
  const H = p.koerpergroesse, A = segmentAnteile(p.koerperbau), R = nachBau(REGRESSION, p.koerperbau);
  const reg = ([a, b], x) => Math.max(1, a + b * x);
  const oberarm = p.oberarmumfang || reg(R.oberarm, p.brustumfang);
  const unterarm = p.unterarmumfang || reg(R.unterarm, oberarm);
  const oberschenkel = p.oberschenkelumfang || reg(R.oberschenkel, p.hueftumfang);
  const wade = p.wadenumfang || reg(R.wade, oberschenkel);
  const fusslaenge = p.fusslaenge || H * A.fuss;
  return {
    halsumfang: p.halsumfang || reg(R.hals, p.brustumfang),
    oberarmumfang: oberarm, unterarmumfang: unterarm,
    handgelenkumfang: p.handgelenkumfang || reg(R.handgelenk, unterarm),
    oberschenkelumfang: oberschenkel, wadenumfang: wade,
    knoechelumfang: p.knoechelumfang || reg(R.knoechel, wade),
    handlaenge: p.handlaenge || H * A.hand,
    fusslaenge,
    // Fußbreite/Fußlänge ≈ 0,377 (ANSUR 0,058/0,154 und 0,057/0,151, §1)
    fussbreite: fusslaenge * (A.fussbreite / A.fuss),
  };
}
export const umfangRadius = (umfang) => umfang / (2 * Math.PI);
/** Ramanujans zweite Näherung (Recherche §3), homogen in a und b: Breite/Tiefe bei vorgegebenem Umfang. */
export function umfangOval(umfang, verhaeltnis) {
  const h = ((verhaeltnis - 1) / (verhaeltnis + 1)) ** 2;
  const b = umfang / (Math.PI * (verhaeltnis + 1) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))));
  return { breite: 2 * b * verhaeltnis, tiefe: 2 * b };
}
/** Vorwärtsrichtung der Ramanujan-Näherung: Umfang einer Ellipse mit voller Breite und Tiefe (Probe für umfangOval). */
export function umfangEllipse(breite, tiefe) {
  const a = breite / 2, b = tiefe / 2, h = ((a - b) / (a + b)) ** 2;
  return Math.PI * (a + b) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h)));
}
// Eigene anatomische Querschnitte [A]: periodische, glatte Konturen. Ihre Form ist eine
// Modellannahme; der gemessene Umfang bleibt durch homogene Normierung erhalten.
// 32 Stützpunkte: Polygonumfang und interpolierte Spline unterscheiden sich um < 0,3 %.
export function anatomieSchnitt(hoehe, umfang, verhaeltnis, art = 'rund', versatzY = 0) {
  const punkte = Array.from({ length: 32 }, (_, i) => {
    // Start bei +Y (Rückenmitte), damit die periodische Loft-Naht auf dem Rücken statt seitlich im Gesicht/Rumpf liegt.
    const w = Math.PI / 2 + 2 * Math.PI * i / 32, x = Math.cos(w), y = Math.sin(w);
    let px = x * verhaeltnis, py = y;
    if (art === 'brust') py *= y < 0 ? 1.12 : 0.92 + 0.08 * x * x;
    if (art === 'becken') py *= y > 0 ? 1.12 : 0.92;
    if (art === 'bauch') py *= y < 0 ? 1.0 : 0.96;
    if (art === 'kopf') { px *= y < 0 ? 0.88 : 1.04; py *= y < 0 ? 0.84 + 0.18 * x * x : 1.08; }
    if (art === 'kiefer') { px *= y < 0 ? 0.68 + 0.30 * Math.abs(x) : 1; py *= y < 0 ? 1.12 : 0.8; }
    if (art === 'wade') py *= y > 0 ? 1.32 : 0.72;
    if (art === 'unterarm') { px *= 1 + 0.08 * y; py *= y < 0 ? 1.08 : 0.92; }
    if (art === 'oberarm') py *= y < 0 ? 1.16 : 0.94;
    if (art === 'schenkel') { px *= x > 0 ? 0.92 + 0.08 * y * y : 1.04; py *= y < 0 ? 1.08 : 0.94; }
    if (art === 'hand' || art === 'fuss') { px = Math.sign(x) * Math.abs(x) ** 0.72 * verhaeltnis; py = Math.sign(y) * Math.abs(y) ** 0.85; }
    return [px, py];
  });
  const u = punkte.reduce((summe, a, i) => { const b = punkte[(i + 1) % punkte.length]; return summe + Math.hypot(a[0] - b[0], a[1] - b[1]); }, 0);
  const profil = punkte.map(([x, y]) => [x * umfang / u, y * umfang / u]);
  return { ...schnitt(hoehe, umfang, verhaeltnis), profil, versatzY };
}
export const verschiebung = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export function mal(a, b) {
  return Array.from({ length: 16 }, (_, i) => {
    const zeile = i % 4, spalte = Math.floor(i / 4);
    return [0, 1, 2, 3].reduce((s, j) => s + a[j * 4 + zeile] * b[spalte * 4 + j], 0);
  });
}
export const punktDrehen = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
export function drehX(w) {
  const c = Math.cos(rad(w)), s = Math.sin(rad(w));
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}
export function drehY(w) {
  const c = Math.cos(rad(w)), s = Math.sin(rad(w));
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}
export function drehZ(w) {
  const c = Math.cos(rad(w)), s = Math.sin(rad(w));
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
class PlanFehler extends Error {
  constructor(text, feld) { super(text); this.feld = feld; }
}
function lesen(eingabe, art) {
  if (!eingabe || typeof eingabe !== 'object') throw new PlanFehler('Bitte gib Körpermaße ein', 'koerpergroesse');
  const felder = {
    ...MASS_FELDER,
    ...POSE_FELDER,
    ...(art === 'schale' ? SCHALEN_FELDER : art === 'ruestung' ? RUESTUNG_FELDER : {}),
  };
  const vorgaben = art === 'figur' ? FIGUR_VORGABEN : art === 'ruestung' ? RUESTUNG_VORGABEN : SCHALE_VORGABEN;
  const p = { ...vorgaben, ...eingabe, pose: eingabe.pose === undefined ? 'eigene' : eingabe.pose };
  Object.assign(p, poseNormalisieren(p));
  for (const [k, [, min, max, name]] of Object.entries(felder)) {
    if (typeof p[k] !== 'number' || !Number.isFinite(p[k]) || p[k] < min || p[k] > max)
      throw new PlanFehler(`${name}: bitte eine Zahl zwischen ${mm(min)} und ${mm(max)} eingeben`, k);
  }
  if (!KOERPERBAU.includes(p.koerperbau)) throw new PlanFehler('Körperbau: bitte neutral, männlich oder weiblich wählen', 'koerperbau');
  if (art === 'schale') {
    if (!ZONEN.some(([z]) => z === p.zone)) throw new PlanFehler('Bitte wähle einen Körperbereich', 'zone');
    for (const k of ['offenHinten', 'teilen', 'ausschnitte']) if (typeof p[k] !== 'boolean') throw new PlanFehler('Bitte an oder aus wählen', k);
  }
  if (art === 'ruestung') {
    if (!RUESTUNG_AUSWAHL.some(([z]) => z === p.auswahl)) throw new PlanFehler('Bitte wähle einen Rüstungsbereich', 'auswahl');
    if (!RUESTUNG_AUSLAGE.some(([z]) => z === p.auslage)) throw new PlanFehler('Bitte wähle Figur oder Druckbett', 'auslage');
    if (typeof p.runen !== 'boolean') throw new PlanFehler('Bitte an oder aus wählen', 'runen');
  }
  return p;
}
const absage = (e) => {
  if (e instanceof PlanFehler) return { ok: false, fehler: e.message, feld: e.feld };
  throw e;
};
const pruefe = (ok, text, feld) => { if (!ok) throw new PlanFehler(text, feld); };
const schnitt = (hoehe, umfang, verhaeltnis) => ({ hoehe, umfang, radius: umfangRadius(umfang), ...umfangOval(umfang, verhaeltnis) });
/**
 * Plausibilität der Maße zur Körpergröße, ohne Kern und ohne Schätzung (Annahmen [A], siehe ZUSATZ_RELATIV, LAENGE_RELATIV).
 * Wirft PlanFehler mit Feld; die Meldungen nennen den Anzeigenamen und den erlaubten Bereich.
 */
export function massePruefen(p) {
  const H = p.koerpergroesse, name = (k) => MASS_FELDER[k][3], bereich = (von, bis) => (Number.isFinite(bis) ? `${mm(von)} bis ${mm(bis)} mm` : `mindestens ${mm(von)} mm`);
  for (const [k, [von, bis]] of Object.entries(LAENGE_RELATIV)) {
    pruefe(p[k] >= von * H && p[k] <= bis * H, `${name(k)}: bei ${mm(H)} mm Körpergröße bitte ${bereich(von * H, bis * H)} eingeben`, k);
  }
  for (const [k, [von, bis]] of Object.entries(ZUSATZ_RELATIV)) {
    if (p[k] !== 0) pruefe(p[k] >= von * H && p[k] <= bis * H, `${name(k)}: 0 (schätzen) oder bei ${mm(H)} mm Körpergröße ${bereich(von * H, bis * H)} eingeben`, k);
  }
  const B = p.brustumfang, T = p.taillenumfang, U = p.hueftumfang;
  for (const k of ['brustumfang', 'hueftumfang']) pruefe(p[k] >= 0.35 * H && p[k] <= 1.2 * H, `${name(k)}: bei ${mm(H)} mm Körpergröße bitte ${bereich(0.35 * H, 1.2 * H)} eingeben`, k);
  pruefe(T < B * 1.3, `Taillenumfang: muss kleiner sein als das 1,3-fache des Brustumfangs (unter ${mm(B * 1.3)} mm)`, 'taillenumfang');
  pruefe(T >= B * 0.5, `Taillenumfang: muss mindestens die Hälfte des Brustumfangs sein (${mm(B * 0.5)} mm)`, 'taillenumfang');
  pruefe(U >= T * 0.75 && U <= T * 1.8, `Hüftumfang: zum Taillenumfang (${mm(T)} mm) passen ${mm(T * 0.75)} bis ${mm(T * 1.8)} mm`, 'hueftumfang');
  pruefe(U >= B * 0.6 && U <= B * 1.6, `Hüftumfang: zum Brustumfang (${mm(B)} mm) passen ${mm(B * 0.6)} bis ${mm(B * 1.6)} mm`, 'hueftumfang');
}
/**
 * Gemeinsame Körperrechnung. Alle Schnitte lokal längs +Z, ihre Lage steht separat in der Figur.
 * Längen: Anteile von H (Recherche §1/§6); Arm- und Beinlänge bleiben gemessen und werden nur nach Anteilen aufgeteilt.
 */
export function koerperRechnen(p) {
  massePruefen(p);
  const H = p.koerpergroesse, A = segmentAnteile(p.koerperbau), K = querschnittVerhaeltnis(p.koerperbau);
  // Kopf: Scheitel bis Kinn 0,130 H (Drillis); Halsansatz zwischen C7 und Acromion (siehe segmentAnteile).
  const kopf = H * A.kopfhoehe, hals = H * (A.kinn - A.halsbasis), fuss = H * A.knoechel;
  const rumpf = H - kopf - hals - p.beinlaenge;
  if (rumpf < H * 0.16) throw new PlanFehler('Die Schritthöhe lässt zu wenig Platz für Rumpf und Kopf', 'beinlaenge');
  const m = umfaengeSchaetzen(p);
  const laengen = { kopf, hals, rumpf, fuss, oberarm: p.armlaenge * A.oberarm / (A.oberarm + A.unterarm), unterarm: p.armlaenge * A.unterarm / (A.oberarm + A.unterarm) };
  // Hüftgelenk: Trochanterhöhe + 20 mm (Recherche §4); die gemessene Schritthöhe bleibt die Rumpf-Unterkante.
  const huefte = p.beinlaenge + H * (A.troch - A.schritt + HUEFTE_UEBER_TROCHANTER);
  const bein = huefte - fuss;
  laengen.oberschenkel = bein * A.oberschenkel / (A.oberschenkel + A.unterschenkel);
  laengen.unterschenkel = bein - laengen.oberschenkel;
  // Gelenkzentren (Recherche §4): Schulter seitlich halbe Schulterbreite, 40 mm unter dem Acromion (0,820 H);
  // Hüfte seitlich 0,36 × ASIS-Abstand; ASIS-Abstand ≈ Beckenkammbreite = Hüftbreite × (bicristal/hipbreadth), Hüftbreite aus Umfang und k.
  const hueftBreite = umfangOval(p.hueftumfang, K.huefte).breite;
  const gelenk = {
    schulterX: p.schulterbreite / 2, schulterZ: H * (A.schulter - SCHULTER_UNTER_ACROMION),
    huefteX: HUEFTE_SEITLICH * hueftBreite * A.bicristal / A.hueftbreite, huefteZ: huefte,
  };
  // Beine an den Hüftgelenkzentren: die beiden Oberschenkel dürfen sich nicht durchdringen (Radius ≤ huefteX − 1 mm) und
  // außen höchstens 15 % über die halbe Hüftbreite hinausragen. Ein geschätzter Umfang wird darauf begrenzt, ein gemessener abgelehnt.
  const schenkelMax = 2 * Math.PI * Math.min(gelenk.huefteX - 1, 1.15 * hueftBreite / 2 - gelenk.huefteX);
  if (p.oberschenkelumfang === 0) m.oberschenkelumfang = Math.min(m.oberschenkelumfang, schenkelMax);
  else pruefe(p.oberschenkelumfang <= schenkelMax, `Oberschenkelumfang: bei Hüftumfang ${mm(p.hueftumfang)} mm höchstens ${mm(schenkelMax)} mm, sonst überlappen die Beine oder ragen aus dem Rumpf`, 'oberschenkelumfang');
  // Rumpfhöhen als Bruchteil der Strecke Schritt → Halsansatz, damit die gemessene Schritthöhe die Anteile streckt/staucht.
  const zf = (anteil) => (anteil - A.schritt) / (A.halsbasis - A.schritt);
  const bereiche = { bauch: [zf(A.troch), 0.5], brust: [zf(A.taille), 1] };
  const querschnitte = {
    // Gesäßumfang bei Trochanterhöhe, Taille auf Nabelhöhe, Brust auf Brustpunkthöhe (§1, §3).
    rumpf: [schnitt(0, p.hueftumfang, K.huefte), schnitt(rumpf * zf(A.troch), p.hueftumfang, K.huefte), schnitt(rumpf * zf(A.taille), p.taillenumfang, K.taille), schnitt(rumpf * zf(A.brust), p.brustumfang, K.brust), schnitt(rumpf, m.halsumfang, K.hals)],
    hals: [schnitt(0, m.halsumfang, K.hals), schnitt(hals, m.halsumfang, K.hals)],
    // Kinn und 1-mm-Scheitel bleiben eben: keine Achsenkreuzung der Spline am Scheitel.
    kopf: [schnitt(0, p.kopfumfang * 0.65, K.kopf), schnitt(kopf * 0.4, p.kopfumfang, K.kopf), schnitt(kopf * 0.72, p.kopfumfang * 0.9, K.kopf), schnitt(kopf, Math.PI, K.kopf)],
    // Der Unterarm beginnt mit 0,85 × Unterarmumfang wie der Oberarm endet: kein Absatz am Ellbogen.
    oberarm: [schnitt(0, m.oberarmumfang * 0.9, K.arm), schnitt(laengen.oberarm * 0.4, m.oberarmumfang, K.arm), schnitt(laengen.oberarm, m.unterarmumfang * 0.85, K.arm)],
    unterarm: [schnitt(0, m.unterarmumfang * 0.85, K.arm), schnitt(laengen.unterarm * 0.4, m.unterarmumfang, K.arm), schnitt(laengen.unterarm, m.handgelenkumfang, K.arm)],
    oberschenkel: [schnitt(0, m.oberschenkelumfang, K.oberschenkel), schnitt(laengen.oberschenkel * 0.5, m.oberschenkelumfang * 0.85, K.oberschenkel), schnitt(laengen.oberschenkel, m.wadenumfang, K.oberschenkel)],
    unterschenkel: [schnitt(0, m.wadenumfang * 0.9, K.unterschenkel), schnitt(laengen.unterschenkel * 0.35, m.wadenumfang, K.unterschenkel), schnitt(laengen.unterschenkel, m.knoechelumfang, K.unterschenkel)],
  };
  // Anatomische Stützhöhen; −Y ist vorne. S-Kurve in mm aus H, keine zusätzlichen Maßfelder.
  const a = (z, u, v, art, y = 0) => anatomieSchnitt(z, u, v, art, y);
  querschnitte.rumpf = [
    // Unterkante schmal und gerundet, damit das Becken sauber zwischen den Oberschenkeln sitzt
    a(0, p.hueftumfang * 0.38, 0.95, 'becken', H * 0.003),
    a(rumpf * zf(A.troch) * 0.45, p.hueftumfang * 0.82, K.huefte, 'becken', H * 0.006),
    a(rumpf * zf(A.troch), p.hueftumfang, K.huefte, 'becken', H * 0.008),
    a(rumpf * zf(A.troch + 0.035), p.hueftumfang * 0.96, K.huefte, 'becken', H * 0.008),
    a(rumpf * zf(A.taille), p.taillenumfang, K.taille, 'bauch', -H * 0.006),
    a(rumpf * zf((A.taille + A.brust) / 2), (p.taillenumfang + p.brustumfang) / 2, (K.taille + K.brust) / 2, 'bauch', -H * 0.005),
    a(rumpf * zf(A.brust), p.brustumfang, K.brust, 'brust', -H * 0.002),
    a(rumpf * zf(A.schulter - 0.035), p.brustumfang * 0.94, K.brust * 1.14, 'brust'),
    a(rumpf * zf(A.schulter), p.brustumfang * 0.79, 1.42, 'brust', H * 0.003),
    // Natürliche Trapezschräge Schulter → Hals ohne gequetschte Brusttiefe
    a(rumpf * (zf(A.schulter) + 1) / 2, (p.brustumfang * 0.79 + m.halsumfang * 1.18) / 2 * 0.94, 1.22, 'rund', H * 0.004),
    a(rumpf, m.halsumfang * 1.18, K.hals, 'rund', H * 0.004),
  ];
  querschnitte.hals = [a(0, m.halsumfang * 1.2, 1.12, 'rund', H * 0.004), a(hals * 0.45, m.halsumfang, 1, 'rund'), a(hals, m.halsumfang * 0.92, 0.98, 'rund', -H * 0.005), a(hals + kopf * 0.18, m.halsumfang * 0.76, 0.96, 'rund', -H * 0.008)];
  querschnitte.kopf = [
    // Gerundetes Kinn direkt auf Kinnhöhe (z = 0) mit sanftem Übergang über den Halsansatz zum Schädel und Scheitel
    a(0, p.kopfumfang * 0.44, 0.92, 'kiefer', -H * 0.010),
    a(kopf * 0.12, p.kopfumfang * 0.68, 0.90, 'kiefer', -H * 0.013),
    a(kopf * 0.30, p.kopfumfang * 0.89, K.kopf, 'kopf', -H * 0.010),
    a(kopf * 0.50, p.kopfumfang, K.kopf, 'kopf', -H * 0.007),
    a(kopf * 0.73, p.kopfumfang * 0.93, K.kopf, 'kopf', -H * 0.003),
    a(kopf * 0.90, p.kopfumfang * 0.63, K.kopf, 'kopf'),
    a(kopf, Math.PI, K.kopf, 'kopf'),
  ];
  for (const [name, art, maximum] of [['oberarm', 'oberarm', 0.40], ['unterarm', 'unterarm', 0.25], ['oberschenkel', 'schenkel', 0.25], ['unterschenkel', 'wade', 0.32]]) {
    const alt = querschnitte[name], L = laengen[name], u = name === 'oberarm' ? m.oberarmumfang : name === 'unterarm' ? m.unterarmumfang : name === 'oberschenkel' ? m.oberschenkelumfang : m.wadenumfang;
    if (name === 'oberschenkel') {
      // Am Hüftgelenk vorn/hinten voller als seitlich (v = 0,96), damit die Oberschenkel bündig in die Hüfte übergehen
      querschnitte[name] = [a(0, alt[0].umfang, 0.96, art), a(L * maximum, u, 0.96, art), a(L * 0.65, u * 0.78, 1.04, art), a(L, alt.at(-1).umfang, 1.02, 'rund')];
    } else {
      const v = name.includes('schenkel') ? 1.15 : 1.1;
      querschnitte[name] = [a(0, alt[0].umfang, v, art), a(L * maximum, u, v, art), a(L * 0.65, u * 0.83, v, art), a(L, alt.at(-1).umfang, v, 'rund')];
    }
  }
  // Querprüfungen mit Feld (Fund 3): Schultern zum Rumpf, Arm samt Hand über dem Boden, Gliedmaßen nicht dicker als lang.
  const rumpfR = radiusBei(querschnitte.rumpf, gelenk.schulterZ - p.beinlaenge), kugelR = querschnitte.oberarm[0].radius;
  pruefe(gelenk.schulterX >= rumpfR, `Schulterbreite: für diesen Brustumfang zu schmal, mindestens ${mm(2 * rumpfR)} mm`, 'schulterbreite');
  pruefe(gelenk.schulterX - rumpfR <= 5 * kugelR + 50, `Schulterbreite: für diesen Brustumfang zu breit, höchstens ${mm(2 * (rumpfR + 5 * kugelR + 50))} mm`, 'schulterbreite');
  pruefe(p.armlaenge + m.handlaenge <= 0.9 * gelenk.schulterZ, `Armlänge: Arm samt Hand reicht bei ${mm(H)} mm Körpergröße unter den Boden (höchstens ${mm(0.9 * gelenk.schulterZ - m.handlaenge)} mm)`, 'armlaenge');
  for (const [feld, schn, laenge] of [['oberarmumfang', querschnitte.oberarm, laengen.oberarm], ['unterarmumfang', querschnitte.unterarm, laengen.unterarm], ['oberschenkelumfang', querschnitte.oberschenkel, laengen.oberschenkel], ['wadenumfang', querschnitte.unterschenkel, laengen.unterschenkel]]) {
    const dick = Math.max(...schn.map((s) => s.radius));
    pruefe(dick <= 0.6 * laenge, `${MASS_FELDER[feld][3]}: für die Länge dieses Gliedabschnitts zu dick (größter Umfang höchstens ${mm(2 * Math.PI * 0.6 * laenge)} mm)`, feld);
  }
  return { masse: m, laengen, querschnitte, huefte, bereiche, gelenk };
}

/** Stückweise glatte, monotone Radien: keine negativen Zwischenradien und keine freie globale Spline-Schwingung. */
export function radiusBei(schnitte, z) {
  if (z <= schnitte[0].hoehe) return schnitte[0].radius;
  for (let i = 1; i < schnitte.length; i++) {
    const a = schnitte[i - 1], b = schnitte[i];
    if (z <= b.hoehe) {
      const t = (z - a.hoehe) / (b.hoehe - a.hoehe), g = t * t * (3 - 2 * t);
      return a.radius + (b.radius - a.radius) * g;
    }
  }
  return schnitte.at(-1).radius;
}
// Viele nahe Stützpunkte begrenzen die Abweichung der Kern-Spline vom monotonen Rechenprofil.
// Die Teilhüllen rechnen zusätzlich 2 mm + 2 % des größten Radius als Reserve ein und werden im Kern geprüft.
function profilPunkte(schnitte, von, bis, versatz) {
  const hoehen = [von, bis];
  for (let i = 1; i < schnitte.length; i++) {
    const a = schnitte[i - 1].hoehe, b = schnitte[i].hoehe;
    const schritte = schnitte.at(-1).radius < 1 ? 16 : 4;
    for (let j = 0; j <= schritte; j++) {
      const z = a + (b - a) * j / schritte;
      if (z > von + 1e-7 && z < bis - 1e-7) hoehen.push(z);
    }
  }
  return hoehen.sort((a, b) => a - b).filter((z, i, alle) => i === 0 || z - alle[i - 1] > 1e-7)
    .map((z) => [radiusBei(schnitte, z) + versatz, 0, z]);
}

// Der Abschnitt läuft über das obere Gelenkzentrum in den Nachbarn hinein.
// Die überlappende Kappe verdeckt die bewegliche Gelenkkugel; Messhöhen und Schalen bleiben gleich.
function segmentMitKappe(schnitte) {
  const s = schnitte[0], r = s.radius;
  const kappe = (z, f) => ({ ...s, hoehe: z, umfang: s.umfang * f, radius: r * f, breite: s.breite * f, tiefe: s.tiefe * f, profil: s.profil.map(([x, y]) => [x * f, y * f]) });
  return [kappe(-r * 1.02, 0.08), kappe(-r * 0.70, 0.77), ...schnitte];
}
// Gleiche Innenabflachung an beiden Beinen; Spiegelung mit erhaltener Windung.
function beinSpiegeln(schnitte) {
  return schnitte.map((s) => ({ ...s, profil: s.profil?.map(([x, y]) => [-x, y]).reverse() }));
}
/**
 * Tiefste Stelle der geplanten Figur (Z, Planlage): Kugeln exakt, Körperabschnitte über die Stützschnitte des Lofts.
 * figurBauen schiebt die gebaute Figur auf Z = 0; wer mit den Plangelenken rechnet (An Gliederpuppe anpassen), zieht
 * diesen Wert ab. Der glatte Loft weicht zwischen den Stützschnitten höchstens Bruchteile eines Millimeters ab.
 */
export function planBoden(teile) {
  let boden = Infinity;
  for (const t of teile) {
    if (t.form === 'kugel') boden = Math.min(boden, punktDrehen(t.lage, [0, 0, 0])[2] - t.radius);
    else if (t.form === 'profil') for (const s of loftSchnitte(t.schnitte, { lage: t.lage })) {
      if (s.art === 'spline') for (const p of s.punkte) boden = Math.min(boden, p[2]);
      else {
        // Ellipse: tiefster Punkt über beide Halbachsen (Richtung xAchse und normale × xAchse)
        const [nx, ny] = s.normale, [xx, xy, xz] = s.xAchse, yz = nx * xy - ny * xx;
        boden = Math.min(boden, s.mitte[2] - Math.hypot(s.a * xz, s.b * yz));
      }
    }
  }
  return Number.isFinite(boden) ? boden : 0;
}
export function figurPlanen(eingabe) {
  try {
    const p = lesen(eingabe, 'figur'), k = koerperRechnen(p), l = k.laengen, q = k.querschnitte, g = k.gelenk;
    const teile = [], gelenke = {};
    const profil = (rolle, name, schnitte, lage) => teile.push({ rolle, name, form: 'profil', schnitte, lage });
    const kugel = (rolle, name, radius, lage) => teile.push({ rolle, name, form: 'kugel', radius, lage });
    profil('rumpf', 'Rumpf', q.rumpf, verschiebung([0, 0, p.beinlaenge]));
    const halsZ = p.koerpergroesse - l.kopf - l.hals;
    profil('hals', 'Hals', q.hals, verschiebung([0, 0, halsZ]));
    profil('kopf', 'Kopf', q.kopf, verschiebung([0, 0, p.koerpergroesse - l.kopf]));
    for (const [seite, ende, vorzeichen] of [['links', 'Links', 1], ['rechts', 'Rechts', -1]]) {
      let lage = mal(verschiebung([vorzeichen * g.schulterX, 0, g.schulterZ]), drehY(vorzeichen * (180 - p[`schulter${ende}`])));
      gelenke[`schulter-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      const anschluss = [anatomieSchnitt(0, k.masse.halsumfang * 0.65, 1), anatomieSchnitt(g.schulterX * 0.70, k.masse.oberarmumfang * 0.9, 1.15), anatomieSchnitt(g.schulterX, k.masse.oberarmumfang * 0.85, 1)];
      profil(`schulteransatz-${seite}`, `Schulteransatz ${seite}`, anschluss, mal(verschiebung([0, 0, g.schulterZ]), drehY(vorzeichen * 90)));
      const r = q.oberarm[0].radius;
      profil(`schulter-${seite}`, `Schulter ${seite}`, [anatomieSchnitt(-r * 0.8, r * 2.2, 1, 'oberarm'), anatomieSchnitt(0, r * 2 * Math.PI * 1.06, 1, 'oberarm'), anatomieSchnitt(r * 1.2, r * 2 * Math.PI * 0.85, 1, 'oberarm')], lage);
      profil(`oberarm-${seite}`, `Oberarm ${seite}`, q.oberarm, lage);
      lage = mal(mal(lage, verschiebung([0, 0, l.oberarm])), drehX(p[`ellbogen${ende}`]));
      gelenke[`ellbogen-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      // Kugel mindestens so groß wie beide angrenzenden Segmentenden (Oberarmende und Unterarmanfang).
      kugel(`ellbogen-${seite}`, `Ellbogen ${seite}`, Math.max(q.oberarm.at(-1).radius, q.unterarm[0].radius), lage);
      profil(`unterarm-${seite}`, `Unterarm ${seite}`, segmentMitKappe(q.unterarm), lage);
      lage = mal(lage, verschiebung([0, 0, l.unterarm]));
      gelenke[`handgelenk-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      kugel(`handgelenk-${seite}`, `Handgelenk ${seite}`, q.unterarm.at(-1).radius, lage);
      const hb = k.masse.handlaenge * 0.43, ht = k.masse.handlaenge * 0.19;
      const hand = [[-0.04, 0.64], [0.18, 0.92], [0.5, 0.98], [0.84, 0.82], [1, 0.22]].map(([z, f]) => anatomieSchnitt(z * k.masse.handlaenge, umfangEllipse(hb * f, ht * f), hb / ht, 'hand'));
      profil(`hand-${seite}`, `Hand ${seite}`, hand, lage);
      teile.at(-1).daumen = [[0.10, 0.10, 0.04, 0.82], [0.32, 0.21, 0.08, 0.90], [0.52, 0.26, 0.11, 0.35]].map(([z, x, y, f]) => ({ ...anatomieSchnitt(z * k.masse.handlaenge, hb * 0.95 * f, 0.88, 'rund', -y * k.masse.handlaenge), versatzX: vorzeichen * x * k.masse.handlaenge }));
      // Beine an den Hüftgelenkzentren (g.huefteX, Recherche §4); koerperRechnen hat Überlappung und Überstand geprüft.
      lage = mal(mal(verschiebung([vorzeichen * g.huefteX, 0, g.huefteZ]), drehY(vorzeichen * (180 - p[`huefte${ende}`]))), drehX(p[`huefteVor${ende}`]));
      gelenke[`huefte-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      kugel(`huefte-${seite}`, `Hüfte ${seite}`, q.oberschenkel[0].radius, lage);
      profil(`oberschenkel-${seite}`, `Oberschenkel ${seite}`, segmentMitKappe(seite === 'rechts' ? beinSpiegeln(q.oberschenkel) : q.oberschenkel), lage);
      lage = mal(mal(lage, verschiebung([0, 0, l.oberschenkel])), drehX(-p[`knie${ende}`]));
      gelenke[`knie-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      kugel(`knie-${seite}`, `Knie ${seite}`, Math.max(q.oberschenkel.at(-1).radius, q.unterschenkel[0].radius), lage);
      profil(`unterschenkel-${seite}`, `Unterschenkel ${seite}`, segmentMitKappe(q.unterschenkel), lage);
      lage = mal(lage, verschiebung([0, 0, l.unterschenkel]));
      gelenke[`knoechel-${seite}`] = punktDrehen(lage, [0, 0, 0]);
      kugel(`knoechel-${seite}`, `Knöchel ${seite}`, q.unterschenkel.at(-1).radius, lage);
      const f = k.masse.fusslaenge, fb = k.masse.fussbreite;
      const fuss = [[-0.14, 0.52, 0.40, -0.02], [0, 0.62, 0.55, -0.04], [0.38, 0.92, 0.88, -0.18], [0.76, 1, 1, -0.24], [1, 0.93, 0.94, -0.25]].map(([z, b, t, y]) => anatomieSchnitt(z * l.fuss, umfangEllipse(fb * b, f * t), fb * b / (f * t), 'fuss', f * y));
      profil(`fuss-${seite}`, `Fuß ${seite}`, fuss, lage);
    }
    // Unterseite je Fuß (Z, Planlage): darauf kommt beim Anpassen die Stiefelsohle – auch wenn der Fuß gebeugt steht
    const sohlen = Object.fromEntries(['links', 'rechts'].map((seite) => [seite, planBoden(teile.filter((t) => t.rolle === `fuss-${seite}`))]));
    return { ok: true, plan: { art: 'figur', teile, ...k, gelenke, boden: planBoden(teile), sohlen }, info: [{ name: 'Teile', wert: `${teile.length} einzeln ausblendbare Körper` }], hinweise: ['Nicht gemessene Zusatzmaße sind geschätzt (ANSUR-II-Mittel, Streuung 5–20 mm). Anatomisch angenäherte Körperformen (bei älteren Formwerk-Versionen runde) dienen als Anpassungshilfe; vor dem Bau nachmessen.', ...romHinweise(p)] };
  } catch (e) { return absage(e); }
}

// Analytische Rüstungsausschnitte (Visier/Nacken am Helm, Arm-/Hals-/Taillenausschnitte am Brust-/Rückenpanzer,
// Spann-/Kniekehlenbogen am Schienbein): eine gemeinsame Quelle für 3D-Werkzeuge und Dübellager-Prüfung.
function ausschnittPlanen(p, k, zBasis) {
  if (!p.ausschnitte) return [];
  const { schnitte, z0, z1 } = zBasis;
  const aus = [];
  if (p.zone === 'helm') {
    const L = k.laengen.kopf;
    const kb = Math.max(...schnitte.map((s) => s.breite)) + 2 * (p.abstand + p.wandstaerke);
    if (z1 > L * 0.42 && z1 - z0 > L * 0.35) {
      const zVisier = Math.min(L * 0.50, z1 - L * 0.16);
      aus.push({ typ: 'rundquaderY', seiteY: 'vorne', gruppe: 'tvisier', cx: 0, cz: zVisier, breite: kb * 0.72, hoeheZ: L * 0.18, radius: L * 0.055 });
      if (z0 < L * 0.40) {
        const hMund = (zVisier - z0) + 28;
        aus.push({ typ: 'rundquaderY', seiteY: 'vorne', gruppe: 'tvisier', cx: 0, cz: z0 + (zVisier - z0) / 2 - 12, breite: kb * 0.39, hoeheZ: hMund, radius: L * 0.075 });
      }
    }
    if (!p.offenHinten && z0 < L * 0.22 && z1 - z0 > L * 0.45) {
      aus.push({ typ: 'rundquaderY', seiteY: 'hinten', cx: 0, cz: z0 - 10, breite: kb * 0.72, hoeheZ: L * 0.36, radius: L * 0.14 });
    }
  } else if (p.zone === 'brust' || p.zone === 'ruecken') {
    const Lr = k.laengen.rumpf, sx = k.gelenk.schulterX, sz = k.gelenk.schulterZ - p.beinlaenge;
    const rHals = k.masse.halsumfang / (2 * Math.PI);
    const seiteY = p.zone === 'brust' ? 'vorne' : 'hinten';
    if (z1 > sz - 0.12 * Lr) {
      for (const vz of [1, -1]) aus.push({ typ: 'zylinderY', seiteY, cx: vz * (sx + 0.08 * sx), cz: sz - 0.03 * Lr, radius: 0.40 * sx + p.abstand });
    }
    if (z1 > Lr - 0.10 * Lr) {
      aus.push({ typ: 'zylinderY', seiteY, cx: 0, cz: Lr + (p.zone === 'brust' ? 0.32 : 0.65) * rHals, radius: 1.15 * rHals + p.abstand });
    }
    if (z1 - z0 > 0.30 * Lr) {
      for (const vz of [1, -1]) aus.push({ typ: 'zylinderY', seiteY, cx: vz * (sx * 0.98), cz: z0 - 0.24 * sx, radius: 0.34 * sx });
    }
  } else if (p.zone.startsWith('schienbein-')) {
    const Ls = k.laengen.unterschenkel, rK = k.masse.knoechelumfang / (2 * Math.PI);
    if (z1 > Ls * 0.85 && z1 - z0 > Ls * 0.30) {
      aus.push({ typ: 'zylinderY', seiteY: 'vorne', cx: 0, cz: z1 + 0.45 * rK, radius: 0.95 * rK + p.abstand });
    }
    if (!p.offenHinten && z0 < Ls * 0.12 && z1 - z0 > Ls * 0.30) {
      aus.push({ typ: 'zylinderY', seiteY: 'hinten', cx: 0, cz: z0 - 0.35 * rK, radius: 0.90 * rK + p.abstand });
    }
  }
  return aus;
}
function imAusschnitt(ausschnitte, x, y, z, rand = 11) {
  if (!ausschnitte?.length) return false;
  for (const c of ausschnitte) {
    if (c.seiteY === 'vorne' && y > 15) continue;
    if (c.seiteY === 'hinten' && y < -15) continue;
    if (c.typ === 'zylinderY') {
      if (Math.hypot(x - c.cx, z - c.cz) < c.radius + rand) return true;
    } else if (c.typ === 'rundquaderY') {
      if (Math.abs(x - c.cx) < c.breite / 2 + rand && Math.abs(z - c.cz) < c.hoeheZ / 2 + rand) return true;
    }
  }
  return false;
}

function zoneRechnen(p, k) {
  let schluessel = p.zone.split('-')[0];
  if (schluessel === 'schienbein') schluessel = 'unterschenkel';
  if (p.zone === 'helm') schluessel = 'kopf';
  let von = 0, bis = 1;
  if (['brust', 'ruecken', 'bauch'].includes(p.zone)) {
    schluessel = 'rumpf';
    [von, bis] = p.zone === 'bauch' ? k.bereiche.bauch : k.bereiche.brust;
  }
  const schnitte = schluessel === 'oberschenkel' && p.zone.endsWith('-rechts') ? beinSpiegeln(k.querschnitte[schluessel]) : k.querschnitte[schluessel], laenge = schnitte.at(-1).hoehe;
  const anfang = von * laenge, bereich = (bis - von) * laenge;
  const z0 = anfang + bereich * p.untergrenze / 100, z1 = anfang + bereich * p.obergrenze / 100;
  if (z1 - z0 < 16) throw new PlanFehler('Beginn und Ende müssen mindestens 16 mm Länge des Körperbereichs ergeben', 'obergrenze');
  let start = 0, winkel = 360;
  // Drehprofil beginnt auf +X. Vorne ist −Y (180…360°), hinten +Y (0…180°).
  if (p.zone === 'brust' || p.zone === 'bauch') { start = 180; winkel = 180; }
  else if (p.zone === 'ruecken') { start = 0; winkel = 180; }
  else if (p.offenHinten) { start = 90 + p.oeffnungswinkel / 2; winkel = 360 - p.oeffnungswinkel; }
  const decke = p.zone === 'helm' && p.obergrenze === 100;
  const ausschnitte = ausschnittPlanen(p, k, { schnitte, z0, z1, start, winkel, decke });
  return { schnitte, z0, z1, start, winkel, decke, ausschnitte };
}

/**
 * Achsenparallele Ausdehnung [x, y] eines Ringsektors (Start, Winkel in Grad, Außenradius, Innenradius) in der Lage des
 * Drehprofils (Drehung 0). Voller Kreis: 2R × 2R; Halbschale Brust/Bauch (180…360°): 2R × R.
 */
export function sektorBox(start, winkel, rAussen, rInnen = 0) {
  const ende = start + winkel, aussen = [start, ende];
  for (let a = Math.ceil(start / 90 - 1e-9) * 90; a < ende - 1e-9; a += 90) aussen.push(a);
  const punkte = aussen.map((a) => [rAussen * Math.cos(rad(a)), rAussen * Math.sin(rad(a))]);
  for (const a of [start, ende]) punkte.push([rInnen * Math.cos(rad(a)), rInnen * Math.sin(rad(a))]);
  const xs = punkte.map((q) => q[0]), ys = punkte.map((q) => q[1]);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}
// Radius vom globalen Segmentursprung bis zur tatsächlichen versetzten Kontur.
// Die Lager bleiben auf den radialen Teilungsebenen, auch bei gekrümmter Körperachse.
export function konturRadius(schnitte, z, winkel, versatz = 0, decke = false) {
  if (!schnitte[0].profil) {
    const m = ovalBei(schnitte, z);
    return 1 / Math.hypot(Math.cos(winkel) / (m.breite / 2 + versatz), Math.sin(winkel) / (m.tiefe / 2 + versatz));
  }
  const punkte = loftSchnitte(schnitte, { von: z, bis: z, versatz, ...(decke ? { oben: versatz } : {}) })[0].punkte;
  const dx = Math.cos(winkel), dy = Math.sin(winkel);
  let radius = 0;
  for (let i = 0; i < punkte.length; i++) {
    const a = punkte[i], b = punkte[(i + 1) % punkte.length], ex = b[0] - a[0], ey = b[1] - a[1];
    const nenner = dx * ey - dy * ex;
    if (Math.abs(nenner) < 1e-10) continue;
    const r = (a[0] * ey - a[1] * ex) / nenner, t = (a[0] * dy - a[1] * dx) / nenner;
    if (r >= 0 && t >= 0 && t <= 1) radius = Math.max(radius, r);
  }
  return radius;
}
function konturMaxRadius(schnitte) {
  return Math.max(...schnitte.flatMap((s) => s.profil ? s.profil.map(([x, y]) => Math.hypot(x + (s.versatzX ?? 0), y + (s.versatzY ?? 0))) : [s.breite / 2 || s.radius, s.tiefe / 2 || s.radius]));
}
/** Bauraumprüfung im Plan (Fund 8): größte Kante jedes geplanten Druckstücks gegen den Bauraum, Absage mit Feld bauraum. */
export function bauraumPruefen(teile, bauraum) {
  for (const t of teile) {
    const kante = Math.max(...t.groesse);
    pruefe(kante <= bauraum + 1e-6, `Bauraum: ein Druckstück braucht ${mm(kante)} mm Kante, der Bauraum ist ${mm(bauraum)} mm. Bauraum auf mindestens ${mm(Math.ceil(kante))} mm erhöhen`, 'bauraum');
  }
}
/** Konservative Hüllen in Drucklage: Sektor-Mitte auf +X, Schnitte bleiben echte Ebenen. */
export function teilenPlanen(zone, p) {
  const maxR = konturMaxRadius(zone.schnitte) + p.abstand + p.wandstaerke;
  const reserve = 2 + maxR * 0.02, lager = 7;
  const rBei = (z) => radiusBei(zone.schnitte, z) + p.abstand + p.wandstaerke;
  const wandMitte = Math.min(p.wandstaerke / 2, 1.6);
  // Steilheit der Außenfläche: Radiusspanne im Fenster z ± halbe (Pad ±8 mm, radiale Pads ±3,6 mm).
  const spanne = (z, halbe) => {
    let lo = rBei(z), hi = lo;
    for (let j = -4; j <= 4; j++) { const r = rBei(z + halbe * j / 4); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    return [lo, hi];
  };
  // Padmitte: Grundlage rBei(z) + 3,6 − Wandmitte; bei steilem Profil bis zu die halbe Wandmitte nach außen, damit das Loch
  // nicht in der wachsenden Wand liegt, der Pad aber an der Schnittebene noch mit mindestens Wandmitte/2 in der Wand sitzt.
  const lagerRadius = (z, halbe, winkel) => {
    // Lager müssen an der ovalen Wand (inkl. 3D-Helmkalotte) sitzen, nicht am Kreis gleichen Umfangs.
    const radius = (h) => konturRadius(zone.schnitte, h, winkel, p.abstand + p.wandstaerke, zone.decke);
    const rz = radius(z), hi = Math.max(...Array.from({ length: 9 }, (_, j) => radius(z + halbe * (j - 4) / 4)));
    return rz + Math.min(hi - rz, wandMitte / 2) + 3.6 - wandMitte;
  };
  const band = (z0, z1, start, winkel) => {
    const richtungen = [start, start + winkel];
    for (let a = Math.ceil(start / 90) * 90; a < start + winkel; a += 90) richtungen.push(a);
    const rs = [z0, z1, ...zone.schnitte.filter((q) => q.hoehe > z0 && q.hoehe < z1).map((q) => q.hoehe)].flatMap((z) => {
      return richtungen.map((w) => konturRadius(zone.schnitte, z, rad(w), p.abstand + p.wandstaerke, zone.decke));
    });
    return { min: Math.max(0, Math.min(...rs) - p.wandstaerke - reserve), max: Math.max(...rs) + reserve + lager };
  };
  // Ausdehnung eines Sektorstücks in seiner Drucklage (Mitte nach +X): fein abgetastet über Winkel und Höhe, außen mit
  // Reserve und Lager-Pads, innen die Hautseite der Wand – die ovale Kontur hat ihr Maximum nicht an den Sektorrändern.
  const sektorAusdehnung = (z0, z1, start, winkel, jeHoehe = false) => {
    const mitte = rad(start + winkel / 2), schritte = Math.max(4, Math.ceil(winkel / 4));
    const hoehen = [z0, z1, ...zone.schnitte.filter((q) => q.hoehe > z0 && q.hoehe < z1).map((q) => q.hoehe), ...[1, 2, 3].map((j) => z0 + (z1 - z0) * j / 4)];
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity, groesst = [0, 0];
    for (const z of hoehen) {
      if (jeHoehe) { xMin = yMin = Infinity; xMax = yMax = -Infinity; }
      for (let j = 0; j <= schritte; j++) {
      const t = rad(start + winkel * j / schritte), r = konturRadius(zone.schnitte, z, t, p.abstand + p.wandstaerke, zone.decke);
      for (const rr of [r + reserve + lager, Math.max(0, r - p.wandstaerke - reserve)]) {
        const x = rr * Math.cos(t - mitte), y = rr * Math.sin(t - mitte);
        xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
      }
      }
      groesst = [Math.max(groesst[0], xMax - xMin), Math.max(groesst[1], yMax - yMin)];
    }
    return groesst;
  };
  const aufsatz = zone.decke ? p.abstand + p.wandstaerke : 0;
  // Ausdehnung statt Quadrat: Halbschalen sind nur halb so tief wie breit (Fund 9).
  const [boxX, boxY] = sektorBox(zone.start, zone.winkel, maxR + reserve);
  const ganzeBreite = Math.max(boxX, boxY);
  const mussTeilen = p.teilen && (ganzeBreite > p.bauraum || zone.z1 - zone.z0 + aufsatz > p.bauraum);
  if (!mussTeilen) return [{ z0: zone.z0, z1: zone.z1, start: zone.start, winkel: zone.winkel, drehung: 0, groesse: [boxX, boxY, zone.z1 - zone.z0 + aufsatz], lager: [] }];
  // Gleiche Winkelteilung für alle Höhen: Nachbarlöcher fluchten auch bei veränderlichem Radius.
  const volleBreite = Math.max(...sektorBox(zone.start, zone.winkel, maxR + reserve + lager));
  // So wenige Sektoren wie möglich: jedes Stück passt mit seiner Sehne (Breite) und Wölbung (Tiefe) in den Bauraum.
  // Früher galt eine Bogenlänge ≤ 45 % des Bauraums – ein Brustpanzer zerfiel so in schmale Streifen.
  const aussenR = maxR + reserve + lager, innenR = Math.max(0, maxR - p.wandstaerke - reserve);
  // je Höhe: wie stark der Radius über die Höhe wechselt, lösen danach die Bänder (zerlegen)
  const passt = (n) => Array.from({ length: n }, (_, i) => sektorAusdehnung(zone.z0, zone.z1, zone.start + i * zone.winkel / n, zone.winkel / n, true))
    .every(([x, y]) => x <= p.bauraum && y <= p.bauraum);
  let winkelZahl = 1;
  const hatAusschnitte = (zone.ausschnitte?.length ?? 0) > 0;
  const symmetrischTeilen = hatAusschnitte && zone.winkel > 180;
  const sekBasis = (n) => (zone.winkel === 360 && n > 1 && hatAusschnitte ? 90 : zone.start);
  if (volleBreite > p.bauraum) {
    winkelZahl = Math.max(1, Math.ceil(zone.winkel / 180));
    if (symmetrischTeilen && winkelZahl % 2 === 1) winkelZahl++;
    while (!passt(winkelZahl) && winkelZahl < 64) winkelZahl += (symmetrischTeilen ? 2 : 1);
  }
  const hoeheBis = (z0, z1) => z1 - z0 + (zone.decke && z1 === zone.z1 ? aufsatz : 0);
  // Bei symmetrischen Frontausschnitten (z. B. Helm-Visier) mindestens links/rechts teilen, damit ein horizontaler Schnitt keinen Frontsektor zertrennt.
  if (symmetrischTeilen && winkelZahl === 1 && hoeheBis(zone.z0, zone.z1) > p.bauraum) winkelZahl = 2;
  const w = zone.winkel / winkelZahl, basisStart = sekBasis(winkelZahl);
  const baender = [];
  // Schnitthöhe: Mitte, sofern kein flacherer Schnitt innerhalb ±30 % bei gleich eingehaltener Druckstückhöhe existiert.
  const schnittHoehe = (z0, z1) => {
    const mitte = (z0 + z1) / 2;
    if (z1 - z0 < 80 || hoeheBis(z0, mitte) > p.bauraum || hoeheBis(mitte, z1) > p.bauraum) return mitte;
    let beste = mitte, bestSpanne = spanne(mitte, 8)[1] - spanne(mitte, 8)[0];
    for (const t of [0.45, 0.55, 0.4, 0.6, 0.35, 0.65]) {
      const z = z0 + (z1 - z0) * t;
      if (hoeheBis(z0, z) > p.bauraum || hoeheBis(z, z1) > p.bauraum) continue;
      const s = spanne(z, 8), d = s[1] - s[0];
      if (d < bestSpanne - 1) { beste = z; bestSpanne = d; }
    }
    return beste;
  };
  const zerlegen = (z0, z1, tiefe = 0) => {
    const hoehe = hoeheBis(z0, z1);
    const huellen = Array.from({ length: winkelZahl }, (_, i) => {
      if (winkelZahl === 1) return sektorBox(zone.start, zone.winkel, band(z0, z1, zone.start, w).max);
      return sektorAusdehnung(z0, z1, basisStart + i * w, w);
    });
    const breite = Math.max(...huellen.map((h) => h[0])), tiefeY = Math.max(...huellen.map((h) => h[1]));
    if (hoehe > p.bauraum || breite > p.bauraum || tiefeY > p.bauraum) {
      if (tiefe >= 10 || z1 - z0 < 8) throw new PlanFehler('Die Form braucht größere Druckstücke', 'bauraum');
      const m = schnittHoehe(z0, z1); zerlegen(z0, m, tiefe + 1); zerlegen(m, z1, tiefe + 1);
    } else baender.push({ z0, z1, groesse: [breite, tiefeY, hoehe] });
  };
  // Erst in gleich hohe Bänder (so wenige wie der Bauraum zulässt), erst dann bei Bedarf weiter halbieren –
  // reines Halbieren machte aus 445 mm vier statt drei Bänder.
  const baenderZahl = Math.max(1, Math.ceil((hoeheBis(zone.z0, zone.z1) - 1e-6) / p.bauraum));
  // Grenzen einmal rechnen: Nachbarbänder teilen exakt dieselbe Schnitthöhe (Gegenlöcher fluchten).
  // Jede innere Grenze sucht wie schnittHoehe die flachste Stelle in ±30 % eines Bandes um die gleichmäßige Höhe.
  const grenzen = [zone.z0];
  const bandL = (zone.z1 - zone.z0) / baenderZahl;
  for (let i = 1; i < baenderZahl; i++) {
    const ziel = zone.z0 + bandL * i, vorher = grenzen[i - 1], rest = baenderZahl - i;
    let beste = ziel, bestSpanne = Infinity;
    for (const t of [0, -0.1, 0.1, -0.2, 0.2, -0.3, 0.3]) {
      const z = ziel + bandL * t;
      if (z <= vorher + 1 || hoeheBis(vorher, z) > p.bauraum || hoeheBis(z, zone.z1) > p.bauraum * rest) continue;
      const sp = spanne(z, 8), d = sp[1] - sp[0];
      if (d < bestSpanne - 1) { beste = z; bestSpanne = d; }
    }
    grenzen.push(beste);
  }
  grenzen.push(zone.z1);
  for (let i = 0; i < baenderZahl; i++) zerlegen(grenzen[i], grenzen[i + 1]);
  const teile = [];
  for (let j = 0; j < baender.length; j++) for (let i = 0; i < winkelZahl; i++) {
    const b = baender[j], start = basisStart + i * w;
    const lagerpunkte = [];
    // Ein Lochpaar je Höhenschnitt und Sektor, immer außerhalb der Hautfläche und außerhalb von Rüstungsausschnitten.
    for (const z of [b.z0, b.z1]) if (z !== zone.z0 && z !== zone.z1) {
      for (const u of [0.5, 0.36, 0.64, 0.24, 0.76, 0.15, 0.85]) {
        const a = rad(start + w * u), r = lagerRadius(z, 8, a);
        const lx = r * Math.cos(a), ly = r * Math.sin(a);
        if (imAusschnitt(zone.ausschnitte, lx, ly, z, 11)) continue;
        lagerpunkte.push({ mitte: [lx, ly, z], achse: [0, 0, 1], steil: spanne(z, 8)[1] - rBei(z) > wandMitte / 2 });
        break;
      }
    }
    // Radiale Ebenen: zwei Verbindungen auf dem ungeschnittenen Wandabschnitt, weit genug von waagrechten Schnitten und Ausschnitten.
    for (const [a, innen] of [[start, i > 0 || zone.winkel === 360], [start + w, i < winkelZahl - 1 || zone.winkel === 360]]) if (innen && winkelZahl > 1) {
      const t = rad(a);
      if (!hatAusschnitte) {
        for (const z of [b.z0 + (b.z1 - b.z0) * 0.3, b.z0 + (b.z1 - b.z0) * 0.7]) {
          const r = lagerRadius(z, 3.6, t);
          lagerpunkte.push({ mitte: [r * Math.cos(t), r * Math.sin(t), z], achse: [-Math.sin(t), Math.cos(t), 0], steil: spanne(z, 3.6)[1] - rBei(z) > wandMitte / 2 });
        }
      } else {
        const zMin = b.z0 + 8;
        const zMax = zone.decke && b.z1 === zone.z1 ? Math.min(b.z1 - 8, zone.z1 * 0.84) : b.z1 - 8;
        if (zMax > zMin) {
          let best = [0, -1], curStart = -1;
          for (let s = 0; s <= 24; s++) {
            const zh = zMin + (zMax - zMin) * s / 24, r = lagerRadius(zh, 3.6, t);
            const frei = !imAusschnitt(zone.ausschnitte, r * Math.cos(t), r * Math.sin(t), zh, 10);
            if (frei && curStart < 0) curStart = zh;
            if ((!frei || s === 24) && curStart >= 0) {
              const ende = frei ? zh : zMin + (zMax - zMin) * (s - 1) / 24;
              if (ende - curStart > best[1] - best[0]) best = [curStart, ende];
              curStart = -1;
            }
          }
          const span = best[1] - best[0];
          const zs = span >= 22 ? [best[0] + span * 0.28, best[0] + span * 0.72] : span >= 8 ? [(best[0] + best[1]) / 2] : [];
          for (const z of zs) {
            const r = lagerRadius(z, 3.6, t);
            lagerpunkte.push({ mitte: [r * Math.cos(t), r * Math.sin(t), z], achse: [-Math.sin(t), Math.cos(t), 0], steil: spanne(z, 3.6)[1] - rBei(z) > wandMitte / 2 });
          }
        }
      }
    }
    teile.push({ ...b, start, winkel: w, drehung: winkelZahl === 1 ? 0 : -(start + w / 2), lager: lagerpunkte });
  }
  if (teile.length > 256) throw new PlanFehler('Zu viele Druckstücke: wähle einen größeren Bauraum', 'bauraum');
  return teile;
}
export function schalePlanen(eingabe) {
  try {
    const roh = lesen(eingabe, 'schale');
    if (roh.untergrenze >= roh.obergrenze) throw new PlanFehler('Das Ende muss hinter dem Beginn liegen', 'obergrenze');
    // Abstand 0 = Vorgabe des Körperbereichs (Recherche §5, Mitte der Spanne); ein eingegebener Wert gilt unverändert.
    const vorgabe = roh.abstand === 0, p = { ...roh, abstand: vorgabe ? zonenAbstand(roh.zone) : roh.abstand };
    const k = koerperRechnen(p), zone = zoneRechnen(p, k), teile = teilenPlanen(zone, p);
    if (p.teilen) bauraumPruefen(teile, p.bauraum);
    const name = ZONEN.find(([z]) => z === p.zone)[1];
    const steil = teile.some((t) => t.lager.some((l) => l.steil));
    return { ok: true, plan: { art: 'schale', ...k, zone, abstand: p.abstand, wandstaerke: p.wandstaerke, bauraum: p.teilen ? p.bauraum : null, teile: teile.map((t, i) => ({ ...t, rolle: `schale-${p.zone}-${i + 1}`, name: `${name} – Schale ${i + 1}` })) }, info: [{ name: 'Druckstücke', wert: `${teile.length}` }, { name: 'Maße', wert: `Abstand ${mm(p.abstand)} mm${vorgabe ? ' (Vorgabe des Körperbereichs)' : ''}, Wand ${mm(p.wandstaerke)} mm, jeweils radial` }], hinweise: ['Zum Drucken Stützen vorsehen. Erst eine kleine Passprobe bauen.', ...(vorgabe ? ['Der Abstand ist eine Annahme aus der Recherche (Spanne je Körperbereich); vor dem Drucken an einem Mockup prüfen.'] : []), ...(teile.length > 1 ? ['Schnittseiten mit 12 mm langen Stiften verbinden: Löcher 3,2 mm breit und je 6 mm tief.'] : []), ...(steil ? ['An steilen Profilstellen sitzen einzelne Stiftlöcher knapp an der Wand: Passprobe bauen und die Löcher vor dem Verbinden prüfen.'] : [])] };
  } catch (e) { return absage(e); }
}

// ── Loft-Querschnitte (kern.loft) ──
const EINHEIT = verschiebung([0, 0, 0]);
/** Merkmalserkennung: nur wenn der Kern kern.loft anbietet (ältere Formwerk-Versionen: Rückfall auf den runden Drehkörper). o.loft === false erzwingt den Rückfall. */
// Kennt der Kern die Anfrage noch nicht (nativer Kern vor seinem Einbau), merkt sich das Plugin das und baut rund weiter
let loftUnbekannt = false;
const loftFehlt = (e) => e?.code === 'nicht_unterstuetzt' || /nicht_unterstuetzt|kennt die Anfrage/.test(String(e?.message ?? e));
export const loftVerfuegbar = (kern, o = {}) => o.loft !== false && !loftUnbekannt && typeof kern?.loft === 'function';
/** Loft versuchen; meldet der Kern „nicht unterstützt“, einmalig auf den Rückfall umschalten. */
async function mitRueckfall(loftWeg, rueckfall) {
  try {
    return await loftWeg();
  } catch (e) {
    if (!loftFehlt(e)) throw e;
    loftUnbekannt = true;
    return rueckfall();
  }
}
const spaltenRichtung = (m, s) => { const v = [m[4 * s], m[4 * s + 1], m[4 * s + 2]], n = Math.hypot(...v); return v.map((x) => x / n); };
/** Ovalmaße (volle Breite und Tiefe) bei Höhe z, gleiche glatte Überblendung wie radiusBei; außerhalb bleiben die Endmaße. */
export function ovalBei(schnitte, z) {
  const maß = (s) => ({ breite: s.breite ?? 2 * s.radius, tiefe: s.tiefe ?? 2 * s.radius });
  if (z <= schnitte[0].hoehe) return maß(schnitte[0]);
  for (let i = 1; i < schnitte.length; i++) {
    const a = schnitte[i - 1], b = schnitte[i];
    if (z <= b.hoehe) {
      const t = (z - a.hoehe) / (b.hoehe - a.hoehe), g = t * t * (3 - 2 * t);
      const av = maß(a), bv = maß(b);
      return { breite: av.breite + (bv.breite - av.breite) * g, tiefe: av.tiefe + (bv.tiefe - av.tiefe) * g };
    }
  }
  return maß(schnitte.at(-1));
}
// Stützschnitte des Lofts: die geplanten Schnitte. Läuft ein Körper in einer Kappe aus (Scheitel mit Radius < 1 mm, wie bei
// profilPunkte), kommt ein Schnitt bei 70 % der letzten Strecke dazu, mit dem Ellipsenfaktor √(1 − 0,7²): ellipsoidähnlicher Kopf in 5 Schnitten.
function loftBasis(schnitte) {
  const n = schnitte.length;
  if (n < 3 || schnitte.at(-1).radius >= 1) return schnitte;
  const a = schnitte[n - 2], b = schnitte[n - 1], t = 0.7, f = Math.sqrt(1 - t * t);
  return [...schnitte.slice(0, -1), { hoehe: a.hoehe + t * (b.hoehe - a.hoehe), breite: a.breite * f, tiefe: a.tiefe * f, umfang: a.umfang * f }, b];
}
// Monotone kubische Hermite-Interpolation (Fritsch–Carlson PCHIP): glatte Steigungen über Messhöhen ohne
// Nullsteigungs-Stufen (keine Querwülste) und ohne Überschwingen an Übergängen.
function pchipSteigungen(zs, ys) {
  const n = zs.length;
  if (n < 2) return [0];
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (zs[i + 1] - zs[i]));
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const h0 = zs[i] - zs[i - 1], h1 = zs[i + 1] - zs[i];
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}
function pchipWert(zs, ys, ms, z) {
  if (z <= zs[0]) return ys[0];
  if (z >= zs[zs.length - 1]) return ys[ys.length - 1];
  let i = 1;
  while (i < zs.length - 1 && zs[i] < z) i++;
  const h = zs[i] - zs[i - 1], t = (z - zs[i - 1]) / h;
  return (1 + 2 * t) * (1 - t) * (1 - t) * ys[i - 1] + t * (1 - t) * (1 - t) * h * ms[i - 1] + t * t * (3 - 2 * t) * ys[i] + t * t * (t - 1) * h * ms[i];
}
/** Anatomische Spline-Querschnitte in starrer Weltlage; alte Daten ohne Profil bleiben Ellipsen.
 * Zwischen Messhöhen monoton kubisch (PCHIP) interpolieren, Zugaben radial vom jeweiligen Profilzentrum.
 * mitte/normale/xAchse/a/b bleiben diagnostische Referenzmaße; der Kern nutzt ausschließlich punkte.
 */
export function loftSchnitte(schnitte, o = {}) {
  const basis = schnitte[0].profil ? schnitte : o.zwischen ? schnitte : loftBasis(schnitte);
  const bisVoll = schnitte.at(-1).hoehe;
  const von = o.von ?? schnitte[0].hoehe, bis = o.bis ?? bisVoll, versatz = o.versatz ?? 0, lage = o.lage ?? EINHEIT;
  const einzel = Math.abs(bis - von) < 1e-9;
  const stuetzen = basis.flatMap((s, i) => i === 0 ? [s.hoehe] : Array.from({ length: (o.zwischen ?? 0) + 1 }, (_, j) => basis[i - 1].hoehe + (s.hoehe - basis[i - 1].hoehe) * (j + 1) / ((o.zwischen ?? 0) + 1)));
  const normale = spaltenRichtung(lage, 2), xAchse = spaltenRichtung(lage, 0);
  const kuppel = o.oben > 0 && !!basis[0].profil && basis.length >= 2 && basis.at(-1).radius < 2;
  // Helm-Kalotte bereits oberhalb der Stirn (vor der 90-%-Einschnürung) als echte 3D-Ellipsoid-Kuppel starten.
  const idxKuppel = Math.max(1, basis.length - 4);
  const kappeStart = kuppel ? basis[idxKuppel].hoehe : bis;
  const hKuppel = kuppel ? (bisVoll - kappeStart) + o.oben : 0;
  let pchip;
  if (basis[0].profil) {
    const zs = basis.map((s) => s.hoehe);
    const vxs = basis.map((s) => s.versatzX ?? 0), vys = basis.map((s) => s.versatzY ?? 0);
    const nP = basis[0].profil.length;
    pchip = {
      zs, vxs, vys, mvx: pchipSteigungen(zs, vxs), mvy: pchipSteigungen(zs, vys),
      pxs: Array.from({ length: nP }, (_, j) => { const ys = basis.map((s) => s.profil[j][0]); return [ys, pchipSteigungen(zs, ys)]; }),
      pys: Array.from({ length: nP }, (_, j) => { const ys = basis.map((s) => s.profil[j][1]); return [ys, pchipSteigungen(zs, ys)]; }),
    };
  }
  const schnittRoh = (z) => {
    const m = ovalBei(basis, z), beschreibung = { mitte: punktDrehen(lage, [0, 0, z]), normale, xAchse, a: Math.max(m.breite / 2 + versatz, 1e-3), b: Math.max(m.tiefe / 2 + versatz, 1e-3) };
    if (!pchip) return { art: 'ellipse', ...beschreibung };
    const { zs, vxs, vys, mvx, mvy, pxs, pys } = pchip;
    const vx = pchipWert(zs, vxs, mvx, z), vy = pchipWert(zs, vys, mvy, z);
    const lokal = pxs.map(([xs, mxs], j) => {
      let x = pchipWert(zs, xs, mxs, z), y = pchipWert(zs, pys[j][0], pys[j][1], z);
      const r = Math.hypot(x, y);
      if (r > 1e-9) { x += versatz * x / r; y += versatz * y / r; }
      return [x, y];
    });
    const punkte = lokal.map(([x, y]) => punktDrehen(lage, [x + vx, y + vy, z]));
    return { art: 'spline', punkte, ...beschreibung, _lokal: lokal, _vx: vx, _vy: vy };
  };
  const kappeRing = kuppel ? schnittRoh(kappeStart) : null;
  const schnittBei = (z) => {
    if (kuppel && z > kappeStart + 1e-9) {
      // Geschlossene Helm-Kalotte mit echter 3D-Normalen-Zugabe: r(θ) = (R + d)·cos(θ), z(θ) = zStart + (H + d)·sin(θ).
      const s = Math.max(0, Math.min(1, (z - kappeStart) / hKuppel));
      const c = s >= 1 - 1e-6 ? 0.012 : Math.sqrt(Math.max(0, 1 - s * s)), cf = c * c;
      const punkte = kappeRing._lokal.map(([lx, ly]) => punktDrehen(lage, [kappeRing._vx * cf + lx * c, kappeRing._vy * cf + ly * c, z]));
      return { art: 'spline', punkte, mitte: punktDrehen(lage, [0, 0, z]), normale, xAchse, a: Math.max(kappeRing.a * c, 1e-3), b: Math.max(kappeRing.b * c, 1e-3) };
    }
    const r = schnittRoh(z);
    delete r._lokal; delete r._vx; delete r._vy;
    return r;
  };
  let hoehen;
  if (einzel) {
    hoehen = [von];
  } else {
    const endeUnten = kuppel ? Math.min(bis, kappeStart) : bis;
    if (o.gleichmaessig) {
      const stufen = kuppel ? 4 : 6;
      hoehen = endeUnten > von + 1e-7
        ? Array.from({ length: stufen + 1 }, (_, k) => von + (endeUnten - von) * k / stufen)
        : [von];
    } else {
      hoehen = endeUnten > von + 1e-7
        ? [von, ...stuetzen.filter((h) => h > von + 1e-7 && h < endeUnten - 1e-7), endeUnten]
        : [von];
    }
    if (o.unten > 0) hoehen.unshift(von - o.unten);
    if (kuppel) {
      for (const u of [0.22, 0.44, 0.66, 0.85, 1.0]) {
        const z = kappeStart + hKuppel * Math.sin(u * Math.PI / 2);
        if (z > von + 1e-7) hoehen.push(z);
      }
    } else if (o.oben > 0) {
      hoehen.push(bis + o.oben);
    }
  }
  return hoehen.map(schnittBei);
}
// Keil (Sektor start…start+winkel um die Z-Achse) als Prisma: Polygon mit Bogenpunkten alle ≤ 30°, Radius so, dass die Sehnen außerhalb des Teils liegen.
async function keilBauen(kern, start, winkel, radius, z0, z1) {
  const schritte = Math.ceil(winkel / 30), r = radius / Math.cos(rad(winkel / schritte / 2));
  const punkte = [];
  if (Math.abs(winkel - 180) > 1e-9) punkte.push([0, 0, z0]);
  for (let i = 0; i <= schritte; i++) { const a = rad(start + winkel * i / schritte); punkte.push([r * Math.cos(a), r * Math.sin(a), z0]); }
  const kurve = await kern.kurve({ art: 'polylinie', geschlossen: true, punkte });
  const regionen = await kern.regionen({ ursprung: [0, 0, z0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, [kurve]);
  if (regionen.length !== 1) throw new Error(`Schnittkeil: ${regionen.length} Bereiche statt einem`);
  const h = await kern.hochziehen(regionen[0], z1 - z0, { richtung: [0, 0, 1] });
  await kern.freigeben([kurve, ...regionen]);
  return h;
}
// Auch gespiegelte Profile beginnen in der entfernten Öffnung, nicht an einem festen Punktindex.
function splineNaht(s, richtung) {
  const i = s.punkte.reduce((beste, p, j, punkte) => p[1] * richtung > punkte[beste][1] * richtung ? j : beste, 0);
  return { ...s, punkte: [...s.punkte.slice(i), ...s.punkte.slice(0, i)] };
}
// Loft-Zweig von segmentBauen: Vollkörper oder Schale (Außen-Loft minus Innen-Loft), danach ggf. Sektor herausschneiden.
async function segmentLoft(kern, schnitte, o) {
  const von = o.von ?? schnitte[0].hoehe, bis = o.bis ?? schnitte.at(-1).hoehe, winkel = o.winkel ?? 360;
  // Bei Teilsektoren die Naht in die Öffnung legen: +Y hinten, bei der Rückenschale −Y vorne.
  // Die bisherige +X-Naht macht den Keilschnitt am glatten Loft ungültig (bei Halbschalen liegt sie sogar
  // auf der Schnittebene). Achsen UND Halbachsen tauschen erhält die Ellipse, auch bei wechselndem Ovalverhältnis.
  const bau = (versatz, unten, oben, zwischen, ruled, gleichmaessig = false) => {
    const liste = loftSchnitte(schnitte, { von, bis, versatz, unten, oben, zwischen, gleichmaessig });
    const nahtY = (o.start ?? 0) === 0 && winkel <= 180 ? -1 : 1;
    const querschnitte = winkel < 360 - 1e-9 ? liste.map((s) => s.art === 'spline' ? splineNaht(s, nahtY) : ({ ...s, xAchse: [0, nahtY, 0], a: s.b, b: s.a })) : liste;
    return kern.loft(querschnitte, { solid: true, ruled });
  };
  if (o.innen === undefined) {
    const zwischen = schnitte[0].profil ? schnitte[0].geradeVerbinden ? 7 : 3 : 0;
    let h = await bau(o.aussen ?? 0, 0, 0, zwischen, !!schnitte[0].profil);
    if (winkel < 360 - 1e-9) {
      const rMax = konturMaxRadius(schnitte) + (o.aussen ?? 0);
      const keil = await keilBauen(kern, o.start ?? 0, winkel, 2 * rMax + 20, von - 2, bis + 2);
      const neu = await kern.schneiden(h, keil);
      await kern.freigeben([h, keil]);
      h = neu;
    }
    return h;
  }
  const schaleRoh = async (ruled) => {
    const zwischen = ruled ? 3 : 0, gleich = !ruled;
    const aussen = await bau(o.aussen, 0, o.decke ? o.aussen : 0, zwischen, ruled, gleich);
    let innen;
    try {
      innen = await bau(o.innen, 0, o.decke ? o.innen : 0, zwischen, ruled, gleich);
    } catch (e) {
      await kern.freigeben(aussen);
      throw e;
    }
    let h;
    try {
      h = await kern.abziehen(aussen, innen);
    } finally {
      await kern.freigeben([aussen, innen]);
    }
    if (winkel < 360 - 1e-9) {
      const rMax = konturMaxRadius(schnitte) + (o.aussen ?? 0);
      const keil = await keilBauen(kern, o.start ?? 0, winkel, 2 * rMax + 20, von - 2, bis + (o.decke ? o.aussen : 0) + 2);
      try {
        const neu = await kern.schneiden(h, keil);
        await kern.freigeben([h, keil]);
        h = neu;
      } catch (e) {
        await kern.freigeben([h, keil]);
        throw e;
      }
    }
    return h;
  };
  // Glatte B-Spline-Schale über gleichmäßig verteilte PCHIP-Querschnitte; bei o.gerade oder Fehler Rückfall auf gerade Ringe.
  if (o.gerade) return schaleRoh(true);
  try {
    return await schaleRoh(false);
  } catch (e) {
    if (loftFehlt(e)) throw e;
    return schaleRoh(true);
  }
}

// Rückfall (bisheriger Weg): rundes Drehprofil mit r = U/(2π).
async function segmentRevolve(kern, schnitte, o = {}) {
  const von = o.von ?? schnitte[0].hoehe, bis = o.bis ?? schnitte.at(-1).hoehe;
  const aussen = profilPunkte(schnitte, von, bis, o.aussen ?? 0);
  const kontur = (punkte) => punkte.every((p) => Math.abs(p[0] - punkte[0][0]) < 1e-9) ? { art: 'linie', a: punkte[0], b: punkte.at(-1) } : { art: 'spline', punkte };
  const kurven = [await kern.kurve(kontur(aussen))];
  let rueckweg;
  if (o.innen !== undefined) {
    rueckweg = profilPunkte(schnitte, von, bis, o.innen);
    const innen = await kern.kurve(kontur(rueckweg));
    if (o.decke) {
      const a = [0, 0, bis + o.aussen], b = [0, 0, bis + o.innen];
      kurven.push(await kern.kurve({ art: 'linie', a: aussen.at(-1), b: a }));
      kurven.push(await kern.kurve({ art: 'linie', a, b }));
      kurven.push(await kern.kurve({ art: 'linie', a: b, b: rueckweg.at(-1) }));
    } else kurven.push(await kern.kurve({ art: 'linie', a: aussen.at(-1), b: rueckweg.at(-1) }));
    kurven.push(innen);
    kurven.push(await kern.kurve({ art: 'linie', a: rueckweg[0], b: aussen[0] }));
  } else {
    const oben = aussen.at(-1), unten = aussen[0];
    if (oben[0] > 1e-8) kurven.push(await kern.kurve({ art: 'linie', a: oben, b: [0, 0, bis] }));
    kurven.push(await kern.kurve({ art: 'linie', a: [0, 0, bis], b: [0, 0, von] }));
    kurven.push(await kern.kurve({ art: 'linie', a: [0, 0, von], b: unten }));
  }
  const regionen = await kern.regionen({ ursprung: [0, 0, 0], normale: [0, 1, 0], xRichtung: [1, 0, 0] }, kurven);
  if (regionen.length !== 1) throw new Error(`Körperabschnitt (${schnitte[0].umfang}, ${bis}): ${regionen.length} Bereiche statt einem`);
  const h = await kern.drehen(regionen[0], { punkt: [0, 0, 0], richtung: [0, 0, 1] }, { start: o.start ?? 0, winkel: o.winkel ?? 360 });
  await kern.freigeben([...kurven, ...regionen]);
  return h;
}
// EIN Zugang zur Segmentform in lokalen Koordinaten (Achse +Z): anatomischer Loft, sonst Drehkörper.
export async function segmentBauen(kern, schnitte, o = {}) {
  return loftVerfuegbar(kern, o) ? mitRueckfall(() => segmentLoft(kern, schnitte, o), () => segmentRevolve(kern, schnitte, o)) : segmentRevolve(kern, schnitte, o);
}
/** Segment in Weltlage: Loft direkt in der Lage (Querschnitte senkrecht zur gebeugten Segmentachse), Rückfall: Drehkörper lokal, dann einbacken. */
export async function segmentWelt(kern, schnitte, lage, o = {}) {
  const rund = async () => {
    const h = await segmentRevolve(kern, schnitte);
    const welt = await kern.einbacken(h, lage);
    await kern.freigeben(h);
    return welt;
  };
  if (loftVerfuegbar(kern, o)) {
    const profil = !!schnitte[0].profil;
    // Glatt durch die Messquerschnitte: eine durchgehende Fläche ohne Querstreifen. Scheitert der glatte Loft
    // (starke Formwechsel, z. B. Kinn → Schädel), dicht gesetzte Ringe gerade verbinden – gleiche Profilinterpolation.
    const glatt = () => kern.loft(loftSchnitte(schnitte, { lage }), { solid: true, ruled: false });
    const dicht = () => kern.loft(loftSchnitte(schnitte, { lage, zwischen: schnitte[0].geradeVerbinden ? 7 : 3 }), { solid: true, ruled: true });
    return mitRueckfall(async () => {
      if (!profil) return glatt();
      try {
        return await glatt();
      } catch (e) {
        if (loftFehlt(e)) throw e;
        return dicht();
      }
    }, rund);
  }
  const h = await segmentRevolve(kern, schnitte);
  const welt = await kern.einbacken(h, lage);
  await kern.freigeben(h);
  return welt;
}
async function figurBauen(kern, plan, o) {
  const teile = [];
  let boden = Infinity;
  for (const t of plan.teile) {
    o.signal.throwIfAborted();
    let welt;
    if (t.form === 'profil') {
      welt = await segmentWelt(kern, t.schnitte, t.lage);
      if (t.daumen && loftVerfuegbar(kern)) {
        const daumen = await segmentWelt(kern, t.daumen, t.lage);
        const hand = await kern.vereinen(welt, daumen);
        await kern.freigeben([welt, daumen]); welt = hand;
      }
    }
    else {
      const h = t.form === 'kugel' ? await kern.kugel({ mitte: [0, 0, 0], radius: t.radius }) : await kern.quader({ ecke: t.ecke, groesse: t.groesse });
      welt = await kern.einbacken(h, t.lage);
      await kern.freigeben(h);
    }
    boden = Math.min(boden, (await kern.info(welt)).min[2]);
    teile.push({ rolle: t.rolle, name: t.name, handle: welt, druckOben: [0, 0, 1], druckbar: false });
    o.fortschritt(teile.length / plan.teile.length);
  }
  // Genau die gebaute Unterkante, auch bei asymmetrischer Pose oder überlangen Händen.
  for (const t of teile) {
    const alt = t.handle;
    t.handle = await kern.einbacken(alt, verschiebung([0, 0, -boden]));
    await kern.freigeben(alt);
  }
  return { teile };
}
// Konvexer Sektor (≤90°) mit zwei radialen Ebenen, waagrechten Ebenen oben/unten; Radius weit außerhalb des Teils.
async function schnittBauen(kern, t, radius, decke, ganzerWinkel) {
  const z = t.z0, r = radius * 4;
  // Nur Höhe schneiden, wenn das Stück den ganzen Winkel der Zone hat; sonst ein Keil – auch über 90° (breite Stücke):
  // Bogenpunkte alle ≤ 30°, Radius so, dass die Sehnen außerhalb der Schale liegen.
  if (ganzerWinkel) return kern.quader({ ecke: [-r, -r, z], groesse: [2 * r, 2 * r, t.z1 - z + decke] });
  const schritte = Math.max(1, Math.ceil(t.winkel / 30)), rb = r / Math.cos(rad(t.winkel / schritte / 2));
  const punkte = [[0, 0, z]];
  for (let i = 0; i <= schritte; i++) { const w = rad(t.start + t.winkel * i / schritte); punkte.push([rb * Math.cos(w), rb * Math.sin(w), z]); }
  const kurve = await kern.kurve({ art: 'polylinie', geschlossen: true, punkte });
  // Wie in segmentBauen: erst ein Bereich aus der Kurve (Fund 4), dann hochziehen.
  const regionen = await kern.regionen({ ursprung: [0, 0, z], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, [kurve]);
  if (regionen.length !== 1) throw new Error(`Schnittsektor: ${regionen.length} Bereiche statt einem`);
  const h = await kern.hochziehen(regionen[0], t.z1 - z + decke, { richtung: [0, 0, 1] });
  await kern.freigeben([kurve, ...regionen]);
  return h;
}
// 3D-Werkzeuge für Rüstungsausschnitte bauen und abziehen; Werkzeuge derselben Gruppe werden vorab vereint.
async function ausschnitteAbziehen(kern, schale, ausschnitte, rMax) {
  if (!ausschnitte?.length || !loftVerfuegbar(kern)) return schale;
  const gruppen = new Map();
  const einzeln = [];
  const alle = [];
  try {
    for (const c of ausschnitte) {
      const vorne = c.seiteY === 'vorne';
      const yStart = vorne ? -(rMax + 60) : (rMax + 60);
      const yDir = vorne ? 1 : -1;
      const yLen = rMax + 55;
      let h;
      if (c.typ === 'zylinderY') {
        h = await kern.zylinder({ basis: [c.cx, yStart, c.cz], achse: [0, yDir, 0], radius: c.radius, hoehe: yLen });
      } else if (c.typ === 'rundquaderY' && typeof kern.werkzeug === 'function') {
        const rad = Math.max(0.5, Math.min(c.radius, c.breite / 2 - 0.5, c.hoeheZ / 2 - 0.5));
        // Rechtshändige Ebene: normale × xRichtung muss +Z ergeben (vorne: +Y × −X = +Z; hinten: −Y × +X = +Z).
        const xDir = vorne ? [-1, 0, 0] : [1, 0, 0];
        h = await kern.werkzeug({
          art: 'rundquader',
          ebene: { ursprung: [0, yStart, 0], normale: [0, yDir, 0], xRichtung: xDir },
          mitte: [vorne ? -c.cx : c.cx, c.cz],
          breite: c.breite,
          tiefe: c.hoeheZ,
          radius: rad,
          hoehe: yLen,
        });
      }
      if (h === undefined) continue;
      alle.push(h);
      if (c.gruppe) {
        const list = gruppen.get(c.gruppe) ?? [];
        list.push(h);
        gruppen.set(c.gruppe, list);
      } else einzeln.push(h);
    }
    const werkzeuge = [...einzeln];
    for (const list of gruppen.values()) {
      if (list.length === 1) werkzeuge.push(list[0]);
      else {
        const vereint = await kern.vereinen(list[0], list.slice(1));
        alle.push(vereint);
        werkzeuge.push(vereint);
      }
    }
    if (!werkzeuge.length) return schale;
    const neu = await kern.abziehen(schale, werkzeuge);
    await kern.freigeben([schale, ...alle]);
    return neu;
  } catch (e) {
    if (alle.length) await kern.freigeben(alle).catch(() => {});
    throw e;
  }
}

async function schaleBauen(kern, plan, o) {
  const z = plan.zone, wand = plan.wandstaerke;
  const maxR = konturMaxRadius(z.schnitte) + plan.abstand + wand;
  const versuch = async (gerade) => {
    let schale = await segmentBauen(kern, z.schnitte, { von: z.z0, bis: z.z1, aussen: plan.abstand + wand, innen: plan.abstand, decke: z.decke, start: z.start, winkel: z.winkel, gerade });
    if (z.ausschnitte?.length) {
      try {
        schale = await ausschnitteAbziehen(kern, schale, z.ausschnitte, maxR);
      } catch (e) {
        await kern.freigeben(schale).catch(() => {});
        throw e;
      }
    }
    const teile = [];
    try {
      for (const t of plan.teile) {
        o.signal.throwIfAborted();
        let h = schale;
        const zwischen = [], loecher = [], pads = [];
        let werkzeug;
        try {
          if (plan.teile.length > 1) {
            werkzeug = await schnittBauen(kern, t, maxR + 20, z.decke && t.z1 === z.z1 ? plan.abstand + wand : 0, t.winkel >= z.winkel - 1e-9);
            h = await kern.schneiden(schale, werkzeug);
            zwischen.push(werkzeug);
          }
          // Erst beschneiden: kleine Lager an kleinen Teilflächen statt an der gesamten Schale vereinigen.
          // Bohrung symmetrisch zur Schnittebene; nach dem Beschneiden 6 mm je Seite.
          for (const lager of t.lager) {
            let mitte = lager.mitte;
            if (!loftVerfuegbar(kern)) {
              // Beim runden Rückfall müssen auch die Lager am Kreis sitzen; Teilgrenzen und Gegenlöcher bleiben gleich.
              const z = mitte[2], a = Math.atan2(mitte[1], mitte[0]), halbe = lager.achse[2] === 1 ? 8 : 3.6;
              const radius = (h) => radiusBei(plan.zone.schnitte, h) + plan.abstand + wand;
              const rz = radius(z), hi = Math.max(...Array.from({ length: 9 }, (_, j) => radius(z + halbe * (j - 4) / 4))), wandMitte = Math.min(wand / 2, 1.6);
              const r = rz + Math.min(hi - rz, wandMitte / 2) + 3.6 - wandMitte;
              mitte = [r * Math.cos(a), r * Math.sin(a), z];
            }
            const basis = mitte.map((x, i) => x - lager.achse[i] * 8);
            const roh = await kern.zylinder({ basis, achse: lager.achse, radius: 3.6, hoehe: 16 });
            const pad = werkzeug ? await kern.schneiden(roh, werkzeug) : roh;
            if (pad !== roh) zwischen.push(roh);
            pads.push(pad);
            loecher.push(await kern.zylinder({ basis: mitte.map((x, i) => x - lager.achse[i] * 6), achse: lager.achse, radius: 1.6, hoehe: 12 }));
          }
          if (pads.length) {
            const neu = await kern.vereinen(h, pads);
            if (h !== schale) zwischen.push(h);
            zwischen.push(...pads); h = neu;
          }
          if (loecher.length) { const neu = await kern.abziehen(h, loecher); zwischen.push(h, ...loecher); h = neu; }
          // Jede Druckstück-Mitte zeigt nach +X. Ausschließlich drehen und verschieben.
          let neu = await kern.einbacken(h, drehZ(t.drehung));
          if (h !== schale) zwischen.push(h);
          const info = await kern.info(neu);
          if (!info.gueltig || info.koerper !== 1 || info.volumen <= 0) {
            zwischen.push(neu);
            throw new Error('Die Schale ergab kein zusammenhängendes Druckstück');
          }
          // Sicherheitsnetz: der Plan prüft den Bauraum bereits (bauraumPruefen, Feld bauraum); hier nur die gebaute Hülle.
          if (plan.bauraum && info.max.some((x, i) => x - info.min[i] > plan.bauraum + 0.01)) {
            zwischen.push(neu);
            throw new Error(`Das gebaute Druckstück überschreitet den Bauraum von ${mm(plan.bauraum)} mm (gebaut ${info.max.map((x, i) => mm(x - info.min[i])).join(' × ')} mm, geplant ${t.groesse.map(mm).join(' × ')} mm): Bauraum vergrößern`);
          }
          h = await kern.einbacken(neu, verschiebung([-(info.min[0] + info.max[0]) / 2, -(info.min[1] + info.max[1]) / 2, -info.min[2]]));
          zwischen.push(neu);
          await kern.freigeben([...new Set(zwischen)]);
          const i = teile.length;
          teile.push({ rolle: t.rolle, name: t.name, handle: h, anordnung: verschiebung([i * (Math.min(plan.bauraum ?? 2 * maxR, 2 * maxR) + 20), 0, 0]), druckOben: [0, 0, 1] });
          o.fortschritt((i + 1) / plan.teile.length);
        } catch (e) {
          const weg = [...new Set([...zwischen, ...pads, ...loecher, ...(h !== schale ? [h] : [])])];
          if (weg.length) await kern.freigeben(weg).catch(() => {});
          throw e;
        }
      }
      await kern.freigeben(schale);
      return { teile };
    } catch (e) {
      const weg = [...new Set([schale, ...teile.map((t) => t.handle)])];
      if (weg.length) await kern.freigeben(weg).catch(() => {});
      throw e;
    }
  };
  // Alle Schalen (auch mehrteilige) zuerst glatt über PCHIP + gleichmäßige Schnitte bauen; nur bei Fehler Rückfall auf gerade Ringe.
  if (plan.teile.length === 1) return versuch(false);
  try {
    return await versuch(false);
  } catch (e) {
    o.signal.throwIfAborted();
    return versuch(true);
  }
}

// ── Cosplay-Schattenrüstung (14-teilige Plattenrüstung aus Körpermaßen) ──
const SCHATTEN_TEILE = Object.freeze([
  { rolle: 'schatten-helm', name: 'Kronenhelm', typ: 'helm', seg: 'kopf', gruppe: 'helm' },
  { rolle: 'schatten-brust', name: 'Runen-Brustharnisch', typ: 'brust', seg: 'rumpf', gruppe: 'brust' },
  { rolle: 'schatten-ruecken', name: 'Rückenpanzer', typ: 'ruecken', seg: 'rumpf', gruppe: 'brust' },
  { rolle: 'schatten-schulter-links', name: 'Stachel-Schulterplatte links', typ: 'schulter', seite: 'links', vz: 1, seg: 'oberarm-links', gruppe: 'schultern' },
  { rolle: 'schatten-schulter-rechts', name: 'Stachel-Schulterplatte rechts', typ: 'schulter', seite: 'rechts', vz: -1, seg: 'oberarm-rechts', gruppe: 'schultern' },
  { rolle: 'schatten-guertel', name: 'Runengürtel', typ: 'guertel', seg: 'rumpf', gruppe: 'guertel' },
  { rolle: 'schatten-huefte-links', name: 'Hüftplatte links', typ: 'hueftplatte', seite: 'links', vz: 1, seg: 'oberschenkel-links', gruppe: 'guertel' },
  { rolle: 'schatten-huefte-rechts', name: 'Hüftplatte rechts', typ: 'hueftplatte', seite: 'rechts', vz: -1, seg: 'oberschenkel-rechts', gruppe: 'guertel' },
  { rolle: 'schatten-arm-links', name: 'Stulpen-Armschiene links', typ: 'armschiene', seite: 'links', vz: 1, seg: 'unterarm-links', gruppe: 'arme' },
  { rolle: 'schatten-arm-rechts', name: 'Stulpen-Armschiene rechts', typ: 'armschiene', seite: 'rechts', vz: -1, seg: 'unterarm-rechts', gruppe: 'arme' },
  { rolle: 'schatten-schenkel-links', name: 'Oberschenkelplatte links', typ: 'oberschenkel', seite: 'links', vz: 1, seg: 'oberschenkel-links', gruppe: 'beine' },
  { rolle: 'schatten-schenkel-rechts', name: 'Oberschenkelplatte rechts', typ: 'oberschenkel', seite: 'rechts', vz: -1, seg: 'oberschenkel-rechts', gruppe: 'beine' },
  { rolle: 'schatten-bein-links', name: 'Kniekachel-Beinschiene links', typ: 'beinschiene', seite: 'links', vz: 1, seg: 'unterschenkel-links', gruppe: 'beine' },
  { rolle: 'schatten-bein-rechts', name: 'Kniekachel-Beinschiene rechts', typ: 'beinschiene', seite: 'rechts', vz: -1, seg: 'unterschenkel-rechts', gruppe: 'beine' },
]);

export function schattenruestungPlanen(eingabe) {
  try {
    const p = lesen(eingabe, 'ruestung');
    const fig = figurPlanen(p);
    if (!fig.ok) return fig;
    const segMap = new Map(fig.plan.teile.map((t) => [t.rolle, t]));
    const teile = SCHATTEN_TEILE
      .filter((t) => p.auswahl === 'komplett' || t.gruppe === p.auswahl)
      .map((t) => {
        const seg = segMap.get(t.seg);
        return { ...t, lage: seg.lage, schnitte: seg.schnitte };
      });
    const auswahlName = RUESTUNG_AUSWAHL.find(([w]) => w === p.auswahl)[1];
    const auslageName = RUESTUNG_AUSLAGE.find(([w]) => w === p.auslage)[1];
    return {
      ok: true,
      plan: {
        art: 'ruestung',
        p,
        boden: fig.plan.boden,
        laengen: fig.plan.laengen,
        masse: fig.plan.masse,
        gelenk: fig.plan.gelenk,
        bereiche: fig.plan.bereiche,
        querschnitte: fig.plan.querschnitte,
        teile,
      },
      info: [
        { name: 'Rüstungsteile', wert: `${teile.length} (${auswahlName})` },
        { name: 'Auslage', wert: auslageName },
        { name: 'Maße', wert: `Abstand ${mm(p.abstand)} mm, Wand ${mm(p.wandstaerke)} mm, Stacheln ${mm(p.dornen)} %` },
      ],
      hinweise: [
        'Alle Rüstungsteile skalieren automatisch mit deinen Körpermaßen und sitzen in der gewählten Pose exakt auf der Gliederpuppe.',
        'Für den 3D-Druck auf „Auf dem Druckbett“ umschalten: alle Teile werden mit flacher Kante nach unten auf Z = 0 abgelegt; bei Überhängen Stützen vorsehen.',
        ...romHinweise(p),
      ],
    };
  } catch (e) { return absage(e); }
}

function panzerRing(z, rx, ry, o = {}) {
  const { kiel = 0, rueckenKiel = 0, seitenKiel = 0, seitenDir = 1, eckig = 0, cx = 0, cy = 0 } = o;
  const pExp = 1 - 0.18 * eckig;
  const punkte = Array.from({ length: 32 }, (_, i) => {
    const w = Math.PI / 2 + 2 * Math.PI * i / 32;
    const c = Math.cos(w), s = Math.sin(w);
    const sx = Math.abs(c) > 1e-12 ? Math.sign(c) * Math.abs(c) ** pExp : 0;
    const sy = Math.abs(s) > 1e-12 ? Math.sign(s) * Math.abs(s) ** pExp : 0;
    let x = cx + sx * rx;
    let y = cy + sy * ry;
    if (kiel > 0 && s < 0) y -= kiel * ((-s) ** 3);
    if (rueckenKiel > 0 && s > 0) y += rueckenKiel * (s ** 3);
    if (seitenKiel > 0 && c * seitenDir > 0) x += seitenDir * seitenKiel * ((c * seitenDir) ** 3);
    return [x, y, z];
  });
  return { art: 'spline', punkte };
}

async function prismaY(kern, pts2d, yStart, yLen) {
  const yDir = yLen >= 0 ? 1 : -1;
  const punkte = pts2d.map(([x, z]) => [x, yStart, z]);
  const kurve = await kern.kurve({ art: 'polylinie', geschlossen: true, punkte });
  const regionen = await kern.regionen({ ursprung: [0, yStart, 0], normale: [0, 1, 0], xRichtung: [-1, 0, 0] }, [kurve]);
  if (regionen.length !== 1) {
    await kern.freigeben([kurve, ...regionen]).catch(() => {});
    throw new Error(`PrismaY: ${regionen.length} Bereiche statt einem`);
  }
  const h = await kern.hochziehen(regionen[0], Math.abs(yLen), { richtung: [0, yDir, 0] });
  await kern.freigeben([kurve, ...regionen]);
  return h;
}

async function prismaX(kern, pts2d, xStart, xLen) {
  const xDir = xLen >= 0 ? 1 : -1;
  const punkte = pts2d.map(([y, z]) => [xStart, y, z]);
  const kurve = await kern.kurve({ art: 'polylinie', geschlossen: true, punkte });
  const regionen = await kern.regionen({ ursprung: [xStart, 0, 0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, [kurve]);
  if (regionen.length !== 1) {
    await kern.freigeben([kurve, ...regionen]).catch(() => {});
    throw new Error(`PrismaX: ${regionen.length} Bereiche statt einem`);
  }
  const h = await kern.hochziehen(regionen[0], Math.abs(xLen), { richtung: [xDir, 0, 0] });
  await kern.freigeben([kurve, ...regionen]);
  return h;
}

function ellipsenQuerschnitt(mitte, richtung, rx, ry, refV = [0, 1, 0]) {
  const nl = Math.hypot(...richtung);
  const n = richtung.map((c) => c / nl);
  let rxv = [refV[1] * n[2] - refV[2] * n[1], refV[2] * n[0] - refV[0] * n[2], refV[0] * n[1] - refV[1] * n[0]];
  let rl = Math.hypot(...rxv);
  if (rl < 1e-5) {
    const alt = [1, 0, 0];
    rxv = [alt[1] * n[2] - alt[2] * n[1], alt[2] * n[0] - alt[0] * n[2], alt[0] * n[1] - alt[1] * n[0]];
    rl = Math.hypot(...rxv);
  }
  const xAchse = rxv.map((c) => c / rl);
  return { art: 'ellipse', mitte, normale: n, xAchse, a: rx, b: ry };
}

async function hornBauen(kern, basis, spitze, rx, ry, o = {}) {
  const { krumm = null, refV = [0, 1, 0], rTop = 1.6 } = o;
  const d = spitze.map((v, i) => v - basis[i]);
  const rTopY = Math.max(1.0, rTop * (ry / rx));
  if (krumm) {
    try {
      const m = basis.map((v, i) => v + d[i] * 0.52 + krumm[i]);
      const d1 = m.map((v, i) => v - basis[i]);
      const d2 = spitze.map((v, i) => v - m[i]);
      return await kern.loft([
        ellipsenQuerschnitt(basis, d1, rx, ry, refV),
        ellipsenQuerschnitt(m, d, rx * 0.58, ry * 0.58, refV),
        ellipsenQuerschnitt(spitze, d2, rTop, rTopY, refV),
      ], { solid: true, ruled: false });
    } catch {
      // Rückfall auf gerade Klinge bei extremen Maßen
    }
  }
  return kern.loft([
    ellipsenQuerschnitt(basis, d, rx, ry, refV),
    ellipsenQuerschnitt(spitze, d, rTop, rTopY, refV),
  ], { solid: true, ruled: true });
}

async function panzerSchale(kern, aussenRinge, innenRinge, o = {}) {
  const { start = 0, winkel = 360, rKeil = 400, zMin = -500, zMax = 800, ruled = false } = o;
  const nahtWinkel = winkel < 360 - 1e-9 ? rad(start + winkel / 2 + 180) : null;
  const drehenNaht = (ringe) => {
    if (nahtWinkel === null) return ringe;
    const dx = Math.cos(nahtWinkel), dy = Math.sin(nahtWinkel);
    return ringe.map((r) => {
      const idx = r.punkte.reduce((best, p, j, arr) => (p[0] * dx + p[1] * dy > arr[best][0] * dx + arr[best][1] * dy ? j : best), 0);
      return { ...r, punkte: [...r.punkte.slice(idx), ...r.punkte.slice(0, idx)] };
    });
  };
  const a = await kern.loft(drehenNaht(aussenRinge), { solid: true, ruled });
  let i;
  try {
    i = await kern.loft(drehenNaht(innenRinge), { solid: true, ruled });
  } catch (e) {
    await kern.freigeben(a).catch(() => {});
    throw e;
  }
  let h;
  try {
    h = await kern.abziehen(a, i);
  } finally {
    await kern.freigeben([a, i]).catch(() => {});
  }
  if (winkel < 360 - 1e-9) {
    const keil = await keilBauen(kern, start, winkel, rKeil, zMin - 20, zMax + 20);
    try {
      const neu = await kern.schneiden(h, keil);
      await kern.freigeben([h, keil]);
      h = neu;
    } catch (e) {
      await kern.freigeben([h, keil]).catch(() => {});
      throw e;
    }
  }
  return h;
}

async function helmSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w, dornen, runen } = plan.p;
  const dorn = dornen / 100;
  const L = plan.laengen.kopf;
  const mMid = ovalBei(t.schnitte, L * 0.50);
  const rxBase = mMid.breite / 2, ryBase = mMid.tiefe / 2;
  const ringSatz = (versatz, kappeOben) => {
    const stufen = [
      [0.04, 0.90, 0.94, 4, -6],
      [0.24, 0.98, 1.00, 9, -4],
      [0.48, 1.02, 1.02, 12, -2],
      [0.68, 1.00, 1.01, 10, 0],
    ];
    const ringe = stufen.map(([f, fx, fy, kl, cy]) => panzerRing(L * f, rxBase * fx + versatz, ryBase * fy + versatz, { kiel: kl, eckig: 0.25, cy }));
    const zStart = L * 0.68, hKup = L * 0.32 + kappeOben;
    for (const u of [0.28, 0.55, 0.78, 0.93, 1.0]) {
      const c = u >= 1 ? 0.015 : Math.sqrt(Math.max(0, 1 - u * u));
      const z = zStart + hKup * Math.sin(u * Math.PI / 2);
      ringe.push(panzerRing(z, Math.max(1.2, (rxBase + versatz) * c), Math.max(1.2, (ryBase * 1.01 + versatz) * c), { kiel: 10 * c * c, eckig: 0.2 * c }));
    }
    return ringe;
  };
  let h = await panzerSchale(kern, ringSatz(d + w, d + w), ringSatz(d, d), { ruled: false });
  const rMax = Math.max(rxBase, ryBase) + d + w + 25;
  // Scharfes V-Visier mit Wangenzacken und Atem-Schlitz als ein geschlossenes Polygon
  const zEye = L * 0.49, wEye = (rxBase + d) * 0.76, wMouth = (rxBase + d) * 0.20, zChin = L * 0.13;
  const visier = await prismaY(kern, [
    [0, zEye - 0.048 * L],
    [wEye, zEye + 0.072 * L],
    [wEye * 0.93, zEye - 0.018 * L],
    [wMouth * 1.25, zEye - 0.095 * L],
    [wMouth * 0.72, zChin],
    [-wMouth * 0.72, zChin],
    [-wMouth * 1.25, zEye - 0.095 * L],
    [-wEye * 0.93, zEye - 0.018 * L],
    [-wEye, zEye + 0.072 * L],
  ], -(rMax + 35), rMax + 25);
  const wNape = (rxBase + d) * 0.74;
  const nacken = await prismaY(kern, [
    [-wNape, -10],
    [wNape, -10],
    [wNape * 0.80, L * 0.22],
    [0, L * 0.27],
    [-wNape * 0.80, L * 0.22],
  ], rMax + 35, -(rMax + 25));
  const geschnitten = await kern.abziehen(h, [visier, nacken]);
  await kern.freigeben([h, visier, nacken]);
  h = geschnitten;
  // 5-zackige Herrschafts-Krone am Stirnrand
  if (dorn > 0.05) {
    const zKrone = L * 0.72;
    const zacken = [
      [0, 68 * dorn, 12.5, 6.5, 16 * dorn],
      [-28, 52 * dorn, 10.5, 5.5, 14 * dorn],
      [28, 52 * dorn, 10.5, 5.5, 14 * dorn],
      [-56, 40 * dorn, 9.0, 5.0, 12 * dorn],
      [56, 40 * dorn, 9.0, 5.0, 12 * dorn],
    ];
    const hoerner = [];
    for (const [deg, hoehe, rx, ry, neig] of zacken) {
      const a = rad(deg);
      const sx = Math.sin(a), sy = -Math.cos(a);
      const rxK = (rxBase + d + w * 0.35) * 0.96, ryK = (ryBase + d + w * 0.35) * 0.96;
      const basis = [sx * (rxK - 4), sy * (ryK - 4) - (deg === 0 ? 7 : 2), zKrone];
      const spitze = [sx * (rxK + neig), sy * (ryK + neig * 0.4) - (deg === 0 ? 6 : 0), zKrone + hoehe];
      const krumm = [sx * neig * 0.35, -sy * neig * 0.22, hoehe * 0.08];
      hoerner.push(await hornBauen(kern, basis, spitze, rx, ry, { krumm, refV: [-sy, sx, 0], rTop: 1.5 }));
    }
    const vereint = await kern.vereinen(h, hoerner);
    await kern.freigeben([h, ...hoerner]);
    h = vereint;
  }
  if (runen) {
    try {
      const guard = await kern.loft(ringSatz(d + w - 1.6, d + w - 1.6), { solid: true, ruled: false });
      const zR = L * 0.61, rB = 11, rH = 19;
      const rRoh = await prismaY(kern, [
        [0, zR + rH], [rB, zR], [0, zR - rH], [-rB, zR],
      ], -(rMax + 30), rMax + 20);
      const rTrim = await kern.abziehen(rRoh, guard);
      await kern.freigeben([rRoh, guard]);
      const graviert = await kern.abziehen(h, rTrim);
      await kern.freigeben([h, rTrim]);
      h = graviert;
    } catch { /* unverziert lassen, falls extreme Kopfmaße kollidieren */ }
  }
  return h;
}

async function brustSchattenBauen(kern, plan, t, istRuecken) {
  const { abstand: d, wandstaerke: w, dornen, runen } = plan.p;
  const dorn = dornen / 100;
  const Lr = plan.laengen.rumpf;
  const z0 = Lr * Math.max(0.18, plan.bereiche.brust[0] - 0.06);
  const z1 = Lr * 0.96;
  const stufen = [0, 0.18, 0.40, 0.62, 0.82, 1.0];
  const ringSatz = (versatz) => stufen.map((f) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, z);
    const kiel = istRuecken ? 0 : 10 + 13 * Math.sin(f * Math.PI * 0.85);
    const rKiel = istRuecken ? 8 + 9 * Math.sin(f * Math.PI * 0.85) : 0;
    return panzerRing(z, m.breite / 2 + versatz, m.tiefe / 2 + versatz, { kiel, rueckenKiel: rKiel, eckig: 0.32 });
  });
  const start = istRuecken ? 0 : 180;
  const rMax = Math.max(...t.schnitte.map((s) => Math.max(s.breite, s.tiefe) / 2)) + d + w + 35;
  let h = await panzerSchale(kern, ringSatz(d + w), ringSatz(d), { start, winkel: 180, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
  // Armlöcher, V-Kragen und spitzer Hüftsaum
  const sx = plan.gelenk.schulterX, sz = plan.gelenk.schulterZ - plan.p.beinlaenge;
  const rHals = plan.masse.halsumfang / (2 * Math.PI);
  const yStart = istRuecken ? (rMax + 45) : -(rMax + 45);
  const yDir = istRuecken ? -1 : 1;
  const yLen = rMax + 35;
  const schnitte = [];
  for (const vz of [1, -1]) {
    schnitte.push(await kern.zylinder({ basis: [vz * (sx + 0.08 * sx), yStart, sz - 0.03 * Lr], achse: [0, yDir, 0], radius: 0.39 * sx + d, hoehe: yLen }));
    schnitte.push(await kern.zylinder({ basis: [vz * (sx * 0.96), yStart, z0 - 0.22 * sx], achse: [0, yDir, 0], radius: 0.36 * sx, hoehe: yLen }));
  }
  schnitte.push(await kern.zylinder({ basis: [0, yStart, Lr + (istRuecken ? 0.62 : 0.28) * rHals], achse: [0, yDir, 0], radius: 1.15 * rHals + d, hoehe: yLen }));
  const beschnitten = await kern.abziehen(h, schnitte);
  await kern.freigeben([h, ...schnitte]);
  h = beschnitten;
  // Eingravierte Runen-Raute & Brust-Chevrons auf dem Brustharnisch
  if (!istRuecken && runen) {
    try {
      const guard = await kern.loft(ringSatz(d + w - 1.8), { solid: true, ruled: false });
      const zC = z0 + (z1 - z0) * 0.62;
      const runenRoh = [
        // Zentrale Herrschafts-Raute auf dem Brustbein
        await prismaY(kern, [[0, zC + 34], [22, zC], [0, zC - 34], [-22, zC]], -(rMax + 35), rMax + 25),
        // Obere linke/rechte V-Rippen
        await prismaY(kern, [[34, zC + 20], [92, zC + 46], [96, zC + 34], [38, zC + 8]], -(rMax + 35), rMax + 25),
        await prismaY(kern, [[-34, zC + 20], [-92, zC + 46], [-96, zC + 34], [-38, zC + 8]], -(rMax + 35), rMax + 25),
        // Untere linke/rechte V-Rippen
        await prismaY(kern, [[28, zC - 26], [82, zC + 4], [86, zC - 8], [32, zC - 38]], -(rMax + 35), rMax + 25),
        await prismaY(kern, [[-28, zC - 26], [-82, zC + 4], [-86, zC - 8], [-32, zC - 38]], -(rMax + 35), rMax + 25),
      ];
      const runenTrim = [];
      for (const r of runenRoh) {
        runenTrim.push(await kern.abziehen(r, guard));
        await kern.freigeben(r);
      }
      await kern.freigeben(guard);
      const graviert = await kern.abziehen(h, runenTrim);
      await kern.freigeben([h, ...runenTrim]);
      h = graviert;
    } catch { /* unverziert lassen bei extremen Maßen */ }
  }
  // Zwei kleine Rücken-Kammzacken am oberen Rückenpanzer
  if (istRuecken && dorn > 0.05) {
    const mTop = ovalBei(t.schnitte, z0 + (z1 - z0) * 0.70);
    const yBack = mTop.tiefe / 2 + d + w + 8;
    const zacken = [
      await hornBauen(kern, [0, yBack - 6, z0 + (z1 - z0) * 0.76], [0, yBack + 24 * dorn, z0 + (z1 - z0) * 0.88 + 14 * dorn], 10, 5.5, { refV: [1, 0, 0], rTop: 1.5 }),
      await hornBauen(kern, [0, yBack - 5, z0 + (z1 - z0) * 0.56], [0, yBack + 20 * dorn, z0 + (z1 - z0) * 0.66 + 10 * dorn], 9, 5, { refV: [1, 0, 0], rTop: 1.5 }),
    ];
    const vereint = await kern.vereinen(h, zacken);
    await kern.freigeben([h, ...zacken]);
    h = vereint;
  }
  return h;
}

async function schulterSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w, dornen } = plan.p;
  const dorn = dornen / 100;
  const outX = -t.vz; // KRITISCH: -vz zeigt bei beiden Armen lateral nach außen/oben!
  const L = plan.laengen.oberarm;
  const rArm = t.schnitte[0].radius;
  const z0 = -rArm * 1.12, z1 = L * 0.54;
  const ringSatz = (versatz) => [
    [0.0, 0.62, 0.68, 4, 0],
    [0.24, 1.06, 1.05, 16, 12],
    [0.56, 1.24, 1.16, 22, 18],
    [0.82, 1.32, 1.20, 20, 22],
    [1.0, 1.26, 1.14, 14, 18],
  ].map(([f, fx, fy, sKiel, shift]) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, Math.max(0, z));
    return panzerRing(z, m.breite / 2 * fx + versatz + 8, m.tiefe / 2 * fy + versatz + 8, {
      seitenKiel: sKiel, seitenDir: outX, eckig: 0.35, cx: outX * shift * 0.35,
    });
  });
  const start = (outX < 0 ? 180 : 0) - 102;
  const rMax = rArm * 1.8 + d + w + 55;
  let h = await panzerSchale(kern, ringSatz(d + w + 4), ringSatz(d + 4), { start, winkel: 204, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
  if (dorn > 0.05) {
    const mMid = ovalBei(t.schnitte, L * 0.16);
    const rxOut = mMid.breite / 2 * 1.22 + d + w + 22;
    const ryOut = mMid.tiefe / 2 * 1.12 + d + w + 10;
    const hoerner = [
      // Großes geschwungenes Haupt-Schulterhorn (nach außen & oben)
      await hornBauen(
        kern,
        [outX * (rxOut - 8), 0, z0 + (z1 - z0) * 0.34],
        [outX * (rxOut + 58 * dorn), 0, z0 + (z1 - z0) * 0.34 - 46 * dorn],
        15, 8.5,
        { krumm: [outX * 14 * dorn, 0, -18 * dorn], refV: [0, 1, 0], rTop: 1.8 },
      ),
      // Vorderer Schulterdorn
      await hornBauen(
        kern,
        [outX * (rxOut * 0.72), -ryOut * 0.62, z0 + (z1 - z0) * 0.54],
        [outX * (rxOut * 0.72 + 42 * dorn), -ryOut * 0.62 - 22 * dorn, z0 + (z1 - z0) * 0.54 - 24 * dorn],
        11, 6.5,
        { refV: [0, 0, 1], rTop: 1.5 },
      ),
      // Hinterer Schulterdorn
      await hornBauen(
        kern,
        [outX * (rxOut * 0.72), ryOut * 0.62, z0 + (z1 - z0) * 0.54],
        [outX * (rxOut * 0.72 + 42 * dorn), ryOut * 0.62 + 22 * dorn, z0 + (z1 - z0) * 0.54 - 24 * dorn],
        11, 6.5,
        { refV: [0, 0, 1], rTop: 1.5 },
      ),
    ];
    const vereint = await kern.vereinen(h, hoerner);
    await kern.freigeben([h, ...hoerner]);
    h = vereint;
  }
  return h;
}

async function guertelSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w, runen } = plan.p;
  const Lr = plan.laengen.rumpf;
  const z0 = Lr * Math.max(0.08, plan.bereiche.bauch[0] - 0.02);
  const z1 = Lr * Math.min(0.46, plan.bereiche.brust[0] + 0.05);
  const ringSatz = (versatz) => [0, 0.5, 1.0].map((f) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, z);
    return panzerRing(z, m.breite / 2 + versatz + 3, m.tiefe / 2 + versatz + 3, { kiel: 8, eckig: 0.3 });
  });
  let h = await panzerSchale(kern, ringSatz(d + w + 1.4), ringSatz(d + 1.4), { ruled: false });
  // Sechseckige Schnalle + spitzer Schurz vorn (-Y)
  const mMid = ovalBei(t.schnitte, (z0 + z1) / 2);
  const yFront = -(mMid.tiefe / 2 + d + w + 9);
  const bSchn = 44, zM = (z0 + z1) / 2, hSchn = (z1 - z0) * 0.56;
  const schnalle = await prismaY(kern, [
    [-bSchn, zM + hSchn * 0.45],
    [0, zM + hSchn],
    [bSchn, zM + hSchn * 0.45],
    [bSchn * 0.88, zM - hSchn * 0.55],
    [0, z0 - Lr * 0.14],
    [-bSchn * 0.88, zM - hSchn * 0.55],
  ], yFront - 10, 26);
  const vereint = await kern.vereinen(h, schnalle);
  await kern.freigeben([h, schnalle]);
  h = vereint;
  if (runen) {
    try {
      const rCut = await prismaY(kern, [
        [0, zM + 20], [15, zM], [0, zM - 20], [-15, zM],
      ], yFront - 14, 7);
      const grav = await kern.abziehen(h, rCut);
      await kern.freigeben([h, rCut]);
      h = grav;
    } catch { /* weiter ohne Gravur */ }
  }
  return h;
}

async function hueftplatteSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w } = plan.p;
  const outX = -t.vz;
  const L = plan.laengen.oberschenkel;
  const rH = Math.max(...t.schnitte.map((s) => s.radius));
  const z0 = -rH * 0.30, z1 = L * 0.44;
  const ringSatz = (versatz) => [0, 0.45, 1.0].map((f) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, Math.max(0, z));
    const aus = 6 + 18 * f;
    return panzerRing(z, m.breite / 2 + versatz + aus, m.tiefe / 2 + versatz + aus * 0.65, {
      seitenKiel: 10 * (0.4 + 0.6 * f), seitenDir: outX, eckig: 0.35,
    });
  });
  const start = (outX < 0 ? 180 : 0) - 82;
  const rMax = Math.max(...t.schnitte.map((s) => Math.max(s.breite, s.tiefe) / 2)) + d + w + 80;
  return panzerSchale(kern, ringSatz(d + w + 5), ringSatz(d + 5), { start, winkel: 164, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
}

async function armschieneSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w, dornen } = plan.p;
  const dorn = dornen / 100;
  const outX = -t.vz;
  const L = plan.laengen.unterarm;
  const z0 = L * 0.06, z1 = L * 0.92;
  const ringSatz = (versatz) => [0, 0.22, 0.58, 1.0].map((f) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, z);
    const stulpe = f < 0.25 ? (1 - f / 0.25) * 11 : 0;
    return panzerRing(z, m.breite / 2 + versatz + stulpe, m.tiefe / 2 + versatz + stulpe * 0.7, {
      seitenKiel: 9 + stulpe * 0.5, seitenDir: outX, eckig: 0.3,
    });
  });
  const start = (outX < 0 ? 180 : 0) - 142;
  const rMax = Math.max(...t.schnitte.map((s) => Math.max(s.breite, s.tiefe) / 2)) + d + w + 60;
  let h = await panzerSchale(kern, ringSatz(d + w), ringSatz(d), { start, winkel: 284, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
  if (dorn > 0.05) {
    const mOben = ovalBei(t.schnitte, z0 + L * 0.14);
    const xOut = outX * (mOben.breite / 2 + d + w + 8);
    const flosse = await hornBauen(
      kern,
      [xOut - outX * 4, 0, z0 + L * 0.26],
      [xOut + outX * (32 * dorn), 0, z0 - 24 * dorn],
      10, 5.5,
      { refV: [0, 1, 0], rTop: 1.5 },
    );
    const vereint = await kern.vereinen(h, flosse);
    await kern.freigeben([h, flosse]);
    h = vereint;
  }
  return h;
}

async function oberschenkelSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w } = plan.p;
  const outX = -t.vz;
  const L = plan.laengen.oberschenkel;
  const z0 = L * 0.34, z1 = L * 0.90;
  const ringSatz = (versatz) => [0, 0.35, 0.70, 1.0].map((f) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, z);
    return panzerRing(z, m.breite / 2 + versatz, m.tiefe / 2 + versatz, { kiel: 14, seitenKiel: 6, seitenDir: outX, eckig: 0.32 });
  });
  const mitteWinkel = outX < 0 ? 245 : 295;
  const rMax = Math.max(...t.schnitte.map((s) => Math.max(s.breite, s.tiefe) / 2)) + d + w + 60;
  return panzerSchale(kern, ringSatz(d + w), ringSatz(d), { start: mitteWinkel - 105, winkel: 210, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
}

async function beinschieneSchattenBauen(kern, plan, t) {
  const { abstand: d, wandstaerke: w, dornen } = plan.p;
  const dorn = dornen / 100;
  const L = plan.laengen.unterschenkel;
  const rKnie = Math.max(...t.schnitte.map((s) => s.radius));
  const z0 = -rKnie * 0.65, z1 = L * 0.94;
  const ringSatz = (versatz) => [
    [0.0, 0.94, 0.94, 14, 8],
    [0.18, 1.12, 1.12, 20, 12],
    [0.42, 1.04, 1.04, 14, 4],
    [0.75, 1.00, 1.00, 11, 2],
    [1.0, 1.06, 1.06, 12, 6],
  ].map(([f, fx, fy, kl, aus]) => {
    const z = z0 + (z1 - z0) * f;
    const m = ovalBei(t.schnitte, Math.max(0, z));
    return panzerRing(z, m.breite / 2 * fx + versatz + aus * 0.4, m.tiefe / 2 * fy + versatz + aus * 0.4, { kiel: kl, eckig: 0.32 });
  });
  const rMax = Math.max(...t.schnitte.map((s) => Math.max(s.breite, s.tiefe) / 2)) + d + w + 70;
  let h = await panzerSchale(kern, ringSatz(d + w), ringSatz(d), { start: 152, winkel: 236, rKeil: rMax + 40, zMin: z0, zMax: z1, ruled: false });
  // Spannbogen am Knöchel
  const rKn = plan.masse.knoechelumfang / (2 * Math.PI);
  const spann = await kern.zylinder({ basis: [0, -(rMax + 30), z1 + 0.42 * rKn], achse: [0, 1, 0], radius: 0.90 * rKn + d, hoehe: rMax + 25 });
  const ausgeschnitten = await kern.abziehen(h, spann);
  await kern.freigeben([h, spann]);
  h = ausgeschnitten;
  // Aufragender Kniekachel-Dorn
  if (dorn > 0.05) {
    const mKnie = ovalBei(t.schnitte, 0);
    const yKnie = -(mKnie.tiefe / 2 + d + w + 16);
    const knieDorn = await hornBauen(
      kern,
      [0, yKnie + 7, z0 + (z1 - z0) * 0.14],
      [0, yKnie - 22 * dorn, z0 - 44 * dorn],
      13, 7,
      { krumm: [0, -10 * dorn, -12 * dorn], refV: [1, 0, 0], rTop: 1.6 },
    );
    const vereint = await kern.vereinen(h, knieDorn);
    await kern.freigeben([h, knieDorn]);
    h = vereint;
  }
  return h;
}

export async function schattenruestungBauen(kern, plan, o) {
  const roh = [];
  const aufBett = plan.p.auslage === 'druckbett';
  const drehenFuerBett = new Set(['schulter', 'hueftplatte', 'armschiene', 'oberschenkel', 'beinschiene', 'guertel']);
  try {
    for (const t of plan.teile) {
      o.signal.throwIfAborted();
      let h;
      if (!loftVerfuegbar(kern)) {
        h = await segmentRevolve(kern, t.schnitte, { aussen: plan.p.abstand + plan.p.wandstaerke, innen: plan.p.abstand });
      } else if (t.typ === 'helm') h = await helmSchattenBauen(kern, plan, t);
      else if (t.typ === 'brust') h = await brustSchattenBauen(kern, plan, t, false);
      else if (t.typ === 'ruecken') h = await brustSchattenBauen(kern, plan, t, true);
      else if (t.typ === 'schulter') h = await schulterSchattenBauen(kern, plan, t);
      else if (t.typ === 'guertel') h = await guertelSchattenBauen(kern, plan, t);
      else if (t.typ === 'hueftplatte') h = await hueftplatteSchattenBauen(kern, plan, t);
      else if (t.typ === 'armschiene') h = await armschieneSchattenBauen(kern, plan, t);
      else if (t.typ === 'oberschenkel') h = await oberschenkelSchattenBauen(kern, plan, t);
      else if (t.typ === 'beinschiene') h = await beinschieneSchattenBauen(kern, plan, t);
      else throw new Error(`Unbekanntes Rüstungsteil: ${t.typ}`);

      if (aufBett) {
        if (drehenFuerBett.has(t.typ)) {
          const gedreht = await kern.einbacken(h, drehY(180));
          await kern.freigeben(h);
          h = gedreht;
        }
        const info = await kern.info(h);
        const zentriert = await kern.einbacken(h, verschiebung([-(info.min[0] + info.max[0]) / 2, -(info.min[1] + info.max[1]) / 2, -info.min[2]]));
        await kern.freigeben(h);
        h = zentriert;
        const infoNeu = await kern.info(h);
        roh.push({ t, handle: h, dx: infoNeu.max[0] - infoNeu.min[0], dy: infoNeu.max[1] - infoNeu.min[1] });
      } else {
        roh.push({ t, handle: h });
      }
      o.fortschritt(roh.length / plan.teile.length);
    }
    if (!aufBett) {
      const bodenShift = verschiebung([0, 0, -plan.boden]);
      return {
        teile: roh.map(({ t, handle }) => ({
          rolle: t.rolle,
          name: t.name,
          handle,
          anordnung: mal(bodenShift, t.lage),
          druckOben: [0, 0, 1],
        })),
      };
    }
    // Sauberes 4-Spalten-Raster auf dem Druckbett (Z = 0) ohne Überlappung
    const spalten = Math.min(4, roh.length), luecke = 32;
    const zeilen = Math.ceil(roh.length / spalten);
    const spBreite = Array.from({ length: spalten }, () => 0);
    const zTiefe = Array.from({ length: zeilen }, () => 0);
    roh.forEach((r, idx) => {
      const c = idx % spalten, row = Math.floor(idx / spalten);
      spBreite[c] = Math.max(spBreite[c], r.dx);
      zTiefe[row] = Math.max(zTiefe[row], r.dy);
    });
    const xMitte = [], yMitte = [];
    let accX = 0;
    for (let c = 0; c < spalten; c++) { xMitte.push(accX + spBreite[c] / 2); accX += spBreite[c] + luecke; }
    let accY = 0;
    for (let row = 0; row < zeilen; row++) { yMitte.push(accY + zTiefe[row] / 2); accY += zTiefe[row] + luecke; }
    const gesamtX = accX - luecke, gesamtY = accY - luecke;
    return {
      teile: roh.map(({ t, handle }, idx) => {
        const c = idx % spalten, row = Math.floor(idx / spalten);
        return {
          rolle: t.rolle,
          name: t.name,
          handle,
          anordnung: verschiebung([xMitte[c] - gesamtX / 2, yMitte[row] - gesamtY / 2, 0]),
          druckOben: [0, 0, 1],
        };
      }),
    };
  } catch (e) {
    if (roh.length) await kern.freigeben(roh.map((r) => r.handle)).catch(() => {});
    throw e;
  }
}

/** Gemeinsame Parameterdefinition: gleiche Schlüssel, Startwerte und Grenzen in Figur und Schale. */
export function massParameter(fw) {
  return {
    ...Object.fromEntries(Object.entries(MASS_FELDER).map(([k, [start, min, max, name]], i) => [k, fw.mm(start, { name, min, max, ort: 'seite', abschnitt: i < 8 ? 'Körpermaße' : 'Zusatzmaße (0 = schätzen)', schritt: 1 })])),
    // Neu: Startwert neutral ergibt für ältere Projekte das Mittel aus männlich und weiblich (Recherche §6).
    koerperbau: fw.wahl('neutral', KOERPERBAU, { name: 'Körperbau', ort: 'seite', abschnitt: 'Körpermaße' }),
  };
}
/** Beide Arten teilen dieselben Haltungen; Schalen werden weiterhin in ihrer Drucklage gebaut. */
export function poseParameter(fw) {
  return {
    pose: fw.wahl('a-pose', POSEN, { name: 'Pose', abschnitt: 'Pose' }),
    poseAngewandt: fw.text('a-pose', { versteckt: true }),
    ...Object.fromEntries(Object.entries(POSE_FELDER).map(([k, [start, min, max, name]]) => [k, fw.grad(start, { name, min, max, ort: 'seite', abschnitt: 'Pose', schritt: 1 })])),
  };
}
const hinweis = 'Gib deine Maße in mm ein. Zusatzmaße mit 0 werden geschätzt. Enter übernimmt.';
/** @param {Formwerk} fw */
export default function (fw) {
  const planen = (r) => {
    if (!r.ok) throw fw.fehler(r.fehler, r.feld);
    return { plan: r.plan, info: r.info, hinweise: r.hinweise };
  };
  fw.erzeuger({
    art: 'figur', version: 1, name: 'Cosplay-Gliederpuppe', mehrteilVorschau: true,
    parameter: { ...massParameter(fw), ...poseParameter(fw) },
    normalisieren: poseNormalisieren,
    hinweis,
    katalog: { symbol: '♙', suchbegriffe: ['cosplay', 'figur', 'gliederpuppe', 'körpermaße', 'mannequin', 'armor'], beschreibung: 'Gliederpuppe nach deinen Körpermaßen: Haltung ändern, einzelne Körperabschnitte ausblenden und Rüstung anpassen' },
    hilfe: { ablauf: ['Körpermaße eingeben, Zusatzmaße bei Bedarf ergänzen, Pose wählen oder eigene Gelenkwinkel setzen; fertig übernimmt die Figur.'], hinweise: ['Armlänge: Schulter bis Handgelenk. Schritthöhe: Boden bis Schritt. Vorne ist −Y. Zusatzmaße mit 0 werden geschätzt; eigene Werte müssen zur Körpergröße passen.', 'Körperbau neutral mittelt männliche und weibliche Durchschnittsverhältnisse (ANSUR II).', 'Die Figur als Projekt speichern. Maßrezepte für einzelne Schalen sind im Regal möglich; siehe die Anleitung des Plugins.'] },
    beispiele: [{ antworten: ['koerpergroesse=1800', 'pose=t-pose', 'fertig'], ergebnis: 'Gliederpuppe in T-Pose mit 29 einzeln ausblendbaren Körperabschnitten', erwartet: { neu: 29 } }],
    plan: (p) => planen(figurPlanen(p)), bauen: (plan, kern, o) => figurBauen(kern, plan, o),
  });
  fw.erzeuger({
    art: 'schale', version: 1, name: 'Cosplay-Rüstungsschale', mehrteilVorschau: true,
    parameter: {
      ...massParameter(fw), ...poseParameter(fw),
      zone: fw.wahl('unterarm-links', ZONEN.map(([wert, name]) => ({ wert, name })), { name: 'Körperbereich', abschnitt: 'Schale' }),
      ...Object.fromEntries(Object.entries(SCHALEN_FELDER).map(([k, [start, min, max, name]]) => [k, fw[k === 'oeffnungswinkel' ? 'grad' : ['untergrenze', 'obergrenze'].includes(k) ? 'zahl' : 'mm'](start, { name, min, max, ort: 'seite', abschnitt: k === 'bauraum' ? 'Druckstücke' : 'Schale', schritt: k === 'wandstaerke' ? 0.1 : 1 })])),
      offenHinten: fw.schalter(true, { name: 'Hinten offen', abschnitt: 'Schale' }),
      teilen: fw.schalter(true, { name: 'In Druckstücke teilen', abschnitt: 'Druckstücke' }),
      ausschnitte: fw.schalter(true, { name: 'Rüstungsausschnitte', abschnitt: 'Schale' }),
    },
    hinweis,
    katalog: { symbol: '◖', suchbegriffe: ['cosplay', 'rüstung', 'schale', 'schiene', 'helm', 'armor'], beschreibung: 'Rüstungsschale für Arm, Bein, Rumpf oder Kopf mit Abstand zur Haut, Wand und verbindbaren Druckstücken' },
    hilfe: { ablauf: ['Körpermaße wie bei der Gliederpuppe eingeben, Körperbereich wählen, Pose, Abstand und Wand festlegen; fertig baut die Schale in Drucklage.'], hinweise: ['Die Pose setzt dieselben Gelenkwinkel wie bei der Figur. Die Schale bleibt zum Drucken ausgerichtet.', 'Beginn und Ende gelten in Prozent der Länge des gewählten Körperbereichs. Bei Armen und Beinen liegt 0 am oberen Gelenk.', 'Brust und Bauch liegen vorne, Rücken hinten. Der Helm ist nur bei Ende 100 % oben geschlossen. Abstand und Wand sind radiale Zugaben; Abstand 0 nimmt die Vorgabe des Körperbereichs (8–25 mm, Annahme, am Mockup prüfen).', 'Große Schalen werden an Ebenen geteilt; Schnittseiten haben außen Lager mit 3,2 mm breiten und je 6 mm tiefen Löchern. Stützen vorsehen. Passt ein Druckstück nicht in den Bauraum, meldet das Feld Größte Druckstück-Kante es schon bei der Eingabe.'] },
    beispiele: [{ antworten: ['teilen=aus', 'offenHinten=aus', 'pose=arme-hoch', 'fertig'], ergebnis: 'Eine geschlossene Unterarmschale in Drucklage, oben und unten offen', erwartet: { neu: 1 } }],
    fragen(p) { const halb = ['brust', 'ruecken', 'bauch'].includes(p.zone); return { verstecken: [...(halb ? ['offenHinten', 'oeffnungswinkel'] : p.offenHinten ? [] : ['oeffnungswinkel']), ...(p.teilen ? [] : ['bauraum'])] }; },
    normalisieren: poseNormalisieren,
    plan: (p) => planen(schalePlanen(p)), bauen: (plan, kern, o) => schaleBauen(kern, plan, o),
  });
  fw.erzeuger({
    art: 'schattenruestung', version: 1, name: 'Cosplay-Schattenrüstung', mehrteilVorschau: true,
    parameter: {
      ...massParameter(fw), ...poseParameter(fw),
      auswahl: fw.wahl('komplett', RUESTUNG_AUSWAHL.map(([wert, name]) => ({ wert, name })), { name: 'Rüstungsbereich', abschnitt: 'Rüstung' }),
      auslage: fw.wahl('puppe', RUESTUNG_AUSLAGE.map(([wert, name]) => ({ wert, name })), { name: 'Auslage', abschnitt: 'Rüstung' }),
      ...Object.fromEntries(Object.entries(RUESTUNG_FELDER).map(([k, [start, min, max, name]]) => [k, fw[k === 'dornen' ? 'zahl' : 'mm'](start, { name, min, max, ort: 'seite', abschnitt: 'Rüstung', schritt: k === 'wandstaerke' ? 0.1 : 1 })])),
      runen: fw.schalter(true, { name: 'Runengravur', abschnitt: 'Rüstung' }),
    },
    normalisieren: poseNormalisieren,
    hinweis,
    katalog: { symbol: '♛', suchbegriffe: ['cosplay', 'rüstung', 'plattenrüstung', 'schattenrüstung', 'helm', 'armor', 'plate'], beschreibung: '14-teilige dunkle Plattenrüstung nach deinen Körpermaßen – direkt an der Gliederpuppe oder druckfertig auf Z = 0' },
    hilfe: {
      ablauf: ['Körpermaße und Pose wie bei der Gliederpuppe wählen, Rüstungsbereich sowie „An der Figur“ oder „Auf dem Druckbett“ festlegen; fertig baut alle gewählten Rüstungsteile.'],
      hinweise: [
        'Die Schattenrüstung passt exakt auf die Cosplay-Gliederpuppe mit denselben Körpermaßen und derselben Pose.',
        'Im Modus „Auf dem Druckbett“ werden alle gewählten Teile mit flacher Kante nach unten auf Z = 0 abgelegt.',
        'Stachel- und Kronenhöhe (0–150 %) steuert die Größe aller Hörner, Zacken und Kniekacheln; Runengravur prägt Brust- und Helmornamente ein.',
      ],
    },
    beispiele: [{ antworten: ['auswahl=helm', 'auslage=druckbett', 'fertig'], ergebnis: 'Kronenhelm der Schattenrüstung in Drucklage auf Z = 0', erwartet: { neu: 1 } }],
    plan: (p) => planen(schattenruestungPlanen(p)),
    bauen: (plan, kern, o) => schattenruestungBauen(kern, plan, o),
  });
}
