// Tests für claim.js: node --test scripts/claim/ (ohne Netz, mit einem aufzeichnenden Attrappen-Client).
// Portiert von SolidCraft scripts/claim/claim.test.js (MIT OR Apache-2.0).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const claim = require('./claim.js');

const NOW = Date.parse('2026-10-16T12:00:00Z');
const H = 3600 * 1000;
const ago = (ms) => new Date(NOW - ms).toISOString();

// A fake github-script client that records writes. `world` describes the repo.
function fake(world = {}) {
  const calls = [];
  const rec = (name) => async (args) => {
    calls.push([name, args]);
    if (world.fail && world.fail[name]) throw Object.assign(new Error(name), { status: world.fail[name] });
    return { data: {} };
  };
  const github = {
    paginate: async (fn, args) => (await fn(args)).data,
    rest: {
      repos: {
        getCollaboratorPermissionLevel: async ({ username }) => {
          const permission = (world.perms || {})[username] || 'none';
          return { data: { permission } };
        },
        getCommit: async () => ({ data: { commit: { committer: { date: world.pushed || ago(H) } } } }),
      },
      pulls: { get: async () => ({ data: { head: { sha: 'abc' }, ...(world.prUpdated && { updated_at: world.prUpdated }) } }) },
      reactions: { createForIssueComment: rec('react') },
      issues: {
        getLabel: async () => {
          if (world.labelMissing) throw Object.assign(new Error('nf'), { status: 404 });
          return { data: {} };
        },
        createLabel: rec('createLabel'),
        addLabels: rec('addLabels'),
        removeLabel: rec('removeLabel'),
        addAssignees: rec('addAssignees'),
        removeAssignees: rec('removeAssignees'),
        createComment: rec('comment'),
        listForRepo: async () => ({ data: world.issues || [] }),
        // wie GitHub: ein Issue der Liste lässt sich auch einzeln laden (die Runde lädt jedes frisch)
        get: async ({ issue_number }) => {
          const found = (world.byNumber || {})[issue_number] || (world.issues || []).find((i) => i.number === issue_number);
          if (!found) throw Object.assign(new Error('nf'), { status: 404 });
          return { data: found };
        },
        listEventsForTimeline: async () => ({ data: world.timeline || [] }),
      },
    },
  };
  return { github, calls };
}

const names = (calls) => calls.map((c) => c[0]);
const find = (calls, n) => calls.find((c) => c[0] === n);
const labeled = (at) => ({ event: 'labeled', label: { name: 'in Arbeit' }, created_at: at });
const said = (body, login = 'github-actions[bot]') => ({ event: 'commented', body, user: { login } });
const pr = (number, login = 'other', state = 'open', extra = {}) => ({
  event: 'cross-referenced',
  source: { issue: {
    number, state, pull_request: {}, user: { login },
    title: 'Work (#7)', body: '', repository: { full_name: 'LouisBunt/formwerk' },
    ...extra,
  } },
});

function ctx(body, { assignees = [], labels = [], user = 'alice', extra = {} } = {}) {
  return {
    repo: { owner: 'LouisBunt', repo: 'formwerk' },
    payload: {
      issue: {
        number: 7,
        state: 'open',
        locked: false,
        updated_at: ago(1000 * H),
        assignees: assignees.map((login) => ({ login })),
        labels: labels.map((name) => ({ name })),
        ...extra,
      },
      comment: { id: 99, body, user: { login: user, type: 'User' } },
    },
  };
}

test('parseCommand', () => {
  assert.equal(claim.parseCommand('/claim'), 'claim');
  assert.equal(claim.parseCommand('  /claim please'), 'claim');
  assert.equal(claim.parseCommand('/unclaim'), 'unclaim');
  assert.equal(claim.parseCommand('/claimed'), null);
  assert.equal(claim.parseCommand('I would /claim this'), null);
  assert.equal(claim.parseCommand(undefined), null);
});

test('claim on a free issue assigns, labels, reacts and replies', async () => {
  const { github, calls } = fake({ labelMissing: true });
  assert.equal(await claim.handleComment({ github, context: ctx('/claim'), now: NOW }), 'claim');
  assert.deepEqual(find(calls, 'addAssignees')[1].assignees, ['alice']);
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['in Arbeit']);
  assert.equal(find(calls, 'createLabel')[1].color, 'fbca04');
  assert.equal(find(calls, 'react')[1].content, '+1');
  assert.match(find(calls, 'comment')[1].body, /^Claimed by @alice\. Please open a draft PR referencing #7 within 72 h/);
});

