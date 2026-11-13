// Testhilfe (baugruppe-test.ts): eine STEP-Baugruppe aus Einzelteil-STEPs bauen, wie CAD-Programme sie schreiben –
// je Teil die Entitäten des Kern-Exports (umnummeriert), darüber Baugruppen-Produkte mit NEXT_ASSEMBLY_USAGE_OCCURRENCE,
// CONTEXT_DEPENDENT_SHAPE_REPRESENTATION und ITEM_DEFINED_TRANSFORMATION (AP214-Empfehlung: rep_1 = Kind). Eine
// Unterbaugruppe, die zweimal vorkommt, steht nur einmal in der Datei (verschachtelte Instanzen).
//   umgekehrt: rep_1/rep_2 und item_1/item_2 vertauscht (manche Programme schreiben es so)
//   zoll: Längeneinheit Zoll in den Baugruppen-Darstellungen (Teile bleiben mm)
//   unsicherheit: Längen-Unsicherheit der Baugruppen-Darstellungen in mm (UNCERTAINTY_MEASURE_WITH_UNIT, sonst 1e-7)

export interface Ort {
  p: [number, number, number];
  z?: [number, number, number];
  x?: [number, number, number];
}
export interface Knoten {
  name: string;
  kinder: { teil: string | Knoten; ort: Ort; name?: string }[];
}

interface TeilDaten {
  pd: number;
  rep: number;
  ursprung: number; // AXIS2_PLACEMENT_3D der Teil-Darstellung
}

export function baugruppeSchreiben(teile: Record<string, string>, wurzel: Knoten, o: { umgekehrt?: boolean; zoll?: boolean; unsicherheit?: number } = {}): string {
  const zeilen: string[] = [];
  let naechste = 1;
  const neu = (inhalt: string) => {
    const id = naechste++;
    zeilen.push(`#${id} = ${inhalt};`);
    return id;
  };
  // Kontext und Produkt-Kontexte der Baugruppe
  const app = neu("APPLICATION_CONTEXT('automotive design')");
  const prodKontext = neu(`PRODUCT_CONTEXT('',#${app},'mechanical')`);
  const pdKontext = neu(`PRODUCT_DEFINITION_CONTEXT('part definition',#${app},'design')`);
  const laenge = o.zoll
    ? (() => {
        const mm = neu("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )");
        const mwu = neu(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#${mm})`);
        const dim = neu("DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.)");
        return neu(`( CONVERSION_BASED_UNIT('INCH',#${mwu}) LENGTH_UNIT() NAMED_UNIT(#${dim}) )`);
      })()
    : neu("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )");
  const winkel = neu("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )");
  const raum = neu("( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )");
  const f = o.zoll ? 1 / 25.4 : 1;
  const zahl = (v: number) => {
    const s = String(v * f);
    return s.includes(".") || s.includes("e") ? s.toUpperCase() : `${s}.`;
  };
  const unsicher = neu(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${o.unsicherheit === undefined ? "1.E-07" : zahl(o.unsicherheit)}),#${laenge},'distance_accuracy_value','confusion accuracy')`);
  const ctx = neu(`( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unsicher})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${laenge},#${winkel},#${raum})) REPRESENTATION_CONTEXT('Baugruppe','3D') )`);
  const punkt = (p: readonly number[], skaliert = true) => neu(`CARTESIAN_POINT('',(${p.map((v) => (skaliert ? zahl(v) : String(v).includes(".") ? String(v) : `${v}.`)).join(",")}))`);
  const richtung = (d: readonly number[]) => neu(`DIRECTION('',(${d.map((v) => (String(v).includes(".") || String(v).includes("e") ? String(v) : `${v}.`)).join(",")}))`);
  const a2p = (ort: Ort) => neu(`AXIS2_PLACEMENT_3D('',#${punkt(ort.p)},#${richtung(ort.z ?? [0, 0, 1])},#${richtung(ort.x ?? [1, 0, 0])})`);

  // Teile übernehmen (umnummeriert)
  const teilDaten = new Map<string, TeilDaten>();
  for (const [name, text] of Object.entries(teile)) {
    const daten = text.slice(text.indexOf("DATA;") + 5, text.lastIndexOf("ENDSEC;"));
    const versatz = naechste - 1;
    let max = 0;
    const umnummeriert = daten.replace(/#(\d+)/g, (_, n: string) => {
      max = Math.max(max, Number(n));
      return `#${Number(n) + versatz}`;
    });
    // Produktname ersetzen, Entitäten einsammeln
    zeilen.push(umnummeriert.replace(/PRODUCT\(\s*'[^']*'\s*,\s*'[^']*'/, `PRODUCT('${name}','${name}'`).trim());
    naechste = versatz + max + 1;
    const pd = Number(/#(\d+) = PRODUCT_DEFINITION\(/.exec(umnummeriert)![1]);
    const rep = Number(/#(\d+) = ADVANCED_BREP_SHAPE_REPRESENTATION\(/.exec(umnummeriert)![1]);
    const repZeile = new RegExp(`#${rep} = ADVANCED_BREP_SHAPE_REPRESENTATION\\('[^']*',\\(#(\\d+)`).exec(umnummeriert)!;
    teilDaten.set(name, { pd, rep, ursprung: Number(repZeile[1]) });
  }

  // Baugruppen (jede Knoten-Instanz nur einmal)
  const knotenDaten = new Map<Knoten, TeilDaten>();
  const knotenSchreiben = (k: Knoten): TeilDaten => {
    const da = knotenDaten.get(k);
    if (da) return da;
    const kinder = k.kinder.map((x) => ({ ...x, d: typeof x.teil === "string" ? teilDaten.get(x.teil)! : knotenSchreiben(x.teil) }));
    const prod = neu(`PRODUCT('${k.name}','${k.name}','',(#${prodKontext}))`);
    const form = neu(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const pd = neu(`PRODUCT_DEFINITION('design','',#${form},#${pdKontext})`);
    const pds = neu(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
    const ursprung = a2p({ p: [0, 0, 0] });
    const orte = kinder.map((x) => a2p(x.ort));
    const rep = neu(`SHAPE_REPRESENTATION('${k.name}',(#${[ursprung, ...orte].join(",#")}),#${ctx})`);
    neu(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);
    kinder.forEach((x, i) => {
      const nauo = neu(`NEXT_ASSEMBLY_USAGE_OCCURRENCE('${i + 1}','${x.name ?? `${typeof x.teil === "string" ? x.teil : x.teil.name}:${i + 1}`}','',#${pd},#${x.d.pd},$)`);
      const npds = neu(`PRODUCT_DEFINITION_SHAPE('','',#${nauo})`);
      const idt = o.umgekehrt ? neu(`ITEM_DEFINED_TRANSFORMATION('','',#${orte[i]},#${x.d.ursprung})`) : neu(`ITEM_DEFINED_TRANSFORMATION('','',#${x.d.ursprung},#${orte[i]})`);
      const [r1, r2] = o.umgekehrt ? [rep, x.d.rep] : [x.d.rep, rep];
      const rr = neu(`( REPRESENTATION_RELATIONSHIP('','',#${r1},#${r2}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${idt}) SHAPE_REPRESENTATION_RELATIONSHIP() )`);
      neu(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${rr},#${npds})`);
    });
    const d = { pd, rep, ursprung };
    knotenDaten.set(k, d);
    return d;
  };
  knotenSchreiben(wurzel);
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Formwerk Testbaugruppe'),'2;1');
FILE_NAME('baugruppe.step','2026-11-08T00:00:00',('Formwerk'),('Formwerk'),'Formwerk','Formwerk','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
${zeilen.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;
}
