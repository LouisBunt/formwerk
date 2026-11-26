// Mitmach-Übung „Dein erstes Teil“ in der echten App: frischer Nutzerordner mit Willkommensschritt, „Ich bin neu“ →
// die Karte steht bei Schritt 1 und rückt nur weiter, wenn der Schritt wirklich getan ist – Quader unter „Fertige Teile“,
// Ecke auf dem Boden, „40 20“, „15“; „Rundes Loch bohren“, Oberseite, „6“; „Für den Slicer speichern“ zweimal. Der Text
// der Karte ist dabei jeweils der Text der Anleitung. Am Ende „Geschafft!“, „Fertig“ schließt die Karte.
// Gegenproben: Esc im Quader springt auf dessen ersten Schritt zurück; „Übung beenden“ schließt die Karte, die App
// bleibt in „Geführt“; Hilfe → „Übung starten“ beginnt wieder bei Schritt 1. Der Stand folgt der Szene: Löschen und
// Rückgängig führen mit einem Satz dazu zurück, ↶ Rückgängig nach dem Löschen wieder hin; ein Loch, das das Teil in Stücke
// teilt, hält die Übung beim Loch; der Rahmen sitzt auch im kleinsten Fenster am sichtbaren Knopf; ein Quader der
// Fernsteuerung schiebt die Übung nicht weiter.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";
import { FernClient } from "../src/fern/client.ts";
import { anleitungFuer } from "../src/befehle/anleitungen.ts";

const SCHALTER = { FORMWERK_WILLKOMMEN: "1", FORMWERK_ERSTWAHL: "1" };
type V3 = [number, number, number];
type Szene = { objekte: { id: string; art: string; handle: number | null }[]; befehl: string | null };

// Die Texte der 9 Schritte aus den Anleitungen (Tasten-Platzhalter entfernt)
const TEXTE = ["koerper.quader", "koerper.loch", "datei.exportieren"].flatMap((id) => anleitungFuer(id)!.schritte.map((s) => s.text.replace(/\{[^}]+\}/g, "").trim()));

async function frisch(f: (s: Sitzung, ordner: string) => Promise<void>, env: Record<string, string> = {}) {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-uebung-"));
  const nutzer = join(d, "nutzer");
  mkdirSync(nutzer);
  const s = await appStarten({ ordner: nutzer, env: { ...SCHALTER, ...env } });
  try {
    await f(s, d);
  } finally {
    await s.beenden();
    rmSync(d, { recursive: true, force: true });
  }
}
const helfer = (s: Sitzung) => {
  const id = (t: string) => s.seite.getByTestId(t);
  const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
  const bei = async (i: number, text = TEXTE[i]) => {
    await expect(id("uebung")).toHaveAttribute("data-schritt", String(i));
    await expect(id("uebung-text")).toContainText(text);
    await expect(id("uebung")).toContainText(`${i + 1} / ${TEXTE.length}`);
  };
  const klickAuf = async (p: V3) => {
    const b = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), p)) as { x: number; y: number } | null;
    expect(b, `Punkt ${p} im Bild`).not.toBeNull();
    await s.seite.mouse.click(b!.x, b!.y);
  };
  // Nach der Wahl starten die Plugins: erst wenn das durch ist, nimmt die Oberfläche Befehle an
  const startDurch = async () => {
    await s.seite.evaluate(() => window.__fwZelle!.gestartet());
    await fw(s.seite, (f) => f.untaetig());
  };
  // Die Karte liegt ganz im Fenster und deckt weder die Leiste des laufenden Befehls noch den hervorgehobenen Knopf zu
  const frei = async () => {
    const r = await s.seite.evaluate(() => {
      const box = (e: Element | null) => {
        const b = e?.getBoundingClientRect();
        return b && b.width > 0 && b.height > 0 ? { l: b.left, t: b.top, r: b.right, u: b.bottom } : null;
      };
      return {
        karte: box(document.querySelector(".uebung-karte")),
        andere: [...document.querySelectorAll(".befehlsleiste, .befehl-panel, .uebung-rahmen")].map(box).filter((b) => b !== null),
        fenster: [innerWidth, innerHeight],
      };
    });
    const k = r.karte!;
    expect(k, "Karte da").not.toBeNull();
    expect(k.l >= 0 && k.t >= 0 && k.r <= r.fenster[0] && k.u <= r.fenster[1], `Karte im Fenster ${JSON.stringify(r)}`).toBe(true);
    // ein Rahmen, der die Karte ganz umschließt (um die ganze Ansicht), zählt nicht
    const umschliesst = (a: typeof k) => a.l <= k.l && k.r <= a.r && a.t <= k.t && k.u <= a.u;
    for (const a of r.andere) if (!umschliesst(a)) expect(k.r <= a.l || a.r <= k.l || k.u <= a.t || a.u <= k.t, `Karte deckt ${JSON.stringify(a)} zu: ${JSON.stringify(k)}`).toBe(true);
  };
  // Mitte der Oberseite des (einzigen) Körpers in Weltkoordinaten
  const obenAuf = async () => {
    const k = (await szene()).objekte.find((o) => o.art === "koerper")!;
    return (await s.seite.evaluate(async (oid) => {
      const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === oid)!;
      const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { min: number[]; max: number[] };
      const m = o.platzierung;
      const p = [(i.min[0] + i.max[0]) / 2, (i.min[1] + i.max[1]) / 2, i.max[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    }, k.id)) as V3;
  };
  // Der Rahmen gilt dem Knopf, den man an seiner Mitte wirklich sieht – nicht einem verdeckten oder weggerollten
  const rahmenAm = async (ziel: string) =>
    expect
      .poll(() =>
        s.seite.evaluate((ziel) => {
          const r = document.querySelector(".uebung-rahmen")?.getBoundingClientRect();
          if (!r) return "kein Rahmen";
          const oben = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((e) => !e.closest(".uebung-karte, .uebung-rahmen"));
          return oben?.closest(ziel) ? "am Ziel" : `trifft ${oben?.outerHTML.slice(0, 160)}`;
        }, ziel),
      )
      .toBe("am Ziel");
  return { id, szene, bei, klickAuf, startDurch, frei, obenAuf, rahmenAm, ok: () => s.seite.locator(".befehlsleiste .ok"), ruhig: () => fw(s.seite, (f) => f.untaetig()) };
};

