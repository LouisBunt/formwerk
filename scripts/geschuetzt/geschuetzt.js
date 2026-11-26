// Geschützte Bereiche: Ein PR, der den Skizzen-Löser (formwerk/src/loeser/, drittanbieter/skizzenloeser/), den nativen
// Kern (native/) oder das eingefrorene Kern-Protokoll (formwerk/src/kern2/protokoll.ts) ändert, bekommt das Label
// `geschuetzt` und einmal einen Hinweis-Kommentar: Änderungen dort nur nach Absprache (CONTRIBUTING.md,
// „Geschützte Bereiche“). Maintainer bleiben unberührt. Läuft über .github/workflows/geschuetzt.yml.
// Nach dem Vorbild von SolidCraft scripts/kernel-paused/kernel-paused.js (MIT OR Apache-2.0). Siehe formwerk/NOTICE.
'use strict';

const LABEL = 'geschuetzt';
const LABEL_COLOR = 'b60205';
const LABEL_DESCRIPTION = 'ändert einen geschützten Bereich (Löser, nativer Kern) – nur nach Absprache';
// Unsichtbare Marke im Hinweis: steht sie schon am PR, wird nicht noch einmal markiert (auch nicht, wenn ein
// Maintainer das Label inzwischen entfernt hat).
const MARKE = '<!-- formwerk-geschuetzt -->';

// Präfixe der geschützten Pfade; eine Datei zählt, wenn sie mit einem davon beginnt.
const GESCHUETZT = [
  'formwerk/src/loeser/',
  'drittanbieter/skizzenloeser/',
  'native/',
  'formwerk/src/kern2/protokoll.ts',
];

function geschuetzteDateien(files) {
  return files.filter((f) => GESCHUETZT.some((p) => f === p || f.startsWith(p)));
}

function hinweis(dateien) {
  // Backticks im Dateinamen würden den Code-Abschnitt beenden – ersetzt, damit kein fremdes Markdown entsteht.
  const liste = dateien.slice(0, 10).map((f) => '- `' + String(f).replace(/`/g, "'") + '`').join('\n');
  const mehr = dateien.length > 10 ? `\n- … und ${dateien.length - 10} weitere` : '';
  return [
    MARKE,
    'Danke für den PR! Er ändert einen **geschützten Bereich**:',
    '',
    liste + mehr,
    '',
    'Der Skizzen-Löser, der native Kern (fwkern, C++/OCCT) und das Kern-Protokoll werden nur nach Absprache ' +
      'geändert, weil beide Kerne (WASM und nativ) genau gleich rechnen müssen und ein Maintainer die Builds selbst prüft. ' +
      'Bitte beschreibe kurz im PR oder im zugehörigen Issue, warum die Änderung nötig ist; ein Maintainer meldet sich. ' +
      'Siehe CONTRIBUTING.md, Abschnitt „Geschützte Bereiche“.',
    '',
    '_(English: this PR touches a protected area – the sketch solver, the native kernel or the kernel protocol. ' +
      'Changes there need a maintainer\'s go-ahead first; please explain why it is needed.)_',
  ].join('\n');
}

async function canPush({ github, context }, username) {
  if (username === context.repo.owner) return true;
  try {
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ ...context.repo, username });
    return ['admin', 'maintain', 'write'].includes(data.permission);
  } catch {
    return false;
  }
}

async function ensureLabel({ github, context }) {
  try {
    await github.rest.issues.getLabel({ ...context.repo, name: LABEL });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      await github.rest.issues.createLabel({ ...context.repo, name: LABEL, color: LABEL_COLOR, description: LABEL_DESCRIPTION });
    } catch (e2) {
      if (e2.status !== 422) throw e2; // inzwischen angelegt
    }
  }
}

// Kommentare des Workflows selbst (GITHUB_TOKEN)
const BOT = 'github-actions[bot]';
const vomBot = (c) => !!c.user && c.user.login === BOT && c.user.type === 'Bot';

// pull_request_target (opened, reopened, synchronize): gibt für das Protokoll zurück, was geschah.
async function handlePull({ github, context }) {
  const pull = context.payload.pull_request;
  if (!pull || pull.state !== 'open') return 'nichts zu tun';
  const author = pull.user && pull.user.login;
  if (!author || pull.user.type === 'Bot' || author.endsWith('[bot]')) return `#${pull.number}: Bot, übergangen`;
  if ((pull.labels || []).some((l) => (typeof l === 'string' ? l : l.name) === LABEL)) return `#${pull.number}: schon markiert`;
  if (await canPush({ github, context }, author)) return `#${pull.number}: von einem Maintainer, übergangen`;
  const files = await github.paginate(github.rest.pulls.listFiles, { ...context.repo, pull_number: pull.number, per_page: 100 });
  // Auch umbenannte Dateien zählen, die aus einem geschützten Pfad heraus verschoben wurden.
  const pfade = files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));
  const dateien = [...new Set(geschuetzteDateien(pfade))];
  if (!dateien.length) return `#${pull.number}: kein geschützter Bereich`;
  const kommentare = await github.paginate(github.rest.issues.listComments, { ...context.repo, issue_number: pull.number, per_page: 100 });
  // Nur der eigene Hinweis zählt: schriebe ein Fremder die Marke selbst in einen Kommentar und legte danach geschützte
  // Dateien nach, blieben Label und Hinweis sonst aus
  if (kommentare.some((c) => vomBot(c) && String(c.body || '').startsWith(MARKE))) return `#${pull.number}: schon hingewiesen`;
  await ensureLabel({ github, context });
  await github.rest.issues.addLabels({ ...context.repo, issue_number: pull.number, labels: [LABEL] });
  await github.rest.issues.createComment({ ...context.repo, issue_number: pull.number, body: hinweis(dateien) });
  return `#${pull.number}: ${LABEL} (${dateien.length} Dateien)`;
}

module.exports = { LABEL, MARKE, GESCHUETZT, geschuetzteDateien, hinweis, handlePull };
