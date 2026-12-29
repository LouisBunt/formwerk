// Tests für pr-checks.js: node --test scripts/pr-checks/ (ohne Netz, mit Attrappen-Client).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pc = require('./pr-checks.js');

function attrappenCore() {
  const logs = { info: [], notice: [], failed: [], outputs: {} };
  return {
    logs,
    info: (m) => logs.info.push(m),
    notice: (m) => logs.notice.push(m),
    setFailed: (m) => logs.failed.push(m),
    setOutput: (k, v) => {
      logs.outputs[k] = v;
    },
  };
}

function attrappenGithub({ files = [], pulls = [], fehler = null } = {}) {
  return {
    paginate: async (fn, args) => (await fn(args)).data,
    rest: {
      pulls: {
        listFiles: async () => {
          if (fehler) throw fehler;
          return { data: files.map((filename) => ({ filename })) };
        },
        list: async () => {
          if (fehler) throw fehler;
          return { data: pulls };
        },
      },
    },
  };
}

function kontext(pull) {
  return {
    repo: { owner: 'LouisBunt', repo: 'formwerk' },
    payload: {
      pull_request: {
        number: 40,
        state: 'open',
        draft: false,
        labels: [],
        user: { login: 'alice', type: 'User' },
        body: '',
        ...pull,
      },
    },
  };
}

test('bereinigeText entfernt HTML-Kommentare, Codeblöcke und optional Inline-Code', () => {
  const roh = 'Text <!-- Fixes #99 -->\n```md\nFixes #88\n```\n`Fixes #77` Fixes #12';
  assert.equal(pc.bereinigeText(roh).trim(), 'Text \n\n Fixes #12');
  assert.equal(pc.bereinigeText(roh, { inlineCode: false }).trim(), 'Text \n\n`Fixes #77` Fixes #12');
});

test('leseSchliessendeIssues erkennt englische und deutsche Keywords und ignoriert fremde Repos', () => {
  const body = [
    '<!-- Fixes #1 -->',
    'Fixes #29, #3',
    'Closes LouisBunt/formwerk#15 and other/repo#999',
    'Behebt: #7 & #3',
    '```',
    'Resolves #42',
    '```',
  ].join('\n');
  assert.deepEqual(pc.leseSchliessendeIssues(body, 'LouisBunt/formwerk'), [3, 7, 15, 29]);
});

test('pruefeStandardZeile akzeptiert gültige Formen und weist fehlende/falsche ab', () => {
  assert.equal(pc.pruefeStandardZeile('Changes a default: no').status, 'nein');
  assert.equal(pc.pruefeStandardZeile('Changes a default: no – purely additive').status, 'nein');
  assert.equal(
    pc.pruefeStandardZeile('Changes a default: yes – new layout, the old behavior stays available via layout.alt').status,
    'ja',
  );
  assert.equal(
    pc.pruefeStandardZeile('Changes a default: yes – new shortcut, approved by the owner').status,
    'ja',
  );
  assert.equal(
    pc.pruefeStandardZeile('Changes a default: yes – custom note', { freigegeben: true }).status,
    'ja',
  );
  assert.equal(pc.pruefeStandardZeile('Changes a default: yes – forgot setting').status, 'ungueltig');
  assert.equal(pc.pruefeStandardZeile('Changes a default: yes – x, the old behavior stays available via <setting>').status, 'ungueltig');
  assert.equal(pc.pruefeStandardZeile('<!-- Changes a default: no -->\nNothing else').status, 'fehlt');
});

test('hatBildOderVideo erkennt Markdown-Bilder, HTML-Tags und user-attachments', () => {
  assert.equal(pc.hatBildOderVideo('![demo](https://example.com/demo.png)'), true);
  assert.equal(pc.hatBildOderVideo('<img src="https://example.com/a.png" width="400">'), true);
  assert.equal(pc.hatBildOderVideo('<video src="https://example.com/a.mp4"></video>'), true);
  assert.equal(pc.hatBildOderVideo('https://github.com/user-attachments/assets/abc-123-def'), true);
  assert.equal(pc.hatBildOderVideo('No screenshot yet; file is in docs/bilder/a.png'), false);
  assert.equal(pc.hatBildOderVideo('`![fake](https://example.com/a.png)`'), false);
});

test('brauchtBild und istNurDoku trennen sichtbare Änderungen von Doku', () => {
  assert.equal(pc.brauchtBild(['formwerk/src/app/kopf.tsx']), true);
  assert.equal(pc.brauchtBild(['formwerk/src/stil/app2.css']), true);
  assert.equal(pc.brauchtBild(['formwerk/plugins/vase/plugin.js']), true);
  assert.equal(pc.brauchtBild(['docs/bilder/demo.png']), true);
  assert.equal(pc.brauchtBild(['formwerk/src/werkzeuge/stueckliste.ts']), false);
  assert.equal(pc.istNurDoku(['README.md', 'CONTRIBUTING.md', 'docs/remote-control.md']), true);
  assert.equal(pc.istNurDoku(['README.md', 'docs/bilder/neu.png']), false);
});

test('pruefeVorherRotZeile erkennt fehlende, leere und ausgefüllte Zeilen', () => {
  assert.equal(pc.pruefeVorherRotZeile('Already red without this change: none').status, 'ok');
  assert.equal(pc.pruefeVorherRotZeile('Already red without this change: fbx-haerte on main').status, 'ok');
  assert.equal(pc.pruefeVorherRotZeile('Already red without this change:   ').status, 'leer');
  assert.equal(pc.pruefeVorherRotZeile('Nothing written here').status, 'fehlt');
});