test('claim still labels and replies when assignment is refused', async () => {
  const { github, calls } = fake({ fail: { addAssignees: 422 } });
  await claim.handleComment({ github, context: ctx('/claim'), now: NOW });
  assert.ok(find(calls, 'addLabels'));
  assert.match(find(calls, 'comment')[1].body, /@alice/);
});

test('claim by the current claimant is a quiet thumbs up', async () => {
  const { github, calls } = fake();
  await claim.handleComment({ github, context: ctx('/claim', { assignees: ['alice'], labels: ['in Arbeit'] }), now: NOW });
  assert.deepEqual(names(calls), ['react']);
});

test('claim on an issue claimed by someone else names them and when it lapses', async () => {
  const { github, calls } = fake({ timeline: [labeled(ago(10 * H))] });
  await claim.handleComment({ github, context: ctx('/claim', { assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(calls, 'react')[1].content, 'eyes');
  const body = find(calls, 'comment')[1].body;
  assert.match(body, /@bob/);
  assert.match(body, /2026-10-19 02:00 UTC/); // 10 h ago + 72 h
  assert.equal(find(calls, 'addAssignees'), undefined);
});

test('a lapsed claim is taken over', async () => {
  const { github, calls } = fake({ timeline: [labeled(ago(100 * H))] });
  await claim.handleComment({ github, context: ctx('/claim', { assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.deepEqual(find(calls, 'removeAssignees')[1].assignees, ['bob']);
  assert.deepEqual(find(calls, 'addAssignees')[1].assignees, ['alice']);
});

test('a claim with a recent PR is not taken over', async () => {
  const { github, calls } = fake({ timeline: [labeled(ago(100 * H)), pr(50, 'bob')], pushed: ago(2 * H) });
  await claim.handleComment({ github, context: ctx('/claim', { assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(calls, 'addAssignees'), undefined);
});

test('a maintainer\'s claim is never taken over', async () => {
  const { github, calls } = fake({ timeline: [labeled(ago(500 * H))], perms: { carol: 'write' } });
  await claim.handleComment({ github, context: ctx('/claim', { assignees: ['carol'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(calls, 'addAssignees'), undefined);
  assert.equal(find(calls, 'react')[1].content, 'eyes');
});

test('an unclaimed issue with someone else\'s open PR points at the PR', async () => {
  const { github, calls } = fake({ timeline: [pr(42, 'bob')] });
  await claim.handleComment({ github, context: ctx('/claim'), now: NOW });
  assert.equal(find(calls, 'addAssignees'), undefined);
  assert.match(find(calls, 'comment')[1].body, /#42/);
});

test('a body cross-reference does not block a comment claim', async () => {
  const { github, calls } = fake({
    timeline: [pr(42, 'bob', 'open', { title: 'Another fix (#8)', body: 'Not in this PR: #7.' })],
  });
  await claim.handleComment({ github, context: ctx('/claim'), now: NOW });
  assert.deepEqual(find(calls, 'addAssignees')?.[1].assignees, ['alice']);
  assert.match(find(calls, 'comment')[1].body, /^Claimed by @alice/);
});

test('bots, locked issues, closed issues, PRs and other comments are ignored', async () => {
  const { github, calls } = fake();
  const bot = ctx('/claim');
  bot.payload.comment.user = { login: 'dependabot[bot]', type: 'Bot' };
  assert.equal(await claim.handleComment({ github, context: bot, now: NOW }), 'skip');
  assert.equal(await claim.handleComment({ github, context: ctx('/claim', { extra: { locked: true } }), now: NOW }), 'skip');
  assert.equal(await claim.handleComment({ github, context: ctx('/claim', { extra: { state: 'closed' } }), now: NOW }), 'skip');
  assert.equal(await claim.handleComment({ github, context: ctx('/claim', { extra: { pull_request: {} } }), now: NOW }), 'skip');
  assert.equal(await claim.handleComment({ github, context: ctx('hello'), now: NOW }), 'skip');
  assert.equal(calls.length, 0);
});

test('unclaim by the claimant releases', async () => {
  const { github, calls } = fake();
  await claim.handleComment({ github, context: ctx('/unclaim', { assignees: ['alice'], labels: ['in Arbeit'] }), now: NOW });
  assert.deepEqual(find(calls, 'removeAssignees')[1].assignees, ['alice']);
  assert.equal(find(calls, 'removeLabel')[1].name, 'in Arbeit');
});

test('unclaim by a maintainer releases, by a stranger does not', async () => {
  let w = fake({ perms: { carol: 'admin' } });
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'carol', assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.ok(find(w.calls, 'removeLabel'));
  w = fake();
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'mallory', assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(w.calls, 'removeLabel'), undefined);
  assert.equal(find(w.calls, 'react')[1].content, 'eyes');
});

test('unclaim by a claimant the bot could not assign releases, by a stranger does not', async () => {
  const timeline = [labeled(ago(5 * H)), said('Claimed by @alice through #50. The claim expires after 14 days without a push.')];
  let w = fake({ timeline });
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(w.calls, 'removeLabel')[1].name, 'in Arbeit');
  assert.equal(find(w.calls, 'removeAssignees'), undefined);
  assert.equal(find(w.calls, 'react')[1].content, '+1');
  w = fake({ timeline });
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'mallory', labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(w.calls, 'removeLabel'), undefined);
  assert.match(find(w.calls, 'comment')[1].body, /Only the person who claimed this or a maintainer can release it/);
  w = fake({ timeline, perms: { carol: 'write' } });
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'carol', labels: ['in Arbeit'] }), now: NOW });
  assert.ok(find(w.calls, 'removeLabel'));
});

test('only the bot\'s latest claim reply, before any release or assignment, names the claimant', async () => {
  const cases = [
    [said('Claimed by @mallory.', 'mallory')], // not the bot
    [said('Claimed by @mallory.'), { event: 'unlabeled', label: { name: 'in Arbeit' } }, labeled(ago(H))], // released since
    [said('Claimed by @mallory.'), said('Claimed by @bob.')], // taken over
    [said('Beansprucht von @mallory.'), said('Claimed by @bob.')], // taken over (older German reply first)
  ];
  for (const timeline of cases) {
    const w = fake({ timeline });
    await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'mallory', labels: ['in Arbeit'] }), now: NOW });
    assert.equal(find(w.calls, 'removeLabel'), undefined);
  }
  const w = fake({ timeline: [said('Claimed by @mallory.')] }); // someone is assigned since
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'mallory', assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(w.calls, 'removeLabel'), undefined);
});

test('unclaim on an owner-assigned issue works only for the owner', async () => {
  let w = fake();
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'carol', assignees: ['LouisBunt'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(w.calls, 'removeLabel'), undefined);
  w = fake();
  await claim.handleComment({ github: w.github, context: ctx('/unclaim', { user: 'LouisBunt', assignees: ['LouisBunt'], labels: ['in Arbeit'] }), now: NOW });
  assert.ok(find(w.calls, 'removeLabel'));
});

const issue = (number, assignees = ['bob']) => ({
  number,
  state: 'open',
  locked: false,
  updated_at: ago(1000 * H),
  assignees: assignees.map((login) => ({ login })),
  labels: [{ name: 'in Arbeit' }],
});
const repo = { owner: 'LouisBunt', repo: 'formwerk' };

test('sweep releases a claim older than 72 h with no PR', async () => {
  const { github, calls } = fake({ issues: [issue(7)], timeline: [labeled(ago(80 * H))] });
  assert.deepEqual(await claim.sweep({ github, context: { repo }, now: NOW }), [7]);
  assert.ok(find(calls, 'removeLabel'));
  assert.deepEqual(find(calls, 'removeAssignees')[1].assignees, ['bob']);
  assert.match(find(calls, 'comment')[1].body, /free again/);
});

test('sweep keeps a young claim and a claim with a fresh PR, using the latest label time', async () => {
  let w = fake({ issues: [issue(7)], timeline: [labeled(ago(100 * H)), labeled(ago(5 * H))] });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), []);
  w = fake({ issues: [issue(7)], timeline: [labeled(ago(500 * H)), pr(9)], pushed: ago(3 * 24 * H) });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), []);
});

