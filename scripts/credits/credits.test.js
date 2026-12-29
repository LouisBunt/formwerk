// Tests für credits.js: node --test scripts/credits/ (ohne Netz, rein analytische Testdaten).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cr = require('./credits.js');

const BEISPIEL_REPO = {
  name: 'formwerk',
  full_name: 'LouisBunt/formwerk',
  html_url: 'https://github.com/LouisBunt/formwerk',
  description: 'CAD for 3D printing',
  stargazers_count: 120,
  forks_count: 15,
};

const BEISPIEL_RELEASE = {
  tag_name: 'v1.6.0',
  name: 'Formwerk 1.6.0',
  html_url: 'https://github.com/LouisBunt/formwerk/releases/tag/v1.6.0',
  published_at: '2026-12-16T08:32:21Z',
};

test('berechneCredits trennt Maintainer, Community, offene PRs, Bots und rechnet Cherry-Picks fair an', () => {
  const daten = cr.berechneCredits({
    repo: BEISPIEL_REPO,
    release: BEISPIEL_RELEASE,
    owner: 'LouisBunt',
    jetzt: '2026-12-29T12:00:00Z',
    commits: [
      { sha: 'aaa', author: { login: 'LouisBunt', type: 'User', avatar_url: 'https://a/l.png', html_url: 'https://github.com/LouisBunt' }, commit: { message: 'Main commit' } },
      { sha: 'aaa', author: { login: 'LouisBunt', type: 'User' }, commit: { message: 'Duplicate sha' } },
      { sha: 'bbb', author: { login: 'rishabhdubey-jpg', type: 'User', avatar_url: 'https://a/r.png', html_url: 'https://github.com/rishabhdubey-jpg' }, commit: { message: 'Add kabelclip' } },
      { sha: 'ccc', author: { login: 'dependabot[bot]', type: 'Bot' }, commit: { message: 'Bump' } },
    ],
    pulls: [
      {
        number: 34,
        title: 'Plugin: Add cable clip',
        html_url: 'https://github.com/LouisBunt/formwerk/pull/34',
        state: 'closed',
        merged_at: '2026-12-16T09:43:10Z',
        user: { login: 'LouisBunt', type: 'User' },
      },
      {
        number: 35,
        title: 'BOM: Export JSON',
        html_url: 'https://github.com/LouisBunt/formwerk/pull/35',
        state: 'open',
        draft: true,
        merged_at: null,
        user: { login: 'magixx259', type: 'User', avatar_url: 'https://a/m.png', html_url: 'https://github.com/magixx259' },
      },
      {
        number: 40,
        title: 'Fix typo',
        html_url: 'https://github.com/LouisBunt/formwerk/pull/40',
        state: 'closed',
        merged_at: '2026-12-20T10:00:00Z',
        user: { login: 'alice', type: 'User', avatar_url: 'https://a/a.png', html_url: 'https://github.com/alice' },
      },
    ],
    prCommitsMap: {
      34: [
        { author: { login: 'rishabhdubey-jpg', type: 'User', avatar_url: 'https://a/r.png', html_url: 'https://github.com/rishabhdubey-jpg' } },
        { author: { login: 'rishabhdubey-jpg', type: 'User' } }, // Duplikat -> nur 1x zählen
        { author: { login: 'LouisBunt', type: 'User' } },
      ],
    },
    issues: [
      { number: 1, title: 'Bug report', html_url: 'https://github.com/LouisBunt/formwerk/issues/1', state: 'open', user: { login: 'bob', type: 'User', html_url: 'https://github.com/bob' } },
      { number: 35, title: 'PR disguised as issue', pull_request: {}, user: { login: 'magixx259', type: 'User' } },
    ],
  });

  assert.equal(daten.maintainer.login, 'LouisBunt');
  assert.equal(daten.maintainer.commits, 1); // dedupliziert
  assert.equal(daten.maintainer.mergedPrs.length, 1);

  // Community-Sortierung: PRs > Commits > Issues > Login
  assert.deepEqual(daten.mitwirkende.map((c) => c.login), ['rishabhdubey-jpg', 'alice', 'bob']);
  assert.equal(daten.mitwirkende[0].mergedPrs.length, 1); // via cherry-pick in PR #34
  assert.equal(daten.mitwirkende[0].commits, 1);
  assert.equal(daten.mitwirkende[0].score, 13); // 1*10 + 1*3 + 0
  assert.equal(daten.mitwirkende[1].mergedPrs.length, 1);
  assert.equal(daten.mitwirkende[1].score, 10);
  assert.equal(daten.mitwirkende[2].issues.length, 1);
  assert.equal(daten.mitwirkende[2].score, 1);

  // Offener PR landet unter inArbeit, nicht als gemergter Community-Eintrag
  assert.equal(daten.inArbeit.length, 1);
  assert.equal(daten.inArbeit[0].author, 'magixx259');
  assert.equal(daten.inArbeit[0].draft, true);
  assert.equal(daten.gesamt.mitwirkendeAnzahl, 3);
  assert.equal(daten.gesamt.mergedPrsGesamt, 2);
  assert.equal(daten.gesamt.issuesGesamt, 1);
  assert.equal(daten.gesamt.stars, 120);
});

