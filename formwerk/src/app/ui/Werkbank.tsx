// Werkbank: das Modell läuft randlos, alle Bedienelemente schweben als Inseln darüber. Hier stehen
// nur die Elemente, die es in dieser Form nur in der Werkbank gibt (Kopf-Insel, Suche, Werkzeugleiste mit Gruppe,
// Objektkarte, Kontext-Insel, Status-Chip, Maushilfe); Modus, Ansichten und Befehlskarte sind die gemeinsamen Elemente
// (App2.tsx), Menü, Fensterknöpfe, Szenenbaum und das Regler-Panel dieselben Bausteine wie in den anderen Anordnungen.

import { aktiveSkizzeZeile } from "../../skizze/modus.ts";
import { SkizzenStatus } from "./Skizze.tsx";
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { aktiv } from "../../befehle/rahmen.ts";
import { alleBefehle } from "../../befehle/register.ts";
import { auswahlKnoepfe } from "../../erzeuger/bearbeiten.ts";
import { type Vec3 } from "../../kern2/protokoll.ts";
import { plattform } from "../../plattform.ts";
import { VERSION } from "../../version.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { PRESET_NAMEN } from "../ansicht/navigation.ts";
import { rasterText } from "../ansicht/raster.ts";
import { rasterSchritt } from "../hilfen.ts";
import { projektName, ungespeichert } from "../projekt.ts";
import { nutzerStarten } from "../tastatur.ts";
import { kannVor, kannZurueck, kernBereit, rueckgaengig, schrittName, sucheOffen, wiederholen, zustand } from "../zustand.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { FernStatus } from "./FernStatus.tsx";
import { pinsAn, useHinweise } from "./Gefuehrt.tsx";
import { Fensterknoepfe, sucheTipp, useFlaechenArt } from "./Kopf.tsx";
import { HilfeKnopf } from "./Hilfe.tsx";
import { anordnungAktiv } from "./anordnung.ts";
import { REITER, type ReiterId, reiterInhalt } from "./leisten.ts";
import { kuerzel, Menueleiste } from "./Menue.tsx";
import { menueUmschalten, useMenueAuf } from "./menueinsel.tsx";
import { hatPanel, ReglerPanel } from "./ReglerPanel.tsx";
import { objektSymbol } from "./symbole.ts";
import { artName, panelAnforderung, Szenenbaum, useAuswahlObjekt, useGesamtGroesse, zahl } from "./Seiten.tsx";
import { Wortmarke } from "./Wortmarke.tsx";
import { usePassend, WerkzeugZeile } from "./werkzeugzeile.tsx";
import { tr } from "../../sprache/sprache.ts";

const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");

// ── Kopf-Insel: Logo · Projekt ● · ↶ ↷ · ☰ (die Menüleiste klappt in der Insel aus) ─────────────────────────────
export function KopfInsel() {
  const fern = aktiv.value?.quelle === "fern";
  const auf = useMenueAuf(".kopf-insel"); // Klick daneben klappt die Leiste wieder ein
  return (
    <header
      class={`wb-insel kopf-insel${auf ? " menue-auf" : ""}`}
      data-testid="kopf-insel"
      onDblClick={(e) => (e.target as HTMLElement).closest?.("button, nav, .m-liste") === null && plattform.fenster("max")}
    >
      <span class="kopf-marke" title={`Formwerk ${VERSION}`}>
        <Wortmarke />
      </span>
      <span class="wb-trenner" />
      <span class="titel-mitte" data-testid="projektname">
        {projektName.value}
        {ungespeichert.value && <span class="ungespeichert" title={tr`Nicht gespeichert (${kuerzel("datei.speichern") || "Strg+S"})`}> ●</span>}
      </span>
      <span class="wb-trenner" />
      <span class="wb-undo">
        <button data-testid="rueckgaengig" data-befehl="bearbeiten.rueckgaengig" disabled={!kannZurueck.value || fern} onClick={rueckgaengig} aria-label={tr("Rückgängig")} title={fern ? FERN_SPERRE : schrittName.value.zurueck ? tr`Rückgängig: ${schrittName.value.zurueck}` : ""}>
          ↶
        </button>
        <button data-testid="wiederholen" data-befehl="bearbeiten.wiederholen" disabled={!kannVor.value || fern} onClick={wiederholen} aria-label={tr("Wiederholen")} title={fern ? FERN_SPERRE : schrittName.value.vor ? tr`Wiederholen: ${schrittName.value.vor}` : ""}>
          ↷
        </button>
        <button class={`wb-menue${auf ? " an" : ""}`} data-testid="kopf-menue" aria-expanded={auf} aria-label={tr("Menü")} title={tr("Menü (Datei, Bearbeiten, Ansicht, Hilfe)")} onClick={() => menueUmschalten(auf)}>
          ☰
        </button>
        <HilfeKnopf />
      </span>
      <span class="wb-menueleiste">
        <Menueleiste />
      </span>
    </header>
  );
}

