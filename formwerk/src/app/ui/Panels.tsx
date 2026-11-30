// Frei anordnbare Panels (1.0): Docks links/rechts/unten, schwebende Panels, Ziehen am Kopf mit Andock-Vorschau,
// Reiter, Einklappen, Schließen, Größe ziehen. Das Modell steht in panels.ts, gespeichert wird je Anordnung im Fach
// `layout` (anordnung.ts panelsSpeichern) – erst beim Loslassen, während des Ziehens gilt ein Live-Layout (je Bild
// einmal angewandt, damit die 3D-Ansicht nicht ruckelt).
//
// Bedienung: Kopf ziehen (Reiter = nur dieses Panel, Griff/leere Stelle = die ganze Gruppe) → an den Rand der 3D-Fläche
// (andocken), auf einen Kopf (als Reiter) oder ins Freie (schwebend); Esc bricht ab. Tastatur: „⋯“ im Kopf öffnet das
// Panel-Menü (nach links/rechts/unten, schwebend, als Reiter zu …, einklappen, schließen); Trenner und Dock-Ränder
// lassen sich fokussieren und mit den Pfeiltasten verschieben. Ansicht → Panels und die Befehlssuche öffnen/schließen.

import { masseVon, messenDa } from "./MessenPanel.tsx";
import { REGIONEN_WORT } from "./Seiten.tsx";
import { computed, signal } from "@preact/signals";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { rezepteVon } from "../../rezepte/zugriff.ts";
import { aufnahmeStatus } from "../../fern/methoden-rezept-aufnahme.ts";
import { regalLaden, regalListe } from "../../rezepte/aktionen.ts";
import { regionen } from "../regionen.ts";
import { zustand } from "../zustand.ts";
import { anordnungAktiv, panelsSpeichern } from "./anordnung.ts";
import { type Anordnung, ANORDNUNGEN, type Element as El, panelsRoh } from "./leisten.ts";
import {
  alleGruppen,
  anteileSetzen,
  dockGroesseSetzen,
  einklappen,
  type Geo,
  type Gruppe,
  gruppenSchluessel,
  type GruppenGeo,
  hatPanels,
  istOffen,
  layoutLesen,
  nachVorn,
  oeffnen,
  panelDef,
  panelDefs,
  type PanelId,
  type PanelLayout,
  platzVon,
  RAENDER,
  RAND_ORT,
  RAND_ZONE,
  type Rand,
  type Rechteck,
  reiterWaehlen,
  schliessen,
  SCHWEBE_MIN,
  schwebeSetzen,
  sichtbar,
  standardGroessen,
  standardLayout,
  trennerZiehen,
  verschieben,
  wirksam,
  type Ziel,
  zielBestimmen,
  zielVon,
} from "./panels.ts";
import { tr } from "../../sprache/sprache.ts";

// ── Zustand ─────────────────────────────────────────────────────────────────────────────────────────────────
export const fenster = signal(typeof window === "undefined" ? { b: 1480, h: 900 } : { b: window.innerWidth, h: window.innerHeight });
export function fensterMessen() {
  fenster.value = { b: window.innerWidth, h: window.innerHeight };
}

// Live-Layout während eines Zugs (Größe, schwebende Lage); null = das gespeicherte gilt
const live = signal<{ a: Anordnung; l: PanelLayout } | null>(null);
export const panelLayoutGespeichert = computed<PanelLayout | null>(() => {
  const a = anordnungAktiv.value;
  return hatPanels(a) ? layoutLesen(panelsRoh(einstellungen.value)[a], a) : null;
});
export const panelLayout = computed<PanelLayout | null>(() => {
  const l = live.value;
  return l && l.a === anordnungAktiv.value ? l.l : panelLayoutGespeichert.value;
});
// Rezepte ohne Rezept, Vorlage und Aufnahme zeigen nichts – dann belegen sie auch keinen Platz im Dock
const rezepteDa = () => rezepteVon(zustand.value.szene).length > 0 || (regalListe.value?.length ?? 0) > 0 || !!aufnahmeStatus.value;
// … ebenso Messen ohne Messwert und ohne Maß (1.1)
const da = (id: PanelId) => (id === "rezepte" ? rezepteDa() : id === "messen" ? messenDa() : true);
export const panelAnzeige = computed<PanelLayout | null>(() => {
  const l = panelLayout.value;
  return l && sichtbar(l, da);
});
export const panelGroessen = computed(() => {
  const l = panelAnzeige.value;
  return l ? wirksam(l, anordnungAktiv.value, fenster.value) : null;
});