test('sweep releases a claim whose PR has been idle for 14 days', async () => {
  const w = fake({ issues: [issue(7)], timeline: [labeled(ago(500 * H)), pr(9)], pushed: ago(15 * 24 * H) });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), [7]);
  assert.match(find(w.calls, 'comment')[1].body, /Nothing has been pushed for 14 days/);
});

test('a commit dated into the future does not extend a claim: the PR\'s last recorded change counts', async () => {
  const future = new Date(NOW + 365 * 24 * H).toISOString();
  // letzter festgehaltener Stand am PR vor 15 Tagen, der Commit behauptet ein Datum in einem Jahr
  const w = fake({ issues: [issue(7)], timeline: [labeled(ago(500 * H)), pr(9)], pushed: future, prUpdated: ago(15 * 24 * H) });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), [7]);
  // ein ehrliches, frisches Datum zählt wie bisher
  const frisch = fake({ issues: [issue(7)], timeline: [labeled(ago(500 * H)), pr(9)], pushed: ago(2 * H), prUpdated: ago(H) });
  assert.deepEqual(await claim.sweep({ github: frisch.github, context: { repo }, now: NOW }), []);
});

test('two /claim in a row: the second run sees the fresh issue, not the stale event payload', async () => {
  // Stand auf GitHub nach dem ersten /claim (bob); das Ereignis des zweiten Kommentars (alice) kennt ihn noch nicht
  const jetzt = { number: 7, state: 'open', locked: false, assignees: [{ login: 'bob' }], labels: [{ name: 'in Arbeit' }] };
  const { github, calls } = fake({ byNumber: { 7: jetzt }, timeline: [labeled(ago(H))] });
  await claim.handleComment({ github, context: ctx('/claim'), now: NOW });
  assert.equal(find(calls, 'addAssignees'), undefined, 'alice bekommt das vergebene Issue nicht');
  assert.equal(find(calls, 'react')[1].content, 'eyes');
  assert.match(find(calls, 'comment')[1].body, /^@bob already claimed this\./);
  // und umgekehrt: laut Ereignis vergeben, inzwischen frei → der Anspruch geht durch
  const frei = fake({ byNumber: { 7: { number: 7, state: 'open', locked: false, assignees: [], labels: [] } } });
  await claim.handleComment({ github: frei.github, context: ctx('/claim', { assignees: ['bob'], labels: ['in Arbeit'] }), now: NOW });
  assert.deepEqual(find(frei.calls, 'addAssignees')[1].assignees, ['alice']);
  // inzwischen geschlossen: nichts
  const zu = fake({ byNumber: { 7: { number: 7, state: 'closed', locked: false, assignees: [], labels: [] } } });
  await claim.handleComment({ github: zu.github, context: ctx('/claim'), now: NOW });
  assert.deepEqual(zu.calls, []);
  // /unclaim nach einer Übernahme: laut Ereignis hält alice, inzwischen hält carol – alice gibt nichts Fremdes frei
  const uebernommen = fake({ byNumber: { 7: { number: 7, state: 'open', locked: false, assignees: [{ login: 'carol' }], labels: [{ name: 'in Arbeit' }] } } });
  await claim.handleComment({ github: uebernommen.github, context: ctx('/unclaim', { assignees: ['alice'], labels: ['in Arbeit'] }), now: NOW });
  assert.equal(find(uebernommen.calls, 'removeAssignees'), undefined);
  assert.equal(find(uebernommen.calls, 'removeLabel'), undefined);
});

