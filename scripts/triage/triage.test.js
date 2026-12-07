// Tests für triage.js: node --test scripts/triage/ (ohne Netz, mit einem aufzeichnenden Attrappen-Client).
// Portiert von SolidCraft scripts/triage/triage.test.js (MIT OR Apache-2.0).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const triage = require('./triage.js');

const repo = { owner: 'LouisBunt', repo: 'formwerk' };

function fake(world = {}) {
  const calls = [];
  const rec = (name) => async (args) => {
    calls.push([name, args]);
    return { data: {} };
  };
  const github = {
    paginate: async (fn, args) => (await fn(args)).data,
    rest: {
      repos: {
        getCollaboratorPermissionLevel: async ({ username }) => ({
          data: { permission: (world.perms || {})[username] || 'none' },
        }),
      },
      pulls: { listFiles: async () => ({ data: (world.files || []).map((filename) => ({ filename })) }) },
      reactions: { createForIssueComment: rec('react') },
      issues: {
        getLabel: async () => {
          if (world.labelMissing) throw Object.assign(new Error('nf'), { status: 404 });
          return { data: {} };
        },
        createLabel: rec('createLabel'),
        addLabels: rec('addLabels'),
        removeLabel: rec('removeLabel'),
        createComment: rec('comment'),
        listForRepo: async () => ({ data: world.items || [] }),
        listLabelsForRepo: async () => ({
          data: (world.labels || ['fehler', 'wunsch', 'bereich:kern', 'prio:P1', 'prio:P2', 'ungesichtet']).map((name) => ({ name })),
        }),
      },
    },
  };
  return { github, calls };
}

const find = (calls, n) => calls.find((c) => c[0] === n);
const all = (calls, n) => calls.filter((c) => c[0] === n);
const labels = (names) => names.map((name) => ({ name }));

test('classifyIssue: Fehler-Formular und Bereich aus dem Titel', () => {
  assert.deepEqual(triage.classifyIssue('Fehler: Verrunden an der Bohrung schlägt fehl', ''), ['fehler', 'bereich:kern']);
  assert.deepEqual(triage.classifyIssue('Skizze verliert Bedingung', '### Was ist passiert\nweg'), ['fehler', 'bereich:skizze']);
  assert.deepEqual(triage.classifyIssue('Gehäuse-Deckel passt nicht', ''), ['bereich:erzeuger']);
  assert.deepEqual(triage.classifyIssue('STL-Export dreht das Teil', ''), ['bereich:datei']);
  assert.deepEqual(triage.classifyIssue('STL zerlegen: Dübel fehlen', ''), ['bereich:netz']);
  assert.deepEqual(triage.classifyIssue('MCP: formwerk_stapel bricht ab', ''), ['bereich:fern']);
  assert.deepEqual(triage.classifyIssue('Setup bricht unter Windows ab', ''), ['bereich:paket']);
  assert.deepEqual(triage.classifyIssue('Tooltip bleibt hängen', ''), ['bereich:ui']);
});

test('classifyIssue: englisches Fehler-Formular (Titel „Bug:“, Abschnitt „What happened“)', () => {
  assert.deepEqual(triage.classifyIssue('Bug: Fillet on the hole fails', ''), ['fehler', 'bereich:kern']);
  assert.deepEqual(triage.classifyIssue('[Bug] Fillet on the hole fails', ''), ['fehler', 'bereich:kern']);
  assert.deepEqual(triage.classifyIssue('Sketch loses constraint', '### What happened\ngone'), ['fehler', 'bereich:skizze']);
  assert.deepEqual(triage.classifyIssue('Bugfix ideas', ''), []);
});

test('classifyIssue: der Drehknopf ist ein Erzeuger, kein Knopf der Oberfläche', () => {
  assert.deepEqual(triage.classifyIssue('Drehknopf: Rillen zu flach', ''), ['bereich:erzeuger']);
});

test('classifyIssue: Abstürze sind P1-Fehler', () => {
  assert.deepEqual(triage.classifyIssue('Absturz beim Öffnen einer 3MF', ''), ['fehler', 'prio:P1', 'bereich:datei']);
  assert.deepEqual(triage.classifyIssue('Formwerk ist beim Schalen abgestürzt', ''), ['fehler', 'prio:P1', 'bereich:kern']);
  assert.deepEqual(triage.classifyIssue('Crash when opening a 3MF', ''), ['fehler', 'prio:P1', 'bereich:datei']);
  assert.deepEqual(triage.classifyIssue('Formwerk crashed while exporting STL', ''), ['fehler', 'prio:P1', 'bereich:datei']);
  assert.deepEqual(triage.classifyIssue('Bug: app freezes on a large fillet', ''), ['fehler', 'prio:P1', 'bereich:kern']);
  assert.deepEqual(triage.classifyIssue('Data loss after a power failure', ''), ['fehler', 'prio:P1']);
});

