// Kontextmenü (1.0): Rechtsklick auf ein Objekt im Szenenbaum/Outliner oder in der Ansicht und auf
// ein Rezept im Rezept-Regal. Einträge je Objekt: Parameter ändern, Ins Regal legen (Rezept-Teile), Sperren/Entsperren,
// Ein-/Ausblenden, Duplizieren, Löschen; je Rezept: Werte ändern, Weiteres Teil, Ins Regal legen. Gleiche Bausteine wie das
// Menü (.m-liste, .m-zeile). Tasten: ↑/↓ wählen, Enter/Leertaste führt aus, Esc und Klick daneben schließen
// (modal wie das Menü: tastatur.ts rahmenModal).

import { useLayoutEffect, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import { auswahlLage, kontextmenueWerkzeuge } from "../../befehle/kontext.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { alleBefehle } from "../../befehle/register.ts";
import { aktiv } from "../../befehle/rahmen.ts";
import { erzeugerZeile, parameterAendern } from "../../erzeuger/bearbeiten.ts";
import { regalDa, rezeptInsRegal, rezeptTeilInsRegal, rezeptTeilNeu, rezeptWerteAendern } from "../../rezepte/aktionen.ts";
import { instanzen, istRezeptTeil, rezepteVon } from "../../rezepte/zugriff.ts";
import { istGesperrt, SPERRBAR } from "../../szene/sperre.ts";
import { mitObjekt, type SzObjekt } from "../../szene/szene.ts";
import { sperreUmschalten } from "../../werkzeuge/sperre.ts";
import { aktionAusfuehren, kontextMenue, type KontextEintrag, type KontextTeil, nutzerStarten } from "../tastatur.ts";
import { kernBereit, uebernehmen, zustand } from "../zustand.ts";
import { kontextHakenSetzen } from "../ansicht/bindung2.ts";
import { tippTaste } from "./Tooltip.tsx";
import { tr } from "../../sprache/sprache.ts";

const markiert = signal(-1);
const nutzbar = (t: KontextTeil): t is KontextEintrag => t !== "—";
const fern = () => aktiv.peek()?.quelle === "fern";
const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");

export function kontextMenueOeffnen(x: number, y: number, titel: string, eintraege: readonly KontextTeil[]): void {
  if (!eintraege.some(nutzbar)) return;
  markiert.value = -1;
  kontextMenue.value = { x, y, titel, eintraege };
}
export const kontextMenueSchliessen = () => void (kontextMenue.value = null);

// Werkzeuge, die zur Auswahl passen und etwas formen (Bohrung, Schale, Teile verbinden …). In „Geführt“ stehen sie ganz oben
// und heißen wie überall dort mit ihrem Alltagsnamen; in den anderen Anordnungen folgen sie den gewohnten Einträgen. Bei genau
// zwei gewählten Körpern gibt es das Abziehen in beide Richtungen; der zweite Eintrag ist das „Tauschen“ der Frage.
function modellierEintraege(z: ReturnType<typeof zustand.peek>, f: boolean, fremd: boolean, gefuehrt: boolean): KontextEintrag[] {
  const l = auswahlLage(z);
  const aus: KontextEintrag[] = [];
  const gesperrt = f || fremd || !kernBereit.peek();
  const titelSperre = f ? FERN_SPERRE : fremd ? tr("Erst das Teil auswählen") : "";
  const name = (b: { id: string; name: string; alltag?: string; kategorie: string }) => (gefuehrt || b.kategorie === "kombinieren" ? (b.alltag ?? b.name) : b.name);
  const paar = l.lage === "mehrere" && l.koerper.length === 2 ? l.koerper.map((k) => z.szene.objekte.get(k)) : [];
  for (const b of kontextmenueWerkzeuge(l, alleBefehle(), anordnungAktiv.peek())) {
    if (b.id === "koerper.abziehen" && paar.length === 2 && paar[0] && paar[1]) {
      const [a, c] = paar;
      aus.push({ name: tr`„${c.name}“ von „${a.name}“ abziehen`, testid: "abziehen", gesperrt, titel: titelSperre, tun: () => void nutzerStarten("koerper.abziehen") });
      aus.push({
        name: tr`„${a.name}“ von „${c.name}“ abziehen`,
        testid: "abziehen-getauscht",
        gesperrt,
        titel: titelSperre,
        tun: () => {
          const jetzt = zustand.peek();
          const rest = jetzt.auswahl.objekte.filter((x) => x !== a.id && x !== c.id);
          uebernehmen(tr("Auswahl"), { ...jetzt, auswahl: { objekte: [c.id, a.id, ...rest], teile: [] } }, true);
          void nutzerStarten("koerper.abziehen");
        },
      });
    } else aus.push({ name: name(b), testid: `werkzeug-${b.id}`, gesperrt, titel: titelSperre || (gefuehrt ? "" : (b.alltag ?? "")), tun: () => void nutzerStarten(b.id) });
  }
  return aus;
}

// Die Einträge für ein Objekt. Rechtsklick wählt es vorher (wie in Blender/Fusion), wenn es nicht schon dabei ist; gehört
// es zu einer Mehrfachauswahl, wirken Sperren, Ein-/Ausblenden, Duplizieren und Löschen auf die ganze Auswahl (der Titel
// sagt „n Objekte“).
export function objektEintraege(id: string): KontextTeil[] {
  const z = zustand.peek();
  const o = z.szene.objekte.get(id);
  if (!o) return [];
  const f = fern();
  const ids = z.auswahl.objekte.includes(id) ? z.auswahl.objekte.filter((x) => z.szene.objekte.has(x)) : [id];
  // Löschen/Duplizieren arbeiten auf der Auswahl: läuft ein Werkzeug, wählt der Rechtsklick nicht um – dann ginge es auf das
  // Falsche; also gesperrt, bis das Werkzeug zu ist (Sperren, Ausblenden, Parameter, Regal nehmen das Objekt direkt)
  const auswahlFremd = !!aktiv.peek() && !z.auswahl.objekte.includes(id);
  const WERKZEUG = tr("Erst den laufenden Befehl beenden (Enter oder Esc) – Löschen und Duplizieren wirken auf die Auswahl");
  const alle = ids.map((x) => z.szene.objekte.get(x)!);
  const alleGesperrt = alle.filter((x) => SPERRBAR.has(x.art)).every(istGesperrt);
  const einGesperrter = alle.find(istGesperrt);
  const ez = o.art === "koerper" ? erzeugerZeile(z.szene, o) : null;
  const aus: KontextTeil[] = [];
  if (ez) aus.push({ name: tr("Parameter ändern"), testid: "parameter", taste: tippTaste("erzeuger.bearbeiten"), gesperrt: !ez.bearbeitbar || f, titel: f ? FERN_SPERRE : (ez.grund ?? ""), tun: () => void parameterAendern(id) });
  if (istRezeptTeil(o) && regalDa()) aus.push({ name: tr("Ins Regal legen"), testid: "regal", gesperrt: f, titel: f ? FERN_SPERRE : tr("Das Rezept dieses Teils ins Rezept-Regal legen (für alle Projekte)"), tun: () => void rezeptTeilInsRegal(id) });
  if (aus.length) aus.push("—");
  if (alle.some((x) => SPERRBAR.has(x.art)))
    aus.push({ name: alleGesperrt ? tr("Entsperren") : tr("Sperren"), testid: "sperren", gesperrt: f, titel: f ? FERN_SPERRE : alleGesperrt ? tr("Wieder löschen und bewegen erlauben") : tr("Gegen Löschen und Bewegen sperren – auch gegen Fern/MCP"), tun: () => void sperreUmschalten(ids, !alleGesperrt) });
  aus.push({ name: o.sichtbar ? tr("Ausblenden") : tr("Einblenden"), testid: "sichtbar", taste: o.sichtbar ? tippTaste("ansicht.ausblenden") : "", gesperrt: f, titel: f ? FERN_SPERRE : "", tun: () => sichtbarSetzen(ids, !o.sichtbar) });
  aus.push("—");
  aus.push({ name: tr("Duplizieren"), testid: "duplizieren", taste: tippTaste("bearbeiten.duplizieren"), gesperrt: f || auswahlFremd || !kernBereit.peek(), titel: f ? FERN_SPERRE : auswahlFremd ? WERKZEUG : "", tun: () => void nutzerStarten("bearbeiten.duplizieren") });
  aus.push({ name: tr("Löschen"), testid: "loeschen", taste: tippTaste("bearbeiten.loeschen"), warn: true, gesperrt: f || auswahlFremd || !!einGesperrter || !kernBereit.peek(), titel: einGesperrter ? tr`„${einGesperrter.name}“ ist gesperrt – erst entsperren` : f ? FERN_SPERRE : auswahlFremd ? WERKZEUG : "", tun: () => aktionAusfuehren("bearbeiten.loeschen") });
  // Die Werkzeuge zur Auswahl stehen durch einen Trenner abgesetzt: in „Geführt“ oben, sonst unter den gewohnten Einträgen
  const gefuehrt = anordnungAktiv.peek() === "gefuehrt";
  const modellieren = modellierEintraege(z, f, !z.auswahl.objekte.includes(id), gefuehrt);
  if (!modellieren.length) return aus;
  return gefuehrt ? [...modellieren, "—", ...aus] : [...aus, "—", ...modellieren];
}

function sichtbarSetzen(ids: readonly string[], an: boolean) {
  if (fern()) return;
  const z = zustand.peek();
  let szene = z.szene;
  const geaendert = ids.map((x) => szene.objekte.get(x)).filter((x): x is SzObjekt => !!x && x.sichtbar !== an);
  for (const x of geaendert) szene = mitObjekt(szene, { ...x, sichtbar: an } as SzObjekt);
  if (!geaendert.length) return;
  const wer = geaendert.length === 1 ? geaendert[0]!.name : tr`${geaendert.length} Objekte`;
  uebernehmen(`${wer} ${an ? "einblenden" : "ausblenden"}`, { ...z, szene });
}

// Rechtsklick auf ein Objekt: wählen (wenn nicht schon gewählt), dann das Menü
export function objektKontext(id: string, x: number, y: number): void {
  if (fern()) return;
  const z = zustand.peek();
  const o = z.szene.objekte.get(id);
  if (!o) return;
  if (!z.auswahl.objekte.includes(id) && !aktiv.peek()) uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte: [id], teile: [] } }, true);
  const n = zustand.peek().auswahl.objekte.includes(id) ? zustand.peek().auswahl.objekte.length : 1;
  kontextMenueOeffnen(x, y, n > 1 ? tr`${n} Objekte` : o.name, objektEintraege(id));
}