// `a`: die Anordnung, zu der das Layout gehört (beim Zug die vom Anfang – wechselt sie unterwegs, wird nichts gespeichert)
function speichern(l: PanelLayout, a: Anordnung = anordnungAktiv.peek()) {
  live.value = null;
  if (!hatPanels(a) || a !== anordnungAktiv.peek()) return;
  // Gleich dem Standard: nichts Eigenes merken (eine spätere Version darf den Standard dann noch ändern). Verglichen wird
  // in der Form, die layoutLesen baut (gleiche Schlüsselfolge)
  const norm = layoutLesen(JSON.parse(JSON.stringify(l)), a);
  panelsSpeichern(a, JSON.stringify(norm) === JSON.stringify(standardLayout(a)) ? null : norm);
}
// Live-Änderung: höchstens einmal je Bild angewandt
let liveBild = 0;
let liveNeu: PanelLayout | null = null;
function liveSetzen(l: PanelLayout) {
  liveNeu = l;
  if (liveBild) return;
  liveBild = requestAnimationFrame(() => {
    liveBild = 0;
    if (liveNeu) live.value = { a: anordnungAktiv.peek(), l: liveNeu };
  });
}
function liveBeenden(): PanelLayout | null {
  if (liveBild) cancelAnimationFrame(liveBild);
  liveBild = 0;
  const l = liveNeu;
  liveNeu = null;
  return l;
}
const aendern = (f: (l: PanelLayout) => PanelLayout) => {
  const l = panelLayoutGespeichert.peek();
  if (l) speichern(f(l));
};

// Öffentliche Aktionen (Menü, Befehlssuche, Tests)
export const panelOffen = (id: PanelId) => {
  const l = panelLayout.value;
  return !!l && istOffen(l, id);
};
// Letzter Platz geschlossener Panels (je Anordnung, nur für diese Sitzung): Öffnen bringt sie dorthin zurück
const zuletzt = new Map<string, Ziel>();
function panelZu(l: PanelLayout, id: PanelId): PanelLayout {
  const z = zielVon(l, id);
  if (z) zuletzt.set(`${anordnungAktiv.peek()}:${id}`, z);
  return schliessen(l, id);
}
export const panelUmschalten = (id: PanelId) =>
  aendern((l) => {
    const a = anordnungAktiv.peek();
    return istOffen(l, id) ? panelZu(l, id) : oeffnen(l, id, a, zuletzt.get(`${a}:${id}`));
  });
export function panelsZuruecksetzen() {
  live.value = null;
  const a = anordnungAktiv.peek();
  if (hatPanels(a)) panelsSpeichern(a, null);
}
export const panelListe = () => panelDefs(anordnungAktiv.value);

// ── Zusatz im Kopf (die Zahlen, die vorher im Titel des Panels standen) ─────────────────────────────────────
function zusatz(id: PanelId): string | null {
  if (id === "szene") {
    const n = zustand.value.szene.objekte.size;
    const r = regionen.value.length;
    return r > 0 ? `${n} · ${r} ${anordnungAktiv.value === "gefuehrt" ? tr("gezeichnete Flächen") : REGIONEN_WORT}` : String(n);
  }
  if (id === "rezepte") return String(rezepteVon(zustand.value.szene).length);
  if (id === "messen") return String(masseVon(zustand.value.szene.objekte).length);
  return null;
}

// ── Ziehen am Kopf ──────────────────────────────────────────────────────────────────────────────────────────
interface Zug {
  quelle: PanelId[];
  name: string;
  x: number;
  y: number;
  ziel: Ziel | { art: "schwebend" };
  vorschau: Rechteck | null;
  schwebe: Rechteck; // Lage, falls es schwebend landet
  ansicht: Rechteck; // die 3D-Fläche (für die Andock-Zonen)
  wandert: boolean; // eine ganze schwebende Gruppe: sie selbst folgt dem Zeiger (keine eigene Vorschau fürs Freie)
}
export const zug = signal<Zug | null>(null);

