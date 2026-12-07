// Befehlssuche (Leertaste): Tippen filtert, ↑/↓ wählt, Enter startet, Escape schließt. Ohne Eingabe stehen
// oben die Vorschläge zur Auswahl („Auswahl schlägt Werkzeug vor“) und die zuletzt benutzten Befehle.

import { signal } from "@preact/signals";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { zuletzt } from "../../befehle/rahmen.ts";
import { alleBefehle, type Befehl, type Braucht, GRUPPEN, suchen, vorschlaege } from "../../befehle/register.ts";
import { tasteText, tastenFuer } from "../../befehle/tasten.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { inGefuehrt } from "../../befehle/fassung.ts";
import { belegung } from "../../zustand/einstellungen.ts";
import { aktionAusfuehren } from "../tastatur.ts";
import { sucheOffen, zustand } from "../zustand.ts";
import { regalDa, regalListe, rezeptTeilNeu } from "../../rezepte/aktionen.ts";
import { rezepteVon } from "../../rezepte/zugriff.ts";
import { panelListe, panelOffen, panelsZuruecksetzen, panelUmschalten } from "./Panels.tsx";
import { tr } from "../../sprache/sprache.ts";

// Die Werkstatt behält ihr Beispiel („fillet“ – wer von Fusion oder Plasticity kommt, sucht so), „Geführt“ nennt nur
// deutsche Wörter (befehle/fassung.ts). Der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = { platzhalter: tr("Befehl suchen … (z. B. hochziehen, fillet, rechteck)") } as const;

const gruppenName = (g: string) => GRUPPEN.find((x) => x.id === g)?.name ?? (g === "datei" ? tr("Datei") : g === "ansicht" ? tr("Ansicht") : "");
// Taste aus der wirksamen Belegung (eigene Kürzel aus den Einstellungen gelten); Anzeige wie bisher („u“, „⇧+E“)
export const tasteFuer = (id: string) => tasteText(tastenFuer(belegung.value, id)[0]?.replace("Umschalt", "⇧") ?? "");

export function auswahlArten(): Braucht[] {
  const w = zustand.value.auswahl;
  const s = zustand.value.szene;
  const arten = new Set<Braucht>();
  for (const id of w.objekte) {
    if (id.startsWith("region:")) arten.add("region");
    else {
      const o = s.objekte.get(id);
      if (o?.art === "koerper") arten.add("koerper");
      if (o?.art === "kurve") arten.add("kurve");
    }
  }
  for (const t of w.teile) arten.add(t.art === "kante" ? "kante" : "flaeche");
  return [...arten];
}

// Vorbelegung der Suche (Geführt: das große Suchfeld im Kopf reicht das Getippte hierher) und „nur Bausteine“
// (die Fertigen Teile: „+ N weitere“). Beides gilt nur für das nächste Öffnen.
export const sucheVorgabe = signal("");
export const sucheNurBausteine = signal(false);

// Hat sich der Zeiger seit dem letzten Maus-Ereignis in der Liste bewegt? Das erste nach dem Öffnen (alt = null) merkt
// sich nur die Stelle – es kann vom ruhenden Zeiger stammen, über dem die Suche aufging.
export const zeigerBewegt = (alt: { x: number; y: number } | null, neu: { x: number; y: number }) => !!alt && (alt.x !== neu.x || alt.y !== neu.y);

interface RezeptTreffer {
  id: string;
  aus: string;
  name: string;
  gruppe: string;
  tun?: () => void; // statt „weiteres Teil aus dem Rezept“ (Panels)
  symbol?: string;
}