test("Übung: nach „Ich bin neu“ Schritt für Schritt Quader, Loch und Speichern – die Karte wartet auf jede echte Handlung", async () => {
  await frisch(async (s) => {
    const { id, szene, bei, klickAuf, startDurch, frei, obenAuf, ok, ruhig } = helfer(s);
    await id("willkommen-neu").click();
    await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
    await bei(0);
    await startDurch();
    await bei(0); // Warten allein schiebt nicht weiter
    await expect(id("uebung-rahmen")).toBeVisible();
    // Quader
    await id("fertig-koerper.quader").click();
    await bei(1);
    await frei();
    await klickAuf([0, 0, 0]);
    await bei(2);
    await s.seite.keyboard.type("40 20");
    await expect(id("uebung")).toHaveAttribute("data-schritt", "2"); // nur getippt: noch nicht weiter
    await ok().click();
    await bei(3);
    await s.seite.keyboard.type("15");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(4);
    await ruhig();
    // Loch oben in die Mitte
    const oben = await obenAuf();
    await id("gf-koerper.loch").click();
    await bei(5);
    await klickAuf(oben);
    await bei(6);
    await s.seite.keyboard.type("6");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7);
    // Für den Slicer speichern (im Testmodus ohne Dialog in den Nutzerordner); Esc in der Karte des Exports zählt nicht
    await id("export-knopf").click();
    await bei(8);
    await frei();
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Escape");
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7);
    await id("export-knopf").click();
    await bei(8);
    await ok().click();
    await expect(id("uebung-geschafft")).toBeVisible();
    await expect(id("uebung-geschafft")).toContainText("Geschafft!");
    await expect(s.seite.locator(".meldung2")).toContainText("Gespeichert:");
    await id("uebung-fertig").click();
    await expect(id("uebung-geschafft")).toHaveCount(0);
    await expect(id("uebung")).toHaveCount(0);
  });
});

