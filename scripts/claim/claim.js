// Claim-Bot: `/claim` und `/unclaim` an Issues, ein PR mit Issue-Bezug beansprucht das Issue (auch ein Bezug, der erst
// nachträglich in Titel oder Text kommt), und die tägliche Runde gibt verwaiste Ansprüche frei (CONTRIBUTING.md,
// „Claim“). Läuft über .github/workflows/claim.yml mit actions/github-script; alles nimmt den `github`-Client und
// `context` entgegen, damit die Tests Attrappen reichen.
// Eine Sperre je Issue: `targets` nennt die Issues, die ein Ereignis betrifft, und claim.yml lässt danach je Issue
// einen Lauf in der Gruppe claim-<Nummer> laufen – für /claim, /unclaim, den beanspruchenden PR und die Runde
// dieselbe. Darum lädt jeder Schritt das Issue frisch, statt dem Stand im Ereignis zu trauen.
// Portiert von SolidCraft scripts/claim/claim.js (https://github.com/tangency-labs/solidcraft, MIT OR Apache-2.0),
// angepasst an Formwerk (deutsche Antworten, Label „in Arbeit“). Siehe formwerk/NOTICE.
'use strict';

const LABEL = 'in Arbeit';
const LABEL_COLOR = 'fbca04';
const LABEL_DESCRIPTION = 'Jemand arbeitet daran (/claim)';
const CLAIM_HOURS = 72;
const PR_IDLE_DAYS = 14;
const HOUR = 3600 * 1000;
const BOT = 'github-actions[bot]';
// Höchstens so viele Issues je Runde (ein Lauf je Issue; GitHub erlaubt bis zu 256 je Matrix). Der Rest folgt am
// nächsten Tag.
const MAX_SWEEP = 100;
// Anfang der Bot-Antwort, die einen Anspruch festhält – recordedClaimant liest ihn wieder.
const CLAIMED = 'Beansprucht von @';

function parseCommand(body) {
  const text = String(body || '').trimStart();
  if (/^\/claim(\s|$)/.test(text)) return 'claim';
  if (/^\/unclaim(\s|$)/.test(text)) return 'unclaim';
  return null;
}

function fmt(date) {
  return new Date(date).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function repoArgs(context) {
  return { owner: context.repo.owner, repo: context.repo.repo };
}

async function isMaintainer(github, context, login, cache) {
  if (login === context.repo.owner) return true;
  if (cache && cache.has(login)) return cache.get(login);
  let result = false;
  try {
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
      ...repoArgs(context),
      username: login,
    });
    result =
      ['admin', 'write', 'maintain'].includes(data.permission) ||
      ['admin', 'maintain', 'write'].includes(data.role_name);
  } catch (e) {
    result = false;
  }
  if (cache) cache.set(login, result);
  return result;
}

async function ensureLabel(github, context) {
  try {
    await github.rest.issues.getLabel({ ...repoArgs(context), name: LABEL });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      await github.rest.issues.createLabel({
        ...repoArgs(context),
        name: LABEL,
        color: LABEL_COLOR,
        description: LABEL_DESCRIPTION,
      });
    } catch (e2) {
      if (e2.status !== 422) throw e2; // inzwischen angelegt
    }
  }
}

// Wann das Label zuletzt gesetzt wurde (aus der Timeline); sonst die letzte Änderung des Issues.
async function labeledAt(github, context, issue, timeline) {
  const events = timeline || (await getTimeline(github, context, issue.number));
  let at = null;
  for (const ev of events) {
    if (ev.event === 'labeled' && ev.label && ev.label.name === LABEL) at = ev.created_at;
  }
  return new Date(at || issue.updated_at).getTime();
}

function getTimeline(github, context, number) {
  return github.paginate(github.rest.issues.listEventsForTimeline, {
    ...repoArgs(context),
    issue_number: number,
    per_page: 100,
  });
}

// Querverweise sind nur Kandidaten: auch eine bloße Erwähnung erzeugt einen. Es zählen nur offene PRs in diesem
// Repo, deren Titel/Text das Issue wirklich beansprucht (dieselbe Regel wie handlePull), nach PR-Nummer sortiert.
function linkedPulls(timeline, context, number) {
  const repo = `${context.repo.owner}/${context.repo.repo}`.toLowerCase();
  const seen = new Map();
  for (const ev of timeline) {
    const src = ev.event === 'cross-referenced' && ev.source && ev.source.issue;
    if (src && src.pull_request && src.state === 'open' &&
        src.repository?.full_name?.toLowerCase() === repo &&
        referencedIssues(src.title, src.body).includes(number)) {
      seen.set(src.number, src);
    }
  }
  return [...seen.values()].sort((a, b) => a.number - b.number);
}