const rechteck = (e: Element | DOMRect): Rechteck => {
  const r = e instanceof DOMRect ? e : (e as HTMLElement).getBoundingClientRect();
  return { x: r.left, y: r.top, b: r.width, h: r.height };
};
function geoMessen(): Geo {
  const ansicht = document.querySelector(".ansicht2");
  const docks: Geo["docks"] = {};
  for (const r of RAENDER) {
    const d = document.querySelector(`[data-dock="${r}"]`);
    if (d) docks[r] = rechteck(d);
  }
  const gruppen: GruppenGeo[] = [...document.querySelectorAll<HTMLElement>(".pnl[data-gruppe]")].map((g) => ({
    ort: g.dataset.rand as GruppenGeo["ort"],
    panels: (g.dataset.gruppe ?? "").split(" ") as PanelId[],
    rect: rechteck(g),
    kopf: rechteck(g.querySelector(".pnl-kopf") ?? g),
  }));
  return { ansicht: ansicht ? rechteck(ansicht) : { x: 0, y: 0, b: window.innerWidth, h: window.innerHeight }, docks, gruppen, standard: standardGroessen(anordnungAktiv.peek(), window.innerWidth) };
}

const SCHWELLE = 5; // px, ab dann ist es ein Zug und kein Klick
// `quelle`: die gezogenen Panels (ein Reiter oder die ganze Gruppe). Ist es eine ganze schwebende Gruppe, wandert sie mit
// und kommt beim Loslassen nach vorn; ein einzelner Reiter daraus wird herausgelöst.
function zugStarten(e: PointerEvent, quelle: PanelId[], rahmen: HTMLElement) {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  const r = rahmen.getBoundingClientRect();
  const versatz = { x: start.x - r.left, y: start.y - r.top };
  const groesse = { b: Math.max(SCHWEBE_MIN.b, Math.min(r.width, 340)), h: Math.max(SCHWEBE_MIN.h, Math.min(r.height, 420)) };
  const a0 = anordnungAktiv.peek();
  const basis = panelLayoutGespeichert.peek();
  const def = panelDef(a0, quelle[0]);
  if (!basis || !def) return;
  const p0 = platzVon(basis, quelle[0]);
  const schwebIndex = p0.ort === "schwebend" && basis.schwebend[p0.gruppe].gruppe.panels.length === quelle.length ? p0.gruppe : null;
  let geo: Geo | null = null;
  let laeuft = false;
  const ende = () => {
    window.removeEventListener("pointermove", bewegt, true);
    window.removeEventListener("pointerup", los, true);
    window.removeEventListener("pointercancel", abbruch, true);
    window.removeEventListener("keydown", taste, true);
    document.documentElement.classList.remove("pnl-zieht");
  };
  const bewegt = (ev: PointerEvent) => {
    if (!laeuft) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < SCHWELLE) return;
      laeuft = true;
      geo = geoMessen();
      document.documentElement.classList.add("pnl-zieht");
    }
    ev.preventDefault();
    ev.stopPropagation(); // die 3D-Ansicht soll beim Ziehen nichts hervorheben
    const { ziel, vorschau } = zielBestimmen({ x: ev.clientX, y: ev.clientY }, geo!, quelle);
    const schwebe = { x: ev.clientX - versatz.x, y: ev.clientY - versatz.y, ...groesse };
    zug.value = { quelle, name: quelle.length > 1 ? tr`${quelle.length} Panels` : def.name, x: ev.clientX, y: ev.clientY, ziel, vorschau, schwebe, ansicht: geo!.ansicht, wandert: schwebIndex !== null };
    // Ein schwebendes Panel wandert mit, solange es schwebend landen würde
    if (schwebIndex !== null) liveSetzen(schwebeSetzen(basis, schwebIndex, ziel.art === "schwebend" ? { x: schwebe.x, y: schwebe.y } : {}));
  };
  const los = (ev: PointerEvent) => {
    ende();
    liveBeenden();
    const z = zug.peek();
    zug.value = null;
    if (!laeuft || !z) {
      // Klick ohne Zug auf ein schwebendes Panel: nach vorn (die Reihenfolge im DOM bleibt, nur die Ebene ändert sich)
      live.value = null;
      if (schwebIndex !== null && schwebIndex < basis.schwebend.length - 1) speichern(nachVorn(basis, schwebIndex), a0);
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    if (z.ziel.art === "schwebend") {
      if (schwebIndex !== null) speichern(nachVorn(schwebeSetzen(basis, schwebIndex, { x: z.schwebe.x, y: z.schwebe.y }), schwebIndex), a0);
      else speichern(verschieben(basis, quelle, { art: "schwebend", ...z.schwebe }), a0);
    } else speichern(verschieben(basis, quelle, z.ziel), a0);
  };
  const abbruch = () => {
    ende();
    liveBeenden();
    live.value = null;
    zug.value = null;
  };
  const taste = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    abbruch();
  };
  window.addEventListener("pointermove", bewegt, true);
  window.addEventListener("pointerup", los, true);
  window.addEventListener("pointercancel", abbruch, true);
  window.addEventListener("keydown", taste, true);
}

