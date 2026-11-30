// Die Zelle, Electron-Seite (docs/plugins.md#abschottung): Plugins laufen in einem iframe mit sandbox="allow-scripts"
// – undurchsichtige Herkunft, kein Preload. Ein selbst geholtes Plugin hat einen eigenen Host (app://zelle-<id>) und
// damit einen eigenen Prozess; die mitgelieferten teilen sich einen Host (app://zelle--mitgeliefert) und damit einen
// Prozess – jedes weiter in seinem eigenen iframe mit eigenem Worker.
// Hier liegen die zwei Dinge, die der Hauptprozess dazu beiträgt:
//   1. der Handler für app:// – liefert das Bundle (Host „bundle“) und die Zellen-Seite (die Zellen-Hosts) aus,
//      mit der Zellen-CSP als Header (ein Plugin kann sie nicht abschütteln, anders als ein <meta>);
//   2. die Wachen – was keine Zelle darf, gleich wie sie es versucht: Netz, Navigation, Fenster, Rechte, Geräte, Downloads.
// Plugin-Code selbst liegt nie auf einem Zellen-Host: der Wirt (src/plugins) reicht ihn als Text hinein. Welches
// Plugin auf welchem Host läuft, entscheidet der Wirt (wirt.ts zellenHost); hier sind alle Zellen-Hosts gleich.
const { tr } = require("./sprache.cjs");

const fs = require("node:fs/promises");
const path = require("node:path");

const ZELLE_ORDNER = path.join(__dirname, "zelle");
// Plugin-Id = Host-Teil: klein, höchstens 57 Zeichen (DNS-Label 63 abzüglich „zelle-“), kein Bindestrich am Rand
const ID = "[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?";
const PLUGIN_ID = new RegExp(`^${ID}$`);
// Der Host der mitgelieferten Plugins (wie src/plugins/wirt.ts GEMEINSAMER_HOST). Chromium legt die Rahmen eines
// Hosts in einen Prozess (gemessen). Keine Plugin-Id führt hierher: eine Id beginnt nie mit „-“,
// „zelle-<id>“ ist also nie „zelle--mitgeliefert“ – ein selbst geholtes Plugin bleibt so immer in seinem eigenen Prozess.
const GEMEINSAMER_HOST = "zelle--mitgeliefert";
const ZELLEN_HOST = new RegExp(`^(?:zelle-${ID}|${GEMEINSAMER_HOST})$`);
const ZELLEN_SEITE = new RegExp(`^app://(?:zelle-${ID}|${GEMEINSAMER_HOST})/zelle\\.html$`);

const TYP = {
  ".html": "text/html; charset=utf-8", // sprache: fest
  ".js": "text/javascript; charset=utf-8", // sprache: fest
  ".mjs": "text/javascript; charset=utf-8", // sprache: fest
  ".css": "text/css; charset=utf-8", // sprache: fest
  ".json": "application/json; charset=utf-8", // sprache: fest
  ".map": "application/json; charset=utf-8", // sprache: fest
  ".txt": "text/plain; charset=utf-8", // sprache: fest
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm", // sonst verweigert WebAssembly.instantiateStreaming
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

const herkunft = (devUrl) => (devUrl ? new URL(devUrl).origin : null);

// Der Host steht ausgeschrieben statt 'self': die Zelle hat durch sandbox eine undurchsichtige Herkunft, 'self' träfe
// dort nichts. blob: braucht der Worker und import(blob) für den Plugin-Code. Kein connect-src, kein frame-src.
function zellenCsp(host, devUrl) {
  const eltern = ["app://bundle", herkunft(devUrl)].filter(Boolean).join(" ");
  return [
    "sandbox allow-scripts", // sprache: fest
    "default-src 'none'", // sprache: fest
    `script-src app://${host} blob:`, // sprache: fest
    "worker-src blob:", // sprache: fest
    "frame-src 'none'", // sprache: fest
    "connect-src 'none'", // sprache: fest
    "base-uri 'none'", // sprache: fest
    "form-action 'none'", // sprache: fest
    `frame-ancestors ${eltern}`,
  ].join("; ");
}

// Das Bundle lässt sich von niemandem einrahmen – auch nicht von einer Zelle, die sich die App in den Bauch laden will
const KOPF_BUNDLE = { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" }; // sprache: fest

// Handler für protocol.handle("app"). Liest selbst (kein net.fetch auf file://): nur echte Dateien, nach realpath
// noch einmal gegen die Wurzel geprüft (Symlinks führen nicht hinaus), Sicherheits-Header auch auf Fehlerantworten.
function protokollHandler({ dist, devUrl, zellenOrdner = ZELLE_ORDNER }) {
  return async function appAnfrage(anfrage) {
    let url;
    try {
      url = new URL(anfrage.url);
    } catch {
      return new Response(tr("ungültig"), { status: 400, headers: { "x-content-type-options": "nosniff" } });
    }
    const zelle = ZELLEN_HOST.test(url.host);
    const kopf = { "x-content-type-options": "nosniff", ...(zelle ? { "content-security-policy": zellenCsp(url.host, devUrl) } : KOPF_BUNDLE) };
    const antwort = (status, text) => new Response(text, { status, headers: { ...kopf, "content-type": TYP[".txt"] } });
    if (!zelle && url.host !== "bundle") return antwort(404, tr("unbekannter Host"));
    if (anfrage.method !== undefined && anfrage.method !== "GET" && anfrage.method !== "HEAD") return antwort(405, tr("nur lesen"));
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return antwort(400, tr("ungültiger Pfad")); // kaputtes %
    }
    if (rel.includes("\0")) return antwort(400, tr("ungültiger Pfad"));
    const wurzel = zelle ? zellenOrdner : dist;
    const datei = path.join(wurzel, path.normalize(rel));
    if (!datei.startsWith(wurzel + path.sep)) return antwort(403, "verboten");
    try {
      const [echt, echteWurzel] = await Promise.all([fs.realpath(datei), fs.realpath(wurzel)]);
      if (!echt.startsWith(echteWurzel + path.sep)) return antwort(403, "verboten");
      if (!(await fs.stat(echt)).isFile()) return antwort(404, tr("nicht gefunden"));
      const daten = anfrage.method === "HEAD" ? null : await fs.readFile(echt);
      return new Response(daten, { status: 200, headers: { ...kopf, "content-type": TYP[path.extname(echt).toLowerCase()] ?? "application/octet-stream" } });
    } catch (e) {
      const fehlt = e?.code === "ENOENT" || e?.code === "ENOTDIR" || e?.code === "EISDIR";
      return antwort(fehlt ? 404 : 500, fehlt ? tr("nicht gefunden") : tr("Lesefehler"));
    }
  };
}

// Was die Sitzung laden darf: nur Eigenes. Jede Sitzung hat genau EINEN onBeforeRequest-Besitzer (ein zweiter Aufruf
// ersetzt den ersten) – wer künftig mehr braucht (etwa ein Recht „netz:<host>“), erweitert diese Funktion.
function ladenErlaubt(url, devUrl) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "app:" || u.protocol === "blob:" || u.protocol === "data:" || u.protocol === "devtools:") return true;
  if (!devUrl) return false;
  // Entwicklungsserver: Seite und HMR-Socket
  const dev = new URL(devUrl);
  return u.host === dev.host && (u.protocol === dev.protocol || u.protocol === (dev.protocol === "https:" ? "wss:" : "ws:"));
}