// Wen die letzte „Beansprucht von @…“-Antwort des Bots nennt, sofern das Label danach nicht entfernt wurde.
// GitHub weist Nicht-Mitwirkende nicht zu; für sie ist diese Antwort der einzige Nachweis.
function recordedClaimant(timeline) {
  let who = null;
  for (const ev of timeline) {
    if (ev.event === 'unlabeled' && ev.label && ev.label.name === LABEL) who = null;
    const mine = ev.event === 'commented' && ev.user && ev.user.login === BOT;
    const m = mine && /^Beansprucht von @([A-Za-z0-9-]+)/.exec(ev.body || '');
    if (m) who = m[1];
  }
  return who;
}

async function lastPush(github, context, pr) {
  const { data } = await github.rest.pulls.get({ ...repoArgs(context), pull_number: pr.number });
  const { data: commit } = await github.rest.repos.getCommit({
    ...repoArgs(context),
    ref: data.head.sha,
  });
  // Das Committer-Datum setzt, wer committet. Ein Datum in der Zukunft verlängerte den Anspruch beliebig – es zählt
  // höchstens bis zur letzten Änderung am PR, die GitHub selbst festhält (updated_at).
  const committed = new Date(commit.commit.committer.date).getTime();
  const updated = new Date(data.updated_at || 0).getTime();
  return updated > 0 ? Math.min(committed, updated) : committed;
}

// Stand eines beanspruchten Issues: wann der Anspruch verfällt und ob er jetzt frei wird.
async function claimStatus(github, context, issue, now, timeline = null) {
  timeline = timeline || (await getTimeline(github, context, issue.number));
  const since = await labeledAt(github, context, issue, timeline);
  const pulls = linkedPulls(timeline, context, issue.number);
  if (pulls.length === 0) {
    const expires = since + CLAIM_HOURS * HOUR;
    return { pulls, since, expires, release: now >= expires, reason: 'no PR' };
  }
  let newest = 0;
  for (const pr of pulls) newest = Math.max(newest, await lastPush(github, context, pr));
  const expires = newest + PR_IDLE_DAYS * 24 * HOUR;
  return { pulls, since, expires, release: now >= expires, reason: 'idle PR' };
}

async function react(github, context, content) {
  await github.rest.reactions.createForIssueComment({
    ...repoArgs(context),
    comment_id: context.payload.comment.id,
    content,
  });
}

async function reply(github, context, body) {
  await github.rest.issues.createComment({
    ...repoArgs(context),
    issue_number: context.payload.issue.number,
    body,
  });
}

function hasLabel(issue) {
  return (issue.labels || []).some((l) => (typeof l === 'string' ? l : l.name) === LABEL);
}