test("Übung folgt der Szene (Fenster 1180 × 700): Löschen und Rückgängig führen mit Grund zurück, ↶ wieder hin, der Rahmen sitzt am sichtbaren Knopf", async () => {
  await frisch(async (s) => {
    const { id, szene, bei, klickAuf, startDurch, obenAuf, rahmenAm, ok, ruhig } = helfer(s);
    await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 700));
    await expect.poll(() => s.seite.evaluate(() => [innerWidth, innerHeight])).toEqual([1180, 700]);
    await id("willkommen-neu").click();
    await bei(0);
    await startDurch();
    await rahmenAm('[data-testid="fertig-koerper.quader"]');
    const quader = async () => {
      await id("fertig-koerper.quader").click();
      await bei(1);
      const r = (await s.seite.getByTestId("ansicht").boundingBox())!;
      await s.seite.mouse.click(r.x + r.width * 0.55, r.y + r.height * 0.45);
      await bei(2);
      await s.seite.keyboard.type("40 20");
      await ok().click();
      await bei(3);
      await s.seite.keyboard.type("15");
      await ok().click();
      await expect.poll(async () => (await szene()).befehl).toBeNull();
      await bei(4);
      await ruhig();
    };
    await quader();
    await rahmenAm('[data-testid="gf-koerper.loch"]');
    // Aus Versehen gelöscht: zurück zum Quader, mit dem Satz dazu – ↶ Rückgängig holt das Teil und den Schritt zurück
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Delete");
    await expect.poll(async () => (await szene()).objekte.filter((o) => o.art === "koerper").length).toBe(0);
    await bei(0);
    await expect(id("uebung-grund")).toContainText("nicht mehr da");
    await id("rueckgaengig").click();
    await bei(4);
    await expect(id("uebung-grund")).toHaveCount(0);
    // Rückgängig nimmt den Quader: zurück zum Quader, der Rahmen sitzt wieder am Knopf „Quader“
    await id("rueckgaengig").click();
    await bei(0);
    await expect(id("uebung-grund")).toContainText("nicht mehr da");
    await rahmenAm('[data-testid="fertig-koerper.quader"]');
    await quader();
    // Loch, dann Rückgängig: zurück zum Loch
    const oben = await obenAuf();
    await id("gf-koerper.loch").click();
    await bei(5);
    await klickAuf(oben);
    await bei(6);
    await s.seite.keyboard.type("6");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7);
    await ruhig();
    await id("rueckgaengig").click();
    await bei(4);
    await expect(id("uebung-grund")).toContainText("kein Loch mehr");
    // noch einmal bohren und speichern: erst jetzt „Geschafft“, mit dem Unterschied zum Projekt
    await id("gf-koerper.loch").click();
    await bei(5);
    await klickAuf(oben);
    await bei(6);
    await s.seite.keyboard.type("6");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7);
    await ruhig();
    await id("export-knopf").click();
    await bei(8);
    await ok().click();
    await expect(id("uebung-geschafft")).toBeVisible();
    await expect(id("uebung-projekt")).toContainText("als Projekt");
  });
});

// Ein Loch Ø 30 mitten in den Quader 40 × 20 × 15 ist breiter als das Teil tief ist: es zerfällt in zwei Stücke. Die Übung
// bleibt dann beim Loch und sagt in einem Satz, was passiert ist und was hilft; erst ein Loch, nach dem das Teil ein Stück
// bleibt, führt zum Speichern
test("Übung: ein Loch, breiter als das Teil, lässt es zerfallen – die Karte sagt es und bleibt beim Loch; ↶ Rückgängig und ein kleinerer Durchmesser führen weiter", async () => {
  await frisch(async (s) => {
    const { id, szene, bei, klickAuf, startDurch, obenAuf, ok, ruhig } = helfer(s);
    await id("willkommen-neu").click();
    await bei(0);
    await startDurch();
    await id("fertig-koerper.quader").click();
    await bei(1);
    await klickAuf([0, 0, 0]);
    await bei(2);
    await s.seite.keyboard.type("40 20");
    await ok().click();
    await bei(3);
    await s.seite.keyboard.type("15");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(4);
    await ruhig();
    const oben = await obenAuf();
    const bohren = async (durchmesser: string) => {
      await id("gf-koerper.loch").click();
      await bei(5);
      await klickAuf(oben);
      await bei(6);
      await s.seite.keyboard.type(durchmesser);
      await ok().click();
      await expect.poll(async () => (await szene()).befehl).toBeNull();
      await ruhig();
    };
    await bohren("30");
    await bei(4);
    await expect(id("uebung-grund")).toContainText("zu breit");
    await expect(id("uebung-grund")).toContainText("↶ Rückgängig");
    await expect(id("uebung-grund")).toContainText("kleineren Durchmesser");
    await expect(id("uebung")).toHaveAttribute("data-schritt", "4"); // nicht weiter zum Speichern
    // ↶ Rückgängig: das Teil ist wieder ein Stück, der Satz geht – die Übung bleibt beim Loch
    await id("rueckgaengig").click();
    await bei(4);
    await expect(id("uebung-grund")).toHaveCount(0);
    // kleinerer Durchmesser: das Teil bleibt ein Stück, weiter zum Speichern
    await bohren("6");
    await bei(7);
    await expect(id("uebung-grund")).toHaveCount(0);
  });
});

