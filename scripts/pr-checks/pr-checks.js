// Automatische PR-Prüfungen für Formwerk (CONTRIBUTING.md, „Sending a change“):
//   1. Duplikat: kein zweiter offener PR einer anderen Person für ein Issue, das ein PR mit kleinerer Nummer schon schließt.
//   2. Standard-Zeile: `Changes a default: no | yes – <was>, the old behavior stays available via <setting>`
//      (oder `approved by the owner` / Label `owner-approved`).
//   3. Bild/Video: ein PR mit sichtbaren Änderungen (app/, stil/, plugins/, docs/bilder/) zeigt ein Bild oder Video
//      in der Beschreibung (für Draft-PRs nur Hinweis, kein Fehler).
//   4. Vorher-rot-Zeile: `Already red without this change: <Wert>` ist ausgefüllt (für Draft-PRs nur Hinweis).
// Nach dem Vorbild von SolidCraft scripts/pr-checks/pr-checks.js (MIT OR Apache-2.0). Siehe formwerk/NOTICE.
'use strict';

const AUSNAHME_LABELS = new Set(['kein-duplikat', 'not-a-duplicate']);
const FREIGABE_LABEL = 'owner-approved';
const BOT_NAMEN = new Set(['dependabot[bot]', 'github-actions[bot]', 'dependabot-preview[bot]']);

const STANDARD_HILFE =
  'Add one line to the PR description: `Changes a default: no`, or ' +
  '`Changes a default: yes – <what>, the old behavior stays available via <setting>`, or ' +
  '`Changes a default: yes – <what>, approved by the owner` (with the `owner-approved` label).';

const BILD_HILFE =
  'Add a real screenshot or short video directly in the PR description (drag it into the text box, ' +
  'not just as a file in the diff) showing the visible change, ideally before/after.';

const VORHER_ROT_HILFE =
  'Add one non-empty line to the PR description: `Already red without this change: none` ' +
  '(or list each stage that also fails on `main`, with the command and result).';