async function release(github, context, issue, assignees) {
  if (assignees.length) {
    await github.rest.issues.removeAssignees({
      ...repoArgs(context),
      issue_number: issue.number,
      assignees,
    });
  }
  try {
    await github.rest.issues.removeLabel({
      ...repoArgs(context),
      issue_number: issue.number,
      name: LABEL,
    });
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

// Der Stand im Ereignis ist so alt wie der Kommentar. Läuft dieser Lauf hinter einem anderen /claim desselben Issues
// (ein Lauf je Issue, claim.yml), stünde der eben vergebene Anspruch nicht darin – beide gewännen. Darum neu laden.
async function freshIssue(github, context) {
  const old = context.payload.issue;
  try {
    const { data } = await github.rest.issues.get({ ...repoArgs(context), issue_number: old.number });
    return data || old;
  } catch (e) {
    return old; // lieber mit dem Stand des Ereignisses als gar nicht
  }
}

async function claim(github, context, now) {
  const issue = await freshIssue(github, context);
  if (issue.state !== 'open' || issue.locked) return; // inzwischen geschlossen oder gesperrt
  const user = context.payload.comment.user.login;
  const n = issue.number;
  const cache = new Map();
  const assignees = (issue.assignees || []).map((a) => a.login);

  if (assignees.includes(user)) {
    await react(github, context, '+1'); // gehört schon dir
    return;
  }

  // Jemand anderes ist eingetragen: bleibt seins, außer der Anspruch ist verfallen (bei Maintainern nie).
  let held = assignees.length > 0 || hasLabel(issue);
  let status = null;
  if (held) {
    // Nur das Label: wer es hält, steht in der Antwort des Bots (GitHub weist Nicht-Mitwirkende nicht zu).
    let timeline = null;
    let recorded = null;
    if (!assignees.length) {
      timeline = await getTimeline(github, context, n);
      recorded = recordedClaimant(timeline);
      if (recorded === user) {
        await react(github, context, '+1'); // gehört schon dir, nur ohne Zuweisung
        return;
      }
    }
    let maintained = false;
    for (const a of assignees) maintained = maintained || (await isMaintainer(github, context, a, cache));
    if (!maintained) {
      status = await claimStatus(github, context, issue, now, timeline);
      if (status.release) held = false;
    }
    if (held) {
      await react(github, context, 'eyes');
      const holder = assignees.length ? assignees.map((a) => '@' + a).join(', ') : recorded && '@' + recorded;
      const who = holder ? holder + ' hat' : 'Jemand hat';
      const when = maintained || !status ? '' : ` Der Anspruch verfällt am ${fmt(status.expires)}, wenn sich nichts tut.`;
      await reply(github, context, `${who} das schon beansprucht (already claimed).${when}`);
      return;
    }
  } else {
    // Nicht beansprucht, aber ein Entwurfs-PR kann schon der Anspruch sein (CONTRIBUTING.md, „Claim“).
    const timeline = await getTimeline(github, context, n);
    const other = linkedPulls(timeline, context, n).find((p) => p.user && p.user.login !== user);
    if (other) {
      await react(github, context, 'eyes');
      await reply(github, context, `#${other.number} kümmert sich schon darum (already covered).`);
      return;
    }
  }

  // Frei (oder verfallen): an den Kommentierenden. Einen verfallenen Anspruch vorher austragen.
  if (assignees.length) {
    await github.rest.issues.removeAssignees({ ...repoArgs(context), issue_number: n, assignees });
  }
  await ensureLabel(github, context);
  await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: n, labels: [LABEL] });
  try {
    await github.rest.issues.addAssignees({
      ...repoArgs(context),
      issue_number: n,
      assignees: [user],
    });
  } catch (e) {
    // Zuweisen kann abgelehnt werden; Label und Antwort mit dem Namen bleiben trotzdem.
  }
  await react(github, context, '+1');
  await reply(
    github,
    context,
    `${CLAIMED}${user}. Bitte innerhalb von ${CLAIM_HOURS} h einen Entwurfs-PR mit Bezug auf #${n} öffnen, sonst verfällt der Anspruch. \`/unclaim\` gibt ihn frei.\n` +
      `(Claimed by @${user}. Please open a draft PR referencing #${n} within ${CLAIM_HOURS} h.)`,
  );
}

async function unclaim(github, context) {
  const issue = await freshIssue(github, context);
  const user = context.payload.comment.user.login;
  const assignees = (issue.assignees || []).map((a) => a.login);
  if (!hasLabel(issue) && assignees.length === 0) {
    await react(github, context, '+1'); // nichts freizugeben
    return;
  }
  if (assignees.includes(context.repo.owner) && user !== context.repo.owner) {
    await react(github, context, 'eyes'); // eigene Issues gibt nur der Besitzer frei
    return;
  }
  let allowed = assignees.includes(user) || (await isMaintainer(github, context, user));
  if (!allowed && assignees.length === 0) {
    allowed = recordedClaimant(await getTimeline(github, context, issue.number)) === user;
  }
  if (!allowed) {
    await react(github, context, 'eyes');
    await reply(github, context, `Nur wer das beansprucht hat oder ein Maintainer kann es freigeben, @${user}.`);
    return;
  }
  await release(github, context, issue, assignees);
  await react(github, context, '+1');
  await reply(github, context, 'Freigegeben. Jeder kann es jetzt mit `/claim` übernehmen. (Released.)');
}

// Kommentar-Ereignis.
async function handleComment({ github, context, now = Date.now() }) {
  const { issue, comment } = context.payload;
  if (!issue || issue.pull_request || !comment) return 'skip';
  if (issue.state !== 'open' || issue.locked) return 'skip';
  if (comment.user.type === 'Bot' || comment.user.login.endsWith('[bot]')) return 'skip';
  const cmd = parseCommand(comment.body);
  if (!cmd) return 'skip';
  if (cmd === 'claim') await claim(github, context, now);
  else await unclaim(github, context);
  return cmd;
}