test('sweep ignores a closed PR', async () => {
  const w = fake({ issues: [issue(7)], timeline: [labeled(ago(80 * H)), pr(9, 'other', 'closed')] });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), [7]);
});

test('an incidental PR mention does not extend a claim past 72 hours', async () => {
  const w = fake({
    issues: [issue(7)],
    timeline: [labeled(ago(80 * H)), pr(9, 'bob', 'open', { title: 'Other work', body: 'See #7.' })],
    pushed: ago(H),
  });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), [7]);
  assert.match(find(w.calls, 'comment')[1].body, /No draft PR arrived within 72 h/);
});

test('sweep never touches owner- or maintainer-claimed issues', async () => {
  const w = fake({
    issues: [issue(1, ['LouisBunt']), issue(2, ['carol']), issue(3, ['bob', 'carol'])],
    timeline: [labeled(ago(900 * H))],
    perms: { carol: 'write' },
  });
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), []);
  assert.equal(w.calls.length, 0);
});

test('sweep is idempotent: a released issue is no longer listed', async () => {
  const world = { issues: [issue(7)], timeline: [labeled(ago(80 * H))] };
  const w = fake(world);
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), [7]);
  world.issues = [];
  assert.deepEqual(await claim.sweep({ github: w.github, context: { repo }, now: NOW }), []);
});