// Größe ziehen (Dock-Rand, Trenner, Ecke eines schwebenden Panels): `f` bekommt den Versatz seit dem Start und liefert
// das Live-Layout; beim Loslassen wird es gespeichert
function groesseZiehen(e: PointerEvent, f: (dx: number, dy: number) => PanelLayout | null) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const start = { x: e.clientX, y: e.clientY };
  const a0 = anordnungAktiv.peek();
  document.documentElement.classList.add("pnl-zieht");
  const bewegt = (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    const l = f(ev.clientX - start.x, ev.clientY - start.y);
    if (l) liveSetzen(l);
  };
  const los = () => {
    window.removeEventListener("pointermove", bewegt, true);
    window.removeEventListener("pointerup", los, true);
    window.removeEventListener("pointercancel", los, true);
    document.documentElement.classList.remove("pnl-zieht");
    const l = liveBeenden();
    if (l) speichern(l, a0);
    else live.value = null;
  };
  window.addEventListener("pointermove", bewegt, true);
  window.addEventListener("pointerup", los, true);
  window.addEventListener("pointercancel", los, true);
}

const SCHRITT = 16; // px je Pfeiltaste (mit Umschalt 64)
const pfeil = (e: KeyboardEvent, quer: boolean): number => {
  const k = e.shiftKey ? 64 : SCHRITT;
  if (quer ? e.key === "ArrowLeft" : e.key === "ArrowUp") return -k;
  if (quer ? e.key === "ArrowRight" : e.key === "ArrowDown") return k;
  return 0;
};

// Rand eines Docks zur 3D-Fläche hin
function DockGriff({ rand, groesse }: { rand: Rand; groesse: number }) {
  const quer = rand !== "unten";
  const vz = rand === "rechts" || rand === "unten" ? -1 : 1; // rechts/unten wächst das Dock zur Mitte hin
  // Gespeichert wird die wirksame (aufs Fenster begrenzte) Größe – so springt der nächste Zug nicht
  const setzen = (px: number) => {
    const l = panelLayoutGespeichert.peek();
    if (!l) return null;
    const w = wirksam(dockGroesseSetzen(l, rand, px), anordnungAktiv.peek(), fenster.peek());
    return dockGroesseSetzen(l, rand, w[rand]);
  };
  return (
    <div
      class={`dock-griff dock-griff-${rand}`}
      role="separator"
      tabIndex={0}
      aria-orientation={quer ? "vertical" : "horizontal"}
      aria-valuenow={groesse}
      aria-label={tr`Breite des Docks ${rand === "unten" ? tr("unten (Höhe)") : rand}`}
      data-testid={`dock-griff-${rand}`}
      onPointerDown={(e) => groesseZiehen(e, (dx, dy) => setzen(groesse + vz * (quer ? dx : dy)))}
      onKeyDown={(e) => {
        const d = pfeil(e, quer);
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const l = setzen(groesse + vz * d);
        if (l) speichern(l);
      }}
    />
  );
}