// Schritte mit Klick in die Ansicht (Boden, Oberseite): die Karte liegt nicht über dem Bereich, auf den geklickt wird.
// Im kleinen Fenster steht sie dafür oben in der Ansicht, im großen bleibt sie links unten.
for (const [breite, hoehe] of [[1024, 640], [1480, 900]] as const) {
  test(`Übung (Fenster ${breite} × ${hoehe}): bei Klick in die Ansicht deckt die Karte Boden und Teil nicht zu`, async () => {
    await frisch(async (s) => {
      const { id, szene, bei, klickAuf, startDurch, frei, obenAuf, ok, ruhig } = helfer(s);
      await s.app.evaluate(({ BrowserWindow }, [b, h]) => BrowserWindow.getAllWindows()[0].setContentSize(b, h), [breite, hoehe]);
      await expect.poll(() => s.seite.evaluate(() => [innerWidth, innerHeight])).toEqual([breite, hoehe]);
      await id("willkommen-neu").click();
      await bei(0);
      await startDurch();
      const karte = () => s.seite.evaluate(() => {
        const b = document.querySelector(".uebung-karte")!.getBoundingClientRect();
        const a = document.querySelector('[data-testid="ansicht"]')!.getBoundingClientRect();
        return { oben: b.top, unten: b.bottom, links: b.left, rechts: b.right, ansichtOben: a.top, ansichtUnten: a.bottom, mitteX: (a.left + a.right) / 2, mitteY: (a.top + a.bottom) / 2 };
      });
      // Schritt 2: auf den Boden klicken – die Mitte der Ansicht bleibt frei
      await id("fertig-koerper.quader").click();
      await bei(1);
      await expect.poll(async () => {
        const k = await karte();
        return k.rechts < k.mitteX || k.links > k.mitteX || k.unten < k.mitteY - 20 || k.oben > k.mitteY + 20;
      }, "die Mitte der Ansicht liegt nicht unter der Karte").toBe(true);
      if (breite < 1100) expect((await karte()).oben, "kleines Fenster: oben in der Ansicht").toBeLessThan((await karte()).mitteY - 100);
      else expect((await karte()).oben, "großes Fenster: links unten wie gewohnt").toBeGreaterThan((await karte()).mitteY);
      await frei();
      const r = (await s.seite.getByTestId("ansicht").boundingBox())!;
      await s.seite.mouse.click(r.x + r.width * 0.55, r.y + r.height * 0.45);
      await bei(2);
      await s.seite.keyboard.type("40 20");
      await ok().click();
      await bei(3);
      await s.seite.keyboard.type("15");
      await ok().click();
      await expect.poll(async () => (await szene()).befehl).toBeNull();
      await bei(4);
      await ruhig();
      // Schritt 6: auf die Oberseite klicken – die Karte deckt das Teil nicht zu (kleines Fenster) bzw. bleibt unten
      await id("gf-koerper.loch").click();
      await bei(5);
      await ruhig();
      const teil = await s.seite.evaluate(async () => {
        const o = (window.__fw!.szene() as { objekte: { id: string; art: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.art === "koerper")!;
        const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { min: number[]; max: number[] };
        const xs: number[] = [], ys: number[] = [];
        for (let e = 0; e < 8; e++) {
          const p = [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]];
          const m = o.platzierung;
          const w: [number, number, number] = [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]) as [number, number, number];
          const q = window.__fw!.welt2bild(w);
          if (q) (xs.push(q.x), ys.push(q.y));
        }
        return { links: Math.min(...xs), rechts: Math.max(...xs), oben: Math.min(...ys), unten: Math.max(...ys) };
      });
      const k = await karte();
      if (breite < 1100) {
        expect(k.unten, `Karte (${k.oben}–${k.unten}) über dem Teil (ab ${teil.oben})`).toBeLessThanOrEqual(teil.oben);
        expect(k.oben).toBeLessThan(k.mitteY - 100);
      } else expect(k.oben, "großes Fenster: links unten wie gewohnt").toBeGreaterThan(k.mitteY);
      await frei();
      // und der Klick auf die Oberseite gelingt wie bisher
      await klickAuf(await obenAuf());
      await bei(6);
      await frei();
    });
  });
}