// Panels (1.0) in der Suche: „panel“, „verlauf“, „szene“ … blendet das Panel ein oder aus; „zurücksetzen“ das Layout
function panelTreffer(klein: string): RezeptTreffer[] {
  if (klein.length < 3) return [];
  // „panel“ allein zeigt alle, „panel verlauf“ bzw. „verlauf“ nur den Verlauf – verglichen wird mit Wortanfängen
  const allgemein = "panels".startsWith(klein) || /^panels?\b/.test(klein);
  const rest = "panels".startsWith(klein) ? "" : klein.replace(/^panels?\s*/, "");
  const wortAnfang = (name: string, q: string) => name.toLowerCase().split(/[\s·]+/).some((w) => w.startsWith(q));
  const aus: RezeptTreffer[] = panelListe()
    .filter((d) => (allgemein && !rest) || (rest.length >= 3 && wortAnfang(d.name, rest)))
    .map((d) => {
      const offen = panelOffen(d.id);
      return { id: `panel:${d.id}`, aus: d.id, name: tr`Panel ‚${d.name}‘ ${offen ? "ausblenden" : "einblenden"}`, gruppe: tr("Panels"), symbol: "▤", tun: () => panelUmschalten(d.id) };
    });
  if (panelListe().length && ((allgemein && (!rest || tr("zurücksetzen").startsWith(rest))) || (klein.length >= 4 && tr("layout zurücksetzen").startsWith(klein))))
    aus.push({ id: "panel:zuruecksetzen", aus: "", name: tr("Panels zurücksetzen"), gruppe: tr("Panels"), symbol: "▤", tun: panelsZuruecksetzen });
  return aus;
}