// Trenner zwischen zwei Gruppen eines Docks: misst alle sichtbaren Gruppen und setzt ihre Anteile
function Trenner({ rand, i }: { rand: Rand; i: number }) {
  const quer = rand === "unten";
  const ref = useRef<HTMLDivElement>(null);
  // Gemessen werden nur sichtbare, ausgeklappte Gruppen; der Trenner verschiebt die Grenze zwischen seinen Nachbarn
  // (ist einer davon eingeklappt, tut er nichts)
  const messen = () => {
    const t = ref.current;
    const gruppen = [...(t?.parentElement?.querySelectorAll<HTMLElement>(":scope > .pnl") ?? [])].filter((g) => g.offsetParent !== null && !g.classList.contains("eingeklappt"));
    const vor = t?.previousElementSibling as HTMLElement | null;
    const nach = t?.nextElementSibling as HTMLElement | null;
    return { liste: gruppen.map((g) => ({ schluessel: g.dataset.gruppe ?? "", px: quer ? g.offsetWidth : g.offsetHeight })), k: vor && nach && gruppen.indexOf(nach) === gruppen.indexOf(vor) + 1 ? gruppen.indexOf(vor) : -1 };
  };
  const setzen = (m: ReturnType<typeof messen>, d: number) => {
    const l = panelLayoutGespeichert.peek();
    if (!l || m.k < 0) return null;
    const px = trennerZiehen(m.liste.map((x) => x.px), m.k, d);
    return anteileSetzen(l, rand, Object.fromEntries(m.liste.map((x, k) => [x.schluessel, px[k]])));
  };
  return (
    <div
      ref={ref}
      class={`pnl-trenner${quer ? " quer" : ""}`}
      role="separator"
      tabIndex={0}
      aria-orientation={quer ? "vertical" : "horizontal"}
      aria-label={tr("Trenner zwischen zwei Panels")}
      data-testid={`pnl-trenner-${rand}-${i}`}
      onPointerDown={(e) => {
        const m = messen();
        groesseZiehen(e, (dx, dy) => setzen(m, quer ? dx : dy));
      }}
      onKeyDown={(e) => {
        const d = pfeil(e, quer);
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const l = setzen(messen(), d);
        if (l) speichern(l);
      }}
    />
  );
}

// ── Panel-Menü (Tastatur und Maus) ──────────────────────────────────────────────────────────────────────────
interface MenuePunkt {
  name: string;
  tun: () => void;
  gesperrt?: boolean;
  testid: string;
}
const menue = signal<{ id: PanelId; x: number; y: number; knopf: HTMLElement | null } | null>(null);

function menuePunkte(id: PanelId): MenuePunkt[] {
  const l = panelLayoutGespeichert.peek();
  const a = anordnungAktiv.peek();
  if (!l) return [];
  const p = platzVon(l, id);
  const g = alleGruppen(l).find((x) => x.panels.includes(id));
  const ids = g && g.panels.length > 1 ? [id] : (g?.panels ?? [id]);
  const allein = !!g && g.panels.length === 1;
  const hin = (ziel: Ziel) => () => speichern(verschieben(l, ids, ziel));
  const fn = fenster.peek();
  const n = l.schwebend.length;
  const punkte: MenuePunkt[] = [
    { name: tr("Nach links andocken"), tun: hin({ art: "dock", rand: "links", vor: null }), gesperrt: p.ort === "links" && allein, testid: "links" },
    { name: tr("Nach rechts andocken"), tun: hin({ art: "dock", rand: "rechts", vor: null }), gesperrt: p.ort === "rechts" && allein, testid: "rechts" },
    { name: tr("Nach unten andocken"), tun: hin({ art: "dock", rand: "unten", vor: null }), gesperrt: p.ort === "unten" && allein, testid: "unten" },
    { name: tr("Schwebend lösen"), tun: hin({ art: "schwebend", x: Math.round(fn.b / 2 - 160 + n * 32), y: Math.round(fn.h / 3 + n * 32), b: 320, h: 360 }), gesperrt: p.ort === "schwebend" && allein, testid: "schwebend" },
  ];
  for (const z of alleGruppen(l)) {
    if (z.panels.includes(id)) continue;
    const name = z.panels.map((x) => panelDef(a, x)?.name ?? x).join(" · ");
    punkte.push({ name: tr`Als Reiter zu „${name}“`, tun: hin({ art: "reiter", zu: z.panels[0] }), testid: `reiter-${z.panels[0]}` });
  }
  punkte.push({ name: g?.eingeklappt ? tr("Ausklappen") : tr("Einklappen"), tun: () => speichern(einklappen(l, id)), testid: "einklappen" });
  punkte.push({ name: tr("Schließen"), tun: () => speichern(panelZu(l, id)), testid: "schliessen" });
  return punkte;
}

