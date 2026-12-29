// Tests für pr-sync.js: node --test scripts/pr-sync/ (ohne Netz, mit Attrappen-Client).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ps = require('./pr-sync.js');

const REPO = { owner: 'LouisBunt', repo: 'formwerk' };

function attrappe({ pulls = [], details = {}, compare = {}, comments = {}, updateError = null, labelMissing = false } = {}) {
  const aufrufe = [];
  const rec = (name, erg = { data: {} }) => async (args) => {
    aufrufe.push([name, args]);
    return erg;
  };
  const github = {
    paginate: async (fn, args) => (await fn(args)).data,
    rest: {
      pulls: {
        list: async () => ({ data: pulls }),
        get: async ({ pull_number }) => ({ data: details[pull_number] }),
        updateBranch: async (args) => {
          aufrufe.push(['updateBranch', args]);
          if (updateError) throw updateError;
          return { data: {} };
        },
      },
      repos: {
        compareCommitsWithBasehead: async ({ basehead }) => {
          const sha = basehead.split('...')[1];
          return { data: { behind_by: compare[sha] ?? 0 } };
        },
      },
      issues: {
        getLabel: async () => {
          if (labelMissing) throw Object.assign(new Error('not found'), { status: 404 });
          return { data: {} };
        },
        createLabel: rec('createLabel'),
        addLabels: rec('addLabels'),
        removeLabel: rec('removeLabel'),
        listComments: async ({ issue_number }) => ({ data: comments[issue_number] || [] }),
        createComment: rec('createComment'),
        updateComment: rec('updateComment'),
      },
    },
  };
  const core = {
    logs: { info: [], warning: [] },
    info: (m) => core.logs.info.push(m),
    warning: (m) => core.logs.warning.push(m),
  };
  return { github, core, context: { repo: REPO }, aufrufe };
}

function prDetail(overrides = {}) {
  return {
    number: 1,
    state: 'open',
    draft: false,
    mergeable: true,
    mergeable_state: 'behind',
    maintainer_can_modify: true,
    labels: [],
    user: { login: 'alice', type: 'User' },
    head: { ref: 'feat-a', sha: 'sha1', repo: { full_name: 'alice/formwerk' } },
    ...overrides,
  };
}

test('fertige PRs hinter main werden automatisch aktualisiert', async () => {
  const p = prDetail({ number: 42 });
  const w = attrappe({ pulls: [p], details: { 42: p }, compare: { sha1: 3 } });
  const erg = await ps.synchronisierePrs(w);
  assert.deepEqual(erg, [{ number: 42, ergebnis: 'aktualisiert', hinterher: 3 }]);
  assert.deepEqual(w.aufrufe.find((a) => a[0] === 'updateBranch')[1], {
    ...REPO,
    pull_number: 42,
    expected_head_sha: 'sha1',
  });
});

test('Draft-PRs, Bots und kein-autosync werden nicht automatisch aktualisiert', async () => {
  const draft = prDetail({ number: 1, draft: true, head: { ref: 'd', sha: 's1', repo: { full_name: 'alice/formwerk' } } });
  const bot = prDetail({ number: 2, user: { login: 'dependabot[bot]', type: 'Bot' } });
  const optOut = prDetail({ number: 3, labels: [{ name: 'kein-autosync' }] });
  const keinRecht = prDetail({ number: 4, maintainer_can_modify: false, head: { ref: 'f', sha: 's4', repo: { full_name: 'bob/formwerk' } } });
  const w = attrappe({
    pulls: [draft, bot, optOut, keinRecht],
    details: { 1: draft, 2: bot, 3: optOut, 4: keinRecht },
    compare: { s1: 2, s4: 2 },
  });
  const erg = await ps.synchronisierePrs(w);
  assert.equal(w.aufrufe.filter((a) => a[0] === 'updateBranch').length, 0);
  assert.deepEqual(erg.map((x) => x.ergebnis), ['draft-uebersprungen', 'bot-uebersprungen', 'autosync-deaktiviert', 'kein-schreibrecht']);
});

