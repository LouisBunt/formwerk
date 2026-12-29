// Automatische Synchronisation offener PRs nach Pushes auf `main`:
//   - Hält fertige (nicht-Draft) PRs automatisch mit `main` aktuell (`pulls.updateBranch`), sofern Schreibrecht besteht.
//   - Erkennt Merge-Konflikte (`mergeable === false` oder `mergeable_state === 'dirty'`), setzt das Label `konflikt`
//     und pflegt genau einen Hinweis-Kommentar mit den passenden git-Befehlen (erkennbar an `MARKE`).
//   - Entfernt das Label `konflikt`, sobald der PR wieder sauber mergebar ist.
// Läuft über .github/workflows/pr-sync.yml (push auf main / workflow_dispatch).
'use strict';

const KONFLIKT_LABEL = 'konflikt';
const KONFLIKT_FARBE = 'd93f0b';
const KONFLIKT_BESCHREIBUNG = 'merge conflicts with main – needs rebase or merge from main';
const AUSNAHME_LABELS = new Set(['kein-autosync', 'no-autosync']);
const MARKE = '<!-- formwerk-konflikt -->';
const BOT = 'github-actions[bot]';

const vomBot = (kommentar) =>
  !!kommentar && !!kommentar.user && kommentar.user.login === BOT && kommentar.user.type === 'Bot';

function hatLabel(pull, namen) {
  const menge = Array.isArray(namen) || namen instanceof Set ? new Set(namen) : new Set([namen]);
  return (pull.labels || []).some((l) => menge.has(typeof l === 'string' ? l : l.name));
}

function konfliktHinweis(branchName, zielBranch = 'main') {
  const sauberBranch = String(branchName || 'your-branch').replace(/`/g, "'");
  const sauberZiel = String(zielBranch || 'main').replace(/`/g, "'");
  return [
    MARKE,
    `This PR currently has merge conflicts with \`${sauberZiel}\`. Please merge the latest \`${sauberZiel}\` into \`${sauberBranch}\` (instead of force-pushing after review):`,
    '',
    '```bash',
    `git fetch upstream ${sauberZiel}`,
    `git merge upstream/${sauberZiel}`,
    '# resolve the marked files, then run npm run typecheck and the area tests',
    'git add -A && git commit',
    `git push origin ${sauberBranch}`,
    '```',
    '',
    '_(If `upstream` is not configured yet: `git remote add upstream https://github.com/LouisBunt/formwerk.git`.)_',
    '_(Add the label `kein-autosync` to skip automatic branch updates on this PR.)_',
  ].join('\n');
}

async function stelleLabelSicher({ github, context }) {
  try {
    await github.rest.issues.getLabel({ ...context.repo, name: KONFLIKT_LABEL });
  } catch (err) {
    if (err.status !== 404) throw err;
    try {
      await github.rest.issues.createLabel({
        ...context.repo,
        name: KONFLIKT_LABEL,
        color: KONFLIKT_FARBE,
        description: KONFLIKT_BESCHREIBUNG,
      });
    } catch (err2) {
      if (err2.status !== 422) throw err2;
    }
  }
}

async function meldeKonflikt({ github, context, pull, zielBranch }) {
  await stelleLabelSicher({ github, context });
  if (!hatLabel(pull, KONFLIKT_LABEL)) {
    await github.rest.issues.addLabels({
      ...context.repo,
      issue_number: pull.number,
      labels: [KONFLIKT_LABEL],
    });
  }
  const kommentare = await github.paginate(github.rest.issues.listComments, {
    ...context.repo,
    issue_number: pull.number,
    per_page: 100,
  });
  const text = konfliktHinweis(pull.head && pull.head.ref, zielBranch);
  const vorhanden = kommentare.find((k) => vomBot(k) && String(k.body || '').startsWith(MARKE));
  if (vorhanden) {
    if (vorhanden.body !== text) {
      await github.rest.issues.updateComment({
        ...context.repo,
        comment_id: vorhanden.id,
        body: text,
      });
    }
    return 'konflikt-aktualisiert';
  }
  await github.rest.issues.createComment({
    ...context.repo,
    issue_number: pull.number,
    body: text,
  });
  return 'konflikt-gemeldet';
}