// Nach einer Menü-Aktion steht das Panel oft woanders (neu eingehängt): den Menü-Knopf dort wieder fokussieren
const knopfFokus = (id: PanelId) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="panel-menue-knopf-${id}"]`)?.focus());

function PanelMenue() {
  const m = menue.value;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!m) return;
    ref.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    // Klick daneben schließt; der ⋯-Knopf schaltet selbst um (sonst öffnete sein Klick das eben geschlossene Menü wieder)
    const weg = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !m.knopf?.contains(e.target as Node) && (menue.value = null);
    window.addEventListener("pointerdown", weg, true);
    return () => window.removeEventListener("pointerdown", weg, true);
  }, [m]);
  if (!m) return null;
  const punkte = menuePunkte(m.id);
  const zu = (fokus = true) => {
    menue.value = null;
    if (fokus) requestAnimationFrame(() => m.knopf?.isConnected && m.knopf.focus());
  };
  const taste = (e: KeyboardEvent) => {
    const knoepfe = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
    const i = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape" || e.key === "Tab") zu();
    else if (e.key === "ArrowDown") knoepfe[(i + 1) % knoepfe.length]?.focus();
    else if (e.key === "ArrowUp") knoepfe[(i - 1 + knoepfe.length) % knoepfe.length]?.focus();
    else if (e.key === "Home") knoepfe[0]?.focus();
    else if (e.key === "End") knoepfe.at(-1)?.focus();
    if (e.key !== "Enter" && e.key !== " ") e.preventDefault();
    e.stopPropagation(); // solange das Menü offen ist, gehören ihm alle Tasten (nichts an die Tasten der Ansicht)
  };
  const fn = fenster.value;
  const stil = { left: `${Math.min(m.x, fn.b - 250)}px`, top: `${Math.min(m.y, fn.h - 40 - punkte.length * 28)}px` };
  return (
    <div class="pnl-menue" role="menu" aria-label={tr`Panel „${panelDef(anordnungAktiv.value, m.id)?.name ?? m.id}“`} data-testid="panel-menue" ref={ref} style={stil} onKeyDown={taste}>
      {punkte.map((p, i) => (
        <Fragment key={p.testid}>
          {(i === 4 || p.testid === "einklappen") && <div class="pnl-menue-trenner" role="separator" />}
          <button type="button" role="menuitem" class="pnl-menue-zeile" disabled={p.gesperrt} data-testid={`panel-menue-${p.testid}`} onClick={() => (zu(false), p.tun(), p.testid !== "schliessen" && knopfFokus(m.id))}>
            {p.name}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

// ── Rahmen einer Gruppe ─────────────────────────────────────────────────────────────────────────────────────
type Rendern = (el: El) => ComponentChildren;

// Tasten im Kopf gehören dem Kopf (Leertaste/Enter lösen den Knopf aus, statt die Befehlssuche zu öffnen)
const kopfTaste = (e: KeyboardEvent) => {
  if ([" ", "Enter", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) e.stopPropagation(); // sprache: fest
};

function Rahmen({ g, ort, schwebIndex, rendern, stil }: { g: Gruppe; ort: Rand | "schwebend"; schwebIndex: number | null; rendern: Rendern; stil?: Record<string, string | undefined> }) {
  const a = anordnungAktiv.value;
  const ref = useRef<HTMLElement>(null);
  const def = panelDef(a, g.aktiv);
  if (!def) return null;
  const mehrere = g.panels.length > 1;
  const fuellt = !g.eingeklappt && g.anteil === null && def.fuellt;
  const flex = g.eingeklappt ? undefined : g.anteil !== null ? `${g.anteil} 1 0px` : undefined;
  const reiterTaste = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const n = g.panels[(i + d + g.panels.length) % g.panels.length];
    aendern((l) => reiterWaehlen(l, n));
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-testid="panel-reiter-${n}"]`)?.focus());
  };
  const kopfDown = (e: PointerEvent, id: PanelId | null) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".pnl-knopf")) return;
    zugStarten(e, id && mehrere ? [id] : g.panels, ref.current!);
  };
  return (
    <section
      ref={ref}
      class={`pnl${ort === "schwebend" ? " schwebend" : ""}${g.eingeklappt ? " eingeklappt" : ""}`}
      data-panel={g.aktiv}
      data-gruppe={g.panels.join(" ")}
      data-rand={ort}
      data-fuellt={fuellt ? "" : undefined}
      data-einzeln={mehrere ? undefined : ""}
      data-testid={`panel-${g.aktiv}`}
      aria-label={def.name}
      style={{ ...(flex ? { flex } : {}), ...stil }}
    >
      <div class="pnl-kopf" data-testid={`panel-kopf-${g.aktiv}`} onPointerDown={(e) => kopfDown(e, null)} onKeyDown={kopfTaste} title={tr("Ziehen: andocken, als Reiter zusammenlegen oder schwebend lösen")}>
        <span class="pnl-griff" aria-hidden="true">⠿</span>
        <div class="pnl-reiterleiste" role={mehrere ? "tablist" : undefined}>
          {g.panels.map((id, i) => {
            const d = panelDef(a, id);
            const z = zusatz(id);
            return (
              <button
                key={id}
                type="button"
                class={`pnl-reiter${id === g.aktiv ? " an" : ""}`}
                role={mehrere ? "tab" : undefined}
                aria-selected={mehrere ? id === g.aktiv : undefined}
                tabIndex={mehrere && id !== g.aktiv ? -1 : 0}
                data-testid={`panel-reiter-${id}`}
                title={mehrere ? d?.name : undefined}
                onPointerDown={(e) => (e.stopPropagation(), kopfDown(e, id))}
                onClick={() => (id !== g.aktiv || g.eingeklappt) && aendern((l) => reiterWaehlen(l, id))}
                onKeyDown={(e) => reiterTaste(e, i)}
              >
                <span class="pnl-reiter-name">{d?.name ?? id}</span>
                {z !== null && <span class="zahl">{z}</span>}
              </button>
            );
          })}
        </div>
        <span class="pnl-knoepfe">
          <button
            type="button"
            class="pnl-knopf"
            aria-haspopup="menu"
            aria-expanded={menue.value?.id === g.aktiv}
            aria-label={tr`Panel-Menü „${def.name}“`}
            title={tr("Panel-Menü: andocken, schwebend, als Reiter, einklappen, schließen")}
            data-testid={`panel-menue-knopf-${g.aktiv}`}
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              menue.value = menue.peek()?.id === g.aktiv ? null : { id: g.aktiv, x: r.left, y: r.bottom + 4, knopf: e.currentTarget as HTMLElement };
            }}
          >
            ⋯
          </button>
          <button type="button" class="pnl-knopf" aria-expanded={!g.eingeklappt} aria-label={g.eingeklappt ? tr`„${def.name}“ ausklappen` : tr`„${def.name}“ einklappen`} title={g.eingeklappt ? tr("Ausklappen") : tr("Einklappen")} data-testid={`panel-einklappen-${g.aktiv}`} onClick={() => aendern((l) => einklappen(l, g.aktiv))}>
            {g.eingeklappt ? "▸" : "▾"}
          </button>
          <button type="button" class="pnl-knopf" aria-label={tr`„${def.name}“ schließen`} title={tr("Schließen (Ansicht → Panels öffnet es wieder)")} data-testid={`panel-schliessen-${g.aktiv}`} onClick={() => aendern((l) => panelZu(l, g.aktiv))}>
            ×
          </button>
        </span>
      </div>
      {!g.eingeklappt && (
        <div class="pnl-inhalt" role={mehrere ? "tabpanel" : undefined}>
          {def.elemente.map((el) => (
            <Teil key={el} el={el} rendern={rendern} />
          ))}
        </div>
      )}
      {ort === "schwebend" && schwebIndex !== null && !g.eingeklappt && <Ecke i={schwebIndex} />}
    </section>
  );
}
const Teil = ({ el, rendern }: { el: El; rendern: Rendern }) => <>{rendern(el)}</>;