function bereinigeText(text, { inlineCode = true } = {}) {
  const sauber = String(text || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '');
  return inlineCode ? sauber.replace(/`[^`\n]*`/g, '') : sauber;
}

function leseSchliessendeIssues(text, repoName) {
  const sauber = bereinigeText(text);
  const gefunden = new Set();
  const re =
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|behebt)\b:?[ \t]+((?:(?:[\w.-]+\/[\w.-]+)?#\d+(?:[ \t]*(?:,|and|und|&)[ \t]*)?)+)/gi;
  for (const m of sauber.matchAll(re)) {
    for (const ref of m[1].matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g)) {
      if (ref[1] && repoName && ref[1].toLowerCase() !== repoName.toLowerCase()) continue;
      gefunden.add(Number(ref[2]));
    }
  }
  return [...gefunden].sort((a, b) => a - b);
}

function pruefeStandardZeile(text, { freigegeben = false } = {}) {
  const sauber = bereinigeText(text, { inlineCode: false }).replace(/\*\*/g, '');
  const m =
    sauber.match(/^[ \t]*(?:[-*][ \t]+)?Changes a default:[ \t]*(.*?)[ \t]*$/im) ||
    sauber.match(
      /^[ \t]*#{1,6}[ \t]*Changes a default[ \t]*:?[ \t]*#*[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*(?:[-*][ \t]+)?(.*?)[ \t]*$/im,
    );
  if (!m) return { status: 'fehlt' };
  const wert = m[1].replace(/\*\*/g, '').trim().replace(/^`([^`]*)`$/, '$1').trim();
  if (/^no\b[ \t]*(?:[.!]*|[\p{P}\p{S}]+[ \t]*\S.*)$/iu.test(wert)) return { status: 'nein' };
  const ja = wert.match(/^yes\b[ \t]*[\p{P}\p{S}]+[ \t]*(.+)$/iu);
  if (ja) {
    const rest = ja[1].trim();
    const einstellung = rest.match(
      /^(.*?)[ ,;]*(?:the\s+)?old (?:behaviou?r|value) (?:stays|is) (?:available|kept) (?:via|behind)(?: (?:preference|pref|setting))?[ \t]+`?([\w.:/<>-]+)`?\.?$/i,
    );
    if (einstellung && einstellung[1].trim() && !/^<.*>$/.test(einstellung[2])) {
      return { status: 'ja', detail: einstellung[1].trim(), einstellung: einstellung[2] };
    }
    const besitzer = rest.match(/^(.*?)[ ,;]*\bapproved by the owner\.?$/i);
    if (besitzer && besitzer[1].trim()) {
      return { status: 'ja', detail: besitzer[1].trim(), vomBesitzerFreigegeben: true };
    }
  }
  if (freigegeben && /^yes\b/i.test(wert)) {
    const detail = wert.replace(/^yes\b[ \t]*[\p{P}\p{S}]*[ \t]*/iu, '').replace(/[ \t.]+$/, '');
    return { status: 'ja', detail, vomBesitzerFreigegeben: true };
  }
  return { status: 'ungueltig', detail: wert };
}

function hatBildOderVideo(text) {
  const sauber = bereinigeText(text, { inlineCode: true });
  if (/!\[[^\]]*\]\(\s*(?:https?:\/\/|\/|\.?\/|user-attachments\/)[^)\s]+\s*\)/i.test(sauber)) return true;
  if (/<(?:img|video)\b[^>]*\bsrc\s*=\s*["']?[^"'>\s]+/i.test(sauber)) return true;
  if (/https?:\/\/github\.com\/user-attachments\/assets\/[\w-]+/i.test(sauber)) return true;
  return false;
}

const SICHTBARE_PFADE = [
  'formwerk/src/app/',
  'formwerk/src/stil/',
  'formwerk/plugins/',
  'docs/bilder/',
];

function brauchtBild(dateien) {
  return dateien.some((f) => SICHTBARE_PFADE.some((p) => f.startsWith(p)));
}

function pruefeVorherRotZeile(text) {
  const sauber = bereinigeText(text, { inlineCode: false }).replace(/\*\*/g, '');
  const m = sauber.match(/^[ \t]*(?:[-*][ \t]+)?Already red without this change:[ \t]*(.*?)[ \t]*$/im);
  if (!m) return { status: 'fehlt' };
  const wert = m[1].trim();
  if (!wert) return { status: 'leer' };
  return { status: 'ok', wert };
}

const DOKU_DATEI = /(^docs\/|\.md$|^LICENSE|^\.github\/ISSUE_TEMPLATE\/|^\.github\/pull_request_template\.md$)/;
function istNurDoku(dateien) {
  return dateien.length > 0 && dateien.every((f) => DOKU_DATEI.test(f) && !f.startsWith('docs/bilder/'));
}

function istBot(benutzer) {
  return !!benutzer && (benutzer.type === 'Bot' || BOT_NAMEN.has(benutzer.login) || /\[bot\]$/i.test(benutzer.login || ''));
}

function hatLabel(pull, namen) {
  const menge = Array.isArray(namen) || namen instanceof Set ? new Set(namen) : new Set([namen]);
  return (pull.labels || []).some((l) => menge.has(typeof l === 'string' ? l : l.name));
}

function findeDuplikate({ nummer, autor, issues, pulls, repoName }) {
  const aus = [];
  for (const p of pulls) {
    if (p.number >= nummer || p.state !== 'open') continue;
    if (p.user && p.user.login === autor) continue;
    if (hatLabel(p, AUSNAHME_LABELS)) continue;
    const gemeinsam = leseSchliessendeIssues(p.body, repoName).filter((n) => issues.includes(n));
    if (gemeinsam.length) {
      aus.push({
        number: p.number,
        title: p.title,
        url: p.html_url,
        draft: !!p.draft,
        issues: gemeinsam,
      });
    }
  }
  return aus.sort((a, b) => a.number - b.number);
}

function istRateLimitFehler(err) {
  const status = err && (err.status || (err.response && err.response.status));
  if (status === 429) return true;
  if (status === 403 && /rate limit|secondary rate/i.test(String((err && err.message) || ''))) return true;
  return false;
}

async function mitRateLimit(fn, ctx) {
  try {
    return await fn(ctx);
  } catch (err) {
    if (istRateLimitFehler(err)) {
      ctx.core.setOutput('rate_limited', 'true');
      ctx.core.setFailed('GitHub API rate limit reached; please re-run later.');
      return { ok: false, rateLimited: true };
    }
    throw err;
  }
}

async function ladeDateien({ github, context }, pullNummer) {
  const liste = await github.paginate(github.rest.pulls.listFiles, {
    ...context.repo,
    pull_number: pullNummer,
    per_page: 100,
  });
  return liste.map((f) => f.filename);
}

function repoVollname(context) {
  return `${context.repo.owner}/${context.repo.repo}`;
}

async function pruefeDuplikat({ github, context, core }) {
  const pull = context.payload.pull_request;
  if (!pull || pull.state !== 'open') return { ok: true, grund: 'nicht-offen' };
  if (istBot(pull.user)) return { ok: true, grund: 'bot' };
  if (hatLabel(pull, AUSNAHME_LABELS)) return { ok: true, grund: 'ausnahme-label' };
  const repoName = repoVollname(context);
  const issues = leseSchliessendeIssues(pull.body, repoName);
  if (!issues.length) {
    core.info('No closing issue references found.');
    return { ok: true, grund: 'keine-issues' };
  }
  const pulls = await github.paginate(github.rest.pulls.list, {
    ...context.repo,
    state: 'open',
    per_page: 100,
  });
  const duplikate = findeDuplikate({
    nummer: pull.number,
    autor: pull.user && pull.user.login,
    issues,
    pulls,
    repoName,
  });
  if (duplikate.length) {
    const zeilen = duplikate.map((d) => `#${d.number} (${d.issues.map((n) => `#${n}`).join(', ')})`).join('; ');
    const meldung = `A lower-numbered open PR by another author already closes the same issue(s): ${zeilen}. Close this PR or coordinate there (maintainers can add the \`kein-duplikat\` label if both are intentional).`;
    core.setFailed(meldung);
    return { ok: false, duplikate };
  }
  core.info(`No duplicate PRs found for issue(s): ${issues.map((n) => `#${n}`).join(', ')}.`);
  return { ok: true, issues };
}

async function pruefeStandard({ github, context, core }) {
  const pull = context.payload.pull_request;
  if (!pull || pull.state !== 'open') return { ok: true, grund: 'nicht-offen' };
  if (istBot(pull.user)) return { ok: true, grund: 'bot' };
  const dateien = await ladeDateien({ github, context }, pull.number);
  if (istNurDoku(dateien)) {
    core.info('Docs-only PR: skipping defaults check.');
    return { ok: true, grund: 'nur-doku' };
  }
  const ergebnis = pruefeStandardZeile(pull.body, { freigegeben: hatLabel(pull, FREIGABE_LABEL) });
  if (ergebnis.status === 'nein' || ergebnis.status === 'ja') {
    core.info(`Defaults line valid: ${ergebnis.status}`);
    return { ok: true, ergebnis };
  }
  if (pull.draft) {
    core.notice(`Draft PR – before marking ready: ${STANDARD_HILFE}`);
    return { ok: true, draft: true, ergebnis };
  }
  const grund =
    ergebnis.status === 'fehlt'
      ? 'Missing `Changes a default:` line in the PR description.'
      : `Could not parse \`Changes a default: ${ergebnis.detail}\`.`;
  core.setFailed(`${grund} ${STANDARD_HILFE}`);
  return { ok: false, ergebnis };
}

async function pruefeBild({ github, context, core }) {
  const pull = context.payload.pull_request;
  if (!pull || pull.state !== 'open') return { ok: true, grund: 'nicht-offen' };
  if (istBot(pull.user)) return { ok: true, grund: 'bot' };
  const dateien = await ladeDateien({ github, context }, pull.number);
  if (!brauchtBild(dateien)) {
    core.info('No visible UI/plugin/image paths changed: skipping screenshot check.');
    return { ok: true, grund: 'kein-ui' };
  }
  if (hatBildOderVideo(pull.body)) {
    core.info('Screenshot or video found in PR description.');
    return { ok: true };
  }
  if (pull.draft) {
    core.notice(`Draft PR touches visible UI/plugin files – remember before marking ready: ${BILD_HILFE}`);
    return { ok: true, draft: true };
  }
  core.setFailed(`PR changes visible files without a screenshot or video in the description. ${BILD_HILFE}`);
  return { ok: false };
}

async function pruefeVorherRot({ github, context, core }) {
  const pull = context.payload.pull_request;
  if (!pull || pull.state !== 'open') return { ok: true, grund: 'nicht-offen' };
  if (istBot(pull.user)) return { ok: true, grund: 'bot' };
  const dateien = await ladeDateien({ github, context }, pull.number);
  if (istNurDoku(dateien)) {
    core.info('Docs-only PR: skipping "Already red without this change" check.');
    return { ok: true, grund: 'nur-doku' };
  }
  const ergebnis = pruefeVorherRotZeile(pull.body);
  if (ergebnis.status === 'ok') {
    core.info(`"Already red without this change" filled in: ${ergebnis.wert}`);
    return { ok: true, ergebnis };
  }
  if (pull.draft) {
    core.notice(`Draft PR – before marking ready: ${VORHER_ROT_HILFE}`);
    return { ok: true, draft: true, ergebnis };
  }
  const grund =
    ergebnis.status === 'fehlt'
      ? 'Missing `Already red without this change:` line in the PR description.'
      : '`Already red without this change:` line is empty.';
  core.setFailed(`${grund} ${VORHER_ROT_HILFE}`);
  return { ok: false, ergebnis };
}

module.exports = {
  AUSNAHME_LABELS,
  FREIGABE_LABEL,
  SICHTBARE_PFADE,
  STANDARD_HILFE,
  BILD_HILFE,
  VORHER_ROT_HILFE,
  bereinigeText,
  leseSchliessendeIssues,
  pruefeStandardZeile,
  hatBildOderVideo,
  brauchtBild,
  pruefeVorherRotZeile,
  istNurDoku,
  istBot,
  findeDuplikate,
  istRateLimitFehler,
  mitRateLimit,
  pruefeDuplikat,
  pruefeStandard,
  pruefeBild,
  pruefeVorherRot,
};