// Rechte bekommt nur der Hauptrahmen der eigenen Seite, und nur diese zwei: Zwischenablage schreiben
// („Kollisionen kopieren“) und Vollbild. Alles andere – und jede Zelle – bekommt nein.
const RECHTE = new Set(["clipboard-sanitized-write", "fullscreen"]);
function rechtErlaubt(recht, url, hauptrahmen, devUrl) {
  if (!RECHTE.has(recht) || hauptrahmen !== true) return false;
  try {
    const u = new URL(url);
    return (u.protocol === "app:" && u.host === "bundle") || (!!devUrl && u.origin === herkunft(devUrl));
  } catch {
    return false;
  }
}

// Unterrahmen gibt es nur als Zelle. Eine Zelle wird genau einmal geladen: lädt sie neu oder wandert sie auf eine
// andere Zellen-Seite (auch in den gemeinsamen Host der mitgelieferten hinein oder aus ihm heraus), säße dort Code, den
// der Wirt nicht gestartet hat – einen Neustart macht der Wirt mit einem frischen iframe. „Frisch“ heißt: der Rahmen
// hat noch nichts geladen (gemessen: url "" beim ersten Laden).
// Sprünge nach https:/data:/blob: kommen hier gar nicht an – die CSP der App-Seite (frame-src app:) hält sie vorher
// auf, im Rahmen steht dann Chromiums Fehlerseite; about:blank bleibt im Renderer und hinterlässt ein leeres Dokument.
// In beiden Fällen ist die Zelle tot, nicht entkommen (e2e/zelle.spec.ts) – deshalb startet der Wirt je iframe nur einmal.
function rahmenErlaubt(ziel, bisher) {
  const vorher = String(bisher ?? "");
  return ZELLEN_SEITE.test(ziel) && (vorher === "" || vorher === "about:blank");
}

// Einmal nach „ready“ und vor dem ersten Fenster. Gilt für jeden webContents, auch künftige.
function wachenAufstellen({ app, session, devUrl }) {
  const sitzung = session.defaultSession;
  sitzung.webRequest.onBeforeRequest((d, weiter) => weiter({ cancel: !ladenErlaubt(d.url, devUrl) }));
  sitzung.setPermissionRequestHandler((_wc, recht, antwort, d) => antwort(rechtErlaubt(recht, d?.requestingUrl, d?.isMainFrame, devUrl)));
  sitzung.setPermissionCheckHandler((_wc, recht, quelle, d) => rechtErlaubt(recht, d?.requestingUrl ?? quelle, d?.isMainFrame, devUrl));
  sitzung.setDevicePermissionHandler(() => false);
  sitzung.on("will-download", (e) => e.preventDefault());
  app.on("web-contents-created", (_e, wc) => {
    // Vorgabe: kein neues Fenster. Das Hauptfenster setzt danach seinen eigenen Handler (https → Browser).
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-frame-navigate", (e) => {
      if (e.isMainFrame) return; // das Hauptfenster hat seine eigene Sperre (will-navigate in main.cjs)
      // Nur direkte Kinder des Hauptrahmens: eine Zelle bekommt keine Zelle in den Bauch (das verbieten auch ihre
      // CSP – frame-src 'none' – und frame-ancestors der Zellen-Seite; hier zum dritten Mal)
      let bisher = null;
      try {
        const eltern = e.frame?.parent;
        if (eltern && !eltern.parent) bisher = e.frame.url ?? "";
      } catch {} // Rahmen schon abgebaut
      if (bisher === null || !rahmenErlaubt(e.url, bisher)) e.preventDefault();
    });
    wc.on("will-attach-webview", (e) => e.preventDefault());
    // WebRTC verriete sonst lokale Adressen und käme am Netz-Filter vorbei
    wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  });
}

module.exports = { PLUGIN_ID, GEMEINSAMER_HOST, zellenCsp, protokollHandler, ladenErlaubt, rechtErlaubt, rahmenErlaubt, wachenAufstellen };