test('referencedIssues reads the title and closing keywords, capped', () => {
  assert.deepEqual(claim.referencedIssues('Fillet: chain (#123)', 'Fixes #9, closes: #10, see #11'), [123, 9, 10]);
  assert.deepEqual(claim.referencedIssues('no refs', 'mentions #4 only'), []);
  assert.deepEqual(claim.referencedIssues('#1 #2 #3 #4 #5 #6 #7', ''), [1, 2, 3, 4, 5]);
  assert.deepEqual(claim.referencedIssues(undefined, null), []);
});

const openIssue = (number, assignees = [], labels = []) => ({
  number,
  state: 'open',
  locked: false,
  assignees: assignees.map((login) => ({ login })),
  labels: labels.map((name) => ({ name })),
});
const pullCtx = (number, title, body = '', login = 'alice') => ({
  repo,
  payload: { pull_request: { number, state: 'open', title, body, user: { login, type: 'User' } } },
});

test('a PR referencing a free issue claims it for the author', async () => {
  const { github, calls } = fake({ byNumber: { 7: openIssue(7) } });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), [7]);
  assert.deepEqual(find(calls, 'addAssignees')[1], { ...repo, issue_number: 7, assignees: ['alice'] });
  assert.deepEqual(find(calls, 'addLabels')[1].labels, ['in Arbeit']);
  assert.match(find(calls, 'comment')[1].body, /^Claimed by @alice through #50\. The claim expires after 14 days without a push\.$/);
});

test('a PR on an issue someone else holds comments on the PR and changes nothing', async () => {
  const { github, calls } = fake({ byNumber: { 7: openIssue(7, ['bob'], ['in Arbeit']) } });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), []);
  assert.equal(find(calls, 'addAssignees'), undefined);
  const c = find(calls, 'comment')[1];
  assert.equal(c.issue_number, 50);
  assert.match(c.body, /@bob/);
});

test('the lowest-numbered open PR wins an unrecorded claim', async () => {
  const { github, calls } = fake({
    byNumber: { 7: openIssue(7) },
    timeline: [pr(45, 'carol'), pr(42, 'bob')],
  });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), []);
  assert.match(find(calls, 'comment')[1].body, /^#42 claimed #7 first \(the open PR with the lowest number wins\)/);
});

test('a PR mentioning an issue outside its claim does not block the actual fix', async () => {
  const { github, calls } = fake({
    byNumber: { 6608: openIssue(6608) },
    timeline: [pr(6381, 'bob', 'open', {
      title: 'Cylinder reference edges (#6380)',
      body: 'Closes #6380.\n\n## Not in this PR\n\nCanvas value boxes are tracked by #6608.',
    })],
  });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(6661, 'Canvas boxes (#6608)') }), [6608]);
  assert.deepEqual(find(calls, 'addAssignees')[1].assignees, ['alice']);
  assert.equal(find(calls, 'comment')[1].issue_number, 6608);
});

test('a closing keyword in the older PR body still reserves the issue', async () => {
  const { github, calls } = fake({
    byNumber: { 7: openIssue(7) },
    timeline: [pr(42, 'bob', 'open', { title: 'Earlier fix', body: 'Resolves #7.' })],
  });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), []);
  assert.match(find(calls, 'comment')[1].body, /^#42 claimed #7 first \(the open PR with the lowest number wins\)/);
  assert.equal(find(calls, 'addAssignees'), undefined);
});

test('a PR in another repository cannot reserve a local issue with the same number', async () => {
  const { github, calls } = fake({
    byNumber: { 7: openIssue(7) },
    timeline: [pr(42, 'bob', 'open', {
      repository: { full_name: 'someone/other-project' },
      body: 'Fixes #7. Related: LouisBunt/formwerk#7.',
    })],
  });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), [7]);
  assert.deepEqual(find(calls, 'addAssignees')[1].assignees, ['alice']);
});

test('the claimant\'s own PR just makes sure the label is there', async () => {
  const { github, calls } = fake({ byNumber: { 7: openIssue(7, ['alice']) } });
  assert.deepEqual(await claim.handlePull({ github, context: pullCtx(50, 'Thing (#7)') }), []);
  assert.deepEqual(names(calls), ['addLabels']);
});