// Ecke unten rechts eines schwebenden Panels: Größe ziehen
function Ecke({ i }: { i: number }) {
  return (
    <div
      class="pnl-ecke"
      aria-hidden="true"
      data-testid="pnl-ecke"
      onPointerDown={(e) => {
        const l = panelLayoutGespeichert.peek();
        const w = panelGroessen.peek()?.schwebend[i];
        if (!l || !w) return;
        groesseZiehen(e, (dx, dy) => schwebeSetzen(l, i, { x: w.x, y: w.y, b: Math.max(SCHWEBE_MIN.b, w.b + dx), h: Math.max(SCHWEBE_MIN.h, w.h + dy) }));
      }}
    />
  );
}

// ── Docks und Schwebende (App2 rendert sie im Raster) ───────────────────────────────────────────────────────
export function Docks({ rendern }: { rendern: Rendern }) {
  // Das Regal lesen, auch wenn das Rezepte-Panel (noch) nichts zeigt und darum nicht eingehängt ist
  useEffect(() => {
    if (regalListe.peek() === null) void regalLaden();
  }, []);
  const l = panelAnzeige.value;
  const w = panelGroessen.value;
  if (!l || !w || !ANORDNUNGEN[anordnungAktiv.value].raster) return null;
  return (
    <>
      {RAENDER.map((rand) => {
        const d = l[rand];
        if (!d.gruppen.length) return null;
        const ort = RAND_ORT[rand];
        return (
          <div key={ort} class={`ort ort-${ort} dock dock-${rand}`} data-ort={ort} data-dock={rand}>
            {d.gruppen.map((g, i) => (
              <Fragment key={g.panels.join(" ")}>
                {i > 0 && <Trenner rand={rand} i={i - 1} />}
                <Rahmen g={g} ort={rand} schwebIndex={null} rendern={rendern} />
              </Fragment>
            ))}
            <DockGriff rand={rand} groesse={w[rand]} />
          </div>
        );
      })}
    </>
  );
}