// Issue-Nummern, die ein PR beansprucht: `#N` im Titel (`<Zusammenfassung> (#N)`) und Schließ-Schlüsselwörter im
// Text (englisch, wie GitHub sie versteht, plus „behebt“/„schließt“).
const MAX_REFS = 5;
function referencedIssues(title, body) {
  const found = new Set();
  for (const m of String(title || '').matchAll(/(?:^|[\s(])#(\d{1,7})\b/g)) found.add(Number(m[1]));
  const closing = /(?:\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)|(?:^|[^\p{L}])(?:behebt|schließt|schliesst))\s*:?\s+#(\d{1,7})\b/giu;
  for (const m of String(body || '').matchAll(closing)) found.add(Number(m[1]));
  return [...found].filter((n) => n > 0).slice(0, MAX_REFS);
}

// Issue-Nummern, die ein PR-Ereignis beansprucht. Bei „edited“ nur die, die mit dieser Bearbeitung dazukamen (ein
// nachträglich ergänzter Bezug): ein schon vorhandener wurde beim Öffnen behandelt – sonst käme der Hinweis „schon
// vergeben“ bei jeder Bearbeitung neu. Bearbeitungen durch Bots (etwa eine Review-Zusammenfassung im PR-Text) zählen
// nicht.
function pullTargets(payload) {
  const pull = payload && payload.pull_request;
  if (!pull || pull.state !== 'open') return [];
  const author = pull.user && pull.user.login;
  if (!author || pull.user.type === 'Bot' || author.endsWith('[bot]')) return [];
  let refs = referencedIssues(pull.title, pull.body).filter((n) => n !== pull.number);
  if (payload.action === 'edited') {
    const sender = payload.sender;
    if (!sender || sender.type === 'Bot' || String(sender.login || '').endsWith('[bot]')) return [];
    const changes = payload.changes || {};
    const title = changes.title && 'from' in changes.title ? changes.title.from : pull.title;
    const body = changes.body && 'from' in changes.body ? changes.body.from : pull.body;
    const before = new Set(referencedIssues(title, body));
    refs = refs.filter((n) => !before.has(n));
  }
  return refs;
}

// Ein PR wurde geöffnet, wieder geöffnet oder bekam einen Issue-Bezug: er beansprucht jedes offene Issue mit Bezug,
// das noch niemand hält – ein Entwurfs-PR genügt also (CONTRIBUTING.md). `only`: nur dieses Issue (ein Lauf je Issue,
// claim.yml).
async function handlePull({ github, context, only = null }) {
  const pull = context.payload.pull_request;
  const author = pull && pull.user && pull.user.login;
  const claimed = [];
  for (const n of pullTargets(context.payload)) {
    if (only !== null && n !== only) continue;
    let issue;
    try {
      ({ data: issue } = await github.rest.issues.get({ ...repoArgs(context), issue_number: n }));
    } catch (e) {
      if (e.status === 404 || e.status === 410) continue;
      throw e;
    }
    if (issue.pull_request || issue.state !== 'open' || issue.locked) continue;
    const assignees = (issue.assignees || []).map((a) => a.login);
    if (assignees.includes(author)) {
      if (!hasLabel(issue)) {
        await ensureLabel(github, context);
        await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: n, labels: [LABEL] });
      }
      continue;
    }
    if (assignees.length || hasLabel(issue)) {
      // Nur das Label: wer es hält, steht in der Antwort des Bots. Hält es der Autor selbst (etwa über seinen ersten
      // PR, ohne Zuweisung), ist nichts zu tun.
      let holder = assignees.map((a) => '@' + a).join(', ');
      if (!assignees.length) {
        const recorded = recordedClaimant(await getTimeline(github, context, n));
        if (recorded === author) continue;
        holder = recorded ? '@' + recorded : 'jemand anderes';
      }
      await github.rest.issues.createComment({
        ...repoArgs(context),
        issue_number: pull.number,
        body: `#${n} hat schon ${holder} beansprucht. Falls dieser PR dieselbe Arbeit macht, bitte schließen oder dort Hilfe anbieten. (#${n} is already claimed.)`,
      });
      continue;
    }
    // Ein älterer offener PR für das Issue gewinnt (niedrigste Nummer), auch ohne festgehaltenen Anspruch.
    const timeline = await getTimeline(github, context, n);
    const older = linkedPulls(timeline, context, n).find((p) => p.number < pull.number && p.user && p.user.login !== author);
    if (older) {
      await github.rest.issues.createComment({
        ...repoArgs(context),
        issue_number: pull.number,
        body: `#${older.number} hat #${n} zuerst beansprucht (der offene PR mit der niedrigsten Nummer gewinnt). Bitte diesen schließen oder dort helfen. (#${older.number} claimed #${n} first.)`,
      });
      continue;
    }
    await ensureLabel(github, context);
    await github.rest.issues.addLabels({ ...repoArgs(context), issue_number: n, labels: [LABEL] });
    try {
      await github.rest.issues.addAssignees({ ...repoArgs(context), issue_number: n, assignees: [author] });
    } catch (e) {
      // Zuweisen kann abgelehnt werden; Label und Kommentar mit dem Namen bleiben trotzdem.
    }
    await github.rest.issues.createComment({
      ...repoArgs(context),
      issue_number: n,
      body: `${CLAIMED}${author} über #${pull.number}. Der Anspruch verfällt nach ${PR_IDLE_DAYS} Tagen ohne Push. (Claimed by @${author} through #${pull.number}.)`,
    });
    claimed.push(n);
  }
  return claimed;
}