test('PRs from bots, references to PRs, closed and missing issues are ignored', async () => {
  const w = fake({
    byNumber: { 7: { ...openIssue(7), pull_request: {} }, 8: { ...openIssue(8), state: 'closed' } },
  });
  assert.deepEqual(await claim.handlePull({ github: w.github, context: pullCtx(50, 'x (#7) (#8) (#9)') }), []);
  const bot = pullCtx(51, 'x (#1)');
  bot.payload.pull_request.user = { login: 'dependabot[bot]', type: 'Bot' };
  assert.deepEqual(await claim.handlePull({ github: w.github, context: bot }), []);
  assert.equal(w.calls.length, 0);
});

test('referencedIssues versteht auch deutsche Schließwörter', () => {
  assert.deepEqual(claim.referencedIssues('Fase an Bögen', 'Behebt #12, schließt #13'), [12, 13]);
  assert.deepEqual(claim.referencedIssues('x', 'verschließt #14 nicht'), []);
});

test('recordedClaimant liest nur die eigene Antwort des Bots', () => {
  assert.equal(claim.recordedClaimant([said('Claimed by @alice. Please …')]), 'alice');
  assert.equal(claim.recordedClaimant([said('Claimed by @alice.', 'alice')]), null);
  // Antworten aus der Zeit vor der Umstellung auf Englisch gelten weiter
  assert.equal(claim.recordedClaimant([said('Beansprucht von @alice. Bitte …')]), 'alice');
  assert.equal(claim.recordedClaimant([said('Beansprucht von @alice.', 'alice')]), null);
  assert.equal(claim.recordedClaimant([said('Beansprucht von @alice.'), said('Claimed by @bob through #9.')]), 'bob');
  assert.equal(claim.recordedClaimant([said('Thanks! Claimed by @alice.')]), null);
});

test('referencedIssues versteht alle englischen Schließwörter, wie GitHub sie kennt', () => {
  for (const word of ['close', 'closes', 'closed', 'fix', 'fixes', 'fixed', 'resolve', 'resolves', 'resolved']) {
    assert.deepEqual(claim.referencedIssues('x', `${word} #21`), [21], word);
    assert.deepEqual(claim.referencedIssues('x', `${word[0].toUpperCase()}${word.slice(1)} #22`), [22], word);
  }
  assert.deepEqual(claim.referencedIssues('x', 'Fixes: #23'), [23]);
  assert.deepEqual(claim.referencedIssues('x', 'FIXES #24'), [24]);
  assert.deepEqual(claim.referencedIssues('x', '## Issue\n\nIssue: Fixes #25\n- Closes #26'), [25, 26]);
  // nur mit eigenem Schlüsselwort und als ganzes Wort; ein anderes Repo zählt nicht
  assert.deepEqual(claim.referencedIssues('x', 'Fixes #27 and #28'), [27]);
  assert.deepEqual(claim.referencedIssues('x', 'prefixes #29, unfixed #30, Fixes LouisBunt/formwerk#31'), []);
});

// PR-Ereignis mit Absender und, bei „edited“, dem alten Titel/Text
const pullEvent = (action, pull, { changes = {}, sender = pull.user } = {}) => ({
  repo,
  eventName: 'pull_request_target',
  payload: { action, pull_request: { state: 'open', ...pull }, changes, sender },
});
const alice = { login: 'alice', type: 'User' };

test('targets: ein Kommentar mit /claim oder /unclaim betrifft genau sein Issue, alles andere nichts', async () => {
  const { github } = fake();
  const c = (body, extra) => ({ ...ctx(body, extra), eventName: 'issue_comment' });
  assert.deepEqual(await claim.targets({ github, context: c('/claim') }), [7]);
  assert.deepEqual(await claim.targets({ github, context: c('/unclaim') }), [7]);
  assert.deepEqual(await claim.targets({ github, context: c('danke') }), []);
  assert.deepEqual(await claim.targets({ github, context: c('/claim', { extra: { pull_request: {} } }) }), []);
  assert.deepEqual(await claim.targets({ github, context: c('/claim', { extra: { state: 'closed' } }) }), []);
  const bot = c('/claim');
  bot.payload.comment.user = { login: 'renovate[bot]', type: 'Bot' };
  assert.deepEqual(await claim.targets({ github, context: bot }), []);
});