// Die Einträge für ein Rezept des Projekts (Rezept-Regal)
export function rezeptEintraege(rezeptId: string): KontextTeil[] {
  const z = zustand.peek();
  const r = rezepteVon(z.szene).find((x) => x.id === rezeptId);
  if (!r) return [];
  const teile = instanzen(z.szene, r).flatMap((i) => i.objekte);
  const b = !!aktiv.peek();
  const aus: KontextTeil[] = [
    { name: tr("Werte ändern"), testid: "werte", taste: tippTaste("erzeuger.bearbeiten"), gesperrt: !teile.length || b, tun: () => rezeptWerteAendern(teile[0]!.id) },
    { name: tr("Weiteres Teil"), testid: "neu", gesperrt: b, tun: () => void rezeptTeilNeu(r.id) },
  ];
  if (regalDa()) aus.push({ name: tr("Ins Regal legen"), testid: "regal", gesperrt: b, titel: tr("Für alle Projekte ins Rezept-Regal legen"), tun: () => void rezeptInsRegal(r.id) });
  return aus;
}

// Rechtsklick in der Ansicht (bindung2 wählt das Objekt vorher): nur ohne laufenden Befehl – dort gehört er dem Befehl
export function kontextmenueEinrichten(): void {
  kontextHakenSetzen((t, x, y) => {
    if (t.objekt && !aktiv.peek()) objektKontext(t.objekt, x, y);
  });
}

