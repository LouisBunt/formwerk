// Stehender Zeiger hinter der Befehlssuche (1.1.1): Die Maus steht über der Ansicht, die Suche (Leertaste) deckt sie zu,
// der Befehl wird getippt – ganz ohne Mausbewegung. Der stehende Zeiger darf dann nicht mehr mitreden: Ein getipptes
// Maß „40 ⇥ 30“ geht nach +X/+Y, nicht dorthin, wo die Maus vor der Suche stand. Auf langsamen Rechnern (CI) kam das
// pointerleave des Browsers erst nach der ersten Frage – der Quader lag dann bei (−20, −20) statt (20, 10).
// Der Test stellt genau das nach: Bilder angehalten, pointerleave/pointerout unterdrückt, Zeiger bei Welt (−30, −30).
//   npx vite build --outDir /tmp/…/dist && FORMWERK_DIST=/tmp/…/dist npx playwright test -c e2e/playwright.config.ts e2e/stehender-zeiger.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

let s: Sitzung;
type Szene = { objekte: { id: string; art: string; platzierung: number[] }[]; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);
const halt = (an: boolean) => s.seite.evaluate((an) => void ((window as unknown as { __halt: boolean }).__halt = an), an);

async function tippen(...werte: number[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  // Bilder anhaltbar machen (die Ansicht fordert jedes Bild neu an) und das „Maus ist weg“ des Browsers schlucken
  await s.seite.evaluate(() => {
    const w = window as unknown as { __halt: boolean };
    w.__halt = false;
    const echt = window.requestAnimationFrame.bind(window);
    const wartend: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (f) => (w.__halt ? wartend.push(f) : echt(f));
    setInterval(() => {
      if (!w.__halt) for (const f of wartend.splice(0)) echt(f);
    }, 10);
    for (const art of ["pointerleave", "pointerout"]) window.addEventListener(art, (e) => e.stopImmediatePropagation(), true);
  });
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Quader getippt, Maus stand bei (−30, −30): Maße gehen nach +X/+Y, Mitte bei (20, 10)", async () => {
  const p = await s.seite.evaluate(() => window.__fw!.welt2bild([-30, -30, 0]));
  expect(p).not.toBeNull();
  await s.seite.mouse.move(p!.x + 3, p!.y + 3);
  await s.seite.mouse.move(p!.x, p!.y);
  await ruhig();

  await halt(true);
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, -5);
  await halt(false);
  await s.seite.waitForTimeout(500); // die angehaltenen Bilder laufen nach – mit dem alten Stand griff hier der stehende Zeiger
  await tippen(40, 30);
  await tippen(20);
  await ruhig();

  const q = (await szene()).objekte.at(-1)!;
  expect(q.art).toBe("koerper");
  expect(nahe(q.platzierung.slice(12, 15), [20, 10, 0]), JSON.stringify(q.platzierung.slice(12, 15))).toBe(true);
});