test('targets: ein geöffneter PR betrifft alle Issues mit Bezug, die Runde alle beanspruchten', async () => {
  const { github } = fake({ issues: [issue(3), { ...issue(4), pull_request: {} }, { ...issue(5), locked: true }, issue(6)] });
  const opened = pullEvent('opened', { number: 50, title: 'Ding (#7)', body: 'Fixes #8', user: alice });
  assert.deepEqual(await claim.targets({ github, context: opened }), [7, 8]);
  assert.deepEqual(await claim.targets({ github, context: { ...opened, payload: { ...opened.payload, action: 'reopened' } } }), [7, 8]);
  assert.deepEqual(await claim.targets({ github, context: { repo, eventName: 'schedule', payload: {} } }), [3, 6]);
  assert.deepEqual(await claim.targets({ github, context: { repo, eventName: 'workflow_dispatch', payload: {} } }), [3, 6]);
});

test('targets: die Runde nimmt höchstens MAX_SWEEP Issues, die ältesten zuerst', async () => {
  const many = Array.from({ length: claim.MAX_SWEEP + 5 }, (_, i) => issue(i + 1));
  const calls = [];
  const { github } = fake({ issues: many });
  const list = github.rest.issues.listForRepo;
  github.rest.issues.listForRepo = async (args) => (calls.push(args), list(args));
  const got = await claim.targets({ github, context: { repo, eventName: 'schedule', payload: {} } });
  assert.equal(got.length, claim.MAX_SWEEP);
  assert.deepEqual(got.slice(0, 2), [1, 2]);
  assert.equal(calls[0].labels, 'in Arbeit');
  assert.equal(calls[0].direction, 'asc');
});

test('edited: nur ein neu hinzugekommener Bezug zählt, Bearbeitungen durch Bots nie', () => {
  const pull = { number: 50, title: 'Ding (#7)', body: 'Fixes #7\nCloses #8', user: alice };
  // #8 kam mit dieser Bearbeitung in den Text
  assert.deepEqual(claim.pullTargets(pullEvent('edited', pull, { changes: { body: { from: 'Fixes #7' } } }).payload), [8]);
  // der Titel bekam den Bezug nachträglich
  assert.deepEqual(claim.pullTargets(pullEvent('edited', { ...pull, body: '' }, { changes: { title: { from: 'Ding' } } }).payload), [7]);
  // nur das Ziel-Branch geändert oder Text ohne neuen Bezug: nichts
  assert.deepEqual(claim.pullTargets(pullEvent('edited', pull, { changes: { base: { ref: { from: 'alt' } } } }).payload), []);
  assert.deepEqual(claim.pullTargets(pullEvent('edited', pull, { changes: { body: { from: 'Closes #8\nFixes #7' } } }).payload), []);
  // ein Bot ergänzt den Text (etwa eine Review-Zusammenfassung): nichts
  const bot = { login: 'coderabbitai[bot]', type: 'Bot' };
  assert.deepEqual(claim.pullTargets(pullEvent('edited', pull, { changes: { body: { from: '' } }, sender: bot }).payload), []);
  // ein Maintainer ergänzt den Bezug für den Autor: zählt
  assert.deepEqual(claim.pullTargets(pullEvent('edited', pull, { changes: { body: { from: '' } }, sender: { login: 'carol', type: 'User' } }).payload), [8]);
  // geschlossene PRs und PRs von Bots: nie
  assert.deepEqual(claim.pullTargets(pullEvent('opened', { ...pull, state: 'closed' }).payload), []);
  assert.deepEqual(claim.pullTargets(pullEvent('opened', { ...pull, user: bot }).payload), []);
});