test("Übung: der allererste Klick auf „Quader“ direkt nach „Ich bin neu“ (Plugins starten noch) geht nicht verloren", async () => {
  await frisch(async (s) => {
    const { id, szene, bei } = helfer(s);
    await id("willkommen-neu").click();
    await id("fertig-koerper.quader").click(); // ohne auf den Start der Plugins zu warten
    // nie still: entweder läuft der Quader schon, oder eine Meldung sagt, dass er gleich von selbst beginnt
    await expect.poll(async () => (await szene()).befehl === "koerper.quader" || /startet noch/.test((await s.seite.locator(".meldung2").allTextContents()).join(" ")), { timeout: 2_000 }).toBe(true);
    await expect.poll(async () => (await szene()).befehl, { timeout: 20_000 }).toBe("koerper.quader");
    await bei(1);
  });
});

test("Gegenprobe Übung: Esc springt auf den Anfang des Befehls, „Übung beenden“ schließt, Hilfe startet sie neu bei Schritt 1", async () => {
  await frisch(async (s) => {
    const { id, szene, bei, startDurch } = helfer(s);
    await id("willkommen-neu").click();
    await bei(0);
    await startDurch();
    await id("fertig-koerper.quader").click();
    await bei(1);
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Escape");
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(0);
    await id("uebung-beenden").click();
    await expect(id("uebung")).toHaveCount(0);
    await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
    // Hilfe → Erste Schritte → „Übung starten“
    await id("gf-hilfe").click();
    await id("hilfe-uebung").click();
    await expect(s.seite.locator(".hilfe-fenster")).toHaveCount(0);
    await bei(0);
  });
});

