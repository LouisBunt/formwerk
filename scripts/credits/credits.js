// Credits- und Projektseiten-Generator für Formwerk (README.md + GitHub Pages Leaderboard).
// Reine Logik (berechneCredits, formatiereReadmeBlock, aktualisiereReadmeText, baueProjektSeite)
// ohne externe Abhängigkeiten; CLI liest GitHub-Daten per GITHUB_TOKEN (fetch) oder lokal über `gh api`.
// Nach der Idee von SolidCraft tangency-labs/leaderboard (MIT).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const START_MARKE = '<!-- CREDITS:START -->';
const END_MARKE = '<!-- CREDITS:END -->';
const STANDARD_OWNER = 'LouisBunt';
const STANDARD_REPO = 'formwerk';
const STANDARD_PAGES_URL = 'https://louisbunt.github.io/formwerk/';
const STANDARD_WEBSITE_URL = 'https://louisbuntprojektsite.com/';

const WORKER_PROMPT = `You are my worker for the open-source project Formwerk: https://github.com/LouisBunt/formwerk
If there is no clone yet, get one first (fork and clone, for example: gh repo fork LouisBunt/formwerk --clone).
Then read AGENTS.md and skills/formwerk-mitmachen/WORKER.md in full and follow them exactly.
Task (keep one line, delete the other):
  A) Work on issue #N.
  B) Round: look after my open pull requests first, then take at most one new, suitable issue.
Stop and ask me wherever WORKER.md says "Stop". Open pull requests as drafts only.
Finish with a short report: what you did, what was checked, what I have to do now.`;

function istBot(benutzer) {
  if (!benutzer || !benutzer.login) return true;
  if (benutzer.type === 'Bot') return true;
  return /\[bot\]$/i.test(benutzer.login);
}

