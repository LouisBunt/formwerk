// Tests für needs-info.js: node --test scripts/triage/ (ohne Netz, mit einem aufzeichnenden Attrappen-Client).
// Portiert von SolidCraft scripts/triage/needs-info.test.js (MIT OR Apache-2.0).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const info = require('./needs-info.js');

const repo = { owner: 'LouisBunt', repo: 'formwerk' };
const NOW = Date.parse('2026-11-06T12:00:00Z');
const DAY = 24 * 3600 * 1000;
const ago = (ms) => new Date(NOW - ms).toISOString();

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
      issues: {
        getLabel: async () => ({ data: {} }),
        createLabel: rec('createLabel'),
        addLabels: rec('addLabels'),
        removeLabel: rec('removeLabel'),
        createComment: rec('comment'),
        update: rec('update'),
        listForRepo: async () => ({ data: world.issues || [] }),
        listEventsForTimeline: async () => ({ data: world.timeline || [] }),
      },
    },
  };
  return { github, calls };
}
const find = (calls, n) => calls.find((c) => c[0] === n);
const labels = (names) => names.map((name) => ({ name }));
const long = 'x'.repeat(400);

test('missing: kurze Berichte ohne Schritte werden gefragt, ohne Version auch danach', () => {
  assert.deepEqual(info.missing('Schale geht nicht', 'Das Schalen funktioniert nicht.'), ['steps', 'version']);
  assert.deepEqual(info.missing('Schale geht nicht', 'Kaputt in 1.0.0.'), ['steps']);
});

test('missing: nachstellbare, lange und Nicht-Fehler-Issues bleiben in Ruhe', () => {
  assert.deepEqual(info.missing('Schale reißt', '### Schritte zum Nachstellen\n1. Quader 20 mm\n2. Schale 2 mm nach innen'), []);
  assert.deepEqual(info.missing('Shell tears', '### Steps to reproduce\nBox 20 × 20 × 20 mm, then shell 2 mm inward'), []);
  assert.deepEqual(info.missing('Schale reißt', 'siehe projekt.3mf im Anhang'), []);
  assert.deepEqual(info.missing('Schale reißt', 'mit `koerper.schale` und 2 mm'), []);
  assert.deepEqual(info.missing('Stapel bricht ab', 'über `formwerk_stapel`'), []);
  assert.deepEqual(info.missing('Schale reißt', '1. Quader\n2. Schale'), []);
  assert.deepEqual(info.missing('Schale reißt', long), []);
  assert.deepEqual(info.missing('Wunsch: Gewinde', 'bitte'), []);
  assert.deepEqual(info.missing('[Idee] Gewinde', 'bitte'), []);
  assert.deepEqual(info.missing('Wie zeichne ich ein Sechseck?', ''), []);
  assert.deepEqual(info.missing('Kann man Gewinde schneiden', ''), []);
});

const opened = (title, body, login = 'meldender') => ({
  repo,
  payload: { issue: { number: 4, state: 'open', title, body, labels: [], user: { login, type: 'User' } } },
});

test('ein dünner neuer Bericht wird beschriftet und einmal gefragt', async () => {
  const { github, calls } = fake();
  assert.equal(await info.handleOpened({ github, context: opened('Schale kaputt', 'geht nicht') }), true);
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['braucht-info']);
  const body = find(calls, 'comment')[1].body;
  assert.match(body, /^Thanks for the report!/);
  assert.match(body, /\*\*Steps to reproduce\*\*/);
  assert.match(body, /\*\*Formwerk version\*\*/);
  assert.match(body, /within 14 days/);
  assert.match(body, /reopen it at any time/);
});

test('Notizen von Maintainern werden nie gefragt', async () => {
  const w = fake({ perms: { carol: 'write' } });
  assert.equal(await info.handleOpened({ github: w.github, context: opened('Schale kaputt', 'x', 'carol') }), false);
  assert.equal(w.calls.length, 0);
});