export function rezeptKontextOeffnen(rezeptId: string, x: number, y: number): void {
  const r = rezepteVon(zustand.peek().szene).find((x0) => x0.id === rezeptId);
  if (r) kontextMenueOeffnen(x, y, tr`Rezept ‚${r.name}‘`, rezeptEintraege(rezeptId));
}

export function KontextMenue() {
  const m = kontextMenue.value;
  const liste = useRef<HTMLDivElement>(null);
  // Am Zeiger, aber ganz im Fenster; Fokus ins Menü (Bildschirmleser, Tasten)
  useLayoutEffect(() => {
    const el = liste.current;
    if (!m || !el) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(m.x, window.innerWidth - r.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(m.y, window.innerHeight - r.height - 4))}px`;
    el.focus();
  }, [m]);
  useLayoutEffect(() => {
    if (!m) return;
    const taste = (e: KeyboardEvent) => {
      const k = kontextMenue.peek();
      if (!k) return;
      const n = k.eintraege.length;
      const weiter = (s: 1 | -1) => {
        for (let i = 1; i <= n; i++) {
          const j = (((markiert.peek() + s * i) % n) + n) % n;
          if (nutzbar(k.eintraege[j]!)) return void (markiert.value = j);
        }
      };
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") kontextMenueSchliessen();
      else if (e.key === "ArrowDown") weiter(1);
      else if (e.key === "ArrowUp") weiter(-1);
      else if (e.key === "Home") (markiert.value = -1), weiter(1);
      else if (e.key === "End") (markiert.value = n), weiter(-1);
      else if (e.key === "Enter" || e.key === " ") {
        const t = k.eintraege[markiert.peek()];
        if (t && nutzbar(t) && !t.gesperrt) ausfuehren(t);
      } else if (e.key === "Tab") kontextMenueSchliessen();
    };
    const daneben = (e: PointerEvent) => {
      if (!liste.current?.contains(e.target as Node)) kontextMenueSchliessen();
    };
    window.addEventListener("keydown", taste, true);
    window.addEventListener("pointerdown", daneben, true);
    window.addEventListener("blur", kontextMenueSchliessen);
    return () => {
      window.removeEventListener("keydown", taste, true);
      window.removeEventListener("pointerdown", daneben, true);
      window.removeEventListener("blur", kontextMenueSchliessen);
    };
  }, [!!m]);
  if (!m) return null;
  const an = markiert.value;
  return (
    <div ref={liste} class="m-liste kontextmenue" role="menu" aria-label={tr`Kontextmenü: ${m.titel}`} tabIndex={-1} data-testid="kontextmenue" style={{ left: `${m.x}px`, top: `${m.y}px` }} onContextMenu={(e) => e.preventDefault()}>
      <div class="m-titel" aria-hidden="true">{m.titel}</div>
      {m.eintraege.map((t, i) =>
        nutzbar(t) ? (
          <button
            key={t.testid}
            type="button"
            role="menuitem"
            class={`m-zeile${i === an ? " an" : ""}${t.gesperrt ? " gesperrt" : ""}${t.warn ? " warn" : ""}`}
            aria-disabled={t.gesperrt || undefined}
            data-testid={`kontext-${t.testid}`}
            title={t.titel || undefined}
            tabIndex={-1}
            onMouseEnter={() => (markiert.value = i)}
            onClick={(e) => {
              e.stopPropagation();
              if (!t.gesperrt) ausfuehren(t);
            }}
          >
            <span class="m-haken" />
            <span class="m-name">{t.name}</span>
            <span class="m-taste">{t.taste ?? ""}</span>
          </button>
        ) : (
          <div key={`t${i}`} class="m-trenner" role="separator" />
        ),
      )}
    </div>
  );
}

function ausfuehren(t: KontextEintrag) {
  kontextMenueSchliessen();
  t.tun();
}
