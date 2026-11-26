import { expect, test } from "@playwright/test";
import { appStarten, fw } from "./app.ts";

// Seit 0.8.6 kein Druckbett mehr – „Alles zeigen“ richtet sich nur nach den Objekten; die leere Szene zeigt 20 × 20 cm um
// den Ursprung
test("Alles zeigen: leere Szene 20 × 20 cm um den Ursprung; ein importierter Kleinkörper füllt das Bild mit Rand", async () => {
  const s = await appStarten();
  try {
    await fw(s.seite, f => f.untaetig());
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Home");
    await expect.poll(async () => {
      const box = await s.seite.locator(".ansicht2-canvas").boundingBox();
      const punkte = await s.seite.evaluate(() => [[-100, -100, 0], [100, -100, 0], [-100, 100, 0], [100, 100, 0]].map(p => window.__fw!.welt2bild(p as [number, number, number])));
      return !!box && punkte.every(p => p && p.x > box.x && p.x < box.x + box.width && p.y > box.y && p.y < box.y + box.height);
    }).toBe(true);
    await s.seite.evaluate(() => window.__fwNetz!.anlegen("Tetraeder", new Float32Array([
      80, 60, 0, 80, 70, 0, 90, 60, 0,
      80, 60, 0, 90, 60, 0, 80, 60, 10,
      80, 60, 0, 80, 60, 10, 80, 70, 0,
      90, 60, 0, 80, 70, 0, 80, 60, 10,
    ])));
    await fw(s.seite, f => f.untaetig());
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Home");
    // CameraControls animiert nach Pos1; der Tetraeder (80…90, 60…70, 0…10) liegt mit Rand im Bild und füllt es
    // (nur die Objekte zählen): seine Ecken spannen mindestens ein Viertel der Breite oder Höhe auf
    await expect.poll(async () => {
      const box = await s.seite.locator(".ansicht2-canvas").boundingBox();
      const punkte = await s.seite.evaluate(() => [
        [80, 60, 0], [90, 60, 0], [80, 70, 0], [80, 60, 10], [90, 70, 10],
      ].map(p => window.__fw!.welt2bild(p as [number, number, number])));
      if (!box || !punkte.every(p => p && p.x > box.x + 10 && p.x < box.x + box.width - 10 && p.y > box.y + 10 && p.y < box.y + box.height - 10)) return false;
      const xs = punkte.map(p => p!.x), ys = punkte.map(p => p!.y);
      return Math.max(...xs) - Math.min(...xs) > box.width / 4 || Math.max(...ys) - Math.min(...ys) > box.height / 4;
    }).toBe(true);
    expect(await fw(s.seite, f => f.fehler)).toEqual([]);
  } finally { await s.beenden(); }
});