const reply = (login, { comment = true, body = 'x', issueLabels = ['braucht-info'] } = {}) => ({
  repo,
  payload: {
    issue: { number: 4, title: 'Schale kaputt', body, labels: labels(issueLabels), user: { login: 'meldender' } },
    ...(comment ? { comment: { user: { login } } } : { sender: { login } }),
  },
});

test('die Antwort des Meldenden nimmt braucht-info ab, die eines anderen nicht', async () => {
  let w = fake();
  assert.equal(await info.handleReply({ github: w.github, context: reply('meldender') }), true);
  assert.equal(find(w.calls, 'removeLabel')[1].name, 'braucht-info');
  w = fake();
  assert.equal(await info.handleReply({ github: w.github, context: reply('zuschauer') }), false);
  w = fake();
  assert.equal(await info.handleReply({ github: w.github, context: reply('meldender', { issueLabels: [] }) }), false);
  assert.equal(w.calls.length, 0);
});

test('eine Bearbeitung nimmt braucht-info erst mit Schritten ab', async () => {
  let w = fake();
  assert.equal(await info.handleReply({ github: w.github, context: reply('meldender', { comment: false, body: 'immer noch kaputt' }) }), false);
  w = fake();
  const fixed = reply('meldender', { comment: false, body: '### Schritte zum Nachstellen\n1. Quader 20 mm\n2. Schale 2 mm nach innen' });
  assert.equal(await info.handleReply({ github: w.github, context: fixed }), true);
});

test('die Runde schließt nach 14 Tagen und lässt jüngere offen', async () => {
  const issue = { number: 4, locked: false, updated_at: ago(30 * DAY), labels: labels(['braucht-info']) };
  const labeled = (at) => ({ event: 'labeled', label: { name: 'braucht-info' }, created_at: at });
  let w = fake({ issues: [issue], timeline: [labeled(ago(15 * DAY))] });
  assert.deepEqual(await info.sweep({ github: w.github, context: { repo }, now: NOW }), [4]);
  assert.deepEqual(find(w.calls, 'update')[1], { ...repo, issue_number: 4, state: 'closed', state_reason: 'not_planned' });
  assert.match(find(w.calls, 'comment')[1].body, /^Closed for now: .*Reopen it with steps to reproduce/);
  w = fake({ issues: [issue], timeline: [labeled(ago(20 * DAY)), labeled(ago(3 * DAY))] });
  assert.deepEqual(await info.sweep({ github: w.github, context: { repo }, now: NOW }), []);
  assert.equal(w.calls.length, 0);
});

test('backfill fragt offene dünne Berichte einmal, der Probelauf schreibt nichts', async () => {
  const issues = [
    { number: 1, state: 'open', title: 'Schale kaputt', body: 'nö', labels: [], user: { login: 'a', type: 'User' } },
    { number: 2, state: 'open', title: 'Schale kaputt', body: 'nö', labels: labels(['braucht-info']), user: { login: 'a' } },
    { number: 3, state: 'open', title: 'x', body: 'nö', labels: [], pull_request: {}, user: { login: 'a' } },
  ];
  let w = fake({ issues });
  const plan = await info.backfill({ github: w.github, context: { repo }, dryRun: true });
  assert.deepEqual(plan.map((p) => p.number), [1]);
  assert.equal(w.calls.length, 0);
  w = fake({ issues });
  await info.backfill({ github: w.github, context: { repo }, dryRun: false });
  assert.equal(find(w.calls, 'addLabels')[1].issue_number, 1);
});

test('ein Issue aus dem Wunsch-Formular wird nie nach Schritten gefragt', async () => {
  const { github, calls } = fake();
  const ctx = opened('Dark grid', '### What would you like to do\nwork at night');
  ctx.payload.issue.labels = labels(['wunsch']);
  assert.equal(await info.handleOpened({ github, context: ctx }), false);
  assert.equal(calls.length, 0);
});