test('formatiereReadmeBlock und aktualisiereReadmeText sind idempotent und sicher', () => {
  const daten = cr.berechneCredits({
    repo: BEISPIEL_REPO,
    owner: 'LouisBunt',
    jetzt: '2026-12-29T12:00:00Z',
    commits: [{ sha: '1', author: { login: 'LouisBunt', type: 'User' }, commit: { message: 'init' } }],
    pulls: [
      {
        number: 5,
        title: 'Table | pipe\nnewline',
        html_url: 'https://github.com/LouisBunt/formwerk/pull/5',
        merged_at: '2026-12-10T00:00:00Z',
        user: { login: 'alice', type: 'User' },
      },
      {
        number: 6,
        title: 'Open WIP',
        html_url: 'https://github.com/LouisBunt/formwerk/pull/6',
        state: 'open',
        draft: true,
        user: { login: 'magixx259', type: 'User' },
      },
    ],
  });
  const block = cr.formatiereReadmeBlock(daten, { pagesUrl: 'https://louisbunt.github.io/formwerk/' });
  assert.ok(block.startsWith(cr.START_MARKE));
  assert.ok(block.endsWith(cr.END_MARKE));
  assert.match(block, /Table \\\| pipe newline/);
  assert.match(block, /@alice/);
  assert.match(block, /@magixx259/);

  const alt = '# Formwerk\n\nIntro\n\n## License\n\nMIT\n';
  const einmal = cr.aktualisiereReadmeText(alt, block);
  const zweimal = cr.aktualisiereReadmeText(einmal, block);
  assert.equal(einmal, zweimal);
  assert.ok(einmal.indexOf('## Credits') < einmal.indexOf('## License'));
});

test('baueProjektSeite escapet Nutzereingaben gegen XSS und enthält Lavender-Tokens & Bilder', () => {
  const xssTitle = '<script>alert("xss")</script>';
  const daten = cr.berechneCredits({
    repo: BEISPIEL_REPO,
    release: BEISPIEL_RELEASE,
    owner: 'LouisBunt',
    jetzt: '2026-12-29T12:00:00Z',
    commits: [{ sha: '1', author: { login: 'LouisBunt', type: 'User' }, commit: { message: 'init' } }],
    pulls: [
      {
        number: 7,
        title: xssTitle,
        html_url: 'javascript:alert(1)',
        merged_at: '2026-12-10T00:00:00Z',
        user: { login: 'eve', type: 'User', avatar_url: 'https://a/e.png', html_url: 'https://github.com/eve' },
      },
    ],
  });
  const html = cr.baueProjektSeite(daten, { repoOwner: 'LouisBunt', repoName: 'formwerk' });
  assert.doesNotMatch(html, /<script>alert\("xss"\)<\/script>/);
  assert.doesNotMatch(html, /javascript:alert\(1\)/);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.match(html, /#5a4cff/);
  assert.match(html, /bilder\/demo-corexy\.gif/);
  assert.match(html, /bilder\/icon\.png/);
  assert.match(html, /Download v1\.6\.0/);
  assert.match(html, /id="leaderboard"/);
  assert.match(html, /https:\/\/louisbuntprojektsite\.com\//);
});
