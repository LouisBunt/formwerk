import assert from 'node:assert/strict';
import { erzeugeNativKern } from './index.mjs';
function closed(mesh) {
  const key = i => Array.from(mesh.positionen.slice(3*i,3*i+3), x=>Math.round(x*1e5)).join(',');
  const edges=new Map();
  for(let j=0;j<mesh.indizes.length;j+=3){
    const ids=Array.from(mesh.indizes.slice(j,j+3)); const a=ids.map(key);
    if(new Set(a).size<3) continue;
    for(let n=0;n<3;n++){
      const u=a[n],v=a[(n+1)%3],k=u<v?`${u}:${v}`:`${v}:${u}`;
      const e=edges.get(k)||{count:0,winding:0};e.count++;e.winding+=u<v?1:-1;edges.set(k,e);
    }
    const p=ids.map(i=>Array.from(mesh.positionen.slice(3*i,3*i+3)));
    const u=p[1].map((v,i)=>v-p[0][i]),v=p[2].map((v,i)=>v-p[0][i]);
    const c=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    assert.ok(c.reduce((sum,x,i)=>sum+x*mesh.normalen[3*ids[0]+i],0)>0,'Normale und Dreieckswinding widersprechen sich');
  }
  for(const e of edges.values()){assert.equal(e.count,2,'Offene Netzkante');assert.equal(e.winding,0,'Gleichgerichtete Netzkante');}
}
const k = await erzeugeNativKern();
const seen = new Set();
const ask = (a, d = {}) => { seen.add(a); return k.anfrage(a, d); };
const info = handle => ask('info', { handle });
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a-b) < eps, `${a} ≠ ${b}`);
const box = async (ecke=[0,0,0], groesse=[10,20,30]) => (await ask('primitiv', { def: { art:'quader',ecke,groesse } })).koerper;
const curve = async def => (await ask('kurve', { def })).kurve;
const plane = { ursprung:[0,0,0], normale:[0,0,1], xRichtung:[1,0,0] };
const matrix = [1,0,0,0, 0,1,0,0, 0,0,1,0, 50,0,0,1];
const status = await ask('status');
assert.equal(status.kern, 'nativ'); assert.equal(status.protokoll,2); assert.equal(status.handles,0);
const b = await box();
const bi = await info(b);
near(bi.volumen,6000); assert.equal(bi.koerper,1);assert.equal(bi.gueltig,true);assert.equal(bi.flaechen.length,6);assert.equal(bi.kanten.length,12);
near(bi.flaeche,2200); assert.equal(bi.art,'koerper');
assert.equal(new Set([...bi.flaechen,...bi.kanten].map(x=>x.tag)).size,18);
for(const f of bi.flaechen){assert.equal(f.typ,'eben'); assert.ok(f.ebene);}
const rect = await curve({art:'polylinie',punkte:[[0,0,0],[10,0,0],[10,20,0],[0,20,0]],geschlossen:true});
const regions = await ask('regionen',{ebene:plane,kurven:[rect]});
assert.equal(regions.regionen.length,1);
const profile = regions.regionen[0]; near((await info(profile)).flaeche,200);
const shiftedProfile=(await ask('einbacken',{handle:profile,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,5,1]})).handle;
near((await info(shiftedProfile)).volumen,0);
const prism = await ask('hochziehen',{profil:profile,hoehe:10});
near((await info(prism.koerper)).volumen,2000); assert.ok(prism.historie.erzeugtAus.length>0);
const circles = await Promise.all([0,5].map(x=>curve({art:'kreis',mitte:[x,0,0],normale:[0,0,1],radius:5})));
const rr = await ask('regionen',{ebene:plane,kurven:circles}); assert.equal(rr.regionen.length,3);
const circleAreas = await Promise.all(rr.regionen.map(async handle=>(await info(handle)).flaeche));
assert.ok(circleAreas.every(a=>a>0));
const line = await curve({art:'linie',a:[0,0,0],b:[10,0,0]});
const arc = await curve({art:'bogen3',a:[0,0,0],m:[5,5,0],b:[10,0,0]});
const spline = await curve({art:'spline',punkte:[[0,0,0],[5,8,0],[10,0,0]]});
for(const h of [line,arc,spline]){const i=await info(h);assert.equal(i.art,'kurve');assert.ok(i.kanten[0].laenge>0);}
const cyl=(await ask('primitiv',{def:{art:'zylinder',basis:[0,0,0],achse:[0,0,1],radius:2,hoehe:10}})).koerper;near((await info(cyl)).volumen,40*Math.PI);
const sph=(await ask('primitiv',{def:{art:'kugel',mitte:[0,0,0],radius:2}})).koerper;near((await info(sph)).volumen,32*Math.PI/3);
const tool = await box([5,5,5],[10,10,10]);
const cut = await ask('boolean',{art:'abziehen',ziel:b,werkzeuge:[tool]});
near((await info(cut.koerper)).volumen,5500);
const untouched = bi.flaechen.find(f=>Math.abs(f.mitte[0])<1e-8);
assert.ok((await info(cut.koerper)).flaechen.some(f=>f.tag===untouched.tag));
assert.deepEqual(cut.historie.abbildung.find(([old])=>old===untouched.tag)[1],[untouched.tag]);
near((await info(b)).volumen,6000);
for(const art of ['vereinen','schneiden']){const r=await ask('boolean',{art,ziel:b,werkzeuge:[tool]});near((await info(r.koerper)).volumen,art==='vereinen'?6500:500);}
for(const art of ['rundung','fase']){
 const result=await ask(art,{koerper:b,kanten:[bi.kanten[0].tag],...(art==='rundung'?{radius:1}:{breite:1})});
 const ri=await info(result.koerper);assert.ok(ri.gueltig);assert.ok(ri.volumen<6000);assert.ok(result.historie.erzeugtAus.some(([,src])=>src.includes(bi.kanten[0].tag)));
}
const moved=await ask('einbacken',{handle:b,matrix});const mi=await info(moved.handle);near(mi.volumen,6000);near(mi.min[0],50,1e-5);
const originalTags = new Set([...bi.flaechen,...bi.kanten].map(x=>x.tag));
const movedTags = new Set([...mi.flaechen,...mi.kanten].map(x=>x.tag));
assert.equal(movedTags.size,18);
assert.ok([...movedTags].every(t=>!originalTags.has(t)));
assert.equal(moved.historie.abbildung.length,18);
for(const [old, targets] of moved.historie.abbildung) {
 assert.ok(originalTags.has(old));assert.equal(targets.length,1);assert.ok(movedTags.has(targets[0]));
}
for(const qualitaet of ['vorschau','anzeige','export','fein','sehrFein']){
 const mesh=await ask('tessellieren',{handle:b,qualitaet});
 assert.ok(mesh.positionen instanceof Float32Array);assert.ok(mesh.normalen instanceof Float32Array);assert.ok(mesh.indizes instanceof Uint32Array);assert.equal(mesh.flaechen.length,6);assert.equal(mesh.kanten.length,12);assert.ok(mesh.indizes.length>0);
 assert.equal(mesh.positionen.length,mesh.normalen.length); assert.equal(mesh.flaechen.reduce((s,f)=>s+f.anzahl,0),mesh.indizes.length);
 assert.ok(mesh.kanten.every(e=>e.punkte instanceof Float32Array && e.punkte.length>=6));assert.ok(mesh.fangpunkte.some(p=>p.art==='ecke'));assert.ok(mesh.fangpunkte.some(p=>p.art==='kantenmitte'));
 near(mesh.toleranz,{vorschau:32*.002,anzeige:32*.0005,export:32*.0002,fein:Math.min(32*.0002,.01),sehrFein:Math.min(32*.0002,.002)}[qualitaet],1e-8);
 for(let n=0;n<mesh.indizes.length;n+=3){const ids=Array.from(mesh.indizes.slice(n,n+3));const p=ids.map(i=>Array.from(mesh.positionen.slice(3*i,3*i+3)));const u=p[1].map((x,i)=>x-p[0][i]),v=p[2].map((x,i)=>x-p[0][i]);const c=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];assert.ok(c.reduce((s,x,i)=>s+x*mesh.normalen[ids[0]*3+i],0)>0);}
}
const drill=(await ask('primitiv',{def:{art:'zylinder',basis:[5,10,-1],achse:[0,0,1],radius:3,hoehe:40}})).koerper;
const drilled=(await ask('boolean',{art:'abziehen',ziel:b,werkzeuge:[drill]})).koerper;
const mirrored=(await ask('einbacken',{handle:drilled,matrix:[-1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]})).handle;
const rotated=(await ask('einbacken',{handle:drilled,matrix:[0,1,0,0, -1,0,0,0, 0,0,1,0, 20,30,40,1]})).handle;
for(const h of [cyl,sph,drilled,mirrored,rotated]) closed(await ask('tessellieren',{handle:h,qualitaet:'anzeige'}));
near((await info(mirrored)).volumen,(await info(drilled)).volumen);
const dist=await ask('messen' ,{a:{handle:b},b:{handle:moved.handle}});near(dist.abstand,40);near(Math.hypot(...dist.pa.map((v,i)=>v-dist.pb[i])),40);
near((await ask('messen',{a:{punkt:[0,0,0]},b:{punkt:[3,4,0]}})).abstand,5);
near((await ask('messen',{a:{handle:b,tag:untouched.tag},b:{punkt:[-2,10,10]}})).abstand,2);
const binary=await ask('schreiben',{handle:cut.koerper});assert.equal(binary.format,'brep-bin');assert.ok(binary.daten instanceof Uint8Array);
const loaded=await ask('lesen',binary);near((await info(loaded.handle)).volumen,5500);
for (const format of ['brep-bin', 'brep-text']) {
 const saved=await ask('schreiben',{handle:cut.koerper,format});
 const before=await info(cut.koerper);
 assert.deepEqual(saved.flaechenTags,before.flaechen.map(f=>f.tag));
 assert.deepEqual(saved.kantenTags,before.kanten.map(e=>e.tag));
 const after=await info((await ask('lesen',saved)).handle);
 for(const kind of ['flaechen','kanten']) {
  assert.equal(after[kind].length,before[kind].length);
  for(let i=0;i<before[kind].length;i++) {
   assert.equal(after[kind][i].tag,before[kind][i].tag);
   before[kind][i].mitte.forEach((x,j)=>near(x,after[kind][i].mitte[j]));
  }
 }
 const count=(await ask('status')).handles;
 await assert.rejects(ask('lesen',{...saved,kantenTags:[]}),{code:'ungueltige_eingabe'});
 await assert.rejects(ask('lesen',{...saved,flaechenTags:saved.flaechenTags.map(()=>1.5)}),{code:'ungueltige_eingabe'});
 assert.equal((await ask('status')).handles,count);
 const high={...saved,flaechenTags:saved.flaechenTags.map(t=>t+100000),kantenTags:saved.kantenTags.map(t=>t+100000)};
 await ask('lesen',high);
 const fresh=await info((await ask('lesen',{daten:saved.daten,format})).handle);
 assert.ok([...fresh.flaechen,...fresh.kanten].every(e=>e.tag>Math.max(...high.flaechenTags,...high.kantenTags)));
}
const step=await ask('exportieren',{format:'step',handles:[b],matrizen:[matrix]});assert.ok(step.daten instanceof Uint8Array);
const imported=await ask('importieren',{format:'step',daten:step.daten});assert.ok(imported.koerper.length>0);near((await info(imported.koerper[0])).volumen,6000);near((await info(imported.koerper[0])).min[0],50,1e-5);
const stl=await ask('exportieren',{format:'stl',handles:[b],matrizen:[matrix]});assert.ok(stl.daten instanceof Uint8Array);const dv=new DataView(stl.daten.buffer,stl.daten.byteOffset,stl.daten.byteLength);assert.equal(stl.daten.length,84+dv.getUint32(80,true)*50);
const opt=await ask('hochziehen',{profil:profile,hoehe:10,boolean:{art:'vereinen',ziel:b}});near((await info(opt.koerper)).volumen,6000);
await assert.rejects(ask('info',{handle:999999}),{code:'nicht_gefunden'});
await assert.rejects(ask('rundung',{koerper:b,kanten:[999999],radius:1}),{code:'nicht_gefunden'});
await assert.rejects(ask('primitiv',{def:{art:'quader',ecke:[0,0,0],groesse:[-1,2,3]}}),{code:'ungueltige_eingabe'});
await assert.rejects(ask('lesen',{format:'brep-bin',daten:new Uint8Array([1,2,3])}),{code:'geometrie_fehlgeschlagen'});
const cyclic={};cyclic.self=cyclic;
await assert.rejects(ask('status',cyclic),{code:'ungueltige_eingabe'});
const beforeInvalidCleanup=(await ask('status')).handles;
await assert.rejects(ask('aufraeumen',{lebend:{}}),{code:'ungueltige_eingabe'});
assert.equal((await ask('status')).handles,beforeInvalidCleanup);
const before=await ask('status');const clean=await ask('aufraeumen',{lebend:[b]});assert.equal(clean.verbleibend,1);assert.equal(clean.freigegeben,before.handles-1);
await assert.rejects(info(cut.koerper),{code:'nicht_gefunden'});near((await info(b)).volumen,6000);
await ask('aufraeumen',{lebend:[]});assert.equal((await ask('status')).handles,0);
const independent=await erzeugeNativKern();assert.equal((await independent.anfrage('status',{})).handles,0);
assert.equal(seen.size,17);console.log(`Node: ${seen.size} Anfragearten, Volumen/Tags/Netze/I/O/Fehler/GC geprüft.`);
