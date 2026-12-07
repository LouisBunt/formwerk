// Schlanke Menüleiste: Datei · Bearbeiten · Ansicht · Hilfe. Tastenkürzel rechts kommen aus der
// wirksamen Belegung (Standard + eigene, einstellungen.ts belegung) – eine Umbelegung steht sofort im Menü.
// Tastatur: Alt allein öffnet „Datei“, ←/→ wechseln das Menü bzw. öffnen/schließen ein Untermenü, ↑/↓ wählen,
// Enter/Leertaste lösen aus, Esc schließt (erst das Untermenü). Klick daneben schließt. Solange ein Menü offen ist,
// gehören alle Tasten dem Menü (tastatur.ts rahmenModal).
// Dazu das Fenster „Über Formwerk“.

import { Fragment } from "preact";
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { aktiv, meldung } from "../../befehle/rahmen.ts";
import { befehl } from "../../befehle/register.ts";
import { tastenFuer } from "../../befehle/tasten.ts";
import type { ZuletztEintrag } from "../../daten/schema.ts";
import { plattform, rahmenPlattform, updatePlattform } from "../../plattform.ts";
import { VERSION } from "../../version.ts";
import { belegung, einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { schnitt, schnittBereich } from "../ansicht/schnitt.ts";
import type { Voreinstellung } from "../ansicht/ansicht2.ts";
import { kernHinweis } from "../kernhinweis.ts";
import { projektLinks } from "../links.ts";
import { zuletztListe } from "../projekt.ts";
import { UPDATE_BEFEHL, updateSucht, updateSuchen } from "../update.ts";
import { hilfeZeigen, tourStarten } from "../hilfe/zustand.ts";
import { aktionAusfuehren, aufAuswahl, einstellungenZeigen, menueOffen, parameterZeigen, projekteZeigen, projektOeffnenFragen, rahmenModal, startfensterZeigen, ueberOffen } from "../tastatur.ts";
import { kannVor, kannZurueck, kernBereit, rueckgaengig, schrittName, sucheOffen, wiederholen, zustand } from "../zustand.ts";
import { tasteAnzeige } from "./ReglerPanel.tsx";
import { zuletztOeffnen } from "./Startfenster.tsx";
import { Wortmarke } from "./Wortmarke.tsx";
import { panelListe, panelOffen, panelsZuruecksetzen, panelUmschalten } from "./Panels.tsx";
import { tr } from "../../sprache/sprache.ts";

export interface MenueEintrag {
  name: string;
  id?: string; // Befehl bzw. Aktion: liefert das Tastenkürzel und (ohne `tun`) die Ausführung
  tun?: () => void;
  taste?: string; // feste Anzeige statt der Belegung
  gesperrt?: boolean;
  titel?: string;
  haken?: boolean; // Schalter: ✓ wenn an
  unter?: () => MenueTeil[];
  testid?: string;
}
export type MenueTeil = MenueEintrag | "—";
export interface Hauptmenue {
  id: string;
  name: string;
  eintraege: () => MenueTeil[];
}

// Tastenkürzel eines Befehls für die Anzeige („Strg+⇧S“-Stil wie in der Leiste)
export function kuerzel(id: string): string {
  const t = tastenFuer(belegung.value, id)[0];
  return t ? tasteAnzeige(t) : "";
}

const fern = () => aktiv.value?.quelle === "fern";
const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");
const hatAuswahl = () => zustand.value.auswahl.objekte.length + zustand.value.auswahl.teile.length > 0;

const ANSICHTEN: [Voreinstellung, string, string?][] = [
  ["iso", tr("Iso"), "ansicht.iso"],
  ["vorne", tr("Vorne"), "ansicht.vorne"],
  ["hinten", tr("Hinten")],
  ["links", tr("Links")],
  ["rechts", tr("Rechts"), "ansicht.rechts"],
  ["oben", tr("Oben"), "ansicht.oben"],
  ["unten", tr("Unten")],
];

// Ansicht → Panels (1.0): jedes Panel der Anordnung ein- und ausblenden, dazu „Panels zurücksetzen“
function panelEintraege(): MenueTeil[] {
  const liste = panelListe();
  if (!liste.length) return [{ name: tr("In der Werkbank schwebt alles als Insel"), gesperrt: true, testid: "panels-keine" }];
  return [...liste.map((d): MenueEintrag => ({ name: d.name, haken: panelOffen(d.id), tun: () => panelUmschalten(d.id), testid: `panel-${d.id}` })), "—", { name: tr("Panels zurücksetzen"), tun: panelsZuruecksetzen, testid: "panels-zuruecksetzen" }];
}

function zuletztEintraege(): MenueTeil[] {
  const liste = zuletztListe.value;
  if (!rahmenPlattform.zuletztMoeglich) return [{ name: tr("Nur in der Desktop-App"), gesperrt: true }];
  if (liste.length === 0) return [{ name: tr("Noch nichts geöffnet"), gesperrt: true }];
  return [
    ...liste.map((e: ZuletztEintrag, i): MenueEintrag => ({
      name: e.name || e.pfad.split(/[\\/]/).pop() || e.pfad,
      titel: e.pfad,
      gesperrt: !kernBereit.value,
      tun: () => void zuletztOeffnen(e),
      testid: `zuletzt-${i}`,
    })),
    "—",
    { name: tr("Liste leeren"), tun: () => einstellen("zuletztGeoeffnet", []) },
  ];
}

export const MENUES: readonly Hauptmenue[] = [
  {
    id: "datei",
    name: tr("Datei"),
    eintraege: () => [
      { name: tr("Neu …"), id: "datei.neu", tun: startfensterZeigen },
      { name: tr("Meine Projekte …"), id: "datei.projekte", tun: projekteZeigen },
      { name: tr("Öffnen …"), id: "datei.oeffnen", tun: () => void projektOeffnenFragen(), gesperrt: !kernBereit.value },
      { name: tr("Zuletzt geöffnet"), unter: zuletztEintraege, testid: "zuletzt" },
      "—",
      { name: tr("Speichern"), id: "datei.speichern", gesperrt: !kernBereit.value },
      { name: tr("Speichern unter …"), id: "datei.speichernUnter", gesperrt: !kernBereit.value },
      "—",
      { name: tr("Importieren …"), id: "datei.importieren", gesperrt: !befehl("datei.importieren") || !kernBereit.value },
      { name: tr("Exportieren …"), id: "datei.exportieren", gesperrt: !befehl("datei.exportieren") },
      { name: tr("2D-Zeichnung exportieren …"), id: "datei.zeichnung", gesperrt: !kernBereit.value },
      { name: tr("Stückliste exportieren …"), id: "messen.stueckliste", gesperrt: !kernBereit.value },
      { name: tr("Im Slicer öffnen"), id: "datei.imSlicer", gesperrt: !befehl("datei.imSlicer")?.ausfuehren || !kernBereit.value, titel: tr("Auswahl bzw. alles Sichtbare mit „Im Export“ als 3MF an den Slicer aus den Einstellungen (Standard OrcaSlicer)") },
      "—",
      { name: tr("Einstellungen …"), id: "app.einstellungen", tun: () => einstellungenZeigen("allgemein") },
      { name: tr("Plugins …"), id: "app.plugins", tun: () => einstellungenZeigen("plugins"), titel: tr("Plugins an- und ausschalten, installieren, entfernen") },
      "—",
      { name: tr("Beenden"), id: "app.beenden", tun: () => plattform.fenster("zu"), gesperrt: !plattform.istDesktop, titel: plattform.istDesktop ? "" : tr("Im Browser: Tab schließen") },
    ],
  },
  {
    id: "bearbeiten",
    name: tr("Bearbeiten"),
    eintraege: () => {
      const s = schrittName.value;
      return [
        { name: s.zurueck ? tr`Rückgängig: ${s.zurueck}` : tr("Rückgängig"), id: "bearbeiten.rueckgaengig", tun: () => void rueckgaengig(), gesperrt: !kannZurueck.value || fern(), titel: fern() ? FERN_SPERRE : "" },
        { name: s.vor ? tr`Wiederholen: ${s.vor}` : tr("Wiederholen"), id: "bearbeiten.wiederholen", tun: () => void wiederholen(), gesperrt: !kannVor.value || fern(), titel: fern() ? FERN_SPERRE : "" },
        "—",
        { name: tr("Duplizieren"), id: "bearbeiten.duplizieren", gesperrt: !hatAuswahl() || !kernBereit.value },
        { name: tr("Löschen"), id: "bearbeiten.loeschen", gesperrt: !hatAuswahl() || !kernBereit.value },
        { name: tr("Sperren/Entsperren"), id: "objekt.sperren", gesperrt: !hatAuswahl() || fern(), titel: fern() ? FERN_SPERRE : tr("Gesperrte Objekte lassen sich weder löschen noch bewegen – auch nicht per Fern") },
        "—",
        { name: tr("Alles auswählen"), id: "auswahl.alles", gesperrt: zustand.value.szene.objekte.size === 0 },
        { name: tr("Auswahl aufheben"), id: "auswahl.aufheben", gesperrt: !hatAuswahl() },
        "—",
        { name: tr("Befehlssuche …"), id: "befehle.suchen", tun: () => (sucheOffen.value = true) },
        { name: tr("Parameter …"), id: "app.parameter", tun: parameterZeigen },
        { name: tr("Normteil einfügen …"), id: "normteil.einfuegen", gesperrt: !kernBereit.value },
        { name: tr("Explosionsansicht …"), id: "baugruppe.explosion", gesperrt: !kernBereit.value || zustand.value.szene.objekte.size < 2 },
      ];
    },
  },
  {
    id: "ansicht",
    name: tr("Ansicht"),
    eintraege: () => {
      const e = einstellungen.value;
      return [
        { name: tr("Standardansichten"), unter: () => ANSICHTEN.map(([v, name, id]) => ({ name, id, tun: () => aktiveAnsicht2()?.ansicht(v) })), testid: "standardansichten" },
        { name: tr("Orthografisch"), id: "ansicht.orthoPerspektive", haken: e.ortho },
        "—",
        { name: tr("Alles zeigen"), id: "ansicht.alles" },
        { name: tr("Auswahl zeigen"), id: "ansicht.aufAuswahl", tun: aufAuswahl, gesperrt: !hatAuswahl() },
        "—",
        { name: tr("Ausblenden"), id: "ansicht.ausblenden", gesperrt: !hatAuswahl() },
        { name: tr("Alles einblenden"), id: "ansicht.allesEinblenden", gesperrt: ![...zustand.value.szene.objekte.values()].some((o) => !o.sichtbar) },
        { name: tr("Hüllkörper zeigen …"), id: "ansicht.huellkoerper", gesperrt: !hatAuswahl() || fern(), titel: fern() ? FERN_SPERRE : tr("Gewählte Körper als Hüllquader oder konvexe Hülle zeigen (große Baugruppen)") },
        "—",
        { name: tr("Raster"), id: "ansicht.raster", haken: e.rasterZeigen },
        { name: tr("Lineal"), id: "ansicht.lineal", haken: e.linealZeigen },
        { name: tr("Maße"), id: "ansicht.masse", haken: e.masseZeigen },
        { name: tr("Ebenen"), id: "ansicht.ebenen", haken: e.ebenenZeigen },
        { name: tr("Schnitt"), id: "ansicht.schnitt", haken: schnitt.value.an, gesperrt: !schnitt.value.an && !schnittBereich.value },
        { name: tr("Leistungs-HUD"), id: "ansicht.leistungsHud", haken: e.leistungsHud },
        "—",
        { name: tr("Panels"), unter: panelEintraege, testid: "panels" },
        "—",
        { name: tr("Vollbild"), id: "ansicht.vollbild" },
      ];
    },
  },
  {
    id: "hilfe",
    name: tr("Hilfe"),
    eintraege: () => [
      { name: tr("Hilfe"), id: "hilfe.zeigen", tun: () => hilfeZeigen() }, // 1.0: Hilfe-Fenster (app/ui/Hilfe.tsx)
      { name: tr("Einführung starten"), id: "hilfe.einfuehrung", tun: () => tourStarten() },
      { name: tr("Tastenkürzel"), testid: "tastenkuerzel", tun: () => hilfeZeigen({ abschnitt: "tasten" }) },
      { name: tr("Tastenkürzel ändern …"), testid: "tasten-aendern", tun: () => einstellungenZeigen("tasten") },
      {
        name: tr("Protokoll öffnen"),
        gesperrt: !rahmenPlattform.protokollMoeglich,
        titel: tr("formwerk.log im Nutzerordner – Fehler und Warnungen der Oberfläche"),
        tun: () => void rahmenPlattform.protokollOeffnen().catch((f) => (meldung.value = { text: tr`Protokoll: ${f instanceof Error ? f.message : String(f)}`, art: "fehler" })),
      },
      // 0.96 Auto-Updater (app/update.ts)
      { name: tr("Nach Updates suchen …"), id: UPDATE_BEFEHL, gesperrt: !updatePlattform.moeglich || updateSucht.value, titel: tr("Im Update-Ordner (Einstellungen → Allgemein) nach einer neueren Version suchen"), tun: () => void updateSuchen({ manuell: true }) },
      "—",
      { name: tr`Über Formwerk ${VERSION}`, tun: () => (ueberOffen.value = true), testid: "ueber" },
    ],
  },
];

const nutzbar = (t: MenueTeil): t is MenueEintrag => t !== "—";
const ausloesen = (e: MenueEintrag) => {
  menueOffen.value = null;
  if (e.tun) e.tun();
  else if (e.id) aktionAusfuehren(e.id);
};

// Nächster wählbarer Eintrag in Richtung `schritt` (Trenner übersprungen, gesperrte nicht – sie zeigen nur nichts an)
export function naechster(liste: readonly MenueTeil[], von: number, schritt: 1 | -1): number {
  const n = liste.length;
  for (let i = 1; i <= n; i++) {
    const j = (((von + schritt * i) % n) + n) % n;
    if (nutzbar(liste[j])) return j;
  }
  return von;
}

function Zeile({ e, an, onMaus, onKlick, offen }: { e: MenueEintrag; an: boolean; onMaus: () => void; onKlick: () => void; offen?: boolean }) {
  const taste = e.taste ?? (e.id ? kuerzel(e.id) : "");
  return (
    <button
      type="button"
      role="menuitem"
      class={`m-zeile${an ? " an" : ""}${e.gesperrt ? " gesperrt" : ""}`}
      aria-disabled={e.gesperrt || undefined}
      aria-haspopup={e.unter ? "menu" : undefined}
      aria-expanded={e.unter ? !!offen : undefined}
      aria-checked={e.haken === undefined ? undefined : e.haken}
      data-testid={`menue-eintrag-${e.testid ?? e.id ?? e.name}`}
      title={e.titel || undefined}
      tabIndex={-1}
      onMouseEnter={onMaus}
      onClick={(ev) => {
        ev.stopPropagation();
        if (!e.gesperrt) onKlick();
      }}
    >
      <span class="m-haken">{e.haken ? "✓" : ""}</span>
      <span class="m-name">{e.name}</span>
      <span class="m-taste">{e.unter ? "›" : taste}</span>
    </button>
  );
}

// Markierter Eintrag und markierter Eintrag im offenen Untermenü (null: keins offen) – Signale statt Zustand, damit die
// Tastatur (einmal angemeldet) immer den aktuellen Stand liest, auch bei schnell aufeinanderfolgenden Tasten
const markiertSig = signal(-1);
const unterSig = signal<number | null>(null);
const setMarkiert = (i: number) => void (markiertSig.value = i);
const setUnter = (i: number | null) => void (unterSig.value = i);

function Liste({ menue }: { menue: Hauptmenue }) {
  const markiert = markiertSig.value;
  const unter = unterSig.value;
  const liste = menue.eintraege();
  return (
    <div class="m-liste" role="menu" aria-label={menue.name} data-testid={`menue-liste-${menue.id}`}>
      {liste.map((t, i) => {
        if (!nutzbar(t)) return <div key={`t${i}`} class="m-trenner" role="separator" />;
        const offen = i === markiert && unter !== null && !!t.unter;
        return (
          <div key={t.id ?? t.testid ?? t.name} class="m-zeile-rahmen">
            <Zeile
              e={t}
              an={i === markiert}
              offen={offen}
              onMaus={() => (setMarkiert(i), setUnter(t.unter && !t.gesperrt ? 0 : null))}
              onKlick={() => (t.unter ? setUnter(0) : ausloesen(t))}
            />
            {offen && (
              <div class="m-liste m-unter" role="menu" aria-label={t.name}>
                {t.unter!().map((u, j) =>
                  nutzbar(u) ? <Zeile key={`${u.name}${j}`} e={u} an={j === unter} onMaus={() => setUnter(j)} onKlick={() => ausloesen(u)} /> : <div key={`t${j}`} class="m-trenner" role="separator" />,
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Alt allein (gedrückt und losgelassen, nichts dazwischen) öffnet das Menü – wie unter Windows/KDE
export function altAllein(): { runter(e: Pick<KeyboardEvent, "key">): void; hoch(e: Pick<KeyboardEvent, "key">): boolean; zeiger(): void } {
  let kandidat = false;
  return {
    runter: (e) => void (kandidat = e.key === "Alt"),
    hoch: (e) => {
      const ja = kandidat && e.key === "Alt";
      kandidat = false;
      return ja;
    },
    zeiger: () => void (kandidat = false),
  };
}

export function Menueleiste() {
  const offen = menueOffen.value;
  const leiste = useRef<HTMLElement>(null);
  // Neues Hauptmenü → erst nichts markiert (Maus) bzw. das erste (Tastatur setzt es selbst)
  const oeffnen = (i: number | null, ersteMarkieren = false) => {
    menueOffen.value = i;
    setUnter(null);
    setMarkiert(i !== null && ersteMarkieren ? naechster(MENUES[i].eintraege(), -1, 1) : -1);
  };
  useLayoutEffect(() => {
    const alt = altAllein();
    const runter = (e: KeyboardEvent) => {
      alt.runter(e);
      const i = menueOffen.peek();
      if (i === null) return;
      const markiert = markiertSig.peek();
      const unter = unterSig.peek();
      const liste = MENUES[i].eintraege();
      const m = liste[markiert];
      const eintrag = m && nutzbar(m) ? m : null;
      const unterListe = eintrag?.unter && unter !== null ? eintrag.unter() : null;
      e.preventDefault();
      e.stopPropagation();
      switch (e.key) {
        case "Escape":
          if (unter !== null) setUnter(null);
          else oeffnen(null);
          return;
        case "ArrowDown":
        case "ArrowUp": {
          const s = e.key === "ArrowDown" ? 1 : -1;
          if (unterListe) setUnter(naechster(unterListe, unter!, s));
          else setMarkiert(naechster(liste, markiert, s));
          return;
        }
        case "ArrowRight":
          if (eintrag?.unter && !eintrag.gesperrt && unter === null) setUnter(naechster(eintrag.unter(), -1, 1));
          else oeffnen((i + 1) % MENUES.length, true);
          return;
        case "ArrowLeft":
          if (unter !== null) setUnter(null);
          else oeffnen((i - 1 + MENUES.length) % MENUES.length, true);
          return;
        case "Home":
          setMarkiert(naechster(liste, -1, 1));
          return;
        case "End":
          setMarkiert(naechster(liste, liste.length, -1));
          return;
        case "Enter":
        case " ": {
          if (unterListe) {
            const u = unterListe[unter!];
            if (u && nutzbar(u) && !u.gesperrt) ausloesen(u);
          } else if (eintrag && !eintrag.gesperrt) {
            if (eintrag.unter) setUnter(naechster(eintrag.unter(), -1, 1));
            else ausloesen(eintrag);
          }
          return;
        }
      }
    };
    const hoch = (e: KeyboardEvent) => {
      if (!alt.hoch(e)) return;
      // Einführung, Startfenster, Nachfrage, Kontextmenü …: deren Tasten – Alt öffnet dann kein Menü darunter (1.0)
      if (menueOffen.peek() === null && rahmenModal()) return;
      e.preventDefault();
      if (menueOffen.peek() === null) oeffnen(0, true);
      else oeffnen(null);
    };
    const zeiger = (e: PointerEvent) => {
      alt.zeiger();
      if (menueOffen.peek() !== null && !leiste.current?.contains(e.target as Node)) oeffnen(null);
    };
    // Fenster verliert den Fokus (Alt+Tab): Menü zu, und das Alt vom Hin- und Zurückwechseln öffnet nichts
    const weg = () => {
      alt.zeiger();
      if (menueOffen.peek() !== null) oeffnen(null);
    };
    window.addEventListener("keydown", runter, true);
    window.addEventListener("keyup", hoch, true);
    window.addEventListener("pointerdown", zeiger, true);
    window.addEventListener("blur", weg);
    return () => {
      window.removeEventListener("keydown", runter, true);
      window.removeEventListener("keyup", hoch, true);
      window.removeEventListener("pointerdown", zeiger, true);
      window.removeEventListener("blur", weg);
    };
  }, []);
  return (
    <nav class="menueleiste" role="menubar" aria-label={tr("Hauptmenü")} ref={leiste}>
      {MENUES.map((m, i) => (
        <div key={m.id} class="m-haupt">
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={offen === i}
            class={offen === i ? "an" : ""}
            data-testid={`menue-${m.id}`}
            onClick={() => oeffnen(offen === i ? null : i)}
            onMouseEnter={() => offen !== null && offen !== i && oeffnen(i)}
          >
            {m.name}
          </button>
          {offen === i && <Liste menue={m} />}
        </div>
      ))}
    </nav>
  );
}

// „Über Formwerk“: Version, Kern, Plattform. Esc oder Klick daneben schließt.
export function UeberFenster() {
  useLayoutEffect(() => {
    if (!ueberOffen.value) return;
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      ueberOffen.value = false;
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [ueberOffen.value]);
  if (!ueberOffen.value) return null;
  return (
    <div class="rahmen-hinter" onMouseDown={(e) => e.target === e.currentTarget && (ueberOffen.value = false)}>
      <div class="rahmen-dialog ueber" role="dialog" aria-modal="true" aria-label={tr("Über Formwerk")} data-testid="ueber-fenster">
        <div class="u-marke">
          <Wortmarke gross klasse="u-wortmarke" />
        </div>
        <div class="u-version">{tr("Version")} {VERSION}</div>
        <p>{tr("CAD für den 3D-Druck – Direktmodellieren mit B-Rep (OpenCascade). Kein Drucker nötig: Maße gelten wie eingegeben, der Boden liegt bei Z = 0.")}</p>
        <dl>
          <dt>{tr("Kern")}</dt>
          <dd data-testid="ueber-kern">
            {kernBereit.value ? "bereit" : "startet …"}
            {typeof window !== "undefined" && window.formwerkKernKennung ? tr` · Bau ${window.formwerkKernKennung}` : ""}
          </dd>
          {kernHinweis.value && (
            <>
              <dt>{tr("Achtung")}</dt>
              <dd data-testid="ueber-kern-hinweis">
                {kernHinweis.value}
              </dd>
            </>
          )}
          {typeof window !== "undefined" && (window as { formwerkOhneSandbox?: boolean }).formwerkOhneSandbox && (
            <>
              <dt>{tr("Sandbox aus")}</dt>
              <dd data-testid="ueber-sandbox">
                {tr("Formwerk läuft ohne Chromium-Sandbox (--no-sandbox): Oberfläche und Plugins sind nicht durch das Betriebssystem abgeschottet. Das AppImage startet so, wo das System keine Nutzer-Namensräume erlaubt – mit erlaubten Nutzer-Namensräumen (unter Ubuntu ein AppArmor-Profil) läuft es wieder abgeschottet.")}
              </dd>
            </>
          )}
          <dt>{tr("Plattform")}</dt>
          <dd>{plattform.istDesktop ? tr("Desktop-App") : tr("Browser")}</dd>
          <dt>{tr("Drittanbieter")}</dt>
          <dd data-testid="ueber-lizenzen">
            {tr("OpenCascade (LGPL-2.1) · Skizzenlöser aus SolidCraft 0.23.1 (MIT oder Apache-2.0, Lizenztexte im Ordner „lizenzen“) · three.js, Preact (MIT)")}
          </dd>
        </dl>
        <p class="u-links" data-testid="ueber-links">
          {tr("Formwerk ist kostenlos.")}{" "}
          {projektLinks().map((l, i) => (
            <Fragment key={l.url}>
              {i > 0 && " · "}
              <a href={l.url} target="_blank" rel="noopener noreferrer" data-testid={`ueber-link-${i}`}>
                {l.name}
              </a>
            </Fragment>
          ))}
        </p>
        <div class="d-knoepfe">
          <button type="button" class="primaer" onClick={() => (ueberOffen.value = false)} autoFocus>
            {tr("Schließen")}
          </button>
        </div>
      </div>
    </div>
  );
}