function escHtml(wert) {
  return String(wert ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escMd(wert) {
  return String(wert ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function sichereUrl(url, rueckfall = '#') {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return rueckfall;
}

function sichereAvatar(benutzer) {
  const url = sichereUrl(benutzer && benutzer.avatar_url, '');
  if (url) return url;
  if (benutzer && benutzer.login) {
    return `https://github.com/${encodeURIComponent(benutzer.login)}.png?size=96`;
  }
  return '';
}

function holeOderLegeAn(karte, benutzer) {
  const schluessel = benutzer.login.toLowerCase();
  if (!karte.has(schluessel)) {
    karte.set(schluessel, {
      login: benutzer.login,
      avatarUrl: sichereAvatar(benutzer),
      profileUrl: sichereUrl(benutzer.html_url, `https://github.com/${encodeURIComponent(benutzer.login)}`),
      commits: 0,
      commitListe: [],
      mergedPrMap: new Map(),
      openPrMap: new Map(),
      issueListe: [],
    });
  }
  return karte.get(schluessel);
}

function prEintragAusApi(pr, extra = {}) {
  return {
    number: pr.number,
    title: String(pr.title || ''),
    url: sichereUrl(pr.html_url, ''),
    mergedAt: pr.merged_at || null,
    draft: !!pr.draft,
    updatedAt: pr.updated_at || null,
    ...extra,
  };
}

function berechneScore(eintrag) {
  return eintrag.mergedPrs.length * 10 + eintrag.commits * 3 + eintrag.issues.length;
}

function sortiereMitwirkende(a, b) {
  if (b.mergedPrs.length !== a.mergedPrs.length) return b.mergedPrs.length - a.mergedPrs.length;
  if (b.commits !== a.commits) return b.commits - a.commits;
  if (b.issues.length !== a.issues.length) return b.issues.length - a.issues.length;
  return a.login.toLowerCase().localeCompare(b.login.toLowerCase());
}

function berechneCredits({
  repo = {},
  release = null,
  commits = [],
  pulls = [],
  prCommitsMap = {},
  issues = [],
  owner = STANDARD_OWNER,
  jetzt = new Date().toISOString(),
} = {}) {
  const ownerKey = String(owner || STANDARD_OWNER).toLowerCase();
  const personen = new Map();
  const geseheneCommits = new Set();

  for (const c of commits) {
    const sha = c && c.sha;
    if (sha) {
      if (geseheneCommits.has(sha)) continue;
      geseheneCommits.add(sha);
    }
    const autor = c && c.author;
    if (!autor || istBot(autor)) continue;
    const eintrag = holeOderLegeAn(personen, autor);
    eintrag.commits += 1;
    if (eintrag.commitListe.length < 5) {
      const nachricht = String((c.commit && c.commit.message) || '').split('\n')[0].trim();
      eintrag.commitListe.push({
        sha: sha ? String(sha).slice(0, 7) : '',
        message: nachricht,
        url: sichereUrl(c.html_url, ''),
        date: (c.commit && c.commit.author && c.commit.author.date) || null,
      });
    }
  }

  const inArbeit = [];
  let mergedPrsGesamt = 0;

  for (const pr of pulls) {
    if (!pr || typeof pr.number !== 'number') continue;
    const prAutor = pr.user;
    if (pr.merged_at) {
      mergedPrsGesamt += 1;
      if (prAutor && !istBot(prAutor)) {
        const eintrag = holeOderLegeAn(personen, prAutor);
        if (!eintrag.mergedPrMap.has(pr.number)) {
          eintrag.mergedPrMap.set(pr.number, prEintragAusApi(pr));
        }
      }
      // Cherry-Pick-Fairness: Wenn der Maintainer einen PR eröffnet hat, der Commits von Community-Autoren enthält,
      // bekommen diese Autoren den gemergten PR ebenfalls angerechnet (dedupliziert je PR-Nummer).
      if (prAutor && prAutor.login && prAutor.login.toLowerCase() === ownerKey) {
        const prCommits = prCommitsMap[pr.number] || prCommitsMap[String(pr.number)] || [];
        for (const pc of prCommits) {
          const cAutor = pc && pc.author;
          if (!cAutor || istBot(cAutor)) continue;
          if (cAutor.login.toLowerCase() === ownerKey) continue;
          const eintrag = holeOderLegeAn(personen, cAutor);
          if (!eintrag.mergedPrMap.has(pr.number)) {
            eintrag.mergedPrMap.set(pr.number, prEintragAusApi(pr, { coAuthoredVia: prAutor.login }));
          }
        }
      }
    } else if (pr.state === 'open') {
      if (prAutor && !istBot(prAutor)) {
        const eintrag = holeOderLegeAn(personen, prAutor);
        if (!eintrag.openPrMap.has(pr.number)) {
          eintrag.openPrMap.set(pr.number, prEintragAusApi(pr));
        }
        if (prAutor.login.toLowerCase() !== ownerKey) {
          inArbeit.push({
            number: pr.number,
            title: String(pr.title || ''),
            url: sichereUrl(pr.html_url, ''),
            draft: !!pr.draft,
            updatedAt: pr.updated_at || null,
            author: prAutor.login,
            avatarUrl: sichereAvatar(prAutor),
            profileUrl: sichereUrl(prAutor.html_url, `https://github.com/${encodeURIComponent(prAutor.login)}`),
          });
        }
      }
    }
  }

  let issuesGesamt = 0;
  for (const iss of issues) {
    if (!iss || iss.pull_request) continue;
    issuesGesamt += 1;
    const autor = iss.user;
    if (!autor || istBot(autor)) continue;
    const eintrag = holeOderLegeAn(personen, autor);
    eintrag.issueListe.push({
      number: iss.number,
      title: String(iss.title || ''),
      url: sichereUrl(iss.html_url, ''),
      state: iss.state || 'open',
    });
  }

  const normalisiere = (p) => {
    const mergedPrs = [...p.mergedPrMap.values()].sort((a, b) => b.number - a.number);
    const openPrs = [...p.openPrMap.values()].sort((a, b) => b.number - a.number);
    const issuesSortiert = [...p.issueListe].sort((a, b) => b.number - a.number);
    const basis = {
      login: p.login,
      avatarUrl: p.avatarUrl,
      profileUrl: p.profileUrl,
      commits: p.commits,
      recentCommits: p.commitListe,
      mergedPrs,
      openPrs,
      issues: issuesSortiert,
    };
    return { ...basis, score: berechneScore(basis) };
  };

  let maintainer = null;
  const mitwirkende = [];

  for (const p of personen.values()) {
    const n = normalisiere(p);
    if (n.login.toLowerCase() === ownerKey) {
      maintainer = n;
    } else if (n.mergedPrs.length > 0 || n.commits > 0 || n.issues.length > 0) {
      mitwirkende.push(n);
    }
  }

  mitwirkende.sort(sortiereMitwirkende);
  inArbeit.sort((a, b) => b.number - a.number);

  const commitsGesamt = geseheneCommits.size > 0 ? geseheneCommits.size : commits.filter((c) => c && c.author && !istBot(c.author)).length;

  return {
    repo: {
      owner,
      name: repo.name || STANDARD_REPO,
      fullName: repo.full_name || `${owner}/${repo.name || STANDARD_REPO}`,
      url: sichereUrl(repo.html_url, `https://github.com/${owner}/${repo.name || STANDARD_REPO}`),
      description: String(repo.description || ''),
    },
    maintainer,
    mitwirkende,
    inArbeit,
    gesamt: {
      mitwirkendeAnzahl: mitwirkende.length,
      mergedPrsGesamt,
      commitsGesamt,
      issuesGesamt,
      stars: Number(repo.stargazers_count) || 0,
      forks: Number(repo.forks_count) || 0,
      latestRelease: release
        ? {
            tagName: String(release.tag_name || ''),
            name: String(release.name || release.tag_name || ''),
            url: sichereUrl(release.html_url, ''),
            publishedAt: release.published_at || null,
          }
        : null,
      aktualisiertAm: jetzt,
    },
  };
}

function kurzDatum(iso) {
  if (!iso) return '';
  return String(iso).slice(0, 10);
}

function formatiereReadmeBlock(daten, { pagesUrl = STANDARD_PAGES_URL } = {}) {
  const repoName = (daten.repo && daten.repo.fullName) || `${STANDARD_OWNER}/${STANDARD_REPO}`;
  const zeilen = [
    START_MARKE,
    `Every contribution counts – see the live **[Project Page & Contributor Leaderboard](${sichereUrl(pagesUrl, STANDARD_PAGES_URL)}#credits)** for full stats and currently active work.`,
    '',
  ];

  if (daten.maintainer) {
    const m = daten.maintainer;
    zeilen.push(
      `**Creator & Maintainer:** [@${m.login}](${m.profileUrl}) — ` +
        `${m.commits} commit${m.commits === 1 ? '' : 's'} · ` +
        `${m.mergedPrs.length} merged PR${m.mergedPrs.length === 1 ? '' : 's'} · ` +
        `${m.issues.length} issue${m.issues.length === 1 ? '' : 's'}`,
      '',
    );
  }

  zeilen.push('### Community Contributors', '');
  if (!daten.mitwirkende.length) {
    zeilen.push(
      `No merged community contributions yet – pick a [\`good first issue\`](https://github.com/${repoName}/labels/good%20first%20issue) and be the first on the board!`,
      '',
    );
  } else {
    zeilen.push('| Contributor | Merged PRs | Commits | Issues | Highlights |');
    zeilen.push('|---|---:|---:|---:|---|');
    for (const c of daten.mitwirkende) {
      const prSuche = `https://github.com/${repoName}/pulls?q=is%3Apr+is%3Amerged+author%3A${encodeURIComponent(c.login)}`;
      const commitSuche = `https://github.com/${repoName}/commits?author=${encodeURIComponent(c.login)}`;
      const issueSuche = `https://github.com/${repoName}/issues?q=is%3Aissue+author%3A${encodeURIComponent(c.login)}`;
      const avatar = c.avatarUrl
        ? `<img src="${escHtml(c.avatarUrl)}" width="24" height="24" alt="" /> `
        : '';
      const highlights = [];
      for (const pr of c.mergedPrs.slice(0, 2)) {
        highlights.push(`[#${pr.number}](${pr.url}) ${escMd(pr.title)}`);
      }
      if (!highlights.length && c.issues.length > 0) {
        highlights.push(`[#${c.issues[0].number}](${c.issues[0].url}) ${escMd(c.issues[0].title)}`);
      }
      const prZelle = c.mergedPrs.length > 0 ? `[${c.mergedPrs.length}](${prSuche})` : '0';
      const commitZelle = c.commits > 0 ? `[${c.commits}](${commitSuche})` : '0';
      const issueZelle = c.issues.length > 0 ? `[${c.issues.length}](${issueSuche})` : '0';
      zeilen.push(
        `| ${avatar}[@${c.login}](${c.profileUrl}) | ${prZelle} | ${commitZelle} | ${issueZelle} | ${highlights.join(', ') || '—'} |`,
      );
    }
    zeilen.push('');
  }

  if (daten.inArbeit && daten.inArbeit.length > 0) {
    zeilen.push('### In Progress (Open Community PRs)', '');
    for (const pr of daten.inArbeit) {
      const badge = pr.draft ? ' _(draft)_' : '';
      zeilen.push(
        `- [@${pr.author}](${pr.profileUrl}): [#${pr.number}](${pr.url}) ${escMd(pr.title)}${badge}`,
      );
    }
    zeilen.push('');
  }

  const stand = kurzDatum(daten.gesamt && daten.gesamt.aktualisiertAm);
  zeilen.push(
    `_Updated automatically from GitHub history${stand ? ` (${stand})` : ''} by \`scripts/credits/credits.js\`._`,
    END_MARKE,
  );

  return zeilen.join('\n');
}

function aktualisiereReadmeText(altText, block) {
  const startIdx = altText.indexOf(START_MARKE);
  const endIdx = altText.indexOf(END_MARKE);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return altText.slice(0, startIdx) + block + altText.slice(endIdx + END_MARKE.length);
  }
  const lizenzRe = /^## License\b/m;
  const treffer = altText.match(lizenzRe);
  const abschnitt = `## Credits\n\n${block}\n\n`;
  if (treffer && treffer.index !== undefined) {
    return altText.slice(0, treffer.index) + abschnitt + altText.slice(treffer.index);
  }
  return altText.replace(/\s*$/, '\n\n') + abschnitt;
}

function baueProjektSeite(
  daten,
  { repoOwner = STANDARD_OWNER, repoName = STANDARD_REPO, websiteUrl = STANDARD_WEBSITE_URL } = {},
) {
  const repoFull = `${repoOwner}/${repoName}`;
  const repoUrl = `https://github.com/${repoFull}`;
  const sichereWebsiteUrl = sichereUrl(websiteUrl, STANDARD_WEBSITE_URL);
  const release = daten.gesamt && daten.gesamt.latestRelease;
  const releaseUrl = (release && release.url) || `${repoUrl}/releases/latest`;
  const releaseLabel = release && release.tagName ? `Download ${release.tagName}` : 'Download latest release';
  const maxScore = Math.max(1, ...daten.mitwirkende.map((c) => c.score || 1));

  const initialJson = JSON.stringify({
    owner: repoOwner,
    name: repoName,
    mitwirkende: daten.mitwirkende.map((c) => ({
      login: c.login,
      avatarUrl: c.avatarUrl,
      profileUrl: c.profileUrl,
      commits: c.commits,
      mergedPrs: c.mergedPrs.length,
      issues: c.issues.length,
      score: c.score,
      highlights: c.mergedPrs.slice(0, 3).map((p) => ({ number: p.number, title: p.title, url: p.url })),
      issueHighlights: c.issues.slice(0, 2).map((i) => ({ number: i.number, title: i.title, url: i.url })),
    })),
  }).replace(/</g, '\\u003c');

  const kartenMitwirkende = daten.mitwirkende.length
    ? daten.mitwirkende
        .map((c, idx) => {
          const pct = Math.max(6, Math.round((c.score / maxScore) * 100));
          const prSuche = `${repoUrl}/pulls?q=is%3Apr+is%3Amerged+author%3A${encodeURIComponent(c.login)}`;
          const commitSuche = `${repoUrl}/commits?author=${encodeURIComponent(c.login)}`;
          const issueSuche = `${repoUrl}/issues?q=is%3Aissue+author%3A${encodeURIComponent(c.login)}`;
          const links = [
            ...c.mergedPrs.slice(0, 3).map((pr) => `<a class="chip" href="${escHtml(sichereUrl(pr.url))}">#${escHtml(pr.number)} ${escHtml(pr.title)}</a>`),
            ...(c.mergedPrs.length === 0 ? c.issues.slice(0, 2).map((iss) => `<a class="chip" href="${escHtml(sichereUrl(iss.url))}">Issue #${escHtml(iss.number)}</a>`) : []),
          ].join(' ');
          return `<article class="contrib-row" data-login="${escHtml(c.login)}" data-score="${c.score}" data-prs="${c.mergedPrs.length}" data-commits="${c.commits}" data-issues="${c.issues.length}">
            <div class="rank">#${idx + 1}</div>
            <img class="avatar" src="${escHtml(c.avatarUrl)}" alt="${escHtml(c.login)}" width="44" height="44" loading="lazy" />
            <div class="contrib-main">
              <div class="contrib-head">
                <a class="login" href="${escHtml(sichereUrl(c.profileUrl))}">@${escHtml(c.login)}</a>
                <div class="counts">
                  <a href="${escHtml(prSuche)}" title="Merged PRs"><strong>${c.mergedPrs.length}</strong> PRs</a>
                  <a href="${escHtml(commitSuche)}" title="Commits"><strong>${c.commits}</strong> Commits</a>
                  <a href="${escHtml(issueSuche)}" title="Issues"><strong>${c.issues.length}</strong> Issues</a>
                </div>
              </div>
              <div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:${pct}%"></div></div>
              ${links ? `<div class="highlights">${links}</div>` : ''}
            </div>
          </article>`;
        })
        .join('\n')
    : `<p class="empty-note">No merged community contributions yet. Grab a <a href="${escHtml(repoUrl)}/labels/good%20first%20issue">good first issue</a> and open the first PR!</p>`;

  const maintainerHtml = daten.maintainer
    ? `<div class="card maintainer-card">
        <img class="avatar avatar-lg" src="${escHtml(daten.maintainer.avatarUrl)}" alt="${escHtml(daten.maintainer.login)}" width="56" height="56" />
        <div class="maintainer-info">
          <div class="badge">Creator &amp; Maintainer</div>
          <a class="login login-lg" href="${escHtml(sichereUrl(daten.maintainer.profileUrl))}">@${escHtml(daten.maintainer.login)}</a> · <a href="${escHtml(sichereWebsiteUrl)}" rel="noopener">louisbuntprojektsite.com</a>
          <p class="muted">Ideas, design decisions, testing and printing — Formwerk is built together with AI agents and contributors.</p>
        </div>
        <div class="maintainer-stats">
          <div><strong>${daten.maintainer.commits}</strong><span>Commits</span></div>
          <div><strong>${daten.maintainer.mergedPrs.length}</strong><span>Merged PRs</span></div>
          <div><strong>${daten.maintainer.issues.length}</strong><span>Issues</span></div>
        </div>
      </div>`
    : '';

  const inArbeitHtml = daten.inArbeit.length
    ? `<div class="subsection">
        <h3>Currently in progress</h3>
        <div class="wip-grid">
          ${daten.inArbeit
            .map(
              (pr) => `<a class="card wip-card" href="${escHtml(sichereUrl(pr.url))}">
                <div class="wip-head">
                  <img class="avatar avatar-sm" src="${escHtml(pr.avatarUrl)}" alt="${escHtml(pr.author)}" width="28" height="28" loading="lazy" />
                  <span class="wip-author">@${escHtml(pr.author)}</span>
                  <span class="pill${pr.draft ? ' pill-draft' : ''}">${pr.draft ? 'Draft' : 'Open PR'}</span>
                </div>
                <div class="wip-title">#${escHtml(pr.number)} ${escHtml(pr.title)}</div>
              </a>`,
            )
            .join('\n')}
        </div>
      </div>`
    : '';

  const stand = kurzDatum(daten.gesamt && daten.gesamt.aktualisiertAm);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Formwerk — Open-Source CAD for 3D Printing</title>
  <meta name="description" content="Direct modelling on real B-rep solids, parametric templates, MCP remote control, and community contributor leaderboard." />
  <link rel="icon" type="image/png" href="bilder/icon.png" />
  <style>
    :root {
      --void: #000000;
      --panel: #0d0d0d;
      --card-alt: #141414;
      --card: #1a1a1a;
      --raised: #242424;
      --border: #2c2c2c;
      --text: #f4f4f4;
      --text-soft: #c8c8c8;
      --muted: #9a9996;
      --dim: #858585;
      --accent: #5a4cff;
      --accent-hi: #afafde;
      --accent-bg: #1e1d3c;
      --accent-border: #4d4d9f;
      --cta-bg: #d7d7ff;
      --cta-ink: #14123f;
      --cta-edge: #e9e9ff;
      --cta-shadow: 0 3px 0 #4d4d9f, 0 5px 0 #241f4f;
      --r: 12px;
      --r-sm: 8px;
      --max: 1120px;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; background: var(--void); color: var(--text); }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif;
      background: var(--void);
      color: var(--text);
      line-height: 1.55;
    }
    a { color: var(--accent-hi); text-decoration: none; }
    a:hover { text-decoration: underline; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .wrap { max-width: var(--max); margin: 0 auto; padding: 0 20px; }
    .nav {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(13, 13, 13, 0.94);
      border-bottom: 1px solid var(--border);
      backdrop-filter: blur(8px);
    }
    .nav-in {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      min-height: 60px;
    }
    .brand { display: flex; align-items: center; gap: 10px; color: var(--text); font-weight: 700; font-size: 1.05rem; }
    .brand:hover { text-decoration: none; }
    .brand img { width: 28px; height: 28px; border-radius: 6px; }
    .nav-links { display: flex; flex-wrap: wrap; gap: 18px; font-size: 0.92rem; }
    .nav-links a { color: var(--text-soft); }
    .nav-links a:hover { color: var(--text); text-decoration: none; }
    .hero { padding: 56px 0 40px; text-align: center; }
    .hero-icon { width: 72px; height: 72px; border-radius: 16px; margin-bottom: 16px; border: 1px solid var(--border); }
    .hero h1 { margin: 0 0 12px; font-size: clamp(2.1rem, 5vw, 3.4rem); letter-spacing: -0.03em; line-height: 1.1; }
    .hero p { margin: 0 auto 28px; max-width: 680px; color: var(--text-soft); font-size: 1.1rem; }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin-bottom: 36px; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 11px 20px;
      border-radius: var(--r-sm);
      font-weight: 600;
      font-size: 0.95rem;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--text);
      cursor: pointer;
    }
    .btn:hover { background: var(--raised); text-decoration: none; }
    .btn-primary {
      background: var(--cta-bg);
      color: var(--cta-ink);
      border-color: var(--cta-edge);
      box-shadow: var(--cta-shadow);
    }
    .btn-primary:hover { background: #e9e9ff; }
    .hero-media {
      max-width: 960px;
      margin: 0 auto;
      border: 1px solid var(--border);
      border-radius: var(--r);
      overflow: hidden;
      background: var(--panel);
    }
    .hero-media img { display: block; width: 100%; height: auto; }
    section { padding: 48px 0; border-top: 1px solid var(--border); }
    h2 { margin: 0 0 8px; font-size: 1.75rem; letter-spacing: -0.02em; }
    h3 { margin: 0 0 14px; font-size: 1.15rem; color: var(--text); }
    .lead { margin: 0 0 28px; color: var(--text-soft); max-width: 720px; }
    .muted { color: var(--muted); }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--r);
      padding: 18px;
    }
    .features-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin-bottom: 28px; }
    .features-grid h3 { margin-bottom: 6px; font-size: 1rem; color: var(--accent-hi); }
    .features-grid p { margin: 0; font-size: 0.92rem; color: var(--text-soft); }
    .gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
    .shot { background: var(--panel); border: 1px solid var(--border); border-radius: var(--r); overflow: hidden; margin: 0; }
    .shot img { display: block; width: 100%; height: auto; }
    .shot figcaption { padding: 10px 14px; font-size: 0.88rem; color: var(--text-soft); border-top: 1px solid var(--border); }
    .stats-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 22px; }
    .stat-card { background: var(--panel); border: 1px solid var(--border); border-radius: var(--r); padding: 16px; }
    .stat-card strong { display: block; font-size: 1.7rem; line-height: 1.15; color: var(--text); }
    .stat-card span { font-size: 0.85rem; color: var(--muted); }
    .maintainer-card {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 18px;
      background: var(--accent-bg);
      border-color: var(--accent-border);
      margin-bottom: 24px;
    }
    .maintainer-info { flex: 1 1 260px; }
    .maintainer-info p { margin: 4px 0 0; font-size: 0.92rem; color: var(--text-soft); }
    .badge {
      display: inline-block;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--accent-hi);
      margin-bottom: 2px;
    }
    .maintainer-stats { display: flex; gap: 22px; }
    .maintainer-stats div { text-align: center; }
    .maintainer-stats strong { display: block; font-size: 1.3rem; }
    .maintainer-stats span { font-size: 0.78rem; color: var(--text-soft); }
    .sort-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
    .sort-btns { display: flex; flex-wrap: wrap; gap: 8px; }
    .sort-btn {
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--card-alt);
      color: var(--text-soft);
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
    }
    .sort-btn[aria-pressed="true"] {
      background: var(--accent-bg);
      border-color: var(--accent-border);
      color: var(--text);
    }
    .leaderboard { display: flex; flex-direction: column; gap: 10px; }
    .contrib-row {
      display: flex;
      align-items: flex-start;
      gap: 14px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--r);
      padding: 14px 16px;
    }
    .rank { width: 32px; font-weight: 700; color: var(--dim); padding-top: 10px; flex-shrink: 0; }
    .avatar { width: 44px; height: 44px; border-radius: 50%; border: 1px solid var(--border); flex-shrink: 0; background: var(--panel); }
    .avatar-lg { width: 56px; height: 56px; }
    .avatar-sm { width: 28px; height: 28px; }
    .contrib-main { flex: 1; min-width: 0; }
    .contrib-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
    .login { font-weight: 700; color: var(--text); }
    .login-lg { font-size: 1.15rem; }
    .counts { display: flex; flex-wrap: wrap; gap: 14px; font-size: 0.88rem; color: var(--text-soft); }
    .counts a { color: var(--text-soft); }
    .counts a strong { color: var(--text); }
    .bar-track { height: 6px; background: var(--panel); border-radius: 999px; overflow: hidden; margin-bottom: 8px; }
    .bar-fill { height: 100%; background: var(--accent); border-radius: 999px; }
    .highlights { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip {
      font-size: 0.78rem;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--card-alt);
      color: var(--text-soft);
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .subsection { margin-top: 28px; }
    .wip-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .wip-card { display: block; color: var(--text); }
    .wip-card:hover { text-decoration: none; border-color: var(--accent-border); }
    .wip-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .wip-author { font-weight: 600; font-size: 0.9rem; flex: 1; }
    .pill {
      font-size: 0.72rem;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--accent-bg);
      border: 1px solid var(--accent-border);
      color: var(--accent-hi);
    }
    .pill-draft { background: var(--card-alt); border-color: var(--border); color: var(--muted); }
    .wip-title { font-size: 0.92rem; color: var(--text-soft); }
    .prompt-box { position: relative; background: var(--panel); border: 1px solid var(--border); border-radius: var(--r); padding: 16px; overflow-x: auto; }
    .prompt-box pre { margin: 0; font-size: 0.86rem; color: var(--text-soft); white-space: pre-wrap; }
    .prompt-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
    .empty-note { color: var(--text-soft); background: var(--panel); border: 1px solid var(--border); border-radius: var(--r); padding: 18px; }
    footer { border-top: 1px solid var(--border); padding: 28px 0 40px; font-size: 0.86rem; color: var(--dim); }
    .foot-in { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; }
    @media (max-width: 600px) {
      .maintainer-stats { width: 100%; justify-content: space-around; }
      .rank { width: 24px; }
    }
  </style>