test('classifyIssue: der Befehl aus den Schritten ist die Rückfallebene', () => {
  const body = '### Schritte zum Nachstellen\n1. `koerper.verrunden` mit 3 mm\n### Version\n1.0.0';
  assert.deepEqual(triage.classifyIssue('Fehler: falsches Ergebnis', body), ['fehler', 'bereich:werkzeuge']);
  const en = '### Steps to reproduce\n1. `koerper.verrunden` with 3 mm\n### Formwerk version and operating system\n1.2.0';
  assert.deepEqual(triage.classifyIssue('Bug: wrong result', en), ['fehler', 'bereich:werkzeuge']);
});

test('section versteht eine Liste gleichwertiger Überschriften', () => {
  const body = '### What happened\nweg\n### Steps to reproduce\n1. x\n### Bilder\nnichts';
  assert.equal(triage.section(body, ['Was ist passiert', 'What happened']).trim(), 'weg');
  assert.equal(triage.section(body, 'Steps to reproduce').trim(), '1. x');
  assert.equal(triage.section(body, ['Schritte zum Nachstellen']), '');
});

test('classifyIssue: Wünsche und Unpassendes', () => {
  assert.deepEqual(triage.classifyIssue('Wunsch: Gewinde als Vorlage', ''), ['wunsch', 'bereich:erzeuger']);
  assert.deepEqual(triage.classifyIssue('Feature request: dark grid', ''), ['wunsch']);
  assert.deepEqual(triage.classifyIssue('Wunschliste', ''), []);
  assert.deepEqual(triage.classifyIssue('Aufräumen mit Typen', 'Worte'), []);
  assert.deepEqual(triage.classifyIssue(undefined, undefined), []);
});

test('classifyPaths ordnet geänderte Dateien Bereichen zu', () => {
  assert.deepEqual(
    triage.classifyPaths([
      'native/src/boolesch.cpp',
      'formwerk/src/kern2/protokoll.ts',
      'formwerk/src/app/ui/Band.tsx',
      'formwerk/scripts/vase-test.ts',
      'formwerk/e2e/vase.spec.ts',
      'README.md',
      '.github/workflows/ci.yml',
    ]),
    ['bereich:infra', 'bereich:kern', 'bereich:tests', 'bereich:ui'],
  );
  assert.deepEqual(triage.classifyPaths(['formwerk/src/loeser/loeser.ts']), ['bereich:skizze']);
  assert.deepEqual(triage.classifyPaths(['formwerk/src/fern/mcp.ts', 'formwerk/electron/fern/methoden.cjs']), ['bereich:fern']);
  assert.deepEqual(triage.classifyPaths(['formwerk/electron/updater.cjs', 'formwerk/scripts/release.mjs']), ['bereich:paket']);
  assert.deepEqual(triage.classifyPaths(['docs/plugins.md', 'skills/formwerk-plugins/SKILL.md']), ['bereich:infra']);
  assert.deepEqual(triage.classifyPaths(['formwerk/plugins/vase/plugin.js']), ['bereich:erzeuger']);
  assert.deepEqual(triage.classifyPaths(['formwerk/package-lock.json']), []);
});

test('parseTriage', () => {
  assert.deepEqual(triage.parseTriage('/triage bereich:kern p1 -wunsch'), {
    add: ['bereich:kern', 'prio:P1'],
    remove: ['wunsch'],
  });
  assert.deepEqual(triage.parseTriage('/triage'), { add: [], remove: [] });
  assert.equal(triage.parseTriage('/triaged'), null);
  assert.equal(triage.parseTriage('bitte /triage'), null);
  assert.equal(triage.parseTriage('/triage ' + 'fehler '.repeat(50)).add.length, 10);
});

test('ein neues Issue bekommt seine Labels plus ungesichtet; fehlende Labels werden angelegt', async () => {
  const { github, calls } = fake({ labelMissing: true });
  const issue = { number: 5, state: 'open', title: 'Fehler: Schale reißt auf', body: '', labels: [] };
  assert.deepEqual(await triage.handleOpened({ github, context: { repo, payload: { issue } } }), [
    'fehler',
    'bereich:kern',
    'ungesichtet',
  ]);
  assert.deepEqual(all(calls, 'createLabel').map((c) => c[1].name), ['fehler', 'bereich:kern', 'ungesichtet']);
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['fehler', 'bereich:kern', 'ungesichtet']);
});

test('ein neues Issue behält seine Labels und braucht mit Priorität kein ungesichtet', async () => {
  const { github, calls } = fake();
  const issue = { number: 5, state: 'open', title: 'Absturz: x', body: '', labels: labels(['fehler']) };
  assert.deepEqual(await triage.handleOpened({ github, context: { repo, payload: { issue } } }), ['prio:P1']);
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['prio:P1']);
});