export function Befehlssuche() {
  const offen = sucheOffen.value;
  const [text, setText] = useState("");
  const [wahl, setWahl] = useState(0);
  const eingabe = useRef<HTMLInputElement>(null);
  // Die Maus wählt eine Zeile nur, wenn sie sich wirklich bewegt: öffnet die Suche unter dem ruhenden Zeiger oder rückt
  // die Liste beim Tippen unter ihm weiter, meldet der Browser Maus-Ereignisse an derselben Stelle. Sonst nähme Enter
  // die Zeile unter dem Zeiger statt des besten Treffers (Leertaste über der Ansicht, „ebene versetzt“ → „Maß getrieben“).
  const zeiger = useRef<{ x: number; y: number } | null>(null);
  const zeigen = (i: number) => (e: MouseEvent) => {
    const alt = zeiger.current;
    zeiger.current = { x: e.screenX, y: e.screenY };
    if (zeigerBewegt(alt, zeiger.current)) setWahl(i);
  };
  const anordnung = anordnungAktiv.value;
  const vorschlag = vorschlaege(auswahlArten(), undefined, anordnung);
  const [nur, setNur] = useState(false);
  const liste = useMemo(() => {
    const treffer = suchen(text, nur ? alleBefehle().filter((b) => b.typ === "baustein") : undefined, zuletzt.value, anordnung);
    if (nur) return treffer.slice(0, 30);
    if (text) return treffer.slice(0, 12);
    const vorne = [...vorschlag, ...treffer.filter((b) => zuletzt.value.includes(b.id))];
    return [...new Map([...vorne, ...treffer].map((b) => [b.id, b])).values()].slice(0, 12);
  }, [text, offen, nur, anordnung, vorschlag.map((b) => b.id).join()]);

  // „Meine Rezepte“: Rezepte des Projekts („weiteres Teil“) und des Regals – nur bei Eingabe, die passt
  const klein = text.trim().toLowerCase();
  const rezeptTreffer: RezeptTreffer[] = !klein
    ? []
    : [
        ...rezepteVon(zustand.value.szene).filter((r) => r.name.toLowerCase().includes(klein) || "rezept".startsWith(klein)).map((r) => ({ id: r.id, aus: r.id, name: tr`Rezept ‚${r.name}‘: weiteres Teil`, gruppe: tr("Meine Rezepte") })),
        ...(regalDa() ? (regalListe.value ?? []).filter((r) => !r.ungueltig && (r.name.toLowerCase().includes(klein) || "regal".startsWith(klein) || "rezept".startsWith(klein))).map((r) => ({ id: `regal:${r.id}`, aus: `regal:${r.id}`, name: tr`Aus dem Regal: ${r.name}`, gruppe: tr("Rezept-Regal") })) : []),
      ]
        .slice(0, 6)
        .concat(panelTreffer(klein));
  const gesamt = liste.length + rezeptTreffer.length;

  // Sofort fokussieren (nicht erst nach dem Zeichnen): sonst landen schnell getippte Buchstaben als Tasten-
  // befehle in der Ansicht – „e“ aus „rechteck“ würde Hochziehen starten
  useLayoutEffect(() => {
    if (offen) {
      setText("");
      setNur(sucheNurBausteine.peek());
      sucheNurBausteine.value = false;
      setWahl(0);
      zeiger.current = null; // erst die nächste Bewegung zählt
      eingabe.current?.focus();
    }
  }, [offen]);
  // Getipptes aus dem großen Suchfeld im Kopf (Geführt) kommt hier an – auch Zeichen, die ankamen, bevor die Suche den Fokus hatte
  const vorgabe = sucheVorgabe.value;
  useLayoutEffect(() => {
    if (!offen || !vorgabe) return;
    setText((t) => t + vorgabe);
    setWahl(0);
    sucheVorgabe.value = "";
  }, [offen, vorgabe]);
  if (!offen) return null;

  const ausfuehren = (b: Befehl | undefined) => {
    sucheOffen.value = false;
    if (b) aktionAusfuehren(b.id); // Neu/Öffnen: Startfenster bzw. Ungespeichert-Nachfrage
  };
  const rezeptWaehlen = (t: RezeptTreffer | undefined) => {
    sucheOffen.value = false;
    if (t?.tun) t.tun();
    else if (t) void rezeptTeilNeu(t.aus);
  };
  const taste = (e: KeyboardEvent) => {
    if (e.key === "Escape") (e.preventDefault(), (sucheOffen.value = false));
    else if (e.key === "ArrowDown") (e.preventDefault(), setWahl((w) => Math.min(gesamt - 1, w + 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setWahl((w) => Math.max(0, w - 1)));
    else if (e.key === "Enter") (e.preventDefault(), wahl < liste.length ? ausfuehren(liste[wahl]) : rezeptWaehlen(rezeptTreffer[wahl - liste.length]));
    e.stopPropagation();
  };
  return (
    <div class="suche-huelle" onMouseDown={(e) => e.target === e.currentTarget && (sucheOffen.value = false)}>
      <div class="suche" role="dialog" aria-label={tr("Befehlssuche")} data-testid="befehlssuche">
        <input
          ref={eingabe}
          class="suche-eingabe"
          placeholder={inGefuehrt() ? tr("Befehl suchen … (z. B. hochziehen, rundung, box)") : WERKSTATT_TEXTE.platzhalter}
          value={text}
          onInput={(e) => (setText((e.target as HTMLInputElement).value), setWahl(0))}
          onKeyDown={taste}
        />
        <ul class="suche-liste">
          {liste.map((b, i) => (
            <li
              key={b.id}
              class={`suche-zeile${i === wahl ? " gewaehlt" : ""}${b.ausfuehren || b.direkt ? "" : " bald"}`}
              onMouseMove={zeigen(i)}
              onClick={() => ausfuehren(b)}
            >
              <span class="s-symbol">{b.symbol}</span>
              <span class="s-name">
                {b.name}
                {b.alltag && b.alltag !== b.name && <span class="s-alltag">{b.alltag}</span>}
                {vorschlag.includes(b) && !text && <span class="s-vorschlag">{tr("passt zur Auswahl")}</span>}
              </span>
              <span class="s-gruppe">{b.ausfuehren || b.direkt ? gruppenName(b.gruppe) : tr("kommt bald")}</span>
              {tasteFuer(b.id) && <kbd class="s-taste">{tasteFuer(b.id)}</kbd>}
            </li>
          ))}
          {rezeptTreffer.map((t, j) => (
            <li key={t.id} class={`suche-zeile${liste.length + j === wahl ? " gewaehlt" : ""}`} data-testid={t.tun ? `suche-${t.id.replace(":", "-")}` : `suche-rezept-${t.id}`} onMouseMove={zeigen(liste.length + j)} onClick={() => rezeptWaehlen(t)}>
              <span class="s-symbol">{t.symbol ?? "◈"}</span>
              <span class="s-name">{t.name}</span>
              <span class="s-gruppe">{t.gruppe}</span>
            </li>
          ))}
          {gesamt === 0 && <li class="suche-leer">{tr("Kein Befehl gefunden")}</li>}
        </ul>
      </div>
    </div>
  );
}