</head>
<body>
  <header class="nav">
    <div class="wrap nav-in">
      <a class="brand" href="#">
        <img src="bilder/icon.png" alt="Formwerk logo" width="28" height="28" />
        <span>Formwerk</span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        <a href="#features">Features</a>
        <a href="#credits">Credits</a>
        <a href="#contribute">Contribute</a>
        <a href="${escHtml(repoUrl)}">GitHub</a>
        <a href="${escHtml(sichereWebsiteUrl)}" rel="noopener">Louis Bunt</a>
      </nav>
    </div>
  </header>

  <main>
    <div class="wrap hero">
      <img class="hero-icon" src="bilder/icon.png" alt="Formwerk" width="72" height="72" />
      <h1>CAD for 3D printing, built with people and AI agents.</h1>
      <p>Direct modelling on real B-rep solids (OpenCascade), sketches with constraints, parametric templates, 2D drawings, and remote control via CLI &amp; MCP.</p>
      <div class="actions">
        <a class="btn btn-primary" href="${escHtml(releaseUrl)}">${escHtml(releaseLabel)}</a>
        <a class="btn" href="#credits">View Credits</a>
        <a class="btn" href="${escHtml(repoUrl)}">Source on GitHub</a>
      </div>
      <div class="hero-media">
        <img src="bilder/demo-corexy.gif" alt="Formwerk CoreXY assembly and exploded view animation" />
      </div>
    </div>

    <section id="features">
      <div class="wrap">
        <h2>What Formwerk can do</h2>
        <p class="lead">Open-source, bilingual (English &amp; German), MIT OR Apache-2.0, and usable by hand or through your AI agent over MCP.</p>
        <div class="features-grid">
          <div class="card"><h3>Direct modelling &amp; sheet metal</h3><p>Primitives, extrude, revolve, loft, sweep, push/pull, variable fillet, shell, ribs, ISO threads, and 1:1 flat-pattern unfold.</p></div>
          <div class="card"><h3>Freeform SubD &amp; sculpting</h3><p>Catmull-Clark quad cages, six BVH sculpting brushes, isotropic remesh, QEM simplify, and CAD ↔ Freeform booleans.</p></div>
          <div class="card"><h3>Assemblies &amp; drawings</h3><p>Linked components, standard parts, joints, motion links, exploded views, and A4/A3 PDF/SVG/DXF technical drawings.</p></div>
          <div class="card"><h3>Plugins &amp; MCP control</h3><p>Sandboxed parametric generators plus <code>formwerk-cli</code> and 27 MCP tools for Claude Code, Codex, Gemini &amp; co.</p></div>
        </div>
        <div class="gallery">
          <figure class="shot">
            <img src="bilder/corexy-assembly.png" alt="CoreXY assembly in Formwerk Workbench layout" loading="lazy" />
            <figcaption>CoreXY assembly (Workbench + Lavender theme)</figcaption>
          </figure>
          <figure class="shot">
            <img src="bilder/corexy-exploded.png" alt="Radial exploded view" loading="lazy" />
            <figcaption>Radial exploded view</figcaption>
          </figure>
          <figure class="shot">
            <img src="bilder/generators-lavender.png" alt="Parametric generators with live parameter editor" loading="lazy" />
            <figcaption>Parametric generators &amp; live editor</figcaption>
          </figure>
          <figure class="shot">
            <img src="bilder/technical-drawing.png" alt="Four-view A4 technical drawing" loading="lazy" />
            <figcaption>2D engineering drawing (PDF / SVG / DXF)</figcaption>
          </figure>
        </div>
      </div>
    </section>

    <section id="credits">
      <div class="wrap">
        <h2>Credits &amp; Contributor Leaderboard</h2>
        <p class="lead">Everyone who helps build Formwerk — through merged pull requests, commits, and bug reports. Updated automatically from GitHub history.</p>
        <div class="stats-row">
          <div class="stat-card"><strong>${daten.gesamt.mitwirkendeAnzahl}</strong><span>Community contributors</span></div>
          <div class="stat-card"><strong>${daten.gesamt.mergedPrsGesamt}</strong><span>Merged PRs</span></div>
          <div class="stat-card"><strong>${daten.gesamt.commitsGesamt}</strong><span>Commits</span></div>
          <div class="stat-card"><strong>${daten.gesamt.stars}</strong><span>GitHub stars</span></div>
          <div class="stat-card"><strong>${daten.gesamt.forks}</strong><span>Forks</span></div>
        </div>

        ${maintainerHtml}

        <div class="sort-bar">
          <h3>Community Contributors</h3>
          <div class="sort-btns" role="group" aria-label="Sort contributors">
            <button class="sort-btn" type="button" data-sort="score" aria-pressed="true">Score</button>
            <button class="sort-btn" type="button" data-sort="prs" aria-pressed="false">Merged PRs</button>
            <button class="sort-btn" type="button" data-sort="commits" aria-pressed="false">Commits</button>
            <button class="sort-btn" type="button" data-sort="issues" aria-pressed="false">Issues</button>
          </div>
        </div>

        <div id="leaderboard" class="leaderboard">
          ${kartenMitwirkende}
        </div>

        ${inArbeitHtml}
      </div>
    </section>

    <section id="contribute">
      <div class="wrap">
        <h2>Contribute with your AI agent</h2>
        <p class="lead">Want to join the leaderboard? Pick an open issue, copy this prompt into Claude Code, Codex, Cursor, or Gemini, and review the diff before marking your PR ready.</p>
        <div class="prompt-box">
          <pre id="worker-prompt">${escHtml(WORKER_PROMPT)}</pre>
        </div>
        <div class="prompt-actions">
          <button id="copy-prompt" class="btn btn-primary" type="button">Copy worker prompt</button>
          <a class="btn" href="${escHtml(repoUrl)}/labels/good%20first%20issue">Browse good first issues</a>
          <a class="btn" href="${escHtml(repoUrl)}/blob/main/CONTRIBUTING.md">Read CONTRIBUTING.md</a>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div class="wrap foot-in">
      <span><a href="${escHtml(sichereWebsiteUrl)}" rel="noopener">louisbuntprojektsite.com</a> · Licensed under MIT OR Apache-2.0 · Zero trackers, zero external scripts.</span>
      <span>${stand ? `Last updated: ${escHtml(stand)}` : ''}</span>
    </div>
  </footer>

  <script>
    (function () {
      var daten = ${initialJson};
      var board = document.getElementById('leaderboard');
      var buttons = document.querySelectorAll('.sort-btn');
      function sortiere(feld) {
        if (!board) return;
        var rows = Array.prototype.slice.call(board.querySelectorAll('.contrib-row'));
        if (!rows.length) return;
        rows.sort(function (a, b) {
          var va = Number(a.getAttribute('data-' + feld) || '0');
          var vb = Number(b.getAttribute('data-' + feld) || '0');
          if (vb !== va) return vb - va;
          var sa = Number(a.getAttribute('data-score') || '0');
          var sb = Number(b.getAttribute('data-score') || '0');
          if (sb !== sa) return sb - sa;
          return String(a.getAttribute('data-login')).toLowerCase().localeCompare(String(b.getAttribute('data-login')).toLowerCase());
        });
        var max = Math.max(1, Number(rows[0].getAttribute('data-' + feld) || '1'));
        rows.forEach(function (row, i) {
          var rank = row.querySelector('.rank');
          if (rank) rank.textContent = '#' + (i + 1);
          var fill = row.querySelector('.bar-fill');
          if (fill) {
            var val = Number(row.getAttribute('data-' + feld) || '0');
            fill.style.width = (val > 0 ? Math.max(6, Math.round((val / max) * 100)) : 0) + '%';
          }
          board.appendChild(row);
        });
      }
      buttons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var feld = btn.getAttribute('data-sort') || 'score';
          buttons.forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
          sortiere(feld);
        });
      });
      var copyBtn = document.getElementById('copy-prompt');
      var promptEl = document.getElementById('worker-prompt');
      if (copyBtn && promptEl && navigator.clipboard) {
        copyBtn.addEventListener('click', function () {
          navigator.clipboard.writeText(promptEl.textContent || '').then(function () {
            var alt = copyBtn.textContent;
            copyBtn.textContent = 'Copied!';
            setTimeout(function () { copyBtn.textContent = alt; }, 1600);
          }).catch(function () {});
        });
      }
      void daten;
    })();
  </script>