test('ein nachträglich ergänzter Bezug beansprucht das Issue, eine weitere Bearbeitung meldet nichts doppelt', async () => {
  const w = fake({ byNumber: { 7: openIssue(7) } });
  const edited = pullEvent('edited', { number: 50, title: 'Ding (#7)', body: '', user: alice }, { changes: { title: { from: 'Ding' } } });
  assert.deepEqual(await claim.handlePull({ github: w.github, context: edited }), [7]);
  assert.deepEqual(find(w.calls, 'addAssignees')[1].assignees, ['alice']);
  assert.match(find(w.calls, 'comment')[1].body, /^Claimed by @alice through #50/);
  // dieselbe Bearbeitung noch einmal (Titel unverändert, nur Text): kein Aufruf
  const again = fake({ byNumber: { 7: openIssue(7, ['bob'], ['in Arbeit']) } });
  const textOnly = pullEvent('edited', { number: 50, title: 'Ding (#7)', body: 'mehr Text', user: alice }, { changes: { body: { from: '' } } });
  assert.deepEqual(await claim.handlePull({ github: again.github, context: textOnly }), []);
  assert.deepEqual(again.calls, []);
});

test('handlePull mit only bearbeitet nur das eine Issue (ein Lauf je Issue)', async () => {
  const w = fake({ byNumber: { 7: openIssue(7), 8: openIssue(8) } });
  const opened = pullEvent('opened', { number: 50, title: 'Ding (#7)', body: 'Fixes #8', user: alice });
  assert.deepEqual(await claim.handlePull({ github: w.github, context: opened, only: 8 }), [8]);
  assert.deepEqual(w.calls.filter((c) => c[0] === 'addLabels').map((c) => c[1].issue_number), [8]);
  assert.deepEqual(await claim.handlePull({ github: w.github, context: opened, only: 9 }), []);
});

test('ein Anspruch nur über Label und Bot-Antwort gehört dem Genannten – auch ohne Zuweisung', async () => {
  // die heutige Antwort und eine aus der Zeit vor der Umstellung auf Englisch
  for (const antwort of [
    'Claimed by @alice through #50. The claim expires after 14 days without a push.',
    'Beansprucht von @alice über #50. Der Anspruch verfällt nach 14 Tagen ohne Push.',
  ]) {
    const timeline = [labeled(ago(5 * H)), said(antwort)];
    // ein zweiter PR von alice (oder derselbe, wieder geöffnet): kein „schon vergeben“ an ihren eigenen PR
    let w = fake({ byNumber: { 7: openIssue(7, [], ['in Arbeit']) }, timeline });
    assert.deepEqual(await claim.handlePull({ github: w.github, context: pullEvent('reopened', { number: 50, title: 'Ding (#7)', body: '', user: alice }) }), []);
    assert.deepEqual(w.calls, []);
    // ein PR von bob: der Hinweis nennt alice
    w = fake({ byNumber: { 7: openIssue(7, [], ['in Arbeit']) }, timeline });
    await claim.handlePull({ github: w.github, context: pullEvent('opened', { number: 51, title: 'Auch (#7)', body: '', user: { login: 'bob', type: 'User' } }) });
    assert.match(find(w.calls, 'comment')[1].body, /^#7 is already claimed by @alice\. If this PR does the same work/);
    // /claim von alice: Daumen hoch, keine Antwort
    w = fake({ timeline });
    await claim.handleComment({ github: w.github, context: ctx('/claim', { labels: ['in Arbeit'] }), now: NOW });
    assert.deepEqual(names(w.calls), ['react']);
    assert.equal(find(w.calls, 'react')[1].content, '+1');
    // /claim von carol: „@alice already claimed this“, mit Ablauf
    w = fake({ timeline });
    await claim.handleComment({ github: w.github, context: ctx('/claim', { user: 'carol', labels: ['in Arbeit'] }), now: NOW });
    assert.equal(find(w.calls, 'react')[1].content, 'eyes');
    assert.match(find(w.calls, 'comment')[1].body, /^@alice already claimed this\. The claim expires on 2026-10-19 07:00 UTC if nothing happens\.$/);
    assert.equal(find(w.calls, 'addAssignees'), undefined);
  }
});

test('sweepIssue lädt das Issue frisch: inzwischen freigegeben, geschlossen oder neu vergeben heißt nichts tun', async () => {
  const old = [labeled(ago(80 * H))];
  for (const now of [
    { ...issue(7), labels: [] }, // /unclaim kam dazwischen
    { ...issue(7), state: 'closed' },
    { ...issue(7), pull_request: {} },
  ]) {
    const w = fake({ byNumber: { 7: now }, timeline: old });
    assert.equal(await claim.sweepIssue({ github: w.github, context: { repo }, number: 7, now: NOW }), false);
    assert.deepEqual(w.calls, []);
  }
  // inzwischen neu beansprucht (frisches Label): bleibt
  const neu = fake({ byNumber: { 7: issue(7, ['carol']) }, timeline: [...old, labeled(ago(H))] });
  assert.equal(await claim.sweepIssue({ github: neu.github, context: { repo }, number: 7, now: NOW }), false);
  // gibt es nicht mehr: nichts
  const weg = fake();
  assert.equal(await claim.sweepIssue({ github: weg.github, context: { repo }, number: 7, now: NOW }), false);
  // verfallen: frei
  const frei = fake({ byNumber: { 7: issue(7) }, timeline: old });
  assert.equal(await claim.sweepIssue({ github: frei.github, context: { repo }, number: 7, now: NOW }), true);
  assert.deepEqual(find(frei.calls, 'removeAssignees')[1].assignees, ['bob']);
});