// Offene Issues mit dem Label, für die tägliche Runde (älteste zuerst, höchstens MAX_SWEEP).
async function sweepTargets({ github, context }) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...repoArgs(context),
    state: 'open',
    labels: LABEL,
    sort: 'created',
    direction: 'asc',
    per_page: 100,
  });
  return issues.filter((i) => !i.pull_request && !i.locked).map((i) => i.number).slice(0, MAX_SWEEP);
}

// Ein Issue der täglichen Runde: gibt den Anspruch frei, wenn er verfallen ist. Lädt das Issue neu – zwischen dem
// Auflisten und diesem Lauf kann jemand /claim oder /unclaim geschrieben haben.
async function sweepIssue({ github, context, number, now = Date.now(), cache = new Map() }) {
  let issue;
  try {
    ({ data: issue } = await github.rest.issues.get({ ...repoArgs(context), issue_number: number }));
  } catch (e) {
    if (e.status === 404 || e.status === 410) return false;
    throw e;
  }
  if (!issue || issue.pull_request || issue.locked || issue.state !== 'open' || !hasLabel(issue)) return false;
  const assignees = (issue.assignees || []).map((a) => a.login);
  for (const a of assignees) if (await isMaintainer(github, context, a, cache)) return false;
  const status = await claimStatus(github, context, issue, now);
  if (!status.release) return false;
  await release(github, context, issue, assignees);
  await github.rest.issues.createComment({
    ...repoArgs(context),
    issue_number: issue.number,
    body:
      status.reason === 'no PR'
        ? `Innerhalb von ${CLAIM_HOURS} h kam kein Entwurfs-PR, deshalb ist das wieder frei. Jeder kann es mit \`/claim\` übernehmen. (Free again.)`
        : `Seit ${PR_IDLE_DAYS} Tagen wurde nichts gepusht, deshalb ist das wieder frei. Jeder kann es mit \`/claim\` übernehmen. (Free again.)`,
  });
  return true;
}

// Die ganze Runde in einem Lauf (claim.yml verteilt sie auf einen Lauf je Issue).
async function sweep({ github, context, now = Date.now() }) {
  const cache = new Map();
  const released = [];
  for (const number of await sweepTargets({ github, context })) {
    if (await sweepIssue({ github, context, number, now, cache })) released.push(number);
  }
  return released;
}

// Welche Issues ein Ereignis betrifft – claim.yml startet danach je Issue einen Lauf in der Gruppe claim-<Nummer>.
async function targets({ github, context }) {
  const { eventName, payload } = context;
  if (eventName === 'issue_comment') {
    const { issue, comment } = payload;
    if (!issue || issue.pull_request || !comment || issue.state !== 'open' || issue.locked) return [];
    if (comment.user.type === 'Bot' || comment.user.login.endsWith('[bot]')) return [];
    return parseCommand(comment.body) ? [issue.number] : [];
  }
  if (eventName === 'pull_request_target') return pullTargets(payload);
  return sweepTargets({ github, context });
}

module.exports = {
  LABEL,
  MAX_SWEEP,
  parseCommand,
  referencedIssues,
  recordedClaimant,
  isMaintainer,
  linkedPulls,
  claimStatus,
  handleComment,
  pullTargets,
  handlePull,
  sweepTargets,
  sweepIssue,
  sweep,
  targets,
};