export function SucheInsel() {
  return (
    <button class="wb-insel wb-suche" data-testid="wb-suche" data-befehl-suche onClick={() => (sucheOffen.value = true)} {...sucheTipp()}>
      <span class="kopf-lupe">⌕</span>
      <span class="wb-suche-text">{tr("Befehl suchen")}</span>
      <kbd>{tr("Leertaste")}</kbd>
    </button>
  );
}

export function FensterInsel() {
  if (!plattform.istDesktop) return null;
  return (
    <div class="wb-insel wb-fenster" data-testid="fenster-insel">
      <Fensterknoepfe />
    </div>
  );
}

// ── Werkzeugleiste: Reiter-Symbole 42 px, ein Klick klappt die Gruppe (210 px) auf oder zu ─────────────────────────
const gruppeOffen = signal<ReiterId | null>(null);

export function Werkzeugleiste() {
  const alle = alleBefehle();
  const passend = usePassend();
  const offen = gruppeOffen.value;
  useEffect(() => {
    // Esc ohne laufenden Befehl schließt die Gruppe
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && gruppeOffen.peek() && !aktiv.peek()) gruppeOffen.value = null;
    };
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      gruppeOffen.value = null;
    };
  }, []);
  const r = REITER.find((x) => x.id === offen);
  const gruppen = r ? reiterInhalt(r, alle, anordnungAktiv.value).filter((g) => !g.auswahl) : [];
  return (
    <div class="wb-leiste" data-testid="werkzeugleiste">
      <div class="wb-insel wb-symbole" role="tablist" aria-label={tr("Werkzeuge")}>
        {REITER.map((x) => {
          const treffer = passend ? reiterInhalt(x, alle, anordnungAktiv.value).some((g) => g.befehle.some((b) => passend.has(b.id))) : false;
          return [
            x.id === "erzeuger" && <span key="trenner" class="wb-symbole-trenner" />,
            <button
              key={x.id}
              role="tab"
              class={`wb-reiter${offen === x.id ? " an" : ""}`}
              aria-selected={offen === x.id}
              data-testid={`wb-reiter-${x.id}`}
              title={x.name}
              aria-label={x.name}
              onClick={() => (gruppeOffen.value = offen === x.id ? null : x.id)}
            >
              {x.symbol}
              {treffer && offen !== x.id && <span class="w-reiter-punkt" title={tr("Passt zur Auswahl")} />}
            </button>,
          ];
        })}
      </div>
      {r && (
        <div class="wb-insel wb-gruppe" role="tabpanel" data-testid={`wb-gruppe-${r.id}`}>
          <span class="wb-gruppe-titel">{r.name.toUpperCase()}</span>
          {gruppen.map((g) => (
            <div key={g.name} class="wb-gruppe-abschnitt" data-testid={`wb-abschnitt-${g.name}`}>
              {g.befehle.map((b) => (
                <WerkzeugZeile key={b.id} b={b} passend={passend} testid={`wb-${b.id}`} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Objektkarte (rechts oben) bzw. das Regler-Panel des laufenden Befehls ─────────────────────────────────────────
const ACHSEN: [string, string][] = [["X", "x"], ["Y", "y"], ["Z", "z"]];

function ObjektInfo() {
  const { z, id, o, info, groesse } = useAuswahlObjekt();
  const gesamt = useGesamtGroesse();
  const hinweise = useHinweise().filter((h) => z.auswahl.objekte.includes(h.objekt));
  const teile = z.auswahl.teile;
  const nObjekte = z.auswahl.objekte.length;
  if (!id && teile.length === 0 && nObjekte === 0) return null;
  let symbol = "▣";
  let name = "";
  let art = "";
  let masse: Vec3 | null = null;
  if (teile.length > 0) {
    const kanten = teile[0].art === "kante";
    symbol = kanten ? "⌇" : "▱";
    name = `${teile.length} ${kanten ? (teile.length === 1 ? tr("Kante") : tr("Kanten")) : teile.length === 1 ? tr("Fläche") : tr("Flächen")}`;
    art = tr("gewählt");
  } else if (id) {
    symbol = o?.art === "koerper" ? "▣" : o ? objektSymbol(o).zeichen : "▱";
    name = o?.name ?? tr("Region");
    art = o ? artName(o.art) : tr("Region");
    masse = groesse;
  } else {
    symbol = "▣";
    name = tr`${nObjekte} Objekte`;
    art = tr("gewählt");
    masse = gesamt;
  }
  return (
    <div class="wb-karte wb-objekt" data-testid="objektkarte">
      <div class="wb-karte-kopf">
        <span class="wb-karte-symbol">{symbol}</span>
        <span class="wb-karte-name" data-testid="objektkarte-name">{name}</span>
        <span class="wb-karte-art">{art}</span>
      </div>
      {masse && (
        <div class="wb-achsen" data-testid="objektkarte-masse">
          {ACHSEN.map(([a, k], i) => (
            <span key={k} class="wb-achse" data-achse={k}>
              <span class="wb-achse-name">{a}</span>
              {zahl(masse![i])}
            </span>
          ))}
        </div>
      )}
      {id && info && (info.volumen > 0 || info.flaeche > 0) && (
        <div class="wb-karte-zeile" data-testid="objektkarte-volumen">
          {info.volumen > 0 && <span>{tr("Volumen")} {zahl(info.volumen / 1000, 1)} cm³</span>}
          {info.flaeche > 0 && <span>{tr("Oberfläche")} {zahl(info.flaeche / 100, 0)} cm²</span>}
        </div>
      )}
      {hinweise.length > 0 && (
        <div class="wb-hinweise" data-testid="objektkarte-hinweise">
          <span class="gf-punkt warn" />
          <span class="wb-hinweise-text">{hinweise.length} {hinweise.length === 1 ? tr("Hinweis") : tr("Hinweise")}</span>
          <button class="wb-ansehen" data-testid="hinweise-ansehen" aria-pressed={pinsAn.value} onClick={() => (pinsAn.value = !pinsAn.value)}>
            {tr("Ansehen ›")}
          </button>
        </div>
      )}
    </div>
  );
}

export function Objektkarte() {
  const pf = panelAnforderung();
  const panel = hatPanel(pf) ? pf : null;
  if (panel)
    return (
      <div class="wb-karte wb-panel" data-testid="wb-panel">
        <ReglerPanel f={panel} />
      </div>
    );
  return <ObjektInfo />;
}

// ── Kontext-Insel (ohne laufenden Befehl): was zur Auswahl passt, höchstens 7 ─────────────────────────────────────
export function KontextInsel() {
  const z = zustand.value;
  const art = useFlaechenArt(z);
  if (aktiv.value) return null;
  const v = auswahlKnoepfe(z, art, undefined, anordnungAktiv.value).slice(0, 7);
  if (v.length === 0) return null;
  const gewaehlt = z.auswahl.objekte.length + z.auswahl.teile.length > 0;
  return (
    <div class="wb-insel wb-kontext" data-testid="kontextleiste">
      <span class="wb-kontext-titel">{gewaehlt ? tr("Passt zur Auswahl:") : tr("Zeichnen:")}</span>
      {v.map((b) => (
        <button key={b.id} class="vorschlag" data-testid={`vorschlag-${b.id}`} data-befehl={b.id} disabled={b.gesperrt !== undefined} onClick={() => void nutzerStarten(b.id)} title={b.gesperrt ?? b.beschreibung}>
          <span class="b-symbol">{b.symbol}</span> {b.name} {tasteFuer(b.id) && <kbd>{tasteFuer(b.id)}</kbd>}
        </button>
      ))}
    </div>
  );
}

// ── Status-Chip (unten links) mit Szene-Klappe, Maushilfe (unten rechts) ──────────────────────────────────────────
const szeneAuf = signal(false);

export function StatusChip() {
  const n = zustand.value.szene.objekte.size;
  useEffect(() => () => void (szeneAuf.value = false), []);
  return (
    <div class="wb-status" data-testid="status-chip">
      {szeneAuf.value && (
        <div class="wb-szene" data-testid="szene-klappe">
          <Szenenbaum />
        </div>
      )}
      <div class="wb-insel wb-chip">
        <span class="s-kern" data-testid="kern-status">
          <span class={`s-punkt${kernBereit.value ? " ok" : ""}`} />
          {kernBereit.value ? tr("Kern bereit") : tr("Kern startet")}
        </span>
        <span class="wb-punkt">·</span>
        <span data-testid="raster-status">{tr("Raster")} {rasterText(rasterSchritt.value)}</span>
        <span class="wb-punkt">·</span>
        <span data-testid="fang-status">{einstellungen.value.fangen ? tr("Fang an") : tr("Fang aus")}</span>
        {aktiveSkizzeZeile.value && <span class="wb-punkt">·</span>}
        <SkizzenStatus />
        <FernStatus />
        <span class="wb-trenner" />
        <button class={`wb-szene-knopf${szeneAuf.value ? " an" : ""}`} data-testid="szene-knopf" aria-expanded={szeneAuf.value} title={tr("Szene ein- oder ausklappen")} onClick={() => (szeneAuf.value = !szeneAuf.value)}>
          {tr("Szene ·")} {n} {szeneAuf.value ? "▾" : "▴"}
        </button>
      </div>
    </div>
  );
}

export function Maushilfe() {
  return (
    <span class="wb-maushilfe" data-testid="maushilfe">
      {PRESET_NAMEN[einstellungen.value.maus].text}
    </span>
  );
}
