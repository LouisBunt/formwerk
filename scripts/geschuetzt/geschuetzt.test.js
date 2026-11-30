// Tests für geschuetzt.js: node --test scripts/geschuetzt/ (ohne Netz, mit einem aufzeichnenden Attrappen-Client).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('./geschuetzt.js');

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
      pulls: {
        listFiles: async () => ({
          data: (world.files || []).map((f) => (typeof f === 'string' ? { filename: f } : f)),
        }),
      },
      issues: {
        getLabel: async () => {
          if (world.labelMissing) throw Object.assign(new Error('nf'), { status: 404 });
          return { data: {} };
        },
        createLabel: rec('createLabel'),
        addLabels: rec('addLabels'),
        createComment: rec('comment'),
        // Kommentare des Bots als Text, fremde als { body, user }
        listComments: async () => ({
          data: (world.comments || []).map((c) => (typeof c === 'string' ? { body: c, user: { login: 'github-actions[bot]', type: 'Bot' } } : c)),
        }),
      },
    },
  };
  return { github, calls };
}
const find = (calls, n) => calls.find((c) => c[0] === n);
const pr = (login = 'alice', extra = {}) => ({
  repo,
  payload: { pull_request: { number: 12, state: 'open', labels: [], user: { login, type: 'User' }, ...extra } },
});

test('geschuetzteDateien erkennt Löser, nativen Kern und Protokoll – und nur sie', () => {
  assert.deepEqual(
    g.geschuetzteDateien([
      'formwerk/src/loeser/loeser.ts',
      'formwerk/src/loeser/wasm/skizzenloeser_bg.wasm',
      'drittanbieter/skizzenloeser/src/lib.rs',
      'native/src/boolesch.cpp',
      'formwerk/src/kern2/protokoll.ts',
      'formwerk/src/kern2/wasm/wasmkern.ts',
      'formwerk/src/skizze/loeser-anbindung.ts',
      'formwerk/native-notiz.md',
    ]),
    [
      'formwerk/src/loeser/loeser.ts',
      'formwerk/src/loeser/wasm/skizzenloeser_bg.wasm',
      'drittanbieter/skizzenloeser/src/lib.rs',
      'native/src/boolesch.cpp',
      'formwerk/src/kern2/protokoll.ts',
    ],
  );
});

test('ein fremder PR im geschützten Bereich bekommt Label und einen Hinweis', async () => {
  const { github, calls } = fake({ files: ['native/src/a.cpp', 'formwerk/src/app/x.ts'], labelMissing: true });
  assert.match(await g.handlePull({ github, context: pr() }), /geschuetzt \(1 Dateien\)/);
  assert.equal(find(calls, 'createLabel')[1].name, 'geschuetzt');
  assert.deepEqual(find(calls, 'addLabels')[1], { ...repo, issue_number: 12, labels: ['geschuetzt'] });
  const body = find(calls, 'comment')[1].body;
  assert.match(body, /`native\/src\/a\.cpp`/);
  assert.doesNotMatch(body, /formwerk\/src\/app/);
  assert.match(body, /^Thanks for the PR! It changes a \*\*protected area\*\*:/m);
  assert.match(body, /section "Protected areas"/);
});

test('lange Dateilisten werden gekürzt', () => {
  const viele = Array.from({ length: 13 }, (_, i) => `native/src/d${i}.cpp`);
  assert.match(g.hinweis(viele), /… and 3 more/);
});

test('ohne geschützte Dateien, von Maintainern, von Bots und schon markiert: nichts', async () => {
  let w = fake({ files: ['formwerk/src/app/x.ts'] });
  assert.match(await g.handlePull({ github: w.github, context: pr() }), /kein geschützter Bereich/);
  assert.equal(w.calls.length, 0);
  w = fake({ files: ['native/a.cpp'], perms: { carol: 'write' } });
  assert.match(await g.handlePull({ github: w.github, context: pr('carol') }), /Maintainer/);
  assert.match(await g.handlePull({ github: w.github, context: pr('LouisBunt') }), /Maintainer/);
  const bot = pr('dependabot[bot]');
  bot.payload.pull_request.user.type = 'Bot';
  assert.match(await g.handlePull({ github: w.github, context: bot }), /Bot/);
  assert.match(await g.handlePull({ github: w.github, context: pr('alice', { labels: [{ name: 'geschuetzt' }] }) }), /schon markiert/);
  assert.equal(w.calls.length, 0);
});

test('aus einem geschützten Pfad heraus umbenannt zählt auch', async () => {
  const { github, calls } = fake({ files: [{ filename: 'formwerk/src/skizze/loeser.ts', previous_filename: 'formwerk/src/loeser/loeser.ts' }] });
  assert.match(await g.handlePull({ github, context: pr() }), /geschuetzt \(1 Dateien\)/);
  assert.match(find(calls, 'comment')[1].body, /formwerk\/src\/loeser\/loeser\.ts/);
});

test('steht der Hinweis schon da, wird nicht erneut markiert (Label von Hand entfernt)', async () => {
  const { github, calls } = fake({ files: ['native/a.cpp'], comments: [g.MARKE + '\nDanke …'] });
  assert.match(await g.handlePull({ github, context: pr() }), /schon hingewiesen/);
  assert.equal(calls.length, 0);
});

test('die Marke im Kommentar eines Fremden zählt nicht als Hinweis – Label und Hinweis kommen trotzdem', async () => {
  for (const user of [{ login: 'alice', type: 'User' }, { login: 'github-actions[bot]', type: 'User' }, { login: 'anderer[bot]', type: 'Bot' }, undefined]) {
    const { github, calls } = fake({ files: ['native/a.cpp'], comments: [{ body: g.MARKE + '\nschon erledigt, ehrlich', user }] });
    assert.match(await g.handlePull({ github, context: pr() }), /geschuetzt \(1 Dateien\)/);
    assert.deepEqual(find(calls, 'addLabels')[1].labels, [g.LABEL]);
    assert.ok(find(calls, 'comment')[1].body.startsWith(g.MARKE));
  }
});

test('Backticks in Dateinamen bleiben im Code-Abschnitt', () => {
  const text = g.hinweis(['native/a`**fett**`.cpp']);
  assert.match(text, /- `native\/a'\*\*fett\*\*'\.cpp`/);
  assert.ok(text.startsWith(g.MARKE));
});
