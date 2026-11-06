// F12 C4: größte ebene Auflage nach unten. Für Netze coplanare Dreiecke zusammenzählen.
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { drehung, einheit, kreuz, laenge, minus, punkt } from "../werkzeuge/mathe.ts";
import type { NetzTeil } from "./netzteile.ts";
export function flachDrehung(normale: Vec3): Matrix4 {
  const n = einheit(normale), ziel: Vec3 = [0,0,-1];
  const cos = Math.max(-1,Math.min(1,punkt(n,ziel)));
  return drehung(Math.abs(cos) > 0.999999999 ? [1,0,0] : einheit(kreuz(n,ziel)),Math.acos(cos)*180/Math.PI);
}
export function netzAuflage(teile: readonly NetzTeil[]): Vec3 | null {
  const ebenen = new Map<string,{normale:Vec3;flaeche:number}>();
  for (const t of teile) {
    const p = t.positionen, ix = t.indizes;
    const v = (i:number): Vec3 => { const j=(ix ? ix[i] : i)*3; return [p[j],p[j+1],p[j+2]]; };
    for (let i=0;i+2<(ix?.length ?? p.length/3);i+=3) {
      const a=v(i), n=kreuz(minus(v(i+1),a),minus(v(i+2),a)), l=laenge(n);
      if (!(l>1e-12)) continue;
      const normale=einheit(n);
      const key=[...normale,punkt(normale,a)].map((x) => Math.round(x*1e4)).join(",");
      const e=ebenen.get(key) ?? {normale,flaeche:0}; e.flaeche+=l/2; ebenen.set(key,e);
    }
  }
  return [...ebenen.values()].sort((a,b) => b.flaeche-a.flaeche || a.normale[2]-b.normale[2])[0]?.normale ?? null;
}
