// Sonde für bajonett-test (Restpunkt 0.8): N wechselnde Bajonett-Vorschauen durch den echten Befehlsrahmen im
// WASM-Kern, dann Esc. Gibt Handles (am Ende und höchstens unterwegs) und den allokator-genau belegten WASM-Heap aus
// – wie die Speicher-Sonde der Vertrags-Suite: Heap vorab aufblasen, am Ende freie 256-KB-Blöcke abzählen.
// node --expose-gc scripts/bajonett-heap-sonde.ts <N>
export {};
const N = Number(process.argv[2] ?? 0);
const { setOC, getOC } = await import("replicad");
setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
const kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
const R = await import("../src/befehle/rahmen.ts"), Z = await import("../src/app/zustand.ts"); // F13: ohne Drucker – die Startwerte gelten
const P = await import("../src/app/projekt.ts"), H = await import("../src/app/hilfen.ts"), { leereSzene } = await import("../src/szene/szene.ts");
(await import("../src/befehle/katalog.ts")).katalogAnmelden();
(await import("../src/erzeuger/bajonett/befehl.ts")).bajonettAnmelden();
const { antwortAuslegen } = await import("../src/fern/antwort.ts");
Z.kernSetzen(kern);
const oc = getOC() as unknown as { wasmMemory: WebAssembly.Memory; ___libc_malloc: (n: number) => number; ___libc_free: (p: number) => void };
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error("Sonde braucht --expose-gc");
const warten = async <T>(f: () => T | null | false | undefined): Promise<T> => {
  const ende = Date.now() + 120_000;
  for (;;) {
    const r = f();
    if (r) return r;
    if (Date.now() > ende) throw new Error("Sonde: Bedingung nicht eingetreten (Hängeschutz)");
    await new Promise((ok) => setTimeout(ok, 2));
  }
};
const ruhig = async () => {
  for (let i = 0; i < 2; i++) {
    await new Promise((ok) => setTimeout(ok, 20));
    await warten(() => Z.offeneAnfragen() === 0);
  }
};
const handles = async () => (await kern.anfrage("status", {})).handles;
Z.laden(P.alsZustand(leereSzene()));
await ruhig();
const lauf = R.starten("druck.bajonett", { quelle: "fern" });
const sagen = async (text: string) => {
  const f = await warten(() => R.anforderung.value);
  const a = antwortAuslegen(text, f);
  if (!a.ok) throw new Error(a.grund);
  R.antworten(a.antwort);
  await warten(() => R.anforderung.value !== f || !R.aktiv.value);
};
await sagen("@0,0,0");
let vorher = H.vorschauListe.value, hoechstens = 0;
// Zwei Bauten einlaufen lassen, dann den Heap aufblasen: während der gemessenen Bauten wächst er nicht mehr
for (let i = 0; i < N + 2; i++) {
  await sagen(`durchmesser=${(40 + 10 * (i % 2) + 0.1 * i).toFixed(1)}`); // wechselnd, jeder Wert neu
  await warten(() => H.vorschauListe.value !== vorher && H.vorschauListe.value.length > 0);
  vorher = H.vorschauListe.value;
  await ruhig();
  hoechstens = Math.max(hoechstens, await handles());
  if (i === 1) oc.___libc_free(oc.___libc_malloc(768 * 2 ** 20));
}
R.abbrechen("nutzer");
await lauf;
await ruhig();
const amEnde = await handles();
await kern.anfrage("aufraeumen", { lebend: [] });
for (let i = 0; i < 3; i++) {
  gc();
  await new Promise((ok) => setTimeout(ok, 10)); // FinalizationRegistry von replicad läuft danach
}
const BLOCK = 256 * 1024, groesse = oc.wasmMemory.buffer.byteLength;
let frei = 0;
while (oc.___libc_malloc(BLOCK) && oc.wasmMemory.buffer.byteLength === groesse) frei += BLOCK;
console.log(JSON.stringify({ n: N, handles: amEnde, hoechstens, belegt: groesse - frei }));
process.exit(0);
