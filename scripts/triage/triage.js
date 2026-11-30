// Triage-Bot: neue Issues und PRs bekommen `bereich:*`- und Art-Labels nach festen Regeln; ein Issue ohne Priorität
// trägt `ungesichtet`. Maintainer setzen Labels mit `/triage`. Die Regeln fügen nur hinzu, eine Korrektur von Hand
// wird nie rückgängig gemacht. Läuft über .github/workflows/triage.yml mit actions/github-script; alles nimmt den
// `github`-Client und `context` entgegen, damit die Tests Attrappen reichen.
// Portiert von SolidCraft scripts/triage/triage.js (https://github.com/tangency-labs/solidcraft, MIT OR Apache-2.0),
// angepasst an Formwerk (Pfade, deutsche Labels und Wörter). Siehe formwerk/NOTICE.
'use strict';

const NEEDS_TRIAGE = 'ungesichtet';
const NEEDS_TRIAGE_COLOR = 'ededed';
const NEEDS_TRIAGE_DESCRIPTION = 'no priority yet; a maintainer sorts it with /triage';
const BUG = 'fehler';
const FEATURE_LABEL = 'wunsch';
const PRIO = 'prio:';
const MAX_TOKENS = 10;
const MAX_TEXT = 20000;

// Geänderte Pfade eines PRs → Bereich. Je Datei gewinnt der erste Treffer.
const PATH_AREAS = [
  [/^(formwerk\/scripts\/[^/]*-test\.|formwerk\/scripts\/[^/]*-ui-test\.|formwerk\/scripts\/zeitbudget\.ts$|formwerk\/scripts\/test-ci\.mjs$|formwerk\/e2e\/)/, 'bereich:tests'],
  [/^(native\/|formwerk\/src\/kern2\/|formwerk\/src\/geometrie\/)/, 'bereich:kern'],
  [/^(formwerk\/src\/(skizze|loeser)\/|drittanbieter\/skizzenloeser\/)/, 'bereich:skizze'],
  [/^formwerk\/src\/(werkzeuge|befehle|analyse)\//, 'bereich:werkzeuge'],
  [/^formwerk\/src\/(erzeuger|vase|relief|stempel|text|rezepte)\//, 'bereich:erzeuger'],
  [/^formwerk\/plugins\//, 'bereich:erzeuger'], // mitgelieferte Zell-Plugins (Vase, Gridfinity …)
  [/^formwerk\/src\/(netz|zerleger|umwandeln)\//, 'bereich:netz'],
  [/^formwerk\/src\/(import|export|daten)\//, 'bereich:datei'],
  [/^(formwerk\/src\/fern\/|formwerk\/electron\/fern\/|formwerk\/electron\/fernsteuerung\.cjs$|formwerk\/scripts\/(formwerk-cli|mcp-probe)\.ts$|formwerk\/vite\.fern\.config\.ts$)/, 'bereich:fern'],
  [/^(formwerk\/electron\/updater\.cjs$|formwerk\/scripts\/(release|setup-bauen|archiv-paket|lizenzen-sammeln)\.mjs$|formwerk\/scripts\/setup\/|formwerk\/build\/)/, 'bereich:paket'],
  [/^(formwerk\/src\/|formwerk\/electron\/|formwerk\/[^/]+\.html$)/, 'bereich:ui'],
  [/^(\.github\/|scripts\/|skills\/|docs\/|[^/]+\.(md|yaml|yml)$|LICENSE-)/, 'bereich:infra'],
];

// Präfix einer Befehls-Id (`koerper.verrunden`) → Bereich.
const COMMAND_AREAS = {
  skizze: 'bereich:skizze',
  kurven: 'bereich:skizze',
  ebene: 'bereich:skizze',
  koerper: 'bereich:werkzeuge',
  bearbeiten: 'bereich:werkzeuge',
  transform: 'bereich:werkzeuge',
  messen: 'bereich:werkzeuge',
  erzeuger: 'bereich:erzeuger',
  gridfinity: 'bereich:erzeuger',
  druck: 'bereich:erzeuger',
  bauteile: 'bereich:erzeuger',
  netz: 'bereich:netz',
  datei: 'bereich:datei',
  ansicht: 'bereich:ui',
  hilfe: 'bereich:ui',
  objekt: 'bereich:ui',
};

// Wörter im Titel → Bereich, in dieser Reihenfolge. Vorsichtig: ein Fehlgriff bleibt für einen Menschen liegen.
// Kein \b hinter Umlauten (JS-\b kennt nur ASCII-Buchstaben).
const WORD_AREAS = [
  [/\b(skizze|sketch|bedingung|constraint|freiheitsgrad|löser|loeser|solver|trimm|spline)/i, 'bereich:skizze'],
  [/(erzeuger|vorlage|gehäuse|gehaeuse|drehknopf|gridfinity|scharnier|bajonett|\bvase|magnet|eurorack|inlay|stempel|relief|rezept)/i, 'bereich:erzeuger'],
  [/\b(netz|mesh|zerleg|dreieck)/i, 'bereich:netz'],
  [/(boolesch|\bboolean|verrund|\bfase|fillet|chamfer|\bschale|aushöhl|push ?\/? ?pull|\bkern\b|occt|opencascade|b-?rep)/i, 'bereich:kern'],
  [/(extrud|hochzieh|abzieh|bohrung|spiegel|anordn|\bmuster|\bmessen|verschieb|\bdrehen|kontextleiste)/i, 'bereich:werkzeuge'],
  [/\b(step|stp|3mf|stl|obj|dxf|svg|import|export|speicher|projektdatei)/i, 'bereich:datei'],
  [/\b(mcp|fernsteuer|formwerk-cli|cli|agent|socket)\b/i, 'bereich:fern'],
  [/\b(install|setup|appimage|pacman|aktualisier|update|paket|windows)/i, 'bereich:paket'],
  [/(oberfläche|oberflaeche|\bpanel|\bleiste|\bknopf|button|\bmenü|\bmenue|fenster|tastatur|\btaste|kürzel|kuerzel|\bansicht|farbwelt|tooltip|dialog)/i, 'bereich:ui'],
];

const CRASH =
  /^\s*(absturz|crash)\b|abgestürzt|abgestuerzt|stürzt ab|stuerzt ab|\bfriert ein|daten ?verlust|datenverlust|\bcrash(?:es|ed)\b|\bfreezes\b|\bdata ?loss\b/i;
const FEATURE = /^\s*\[?(wunsch|idee|feature( request)?)\b/i;
const BUG_TITLE = /^\s*\[?(?:fehler|bug)\]?\s*[:\]]/i;

function repoArgs(context) {
  return { owner: context.repo.owner, repo: context.repo.repo };
}

// Die Überschriften der Formular-Felder, wie GitHub sie in den Issue-Text schreibt: heute englisch, früher deutsch.
const WAS_PASSIERT = ['What happened', 'Was ist passiert'];
const SCHRITTE = ['Steps to reproduce', 'Schritte zum Nachstellen'];

// Der Text unter einer Überschrift `## <name>` (`###` in Issue-Formularen) bis zur nächsten Überschrift. `name` darf
// auch eine Liste gleichwertiger Überschriften sein.
function section(body, name) {
  const lines = String(body || '').split('\n');
  const names = [].concat(name).join('|');
  const start = lines.findIndex((l) => new RegExp(`^#{2,3}\\s*(?:${names})\\s*$`, 'i').test(l.trim()));
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{2,3}\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

function labelNames(item) {
  return (item.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
}

function hasPriority(names) {
  return names.some((n) => n.startsWith(PRIO));
}

// Labels für ein Issue aus Titel und Text.
function classifyIssue(title, body) {
  const t = String(title || '').slice(0, 500);
  const b = String(body || '').slice(0, MAX_TEXT);
  const labels = new Set();
  if (CRASH.test(t)) {
    labels.add(BUG);
    labels.add(PRIO + 'P1'); // ein Absturz kostet Arbeit
  } else if (BUG_TITLE.test(t) || section(b, WAS_PASSIERT).trim()) {
    labels.add(BUG);
  } else if (FEATURE.test(t)) {
    labels.add(FEATURE_LABEL);
  }
  // Der Titel nennt die Funktion; ein Befehl in Backticks im Titel oder im Abschnitt „Schritte“ ist die Rückfallebene.
  let area = null;
  for (const [re, a] of WORD_AREAS) {
    if (re.test(t)) {
      area = a;
      break;
    }
  }
  if (!area) {
    const own = `${t}\n${section(b, SCHRITTE)}`;
    const m = /["`]([a-z]+)\.[a-zA-Z_][a-zA-Z_.]*["`]/.exec(own);
    area = (m && COMMAND_AREAS[m[1]]) || null;
  }
  if (area) labels.add(area);
  return [...labels];
}

// Labels für einen PR aus seinen geänderten Pfaden.
function classifyPaths(paths) {
  const labels = new Set();
  for (const p of paths) {
    for (const [re, area] of PATH_AREAS) {
      if (re.test(p)) {
        labels.add(area);
        break;
      }
    }
  }
  return [...labels].sort();
}

async function ensureLabel(github, context, name, color, description) {
  try {
    await github.rest.issues.getLabel({ ...repoArgs(context), name });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      await github.rest.issues.createLabel({ ...repoArgs(context), name, color, description });
    } catch (e2) {
      if (e2.status !== 422) throw e2; // inzwischen angelegt
    }
  }
}

async function pullPaths(github, context, number) {
  const files = await github.paginate(github.rest.pulls.listFiles, {
    ...repoArgs(context),
    pull_number: number,
    per_page: 100,
  });
  return files.map((f) => f.filename);
}

// Die Labels, die die Regeln einem Issue oder PR geben würden und die es noch nicht trägt.
async function proposal(github, context, item) {
  const current = labelNames(item);
  let wanted;
  if (item.pull_request) {
    wanted = classifyPaths(await pullPaths(github, context, item.number));
  } else {
    wanted = classifyIssue(item.title, item.body);
    if (!hasPriority(current) && !wanted.some((l) => l.startsWith(PRIO))) wanted.push(NEEDS_TRIAGE);
  }
  return wanted.filter((l) => !current.includes(l));
}

// Bereichs- und Art-Labels werden angelegt, falls sie fehlen (frisches Repo); Farben nach Gruppe.
const LABEL_COLORS = { 'bereich:': 'c5def5', 'prio:': 'd93f0b' };
async function apply(github, context, number, labels) {
  if (!labels.length) return;
  for (const name of labels) {
    if (name === NEEDS_TRIAGE) {
      await ensureLabel(github, context, NEEDS_TRIAGE, NEEDS_TRIAGE_COLOR, NEEDS_TRIAGE_DESCRIPTION);
      continue;
    }
    const prefix = Object.keys(LABEL_COLORS).find((p) => name.startsWith(p));
    const color = prefix ? LABEL_COLORS[prefix] : name === BUG ? 'd73a4a' : 'a2eeef';
    await ensureLabel(github, context, name, color, '');
  }
  await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: number, labels });
}

// issues.opened / pull_request_target.opened.
async function handleOpened({ github, context }) {
  const issue = context.payload.issue;
  const pull = context.payload.pull_request;
  const item = issue || (pull && { ...pull, pull_request: {} });
  if (!item || item.state !== 'open') return [];
  const labels = await proposal(github, context, item);
  await apply(github, context, item.number, labels);
  return labels;
}

// issues.labeled: eine Priorität beendet die Sichtung.
async function handleLabeled({ github, context }) {
  const issue = context.payload.issue;
  const label = context.payload.label;
  if (!issue || !label || !label.name.startsWith(PRIO)) return false;
  if (!labelNames(issue).includes(NEEDS_TRIAGE)) return false;
  try {
    await github.rest.issues.removeLabel({ ...repoArgs(context), issue_number: issue.number, name: NEEDS_TRIAGE });
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  return true;
}

// `/triage bereich:kern P1 fehler -wunsch`: Tokens nennen vorhandene Labels; `P1` ist kurz für `prio:P1` und
// ersetzt jede andere Priorität; ein führendes `-` entfernt.
function parseTriage(body) {
  const line = String(body || '').trimStart().split('\n')[0];
  const m = /^\/triage(\s.*)?$/.exec(line.trimEnd());
  if (!m) return null;
  const add = [];
  const remove = [];
  for (const raw of (m[1] || '').trim().split(/\s+/).filter(Boolean).slice(0, MAX_TOKENS)) {
    const minus = raw.startsWith('-');
    let name = minus ? raw.slice(1) : raw;
    if (/^p[0-3]$/i.test(name)) name = PRIO + name.toUpperCase();
    if (name) (minus ? remove : add).push(name);
  }
  return { add, remove };
}

async function isMaintainer(github, context, login) {
  if (login === context.repo.owner) return true;
  try {
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ ...repoArgs(context), username: login });
    return ['admin', 'write', 'maintain'].includes(data.permission);
  } catch (e) {
    return false;
  }
}

async function react(github, context, content) {
  await github.rest.reactions.createForIssueComment({
    ...repoArgs(context),
    comment_id: context.payload.comment.id,
    content,
  });
}

// issue_comment.created.
async function handleComment({ github, context }) {
  const { issue, comment } = context.payload;
  if (!issue || !comment || comment.user.type === 'Bot' || comment.user.login.endsWith('[bot]')) return 'skip';
  const cmd = parseTriage(comment.body);
  if (!cmd) return 'skip';
  if (!(await isMaintainer(github, context, comment.user.login))) {
    await react(github, context, 'eyes');
    return 'denied';
  }
  const known = new Set(
    (await github.paginate(github.rest.issues.listLabelsForRepo, { ...repoArgs(context), per_page: 100 })).map((l) => l.name),
  );
  const unknown = [...cmd.add, ...cmd.remove].filter((n) => !known.has(n));
  if (unknown.length) {
    await react(github, context, 'confused');
    await github.rest.issues.createComment({
      ...repoArgs(context),
      issue_number: issue.number,
      body: `Unknown label${unknown.length > 1 ? 's' : ''}: ${unknown.map((n) => '`' + n + '`').join(', ')}. Nothing changed.`,
    });
    return 'unknown';
  }
  const current = labelNames(issue);
  const remove = new Set(cmd.remove);
  if (cmd.add.some((n) => n.startsWith(PRIO))) {
    for (const n of current) if (n.startsWith(PRIO) && !cmd.add.includes(n)) remove.add(n);
  }
  if (cmd.add.length || remove.size) remove.add(NEEDS_TRIAGE);
  for (const name of remove) {
    if (!current.includes(name)) continue;
    await github.rest.issues.removeLabel({ ...repoArgs(context), issue_number: issue.number, name });
  }
  const add = cmd.add.filter((n) => !current.includes(n));
  if (add.length) await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: issue.number, labels: add });
  await react(github, context, '+1');
  return 'triage';
}

// Workflow-Start von Hand: die Regeln über alle offenen Issues und PRs ganz ohne Labels. Mit `dryRun` ändert es
// nichts und gibt zurück, was es täte.
async function backfill({ github, context, dryRun = true }) {
  const items = await github.paginate(github.rest.issues.listForRepo, {
    ...repoArgs(context),
    state: 'open',
    per_page: 100,
  });
  const plan = [];
  for (const item of items) {
    if (labelNames(item).length || item.locked) continue;
    const labels = await proposal(github, context, item);
    plan.push({ number: item.number, pull: Boolean(item.pull_request), title: item.title, labels });
    if (!dryRun) await apply(github, context, item.number, labels);
  }
  return plan;
}

module.exports = {
  NEEDS_TRIAGE,
  BUG,
  FEATURE_LABEL,
  classifyIssue,
  classifyPaths,
  ensureLabel,
  isMaintainer,
  labelNames,
  section,
  parseTriage,
  handleOpened,
  handleLabeled,
  handleComment,
  backfill,
};