</body>
</html>
`;
}

// ── GitHub API Client (fetch mit GITHUB_TOKEN, Fallback lokal über `gh api`) ─────────────────────────────────────────
async function githubJson(endpoint, { token, paginate = false, optional = false } = {}) {
  const clean = endpoint.replace(/^\/+/, '');
  if (token) {
    const baseHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'formwerk-credits-bot',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const ladeSeite = async (url) => {
      const res = await fetch(url, { headers: baseHeaders });
      if (optional && res.status === 404) return { data: null, next: null };
      if (!res.ok) throw new Error(`GitHub API ${res.status} on ${url}`);
      const link = res.headers.get('link') || '';
      const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
      return { data: await res.json(), next: nextMatch ? nextMatch[1] : null };
    };
    const startUrl = `https://api.github.com/${clean}`;
    if (!paginate) return (await ladeSeite(startUrl)).data;
    const gesamt = [];
    let url = startUrl;
    while (url) {
      const { data, next } = await ladeSeite(url);
      if (Array.isArray(data)) gesamt.push(...data);
      url = next;
    }
    return gesamt;
  }

  // Lokaler Fallback über gh-CLI (niemals Token auslesen oder ausgeben)
  const args = paginate ? ['api', '--paginate', '--slurp', clean] : ['api', clean];
  try {
    const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const parsed = JSON.parse(out);
    if (paginate && Array.isArray(parsed)) return parsed.flat();
    return parsed;
  } catch (err) {
    if (optional) return null;
    throw err;
  }
}