test('Konflikte legen Label konflikt und genau einen Bot-Kommentar an und aktualisieren ihn bei Bedarf', async () => {
  const k = prDetail({ number: 10, mergeable: false, mergeable_state: 'dirty', head: { ref: 'my-fix', sha: 's10', repo: { full_name: 'alice/formwerk' } } });
  const w1 = attrappe({ pulls: [k], details: { 10: k }, labelMissing: true });
  const e1 = await ps.synchronisierePrs(w1);
  assert.deepEqual(e1, [{ number: 10, ergebnis: 'konflikt-gemeldet' }]);
  assert.equal(w1.aufrufe.find((a) => a[0] === 'createLabel')[1].name, 'konflikt');
  assert.deepEqual(w1.aufrufe.find((a) => a[0] === 'addLabels')[1].labels, ['konflikt']);
  const text = w1.aufrufe.find((a) => a[0] === 'createComment')[1].body;
  assert.ok(text.startsWith(ps.MARKE));
  assert.match(text, /git merge upstream\/main/);
  assert.match(text, /my-fix/);

  // Schon gleicher Kommentar vorhanden -> kein zweiter Kommentar
  const w2 = attrappe({
    pulls: [{ ...k, labels: [{ name: 'konflikt' }] }],
    details: { 10: { ...k, labels: [{ name: 'konflikt' }] } },
    comments: { 10: [{ id: 99, body: text, user: { login: 'github-actions[bot]', type: 'Bot' } }] },
  });
  const e2 = await ps.synchronisierePrs(w2);
  assert.deepEqual(e2, [{ number: 10, ergebnis: 'konflikt-aktualisiert' }]);
  assert.equal(w2.aufrufe.filter((a) => a[0] === 'createComment').length, 0);
  assert.equal(w2.aufrufe.filter((a) => a[0] === 'updateComment').length, 0);

  // Veralteter Bot-Kommentar -> wird aktualisiert
  const w3 = attrappe({
    pulls: [{ ...k, labels: [{ name: 'konflikt' }] }],
    details: { 10: { ...k, labels: [{ name: 'konflikt' }] } },
    comments: { 10: [{ id: 77, body: ps.MARKE + '\nold text', user: { login: 'github-actions[bot]', type: 'Bot' } }] },
  });
  await ps.synchronisierePrs(w3);
  assert.equal(w3.aufrufe.filter((a) => a[0] === 'updateComment').length, 1);
  assert.equal(w3.aufrufe.find((a) => a[0] === 'updateComment')[1].comment_id, 77);
});

test('gelöster Konflikt entfernt das konflikt-Label', async () => {
  const p = prDetail({ number: 15, mergeable: true, labels: [{ name: 'konflikt' }] });
  const w = attrappe({ pulls: [p], details: { 15: p }, compare: { sha1: 0 } });
  const erg = await ps.synchronisierePrs(w);
  assert.deepEqual(erg, [{ number: 15, ergebnis: 'konflikt-geloest', hinterher: 0 }]);
  assert.equal(w.aufrufe.find((a) => a[0] === 'removeLabel')[1].name, 'konflikt');
});

test('HTTP 422 bei updateBranch bricht den Lauf nicht ab', async () => {
  const p = prDetail({ number: 20 });
  const w = attrappe({
    pulls: [p],
    details: { 20: p },
    compare: { sha1: 1 },
    updateError: Object.assign(new Error('head changed'), { status: 422 }),
  });
  const erg = await ps.synchronisierePrs(w);
  assert.deepEqual(erg, [{ number: 20, ergebnis: 'update-uebersprungen', status: 422 }]);
  assert.equal(w.core.logs.warning.length, 1);
});

test('fremder Kommentar mit der Marke verhindert echten Konflikthinweis nicht', async () => {
  const k = prDetail({ number: 30, mergeable: false, mergeable_state: 'dirty' });
  const w = attrappe({
    pulls: [k],
    details: { 30: k },
    comments: { 30: [{ id: 1, body: ps.MARKE + '\nfake', user: { login: 'alice', type: 'User' } }] },
  });
  const erg = await ps.synchronisierePrs(w);
  assert.deepEqual(erg, [{ number: 30, ergebnis: 'konflikt-gemeldet' }]);
  assert.equal(w.aufrufe.filter((a) => a[0] === 'createComment').length, 1);
});