test('findeDuplikate findet nur offene PRs mit kleinerer Nummer von anderen Autoren ohne Ausnahme-Label', () => {
  const pulls = [
    { number: 10, state: 'open', draft: true, user: { login: 'bob' }, labels: [], body: 'Fixes #29', title: 'Old claim', html_url: 'https://x/10' },
    { number: 11, state: 'open', draft: false, user: { login: 'carol' }, labels: [{ name: 'kein-duplikat' }], body: 'Fixes #29', title: 'Allowed', html_url: 'https://x/11' },
    { number: 12, state: 'open', draft: false, user: { login: 'alice' }, labels: [], body: 'Fixes #29', title: 'Own PR', html_url: 'https://x/12' },
    { number: 13, state: 'closed', draft: false, user: { login: 'dave' }, labels: [], body: 'Fixes #29', title: 'Closed', html_url: 'https://x/13' },
    { number: 50, state: 'open', draft: false, user: { login: 'eve' }, labels: [], body: 'Fixes #29', title: 'Newer', html_url: 'https://x/50' },
  ];
  const erg = pc.findeDuplikate({ nummer: 40, autor: 'alice', issues: [29], pulls, repoName: 'LouisBunt/formwerk' });
  assert.deepEqual(erg, [{ number: 10, title: 'Old claim', url: 'https://x/10', draft: true, issues: [29] }]);
});

test('pruefeDuplikat meldet Duplikat als Fehler und überspringt Ausnahme-Label', async () => {
  const pulls = [
    { number: 35, state: 'open', draft: true, user: { login: 'magixx259' }, labels: [], body: 'Fixes #29', title: 'BOM JSON', html_url: 'https://x/35' },
  ];
  const c1 = attrappenCore();
  const r1 = await pc.pruefeDuplikat({ github: attrappenGithub({ pulls }), context: kontext({ body: 'Fixes #29' }), core: c1 });
  assert.equal(r1.ok, false);
  assert.equal(c1.logs.failed.length, 1);
  assert.match(c1.logs.failed[0], /#35/);

  const c2 = attrappenCore();
  const r2 = await pc.pruefeDuplikat({
    github: attrappenGithub({ pulls }),
    context: kontext({ body: 'Fixes #29', labels: [{ name: 'kein-duplikat' }] }),
    core: c2,
  });
  assert.equal(r2.ok, true);
  assert.equal(c2.logs.failed.length, 0);
});

test('Draft-PRs erhalten bei Bild und Vorher-rot nur Hinweise, bereite PRs schlagen fehl', async () => {
  const ghUi = attrappenGithub({ files: ['formwerk/src/app/kopf.tsx'] });

  const cDraftBild = attrappenCore();
  assert.equal((await pc.pruefeBild({ github: ghUi, context: kontext({ draft: true, body: '' }), core: cDraftBild })).ok, true);
  assert.equal(cDraftBild.logs.failed.length, 0);
  assert.equal(cDraftBild.logs.notice.length, 1);

  const cReadyBild = attrappenCore();
  assert.equal((await pc.pruefeBild({ github: ghUi, context: kontext({ draft: false, body: '' }), core: cReadyBild })).ok, false);
  assert.equal(cReadyBild.logs.failed.length, 1);

  const cDraftRot = attrappenCore();
  assert.equal((await pc.pruefeVorherRot({ github: ghUi, context: kontext({ draft: true, body: '' }), core: cDraftRot })).ok, true);
  assert.equal(cDraftRot.logs.failed.length, 0);
  assert.equal(cDraftRot.logs.notice.length, 1);

  const cReadyRot = attrappenCore();
  assert.equal((await pc.pruefeVorherRot({ github: ghUi, context: kontext({ draft: false, body: '' }), core: cReadyRot })).ok, false);
  assert.equal(cReadyRot.logs.failed.length, 1);
});

test('Doku-PRs und Bots überspringen Standard-, Bild- und Vorher-rot-Prüfungen', async () => {
  const ghDoku = attrappenGithub({ files: ['README.md', 'CONTRIBUTING.md'] });
  const c1 = attrappenCore();
  assert.equal((await pc.pruefeStandard({ github: ghDoku, context: kontext({ body: '' }), core: c1 })).ok, true);
  assert.equal((await pc.pruefeVorherRot({ github: ghDoku, context: kontext({ body: '' }), core: c1 })).ok, true);
  assert.equal((await pc.pruefeBild({ github: ghDoku, context: kontext({ body: '' }), core: c1 })).ok, true);
  assert.equal(c1.logs.failed.length, 0);

  const ghBot = attrappenGithub({ files: ['formwerk/src/app/kopf.tsx'] });
  const c2 = attrappenCore();
  const botCtx = kontext({ user: { login: 'dependabot[bot]', type: 'Bot' }, body: '' });
  assert.equal((await pc.pruefeStandard({ github: ghBot, context: botCtx, core: c2 })).ok, true);
  assert.equal((await pc.pruefeBild({ github: ghBot, context: botCtx, core: c2 })).ok, true);
  assert.equal((await pc.pruefeVorherRot({ github: ghBot, context: botCtx, core: c2 })).ok, true);
  assert.equal(c2.logs.failed.length, 0);
});

test('mitRateLimit markiert 403/429 Rate-Limit-Fehler sauber', async () => {
  const core = attrappenCore();
  const gh = attrappenGithub({ fehler: Object.assign(new Error('API rate limit exceeded'), { status: 403 }) });
  const erg = await pc.mitRateLimit(pc.pruefeStandard, { github: gh, context: kontext({}), core });
  assert.deepEqual(erg, { ok: false, rateLimited: true });
  assert.equal(core.logs.outputs.rate_limited, 'true');
  assert.equal(core.logs.failed.length, 1);
});