async function ladeDatenAusGithub({ owner = STANDARD_OWNER, repoName = STANDARD_REPO, token = process.env.GITHUB_TOKEN } = {}) {
  const basis = `repos/${owner}/${repoName}`;
  const [repo, release, commits, pulls, issues] = await Promise.all([
    githubJson(basis, { token }),
    githubJson(`${basis}/releases/latest`, { token, optional: true }),
    githubJson(`${basis}/commits?per_page=100`, { token, paginate: true }),
    githubJson(`${basis}/pulls?state=all&per_page=100`, { token, paginate: true }),
    githubJson(`${basis}/issues?state=all&per_page=100`, { token, paginate: true }),
  ]);

  const ownerKey = owner.toLowerCase();
  const prCommitsMap = {};
  for (const pr of pulls || []) {
    if (pr && pr.merged_at && pr.user && pr.user.login && pr.user.login.toLowerCase() === ownerKey) {
      const liste = await githubJson(`${basis}/pulls/${pr.number}/commits?per_page=100`, { token, paginate: true, optional: true });
      if (Array.isArray(liste)) prCommitsMap[pr.number] = liste;
    }
  }

  return berechneCredits({
    repo: repo || {},
    release,
    commits: Array.isArray(commits) ? commits : [],
    pulls: Array.isArray(pulls) ? pulls : [],
    prCommitsMap,
    issues: Array.isArray(issues) ? issues : [],
    owner,
  });
}