export function Schwebende({ rendern }: { rendern: Rendern }) {
  const l = panelLayout.value;
  const w = panelGroessen.value;
  if (!l || !w) return null;
  return (
    <>
      {/* Reihenfolge im DOM fest (nach Schlüssel), die Ebene aus der Reihenfolge im Layout: „nach vorn“ hängt nichts um */}
      {l.schwebend
        .map((s, i) => ({ s, i, k: gruppenSchluessel(s.gruppe) }))
        .sort((x, y) => (x.k < y.k ? -1 : 1))
        .map(({ s, i, k }) => {
          const r = w.schwebend[i];
          return <Rahmen key={k} g={s.gruppe} ort="schwebend" schwebIndex={i} rendern={rendern} stil={{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.b}px`, height: s.gruppe.eingeklappt ? undefined : `${r.h}px`, zIndex: String(35 + i) }} />;
        })}
      <PanelMenue />
      <ZugAnzeige />
    </>
  );
}

// Vorschau beim Ziehen: die Fläche, auf der das Panel landet, und die Andock-Zonen am Rand der 3D-Fläche
function ZugAnzeige() {
  const z = zug.value;
  if (!z) return null;
  const v = z.ziel.art === "schwebend" && !z.wandert ? z.schwebe : z.vorschau;
  const art = z.ziel.art === "dock" ? `dock-${z.ziel.rand}` : z.ziel.art;
  return (
    <div class="pnl-zug" aria-hidden="true" data-testid="panel-zug" data-ziel={art}>
      {RAENDER.map((r) => {
        const a = z.ansicht;
        const k = Math.min(RAND_ZONE, a.b / 4, a.h / 4);
        const lage = r === "links" ? { x: a.x, y: a.y, b: k, h: a.h } : r === "rechts" ? { x: a.x + a.b - k, y: a.y, b: k, h: a.h } : { x: a.x, y: a.y + a.h - k, b: a.b, h: k };
        return <span key={r} class={`pnl-zone${z.ziel.art === "dock" && z.ziel.rand === r ? " an" : ""}`} data-testid={`panel-zone-${r}`} style={{ left: `${lage.x}px`, top: `${lage.y}px`, width: `${lage.b}px`, height: `${lage.h}px` }} />;
      })}
      {v && <div class={`pnl-vorschau${z.ziel.art === "schwebend" ? " frei" : ""}`} data-testid="panel-vorschau" style={{ left: `${v.x}px`, top: `${v.y}px`, width: `${v.b}px`, height: `${v.h}px` }} />}
      <div class="pnl-geist" style={{ left: `${z.x + 14}px`, top: `${z.y + 12}px` }}>
        {z.name}
      </div>
    </div>
  );
}

