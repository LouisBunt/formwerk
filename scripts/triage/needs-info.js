// `braucht-info`: ein kurzer, von Hand geschriebener Fehlerbericht ohne Schritte zum Nachstellen wird einmal danach
// gefragt. Die Antwort des Meldenden (oder eine Bearbeitung, die sie nachreicht) nimmt das Label wieder ab; die
// tägliche Runde schließt, was INFO_DAYS lang unbeantwortet bleibt. Läuft über .github/workflows/triage.yml.
// Portiert von SolidCraft scripts/triage/needs-info.js (https://github.com/tangency-labs/solidcraft, MIT OR Apache-2.0),
// angepasst an Formwerk. Siehe formwerk/NOTICE.
'use strict';

const { ensureLabel, isMaintainer, labelNames, section, FEATURE_LABEL } = require('./triage.js');

const LABEL = 'braucht-info';
const LABEL_COLOR = 'd4c5f9';
const LABEL_DESCRIPTION = 'wartet auf Schritte zum Nachstellen vom Meldenden';
const INFO_DAYS = 14;
const DAY = 24 * 3600 * 1000;
const MAX_TEXT = 20000;

// Wünsche, Fragen und Pläne stellt niemand nach.
const NOT_A_BUG =
  /^\s*\[?(wunsch|idee|feature|frage|plan|aufräumen|refactor|tracker)\b|feature request|vorschlag|\?\s*$|^\s*(wie|warum|wieso|kann man|gibt es|how|why)\b/i;
// So lang beschreibt ein Bericht, was passiert ist; nur kürzere werden gefragt.
const SHORT = 300;
// Anhänge: hochgeladene Dateien, Projekt (.3mf) und Austauschformate, Rezept- oder Stapel-JSON.
const ATTACHMENT = /user-attachments\/|\.(3mf|step|stp|stl|obj|dxf|svg|brep)\b|rezept[^\s]*\.json|stapel[^\s]*\.json/i;
// Ein Befehl oder eine Fern-Methode in Backticks (`koerper.verrunden`, `formwerk_stapel`).
const COMMAND = /["`]([a-z]+\.[a-zA-Z_][a-zA-Z_.]*|formwerk_[a-z_]+)["`]/;
const VERSION = /\b\d+\.\d+\.\d+\b|\b[0-9a-f]{7,40}\b/i;

// Was einem Fehlerbericht fehlt: [] wenn er nachstellbar ist.
function missing(title, body) {
  const t = String(title || '');
  const b = String(body || '').slice(0, MAX_TEXT).replace(/<!--[\s\S]*?-->/g, '');
  if (NOT_A_BUG.test(t) || b.replace(/\s+/g, ' ').trim().length >= SHORT) return [];
  const steps = `${section(b, 'Schritte zum Nachstellen')}\n${section(b, 'Schritte')}\n${section(b, 'Steps to reproduce')}`;
  const reproducible =
    steps.replace(/\s+/g, '').length >= 30 || ATTACHMENT.test(b) || COMMAND.test(b) || /^\s*1[.)]\s/m.test(b);
  if (reproducible) return [];
  const asks = ['steps'];
  if (!VERSION.test(`${t}\n${b}`)) asks.push('version');
  return asks;
}

function askBody(asks) {
  const lines = ['Danke für den Bericht! Zum Nachstellen fehlt uns noch etwas:'];
  lines.push(
    '- **Schritte zum Nachstellen**: was du geklickt oder getippt hast, der Reihe nach. Bei einem bestimmten ' +
      'Projekt hilft die `.3mf`-Datei (oder ein kleines Beispiel, das den Fehler zeigt).',
  );
  if (asks.includes('version')) lines.push('- **Formwerk-Version** (steht im Startfenster und im Menü) und dein Betriebssystem.');
  lines.push(
    '',
    `Antworte hier oder ergänze das Issue, dann geht es zurück in die Sichtung. Ohne Antwort innerhalb von ${INFO_DAYS} Tagen ` +
      'wird es geschlossen; du kannst es jederzeit wieder öffnen.',
    '',
    `_(English: please add steps to reproduce${asks.includes('version') ? ' and the Formwerk version' : ''}. ` +
      `Without a reply within ${INFO_DAYS} days this issue is closed; reopen it any time.)_`,
  );
  return lines.join('\n');
}

// Was der Meldende von `issue` gefragt wird, oder [] (Issues von Maintainern und Bots werden nie gefragt).
async function asksFor(github, context, issue, cache) {
  if (issue.state !== 'open' || issue.pull_request || issue.locked) return [];
  const names = labelNames(issue);
  if (names.includes(LABEL) || names.includes(FEATURE_LABEL)) return []; // das Wunsch-Formular setzt `wunsch`
  const asks = missing(issue.title, issue.body);
  if (!asks.length || !issue.user || issue.user.type === 'Bot') return [];
  const login = issue.user.login;
  if (!cache.has(login)) cache.set(login, await isMaintainer(github, context, login));
  return cache.get(login) ? [] : asks;
}

async function ask(github, context, issue, asks) {
  await ensureLabel(github, context, LABEL, LABEL_COLOR, LABEL_DESCRIPTION);
  await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: issue.number, labels: [LABEL] });
  await github.rest.issues.createComment({ ...repoArgs(context), issue_number: issue.number, body: askBody(asks) });
}

function repoArgs(context) {
  return { owner: context.repo.owner, repo: context.repo.repo };
}

// issues.opened.
async function handleOpened({ github, context }) {
  const issue = context.payload.issue;
  if (!issue) return false;
  const asks = await asksFor(github, context, issue, new Map());
  if (!asks.length) return false;
  await ask(github, context, issue, asks);
  return true;
}

// Workflow-Start von Hand: dieselbe Frage an offene Issues von vor dem Bot. Mit `dryRun` ändert es nichts.
async function backfill({ github, context, dryRun = true }) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...repoArgs(context),
    state: 'open',
    per_page: 100,
  });
  const cache = new Map();
  const plan = [];
  for (const issue of issues) {
    const asks = await asksFor(github, context, issue, cache);
    if (!asks.length) continue;
    plan.push({ number: issue.number, title: issue.title, asks });
    if (!dryRun) await ask(github, context, issue, asks);
  }
  return plan;
}

async function clear(github, context, number) {
  try {
    await github.rest.issues.removeLabel({ ...repoArgs(context), issue_number: number, name: LABEL });
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

// issue_comment.created / issues.edited: der Meldende hat geantwortet.
async function handleReply({ github, context }) {
  const { issue, comment } = context.payload;
  if (!issue || !labelNames(issue).includes(LABEL)) return false;
  const author = issue.user && issue.user.login;
  const actor = comment ? comment.user.login : context.payload.sender && context.payload.sender.login;
  if (!author || actor !== author) return false;
  if (!comment && missing(issue.title, issue.body).length) return false; // Bearbeitung ohne Schritte
  await clear(github, context, issue.number);
  return true;
}

// Wann das Label zuletzt gesetzt wurde (Timeline); sonst die letzte Änderung des Issues.
async function labeledAt(github, context, issue) {
  const events = await github.paginate(github.rest.issues.listEventsForTimeline, {
    ...repoArgs(context),
    issue_number: issue.number,
    per_page: 100,
  });
  let at = null;
  for (const ev of events) if (ev.event === 'labeled' && ev.label && ev.label.name === LABEL) at = ev.created_at;
  return new Date(at || issue.updated_at).getTime();
}

// Die tägliche Runde: schließt, was INFO_DAYS lang auf den Meldenden gewartet hat.
async function sweep({ github, context, now = Date.now() }) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...repoArgs(context),
    state: 'open',
    labels: LABEL,
    per_page: 100,
  });
  const closed = [];
  for (const issue of issues) {
    if (issue.pull_request || issue.locked) continue;
    if (now - (await labeledAt(github, context, issue)) < INFO_DAYS * DAY) continue;
    await github.rest.issues.createComment({
      ...repoArgs(context),
      issue_number: issue.number,
      body:
        'Vorerst geschlossen: ohne mehr Einzelheiten können wir das nicht nachstellen. Öffne es mit Schritten zum ' +
        'Nachstellen wieder, dann geht es weiter. _(Closed for now: reopen it with steps to reproduce.)_',
    });
    await github.rest.issues.update({
      ...repoArgs(context),
      issue_number: issue.number,
      state: 'closed',
      state_reason: 'not_planned',
    });
    closed.push(issue.number);
  }
  return closed;
}

module.exports = { LABEL, missing, handleOpened, handleReply, sweep, backfill };