test("Übung starten mit einem Teil in der Szene: sie macht damit beim Loch weiter und sagt es; bei zwei Teilen beginnt sie vorn", async () => {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-uebung-teil-"));
  const socket = join(d, "fern.sock");
  try {
    await frisch(
      async (s) => {
        const { id, szene, bei, startDurch } = helfer(s);
        await id("willkommen-neu").click();
        await bei(0);
        await startDurch();
        await expect(id("uebung-grund")).toHaveCount(0); // leere Szene: Anfang, kein Satz
        const c = await FernClient.verbinden({ socket, client: "uebung-e2e", cwd: d });
        const quader = (ecke: string) => c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: [ecke, "40 20", "15"] });
        const neuStarten = async () => {
          await id("uebung-beenden").click();
          await expect(id("uebung")).toHaveCount(0);
          await id("gf-hilfe").click();
          await id("hilfe-uebung").click();
          await expect(s.seite.locator(".hilfe-fenster")).toHaveCount(0);
        };
        try {
          await quader("@0,0,0");
          await expect.poll(async () => (await szene()).objekte.filter((o) => o.art === "koerper").length).toBe(1);
          await expect.poll(async () => (await szene()).befehl).toBeNull();
          await bei(0); // ein Quader der Fernsteuerung schiebt die laufende Übung nicht
          await neuStarten();
          await bei(4); // Start mit dem Teil: weiter bei „Rundes Loch bohren“
          await expect(id("uebung-grund")).toContainText("schon ein Teil");
          await expect(id("uebung-grund")).toContainText("macht mit ihm weiter");
          // Gegenprobe: zwei Teile – nicht zu erraten, welches gemeint ist: Anfang wie bisher, ohne den Satz
          await quader("@100,0,0");
          await expect.poll(async () => (await szene()).objekte.filter((o) => o.art === "koerper").length).toBe(2);
          await expect.poll(async () => (await szene()).befehl).toBeNull();
          await neuStarten();
          await bei(0);
          await expect(id("uebung-grund")).toHaveCount(0);
        } finally {
          c.schliessen();
        }
      },
      { FORMWERK_FERN_SOCKET: socket },
    );
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("Gegenprobe Übung: ein Quader der Fernsteuerung ist kein Handgriff des Anfängers – die Übung bleibt bei Schritt 1", async () => {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-uebung-fern-"));
  const socket = join(d, "fern.sock");
  try {
    await frisch(
      async (s) => {
        const { id, szene, bei, startDurch } = helfer(s);
        await id("willkommen-neu").click();
        await bei(0);
        await startDurch();
        const c = await FernClient.verbinden({ socket, client: "uebung-e2e", cwd: d });
        try {
          await c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "40 20", "15"] });
        } finally {
          c.schliessen();
        }
        await expect.poll(async () => (await szene()).objekte.filter((o) => o.art === "koerper").length).toBe(1);
        await expect.poll(async () => (await szene()).befehl).toBeNull();
        await bei(0);
        await expect(id("uebung-grund")).toHaveCount(0);
      },
      { FORMWERK_FERN_SOCKET: socket },
    );
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// In der Werkstatt (und den anderen Anordnungen außer „Geführt“) heißen und liegen Knöpfe anders: die Karte sagt dort,
// wo es weitergeht (Band, Suche mit der Leertaste, „Exportieren“), und deckt die Leiste des Befehls nicht zu
test("Übung aus der Hilfe in der Werkstatt (Fenster 1024 × 640): die Anordnung bleibt, die Karte deckt nichts zu, der ganze Weg bis „Geschafft“", async () => {
  await frisch(async (s) => {
    const { id, szene, bei, klickAuf, startDurch, frei, obenAuf, ok, ruhig } = helfer(s);
    const werkstatt = () => expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
    // kleines Fenster: wenig Platz für Karte, Leiste und Knöpfe
    await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640));
    await expect.poll(() => s.seite.evaluate(() => [innerWidth, innerHeight])).toEqual([1024, 640]);
    await id("willkommen-cad").click();
    await werkstatt();
    await startDurch();
    await s.seite.mouse.move(700, 450);
    await s.seite.keyboard.press("F1");
    await id("hilfe-uebung").click();
    await expect(s.seite.locator(".hilfe-fenster")).toHaveCount(0);
    await bei(0, "Quader");
    await expect(id("uebung-text")).not.toContainText("Fertige Teile");
    await expect(id("uebung-rahmen")).toBeVisible(); // um den Quader im Band
    await frei();
    // Quader aus dem Band
    await s.seite.locator('[data-befehl="koerper.quader"]:visible').first().click();
    await bei(1);
    await frei();
    // auf den Boden rechts oben in der Ansicht – im kleinen Fenster liegt der Ursprung außerhalb des Bildes
    const r = (await s.seite.getByTestId("ansicht").boundingBox())!;
    await s.seite.mouse.click(r.x + r.width * 0.6, r.y + r.height * 0.35);
    await bei(2);
    await frei();
    await s.seite.keyboard.type("40 20");
    await ok().click();
    await bei(3);
    await s.seite.keyboard.type("15");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(4, "Leertaste");
    await expect(id("uebung-text")).not.toContainText("Was möchtest du tun");
    await ruhig();
    await frei();
    // Loch über die Suche – in der Werkstatt steht es nicht im Band. Getippt wird das Wort, das die Karte nennt: genau ein
    // Treffer („Rundes Loch bohren“), Enter startet ihn
    const oben = await obenAuf();
    const wort = /tipp „([^“]+)“/.exec((await id("uebung-text").textContent()) ?? "")?.[1];
    expect(wort, "die Karte nennt ein Wort zum Tippen").toBeTruthy();
    await s.seite.mouse.move(700, 450);
    await s.seite.keyboard.press("Space");
    await expect(id("befehlssuche")).toBeVisible();
    await s.seite.keyboard.type(wort!);
    await expect(s.seite.locator(".suche-zeile")).toHaveCount(1);
    await expect(s.seite.locator(".suche-zeile")).toContainText("Rundes Loch bohren");
    await s.seite.keyboard.press("Enter");
    await bei(5);
    await frei();
    await klickAuf(oben);
    await bei(6);
    await s.seite.keyboard.type("6");
    await ok().click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7, "Exportieren");
    await expect(id("uebung-text")).not.toContainText("Für den Slicer speichern");
    await ruhig();
    // Exportieren; Esc zählt nicht
    await id("export-knopf").click();
    await bei(8, "Anwenden");
    await frei();
    await s.seite.locator(".ansicht2-canvas").hover({ position: { x: 30, y: 30 } }); // die Mitte deckt die Karte
    await s.seite.keyboard.press("Escape");
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await bei(7, "Exportieren");
    await id("export-knopf").click();
    await bei(8, "Anwenden");
    await ok().click();
    await expect(id("uebung-geschafft")).toBeVisible();
    await expect(s.seite.locator(".meldung2")).toContainText("Gespeichert:");
    await frei();
    await werkstatt();
    await id("uebung-fertig").click();
    await expect(id("uebung-geschafft")).toHaveCount(0);
    await werkstatt();
  });
});