test('ein neuer PR wird nach Pfaden sortiert und bekommt nie ungesichtet', async () => {
  const { github, calls } = fake({ files: ['formwerk/src/skizze/bedingungen.ts'] });
  const pull_request = { number: 9, state: 'open', title: 'Skizze: x', body: '', labels: [] };
  assert.deepEqual(await triage.handleOpened({ github, context: { repo, payload: { pull_request } } }), ['bereich:skizze']);
  assert.deepEqual(find(calls, 'addLabels')[1], { ...repo, issue_number: 9, labels: ['bereich:skizze'] });
});

test('eine Priorität nimmt ungesichtet ab', async () => {
  const { github, calls } = fake();
  const issue = { number: 5, labels: labels(['ungesichtet', 'prio:P2']) };
  assert.equal(await triage.handleLabeled({ github, context: { repo, payload: { issue, label: { name: 'prio:P2' } } } }), true);
  assert.equal(find(calls, 'removeLabel')[1].name, 'ungesichtet');
  const other = fake();
  assert.equal(await triage.handleLabeled({ github: other.github, context: { repo, payload: { issue, label: { name: 'fehler' } } } }), false);
  assert.equal(other.calls.length, 0);
});

const comment = (body, login = 'carol', issueLabels = []) => ({
  repo,
  payload: {
    issue: { number: 5, labels: labels(issueLabels) },
    comment: { id: 1, body, user: { login, type: 'User' } },
  },
});

test('/triage eines Maintainers setzt Labels, ersetzt die Priorität und nimmt ungesichtet ab', async () => {
  const { github, calls } = fake({ perms: { carol: 'write' } });
  const ctx = comment('/triage bereich:kern P1', 'carol', ['prio:P2', 'ungesichtet', 'fehler']);
  assert.equal(await triage.handleComment({ github, context: ctx }), 'triage');
  assert.deepEqual(all(calls, 'removeLabel').map((c) => c[1].name).sort(), ['prio:P2', 'ungesichtet']);
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['bereich:kern', 'prio:P1']);
  assert.equal(find(calls, 'react')[1].content, '+1');
});

test('/triage von Fremden oder mit unbekanntem Label ändert nichts', async () => {
  let w = fake();
  assert.equal(await triage.handleComment({ github: w.github, context: comment('/triage fehler', 'mallory') }), 'denied');
  assert.equal(find(w.calls, 'addLabels'), undefined);
  w = fake({ perms: { carol: 'admin' } });
  assert.equal(await triage.handleComment({ github: w.github, context: comment('/triage bereich:nix') }), 'unknown');
  assert.equal(find(w.calls, 'addLabels'), undefined);
  assert.equal(find(w.calls, 'comment')[1].body, 'Unknown label: `bereich:nix`. Nothing changed.');
  w = fake({ perms: { carol: 'admin' } });
  assert.equal(await triage.handleComment({ github: w.github, context: comment('/triage bereich:nix -foo') }), 'unknown');
  assert.equal(find(w.calls, 'comment')[1].body, 'Unknown labels: `bereich:nix`, `foo`. Nothing changed.');
});

test('der Besitzer des Repos darf immer /triage', async () => {
  const { github, calls } = fake();
  assert.equal(await triage.handleComment({ github, context: comment('/triage fehler', 'LouisBunt') }), 'triage');
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['fehler']);
});

test('Bots und andere Kommentare werden übergangen', async () => {
  const { github, calls } = fake();
  const bot = comment('/triage fehler');
  bot.payload.comment.user = { login: 'x[bot]', type: 'Bot' };
  assert.equal(await triage.handleComment({ github, context: bot }), 'skip');
  assert.equal(await triage.handleComment({ github, context: comment('hallo') }), 'skip');
  assert.equal(calls.length, 0);
});

test('backfill fasst nur unbeschriftete an, der Probelauf schreibt nichts', async () => {
  const items = [
    { number: 1, title: 'Fehler: Extrudieren klappt nicht', body: '', labels: [] },
    { number: 2, title: 'Schon sortiert', body: '', labels: labels(['fehler']) },
    { number: 3, title: 'x', body: '', labels: [], pull_request: {} },
  ];
  let w = fake({ items, files: ['formwerk/src/export/stl.ts'] });
  const plan = await triage.backfill({ github: w.github, context: { repo }, dryRun: true });
  assert.deepEqual(
    plan.map((p) => [p.number, p.labels]),
    [
      [1, ['fehler', 'bereich:werkzeuge', 'ungesichtet']],
      [3, ['bereich:datei']],
    ],
  );
  assert.equal(w.calls.length, 0);
  w = fake({ items, files: ['formwerk/src/export/stl.ts'] });
  await triage.backfill({ github: w.github, context: { repo }, dryRun: false });
  assert.deepEqual(all(w.calls, 'addLabels').map((c) => c[1].issue_number), [1, 3]);
});