async function entferneKonfliktLabel({ github, context, pull }) {
  if (!hatLabel(pull, KONFLIKT_LABEL)) return false;
  try {
    await github.rest.issues.removeLabel({
      ...context.repo,
      issue_number: pull.number,
      name: KONFLIKT_LABEL,
    });
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  return true;
}

function istBotAutor(user) {
  return !!user && (user.type === 'Bot' || /\[bot\]$/i.test(user.login || ''));
}

async function synchronisierePrs({ github, context, core, zielBranch = 'main' }) {
  const repoVollname = `${context.repo.owner}/${context.repo.repo}`.toLowerCase();
  const offene = await github.paginate(github.rest.pulls.list, {
    ...context.repo,
    state: 'open',
    base: zielBranch,
    per_page: 100,
  });
  const bericht = [];

  for (const eintrag of offene) {
    if (istBotAutor(eintrag.user)) {
      bericht.push({ number: eintrag.number, ergebnis: 'bot-uebersprungen' });
      continue;
    }
    if (hatLabel(eintrag, AUSNAHME_LABELS)) {
      bericht.push({ number: eintrag.number, ergebnis: 'autosync-deaktiviert' });
      continue;
    }

    const { data: pull } = await github.rest.pulls.get({
      ...context.repo,
      pull_number: eintrag.number,
    });

    if (pull.state !== 'open') continue;
    if (hatLabel(pull, AUSNAHME_LABELS)) {
      bericht.push({ number: pull.number, ergebnis: 'autosync-deaktiviert' });
      continue;
    }

    const hatKonflikt = pull.mergeable === false || pull.mergeable_state === 'dirty';
    if (hatKonflikt) {
      const aktion = await meldeKonflikt({ github, context, pull, zielBranch });
      core.info(`#${pull.number}: ${aktion}`);
      bericht.push({ number: pull.number, ergebnis: aktion });
      continue;
    }

    const konfliktEntfernt =
      pull.mergeable === true ? await entferneKonfliktLabel({ github, context, pull }) : false;

    const headSha = pull.head && pull.head.sha;
    if (!headSha) {
      bericht.push({ number: pull.number, ergebnis: konfliktEntfernt ? 'konflikt-geloest' : 'ohne-sha' });
      continue;
    }

    const { data: vergleich } = await github.rest.repos.compareCommitsWithBasehead({
      ...context.repo,
      basehead: `${zielBranch}...${headSha}`,
    });

    const hinterher = Number(vergleich && vergleich.behind_by) || 0;
    const gleichesRepo =
      !!pull.head.repo && String(pull.head.repo.full_name || '').toLowerCase() === repoVollname;
    const darfAendern = gleichesRepo || pull.maintainer_can_modify === true;

    if (!pull.draft && hinterher > 0 && darfAendern) {
      try {
        await github.rest.pulls.updateBranch({
          ...context.repo,
          pull_number: pull.number,
          expected_head_sha: headSha,
        });
        core.info(`#${pull.number}: updated (+${hinterher} commits from ${zielBranch})`);
        bericht.push({ number: pull.number, ergebnis: 'aktualisiert', hinterher });
      } catch (err) {
        if (err.status === 422 || err.status === 403) {
          core.warning(`#${pull.number}: updateBranch skipped (HTTP ${err.status}): ${err.message}`);
          bericht.push({ number: pull.number, ergebnis: 'update-uebersprungen', status: err.status });
        } else {
          throw err;
        }
      }
      continue;
    }

    let grund = 'aktuell';
    if (konfliktEntfernt) grund = 'konflikt-geloest';
    else if (pull.draft) grund = 'draft-uebersprungen';
    else if (hinterher > 0 && !darfAendern) grund = 'kein-schreibrecht';
    bericht.push({ number: pull.number, ergebnis: grund, hinterher });
    core.info(`#${pull.number}: ${grund}`);
  }

  return bericht;
}

module.exports = {
  KONFLIKT_LABEL,
  AUSNAHME_LABELS,
  MARKE,
  konfliktHinweis,
  synchronisierePrs,
};