function kopiereAssets(siteDir, rootDir) {
  const zielBilder = path.join(siteDir, 'bilder');
  fs.mkdirSync(zielBilder, { recursive: true });
  const quellBilder = path.join(rootDir, 'docs', 'bilder');
  if (fs.existsSync(quellBilder)) {
    for (const datei of fs.readdirSync(quellBilder)) {
      const src = path.join(quellBilder, datei);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, path.join(zielBilder, datei));
      }
    }
  }
  const iconSrc = path.join(rootDir, 'formwerk', 'build', 'icon.png');
  if (fs.existsSync(iconSrc)) {
    fs.copyFileSync(iconSrc, path.join(zielBilder, 'icon.png'));
  }
}

async function haupt(argv = process.argv.slice(2)) {
  let readmePfad = null;
  let siteDir = null;
  let repoEnv = process.env.GITHUB_REPOSITORY || `${STANDARD_OWNER}/${STANDARD_REPO}`;
  let pagesUrl = STANDARD_PAGES_URL;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--readme' && argv[i + 1]) readmePfad = argv[++i];
    else if (argv[i] === '--site' && argv[i + 1]) siteDir = argv[++i];
    else if (argv[i] === '--repo' && argv[i + 1]) repoEnv = argv[++i];
    else if (argv[i] === '--pages-url' && argv[i + 1]) pagesUrl = argv[++i];
  }

  if (!readmePfad && !siteDir) {
    console.error('Usage: node scripts/credits/credits.js [--readme README.md] [--site _site] [--repo owner/name]');
    process.exit(1);
  }

  const [owner, repoName] = repoEnv.split('/');
  const rootDir = path.resolve(__dirname, '..', '..');
  const daten = await ladeDatenAusGithub({ owner, repoName });

  if (readmePfad) {
    const abs = path.resolve(readmePfad);
    const alt = fs.readFileSync(abs, 'utf8');
    const block = formatiereReadmeBlock(daten, { pagesUrl });
    const neu = aktualisiereReadmeText(alt, block);
    if (neu !== alt) fs.writeFileSync(abs, neu, 'utf8');
    console.log(`Updated credits in ${readmePfad} (${daten.mitwirkende.length} community contributors, ${daten.inArbeit.length} open community PRs).`);
  }

  if (siteDir) {
    const absDir = path.resolve(siteDir);
    fs.mkdirSync(absDir, { recursive: true });
    kopiereAssets(absDir, rootDir);
    fs.writeFileSync(path.join(absDir, 'index.html'), baueProjektSeite(daten, { repoOwner: owner, repoName }), 'utf8');
    fs.writeFileSync(path.join(absDir, 'credits.json'), JSON.stringify(daten, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(absDir, '.nojekyll'), '', 'utf8');
    console.log(`Built project site in ${siteDir} (${daten.mitwirkende.length} community contributors).`);
  }
}

if (require.main === module) {
  haupt().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  START_MARKE,
  END_MARKE,
  STANDARD_OWNER,
  STANDARD_REPO,
  STANDARD_PAGES_URL,
  STANDARD_WEBSITE_URL,
  escHtml,
  escMd,
  sichereUrl,
  istBot,
  berechneCredits,
  formatiereReadmeBlock,
  aktualisiereReadmeText,
  baueProjektSeite,
  kopiereAssets,
};
