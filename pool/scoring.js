/* pool/scoring.js — THE ONE CLIENT-SIDE COPY OF THE POOL'S SCORING RULES.
 *
 * Why this file exists (2026-08-09): the rule already lives in two places by necessity — the
 * server persists the score (api/football-pool.js scoreWeek/coverOf) and the browser recomputes it
 * live from ESPN, because ESPN 403s every server-side request from our network. Two copies is the
 * unavoidable minimum, and the codebase has warned for weeks that if they ever disagree "the board
 * silently lies about who won the week". Adding a live tracker page would have made it THREE.
 *
 * So both browser pages — the full board (football.html) and the bookmarkable live tracker
 * (live.html) — load this. Any change here must be mirrored in api/football-pool.js, and nowhere
 * else.
 *
 * THE RULES
 *   spread : the favourite must win by MORE than the line; exactly on it is a push
 *   pickem : no line, highest score wins; a tie is a push
 *   total  : combined score over/under the number; exactly on it is a push
 *   scoring: 1 point per correct pick. A PUSH IS WORTH ZERO (Keith 2026-08-09; it was ½ before).
 *   winner : most games won. Ties share the crown.
 *
 * A fixture may appear TWICE on one slate — once against the spread and once as a total. They are
 * separate entries with separate ids (`<id>` and `<id>#ou`) and they score independently.
 */
const POOL_SB = {
  nfl: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
  cfb: 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard',
};

/* ⛔ ONE DAY PER REQUEST — ESPN STOPPED ACCEPTING DATE RANGES (2026-09-16). `?dates=YYYYMMDD-YYYYMMDD`
   answers 400 for every range now, including the ones that scored Weeks 1 and 2; a single day still
   answers 200 (empty on an off day). Same padded window as before — the day before the first kickoff
   through two days after the last — walked one day at a time, events merged by id. ESPN files a game
   under its EASTERN day, which the padding absorbs. Mirrors dayList()/fetchScoreboard() in
   api/football-pool.js exactly; change both or neither. */
/* ⛔ THE COLLEGE FEED STOPPED HONOURING THE DATE (found 2026-12-13, Army-Navy). Once the bowl
   schedule was published (between 12-09 and 12-12), `college-football/scoreboard?dates=<day>&groups=80`
   ignores the date and answers the whole bowl list — 47 events, 12-15 through 01-26, the same for
   every day asked. Army-Navy (401862844, Sat 12-12, final ARMY 27 NAVY 24) was never in it, so the
   tracker showed it not started and the server's auto-finalize would never have scored the week.
   Measured on both ESPN hosts: adding `&seasontype=2` restores the per-day answer (12-12 -> Army-Navy
   alone; 12-19 -> that day's bowls too); `scoreboard/<eventId>` answers one event in the same shape
   as an `events[]` entry, 404 for an unknown id. NFL was unaffected. Three defenses, because the
   seasontype fix is an undocumented quirk:
     1. college day reads add `&seasontype=2`;
     2. an event dated outside the padded window below is dropped before it is merged — a feed
        answering a different day must never land, because every event is also keyed AWAY@HOME and
        a hand-built game would resolve to a different game with the same matchup;
     3. any ESPN-numbered, non-manual game the sweep did not return is read by id
        (`scoreboard/<id>`), accepted only if the answer carries that exact id.
   Mirrors slateWindow()/fetchScoreboard() in api/football-pool.js exactly; change both or neither. */
function slateWindow(games) {
  const ds = games.map(g => Date.parse(g.date)).filter(t => !isNaN(t));
  if (!ds.length) return null;
  const DAY = 864e5, day0 = t => Math.floor(t / DAY) * DAY;
  // 00:00Z of the day before the first game's UTC day, up to (not including) 00:00Z three days
  // after the last game's UTC day — exactly the span dayList() walks.
  return { lo: day0(Math.min(...ds)) - DAY, hi: day0(Math.max(...ds)) + 3 * DAY };
}
function dayList(games) {
  // A game with no date is skipped first (2026-12-16): `new Date(null)` is 1970-01-01, a valid
  // date, so it would pass the isNaN filter and walk about 20,000 days from 1970 to the slate.
  const ds = games.filter(g => g && g.date).map(g => new Date(g.date)).filter(d => !isNaN(d));
  if (!ds.length) return [];
  const f = d => d.toISOString().slice(0, 10).replace(/-/g, '');
  const min = new Date(Math.min(...ds)), max = new Date(Math.max(...ds));
  min.setUTCHours(0, 0, 0, 0); max.setUTCHours(0, 0, 0, 0);
  min.setDate(min.getDate() - 1); max.setDate(max.getDate() + 2);
  const days = [];
  for (const d = new Date(min); d <= max; d.setDate(d.getDate() + 1)) days.push(f(d));
  return days;
}

async function liveScores(games) {
  const out = {};
  for (const lg of ['nfl', 'cfb']) {
    const mine = games.filter(g => g.league === lg);
    if (!mine.length) continue;
    try {
      const byId = new Map();
      const win = slateWindow(mine);
      const inWin = e => { const t = Date.parse(e.date); return !!win && t >= win.lo && t < win.hi; };
      await Promise.all(dayList(mine).map(async day => {
        try {
          const j = await (await fetch(POOL_SB[lg] + '?dates=' + day + (lg === 'cfb' ? '&groups=80&seasontype=2' : ''), { cache: 'no-store' })).json();
          for (const e of (j.events || [])) if (e && e.id != null && inWin(e)) byId.set(String(e.id), e);
        } catch (e) { /* one bad day leaves that day's games unscored ("—"); the others still render */ }
      }));
      // By id, for every ESPN-numbered game the sweep did not return (2026-12-13, see above).
      const want = [...new Set(mine.filter(g => !g.manual).map(g => String(g.id).split('#')[0]).filter(id => /^\d+$/.test(id)))];
      await Promise.all(want.filter(id => !byId.has(id)).map(async id => {
        try {
          const r = await fetch(POOL_SB[lg] + '/' + id, { cache: 'no-store' });
          if (!r.ok) return;
          const e = await r.json();
          if (e && typeof e === 'object' && String(e.id) === id) byId.set(id, e);
        } catch (e) { /* that game stays unscored ("—") */ }
      }));
      for (const e of byId.values()) {
        const c = (e.competitions || [])[0];
        if (!c) continue;
        const home = (c.competitors || []).find(x => x.homeAway === 'home'), away = (c.competitors || []).find(x => x.homeAway === 'away');
        if (!home || !away) continue;
        const sc = {
          homeScore: Number(home.score || 0), awayScore: Number(away.score || 0),
          state: c.status && c.status.type ? c.status.type.state : undefined,
          detail: (c.status && c.status.type && c.status.type.shortDetail) || '',
          /* ESPN's OWN kickoff, in ms. Carried purely so the board can order finished games by
             when they ended (see boardOrder below). Preferred over our stored g.date because a
             hand-built slate's times were converted ET->UTC by hand and can be an hour out — and
             an hour is exactly the size of error that reorders a Sunday. */
          kickoff: Date.parse(e.date) || null,
          /* WHO IS PLAYING, IN WORDS (2026-11-01). Display-only: the names and AP ranks ESPN
             carries on the live feed, so a week built BEFORE names were stored on the game
             (Weeks 1–9 of 2026) still reads "#2 Ohio State @ USC" on the board and the tracker.
             gameTitle() prefers what is stored on the game; this is its fallback. The server never
             needs these — nothing here scores — so fetchFinals() does not mirror them. */
          awayName: away.team.shortDisplayName || away.team.location || null,
          homeName: home.team.shortDisplayName || home.team.location || null,
          awayRank: rankOf(away.curatedRank && away.curatedRank.current),
          homeRank: rankOf(home.curatedRank && home.curatedRank.current),
        };
        out[String(e.id)] = sc;
        /* ALSO key by matchup. A hand-built slate carries our own ids, which will never equal an
           ESPN event id — lookup by id alone would find nothing and every game would sit unscored
           forever with no error. Matchup is stable and unique within a week, and it is also what
           lets an over/under entry (`<id>#ou`) resolve to the same fixture's score. */
        out[away.team.abbreviation + '@' + home.team.abbreviation] = sc;
      }
    } catch (e) { /* a failed fetch leaves those games unscored, which renders as "—" */ }
  }
  return out;
}

// The covering side: a team abbreviation, 'OVER', 'UNDER', 'PUSH', or null when not yet scoreable.
function coverOf(g, sc, requireFinal) {
  if (!sc) return null;
  if (requireFinal && sc.state !== 'post') return null;
  if (sc.homeScore == null || sc.awayScore == null) return null;
  if (g.market === 'total') {
    const combined = sc.homeScore + sc.awayScore;
    if (combined > g.total) return 'OVER';
    if (combined < g.total) return 'UNDER';
    return 'PUSH';
  }
  if (g.pickem) {
    if (sc.homeScore === sc.awayScore) return 'PUSH';
    return sc.homeScore > sc.awayScore ? g.homeAbbrev : g.awayAbbrev;
  }
  const favHome = g.favAbbrev === g.homeAbbrev;
  const favScore = favHome ? sc.homeScore : sc.awayScore, dogScore = favHome ? sc.awayScore : sc.homeScore;
  const dog = favHome ? g.awayAbbrev : g.homeAbbrev;
  if (favScore - dogScore > g.line) return g.favAbbrev;
  if (favScore - dogScore === g.line) return 'PUSH';
  return dog;
}

// Three-way lookup, mirroring resultFor() on the server: id → base id → matchup.
const scoreFor = (g, scores) =>
  scores[g.id] || scores[String(g.id).split('#')[0]] || scores[g.awayAbbrev + '@' + g.homeAbbrev] || null;

// How a market is written. A total must never render as an empty spread.
const marketLabel = g => g.market === 'total' ? ('O/U ' + g.total) : (g.pickem ? 'PICK EM' : g.spreadText);

/* ─────────────────────────────────────────────────────────────────────────────
   WHO IS PLAYING, IN WORDS (the crew, via Keith 2026-11-01, from /pool/live on a phone).

   "OSU @ USC · KSU @ COLO · ARIZ @ TTU" — on a phone the abbreviations are the whole title, and
   for college football they are not a language anyone speaks. Three asks, one rule:
     1. college games are titled with the school names ESPN uses on its own scoreboard
        (`team.shortDisplayName`: "Ohio State", "USC", "Texas Tech");
     2. a ranked team carries its AP number the way ESPN prints it — "#2 Ohio State";
     3. the title is a link to ESPN's page for that game.

   NFL TITLES ARE UNCHANGED ("TEN @ CIN"). The ask was college in particular, and the score line
   and the pick buttons already speak NFL abbreviations — the crew knows them.

   WHERE THE NAMES COME FROM, IN ORDER:
     · stored on the game (`awayName/homeName/awayRank/homeRank`) — written by the commissioner
       page when the slate is built and re-pulled by the server at lock, so the rank is FROZEN at
       lock exactly like the spread, and a finished week is a record that needs no live feed
       (the golf-board lesson: a record must not depend on a third-party feed);
     · else the live scoreboard (`sc.awayName…`, carried by liveScores above) — this is what
       titles Weeks 1–9 of 2026, built before the fields existed, on the board and the tracker;
     · else `g.short`, exactly as before — the picks page and the pre-reveal card make no ESPN
       call, so a legacy week reads there as it always did.

   THE LINK IS DERIVED FROM THE ID, not stored: an ESPN-loaded game has a numeric event id, and
   ESPN's game page is `/<league>/game/_/gameId/<id>` for both codes (verified 2026-11-01). The
   over/under twin (`<id>#ou`) links to the same fixture. A hand-built game (`pre1-DET-CIN`) has
   no page to link to and renders as plain text — never a guessed URL.

   ESPN's `curatedRank.current` is 99 for an unranked team; only 1–25 is a rank.
   Display only, like marketLabel: reads the game, mutates nothing.
   ───────────────────────────────────────────────────────────────────────────── */
const ESPN_GAME = {
  nfl: 'https://www.espn.com/nfl/game/_/gameId/',
  cfb: 'https://www.espn.com/college-football/game/_/gameId/',
};
function rankOf(r) {
  const n = Number(r);
  return Number.isInteger(n) && n >= 1 && n <= 25 ? n : null;
}
function espnGameUrl(g) {
  const base = String((g && g.id) || '').split('#')[0];
  const path = ESPN_GAME[g && g.league];
  return path && /^\d+$/.test(base) ? path + base : null;
}
// One side of the title: "#2 Ohio State", "USC", or the abbreviation when no name is known.
function teamLabel(g, side, sc) {
  const ab = String((side === 'home' ? g.homeAbbrev : g.awayAbbrev) || '');
  if (g.league !== 'cfb') return ab;
  const stored = g[side + 'Name'];
  const name = stored || (sc && sc[side + 'Name']) || null;
  if (!name) return ab;
  // The rank travels with the name it was captured alongside — stored with stored, feed with feed.
  const rank = rankOf(stored ? g[side + 'Rank'] : (sc && sc[side + 'Rank']));
  return (rank ? '#' + rank + ' ' : '') + name;
}
function gameTitle(g, sc) {
  const named = s => !!(g[s + 'Name'] || (sc && sc[s + 'Name']));
  if (g.league !== 'cfb' || !named('away') || !named('home')) {
    return g.short || (String(g.awayAbbrev || '') + ' @ ' + String(g.homeAbbrev || ''));
  }
  // ESPN writes a neutral-site game "FLA VS UGA", not "@" — keep that distinction in words.
  const joiner = /\bVS\b/i.test(g.short || '') ? ' vs ' : ' @ ';
  return teamLabel(g, 'away', sc) + joiner + teamLabel(g, 'home', sc);
}
const escTitle = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* The one piece of title markup all three pages paint. Styled by `.gl` on each page. */
function gameTitleHtml(g, sc) {
  const url = espnGameUrl(g), t = escTitle(gameTitle(g, sc));
  return url
    ? '<a class="gl" href="' + escTitle(url) + '" target="_blank" rel="noopener">' + t + '</a>'
    : '<span class="gl">' + t + '</span>';
}

/* WHICH LEAGUE, AT A GLANCE (Keith 2026-11-01, from the board on his phone, pointing at the empty
   top-right corner of a game card: "Can we put the NFL logo where the red box is - to make it
   clear its an nfl game - or something like that").

   The league was already named in the small grey line under the title ("DAL -7 · NFL"), which is
   exactly where nobody looks. A badge in the card's corner says it at a glance: the NFL shield
   from ESPN's own CDN for a pro game, and a small "CFB" pill for college — ESPN publishes no
   league logo for college football (probed 2026-11-01: /leagues/500/college-football.png,
   ncaa.png, ncaaf.png all 404), and the schools' own logos are a different feature. The <img>
   carries alt text, so if the CDN ever fails the badge degrades to the word "NFL", not to nothing.
   Display only; styled by `.lgb` on each page. */
const LEAGUE_BADGE = {
  nfl: { img: 'https://a.espncdn.com/combiner/i?img=/i/teamlogos/leagues/500/nfl.png&h=80', label: 'NFL', title: 'NFL' },
  cfb: { img: null, label: 'CFB', title: 'College football' },
};
function leagueBadge(g) {
  const b = LEAGUE_BADGE[g && g.league];
  if (!b) return '';
  return '<span class="lgb lgb-' + g.league + '" title="' + b.title + '">'
    + (b.img ? '<img src="' + b.img + '" alt="' + b.label + '" loading="lazy">' : b.label)
    + '</span>';
}

/* ─────────────────────────────────────────────────────────────────────────────
   DISPLAY ORDER (Mike, via Keith 2026-08-21; refined 2026-08-22).

   A slate is stored in **the order the commissioner built it**, which is not chronological and
   has no reason to be: `2026-pre2` shipped with LV @ HOU — the Thursday-night game, the FIRST to
   finish — sitting fourth, below three games that had not kicked off. The result you most wanted
   to look at was the one furthest down the page.

   THE ORDER DEPENDS ON WHETHER THE WEEK IS STILL RUNNING, because a live board and a finished
   board are answering two different questions.

     WHILE THE WEEK IS LIVE — "what just happened?"
       1. FINAL, most recently finished first
       2. IN PROGRESS
       3. NOT STARTED, soonest kickoff first
       The newest result is always at the top, where you look first.

     ONCE THE WEEK IS FINALIZED — "how did the week go?"
       Plain chronological, oldest first. A finished week is a RECORD, and a record reads
       forwards: Thursday at the top, the game that decided it at the bottom. Keith, on the
       finalized `2026-pre2` board, 2026-08-22 — the same reason a completed golf pool stopped
       polling ESPN and started rendering a stored result. Live affordances and records are not
       the same artifact.

   ⚠ ESPN PUBLISHES NO "GAME ENDED AT" TIMESTAMP, so "most recently finished" is necessarily
   inferred. Within the finished group we order by KICKOFF, latest first — football games are
   close enough to the same length that later-starting means later-finishing, and two games in
   the same slot end within minutes of each other anyway. It is a proxy, and it is named as one
   here rather than dressed up as a fact. The kickoff used is ESPN's own (`sc.kickoff`) where we
   have it, falling back to the stored `g.date`.

   Leagues are deliberately NOT grouped: a mixed NFL/college week reads as ONE timeline. Both
   pages label every row with its league, because the abbreviations are not unique across the two
   codes (CIN, BUF, MIA, HOU are the same string in both).

   THIS IS DISPLAY ONLY. Scoring iterates `wk.games` and is order-independent; this returns a
   SORTED COPY and never mutates the week. Nothing here may change a score, and no server change
   is required — which is the whole reason it is safe to derive on the client on every paint.
   ───────────────────────────────────────────────────────────────────────────── */
/* SAME KICKOFF. Two entries for ONE fixture (spread + its `#ou` twin) must stay adjacent in
   EVERY mode — splitting a game away from its own over/under would be worse than the order it
   replaced. Group by base id, spread above total, then by id so the sort is total and the paint
   never jitters between refreshes. */
function pairAdjacent(a, b) {
  const ida = String(a.id).split('#')[0], idb = String(b.id).split('#')[0];
  if (ida !== idb) return ida < idb ? -1 : 1;
  const ma = a.market === 'total' ? 1 : 0, mb = b.market === 'total' ? 1 : 0;
  if (ma !== mb) return ma - mb;
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/* ⛔ THE CARD READS FORWARDS — FIRST GAME TO LAST (Keith, 2026-09-02, from the Week 1 picks page
   on his phone: "when picking games these should present in the order of games, first to last").
   What he was looking at was Sunday 7:30pm at the top, Saturday 3:30pm second, then two Sunday
   1:00pm games — i.e. **the order the commissioner built the slate in**, which is grouped by the
   league he loaded (CFB then NFL) and is chronological only by accident.

   A CARD YOU ARE FILLING IN IS A SCHEDULE, NOT A RESULT. boardOrder's newest-finished-first rule
   answers "what just happened", which is the right question for a board with scores on it and the
   wrong one for a page where nothing has kicked off yet — there, the only order that means
   anything is the one the games are played in. That is also the order the lock email lists them
   in (api/football-pool.js), so the email and the card cannot disagree about which game is first.

   ⚠ It takes NO scores and makes no ESPN call, deliberately: the picks page has no reason to
   fetch a scoreboard, and ESPN 403s this network anyway. Ordering by our stored `g.date` is the
   whole rule. Display only, and it returns a SORTED COPY — same contract as boardOrder. */
function slateOrder(games) {
  return (games || []).slice().sort((a, b) => {
    const ka = Date.parse(a.date) || 0, kb = Date.parse(b.date) || 0;
    return ka !== kb ? ka - kb : pairAdjacent(a, b);
  });
}

function boardOrder(games, scores, finalized) {
  const bucket = (g) => {
    const st = (scoreFor(g, scores) || {}).state;
    return st === 'post' ? 0 : st === 'in' ? 1 : 2;
  };
  const kickOf = (g) => {
    const sc = scoreFor(g, scores) || {};
    return sc.kickoff || Date.parse(g.date) || 0;
  };
  const pair = pairAdjacent;
  return (games || []).slice().sort((a, b) => {
    const ka = kickOf(a), kb = kickOf(b);
    // A FINALIZED WEEK IS A RECORD — read it forwards, and never mind the buckets (by the time a
    // week can be finalized every game in it is final anyway; finalize_week refuses otherwise).
    if (finalized) return ka !== kb ? ka - kb : pair(a, b);
    const ba = bucket(a), bb = bucket(b);
    if (ba !== bb) return ba - bb;
    // Finished games run newest-first; anything still to come reads forwards, as a schedule should.
    if (ka !== kb) return ba === 0 ? kb - ka : ka - kb;
    return pair(a, b);
  });
}

function weekPoints(wk, scores) {
  const pts = {}, detail = {};
  const players = Object.keys(wk.picks || {});
  players.forEach(p => { pts[p] = 0; detail[p] = {}; });
  for (const g of (wk.games || [])) {
    const cov = coverOf(g, scoreFor(g, scores), true);
    for (const p of players) {
      const mypick = (wk.picks[p].picks || {})[g.id];
      if (!mypick) { detail[p][g.id] = '—'; continue; }
      if (!cov) { detail[p][g.id] = mypick; continue; }
      if (cov === 'PUSH') { detail[p][g.id] = 'P'; }        // a push is worth ZERO
      else if (cov === mypick) { pts[p] += 1; detail[p][g.id] = 'W'; }
      else detail[p][g.id] = 'L';
    }
  }
  return { pts, detail };
}

/* ─────────────────────────────────────────────────────────────────────────────
   A GAME EVERYONE PICKED THE SAME WAY CANNOT MOVE THE STANDINGS (Keith, 2026-09-05:
   "If all the players in the pool pick the same side of a game can we somehow show that — like
   highlight the game on the screen — as it's essentially not significant.")

   Week 1 had two of them out of eighteen (TXST @ TEX and ECU @ ALA — six of six on the
   favourite). Whatever those games do, every player gains or loses the same point, so the gap
   between any two players is untouched. The board greys them out so the eye goes to the games
   that can actually decide the week.

   THE RULE IS STRICT ON PURPOSE. "Unanimous" means EVERY player on the board holds the SAME
   NON-EMPTY pick on that entry. Five on TEX and one blank is NOT unanimous — the blank player
   gets nothing while five gain a point, so that game does move the standings, and greying it
   would tell him the wrong thing. Fewer than two players is never unanimous: there is nobody to
   agree with, and nothing for the highlight to say.

   ⛔ ONLY AFTER REVEAL. While picks are hidden, "everyone so far has TEX" leaks the very thing
   the hidden-until-all-lock rule protects. The server masks other players' cards until the board
   is open (api/football-pool.js — a masked entry carries `hidden:true` and no `picks`), so a
   masked week can never satisfy the rule; and this refuses outright if any entry is masked, so a
   viewer who has locked their own card cannot be shown a tag built from one visible card. Both
   pages also only call it from the revealed branch. Belt, braces, and the server.

   Display only, like boardOrder: reads wk, mutates nothing, returns { [gameId]: side }. An
   over/under twin (`<id>#ou`) is judged on its own — six on OVER is unanimous even if the spread
   pick on the same fixture is split. Mirror nothing on the server: this never scores anything.
   ───────────────────────────────────────────────────────────────────────────── */
function unanimousPicks(wk) {
  const out = {};
  const entries = Object.values((wk && wk.picks) || {});
  if (entries.length < 2) return out;
  if (entries.some(e => e && e.hidden)) return out;
  for (const g of ((wk && wk.games) || [])) {
    let side = null, all = true;
    for (const e of entries) {
      const p = ((e && e.picks) || {})[g.id];
      if (!p) { all = false; break; }
      if (side === null) side = p;
      else if (p !== side) { all = false; break; }
    }
    if (all && side) out[g.id] = side;
  }
  return out;
}

/* ─────────────────────────────────────────────────────────────────────────────
   WHO IS LOOKING (2026-08-19). An open board is now answered PER VIEWER: while a
   member added mid-week still has a card to fill, only a viewer who has locked their
   own picks gets to see everyone else's (api/football-pool.js). That is only usable
   if the read-only pages can say who they are — before this, the board and the live
   tracker were entirely anonymous, so a player who HAD picked would have lost the
   board to a gate meant for someone else.

   Stored under one key, in ONE place, for the same reason the scoring rules are:
   three pages read it. It moves from sessionStorage to localStorage because the
   tracker is meant to be BOOKMARKED — a per-tab session is gone by the time it is
   opened from the home screen, which is exactly how it gets used. A tab already
   holding the old session keeps working: the read falls back to sessionStorage and
   migrates it forward.

   ⚠ This puts a 4-digit PIN in localStorage on the member's own phone. It is the same
   credential already sent to them by text and already accepted in a GET query string
   (Codex #6, deliberately deferred) — phone-as-identity with a one-time code is the
   real answer and is scoped as that rebuild, not as a patch here.
   ───────────────────────────────────────────────────────────────────────────── */
const POOL_SESSION_KEY = 'fb_me';
const poolSession = {
  get() {
    try {
      let raw = localStorage.getItem(POOL_SESSION_KEY);
      if (!raw) {
        raw = sessionStorage.getItem(POOL_SESSION_KEY);
        if (raw) localStorage.setItem(POOL_SESSION_KEY, raw);   // carry an open tab forward
      }
      const v = raw ? JSON.parse(raw) : null;
      return v && v.name && v.pin ? v : null;
    } catch (e) { return null; }
  },
  set(name, pin) {
    try { localStorage.setItem(POOL_SESSION_KEY, JSON.stringify({ name, pin })); } catch (e) {}
    try { sessionStorage.setItem(POOL_SESSION_KEY, JSON.stringify({ name, pin })); } catch (e) {}
  },
  clear() {
    try { localStorage.removeItem(POOL_SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(POOL_SESSION_KEY); } catch (e) {}
  },
  // Identity for a read-only GET. Empty string when signed out, so it concatenates safely.
  query() {
    const s = poolSession.get();
    return s ? '&name=' + encodeURIComponent(s.name) + '&pin=' + encodeURIComponent(s.pin) : '';
  },
};

/* ─────────────────────────────────────────────────────────────────────────────
   THE MONEY (Keith 2026-08-25).

   Taken from the commissioner's OWN 2025 workbook — `Pool Screenshots\Picks week 1.xlsx`,
   20 weeks, six players (Mike, Nick, Mark, Bob, Brandon, Brad) — rather than invented here.
   What that sheet encodes, and what this reproduces exactly:

     · EVERY PLAYER IN A WEEK PAYS $50. The pot is entrants x $50.
     · THE WEEKLY WINNER TAKES THE POT. Week 1 2025: Nick +250, five others -50.
     · A TIE SPLITS IT. Week 3: Mark and Brad +100 each (pot 300 / 2 = 150, less their own 50).
       Week 9: a three-way, +50 each (300 / 3 = 100, less 50). Both check out to the dollar.
     · THE SEASON TOTAL IS THE SUM OF THE WEEKS. The sheet totals in blocks of four and then
       recaps; the recap is all that matters here. 2025 finished Mark +600 · Bob +50 · Brad +50 ·
       Brandon 0 · Mike -150 · Nick -550.
     · The legend, printed twice on that sheet and reused verbatim on both pages here:
       **"Black Gets / Red Pays."** It is the crew's own language for the column and it says in
       three words what a signed number does not.

   ⛔ IT IS ZERO-SUM, AND THAT IS THE INVARIANT WORTH TESTING. Every dollar paid in is paid out
   in the same week, so the season column must always sum to exactly 0. The 2025 recap does. If
   a change here ever makes it not, the ledger is inventing or destroying money and the gate
   fails on that single assertion rather than on six numbers nobody can check by eye.

   WHO IS IN A WEEK. Entrants come from the week summary's own `pickedBy`/`savedBy` — names, not
   ids, and present on every `?list=` row whether or not the board is revealed, so the hub can
   price a week without ever seeing a pick. Both lists count: `pickedBy` is locked cards and
   `savedBy` is saved-not-locked, and weekPoints() scores BOTH, so charging only the locked ones
   would bill a different set of people than the one that could win. A named winner missing from
   both is folded in rather than dropped — you cannot win a week without a card in it, and
   dropping them would quietly break zero-sum by paying a pot to nobody.

   PRESEASON IS PRICED LIKE ANY OTHER WEEK (Keith, 2026-08-25: "pre-season is just for test — you
   can act as if they carry money. But we will reset everything once the regular season starts.
   No one is picking for real"). So there is deliberately NO preseason exemption in this code:
   the shakedown exercises the real ledger, and the slate wipe at the regular season resets it.

   THE STAKE IS HARDCODED at Keith's instruction — a constant, not pool config. Changing it is a
   one-line edit and a deploy.
   ───────────────────────────────────────────────────────────────────────────── */
const WEEKLY_STAKE = 50;

// "TIE: BOB N, NICK P" → ['BOB N','NICK P']; a single name → one entry; nothing → [].
function weekWinners(w) {
  return String((w && w.weeklyWinner) || '')
    .replace(/^TIE:\s*/i, '')
    .split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
}

// Everyone with a card in the week, plus any winner not listed in one (see the note above).
function weekEntrants(w, winners) {
  const seen = {}, out = [];
  const push = (n) => {
    const k = String(n || '').trim().toUpperCase();
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(k);
  };
  ((w && w.pickedBy) || []).forEach(push);
  ((w && w.savedBy) || []).forEach(push);
  (winners || []).forEach(push);
  return out;
}

/* The season ledger. Reads ONLY `?list=<season>` summaries — no picks, no ESPN, no second
   request — which is why the hub can render it from the one fetch it already makes.
   Returns { rows, weeks, unsettled, stake }, rows sorted the way the sheet reads: most money
   first, weekly wins breaking a tie, then name so the order never jitters. */
function seasonLedger(weeks) {
  const by = {}, order = [];
  const row = (n) => {
    if (!by[n]) { by[n] = { name: n, weeks: 0, wins: 0, paid: 0, won: 0, net: 0, paidC: 0, wonC: 0 }; order.push(n); }
    return by[n];
  };
  let counted = 0, unsettled = 0;
  const stakeC = Math.round(WEEKLY_STAKE * 100);
  for (const w of (weeks || [])) {
    if (!w || !w.finalized) continue;
    const winners = weekWinners(w);
    const entrants = weekEntrants(w, winners);
    /* A finalized week with no named winner, or with nobody in it, is NOT priced. It would
       otherwise charge six people $50 for a pot that is paid to no one — money destroyed, and
       the zero-sum check would catch it as a bug in the arithmetic when the real fault is a
       week that never scored. Counted separately so a page can say so out loud. */
    if (!winners.length || !entrants.length) { unsettled++; continue; }
    counted++;
    /* ⛔ INTEGER CENTS, AND THE REMAINDER IS HANDED OUT — NOT ROUNDED AWAY.
       The 2025 sheet never met this: six players is a $300 pot, which divides evenly by one, two
       or three winners. SEVEN players is $350, and a three-way tie is $116.666… — round each
       share to the cent independently and the pot pays out $350.01. A ledger that invents a penny
       has broken the only invariant that makes it checkable, and it would have started doing so
       the first time the full crew tied three ways. So the split is floor-to-the-cent and the
       leftover cents go one each to the winners in a stable (sorted) order, which keeps the week
       exactly zero-sum and makes the same week always split the same way. */
    const potC = entrants.length * stakeC;
    const baseC = Math.floor(potC / winners.length);
    let extraC = potC - baseC * winners.length;
    for (const n of entrants) { const r = row(n); r.weeks++; r.paidC = (r.paidC || 0) + stakeC; }
    for (const n of winners.slice().sort()) {
      const r = row(n); r.wins++;
      r.wonC = (r.wonC || 0) + baseC + (extraC > 0 ? (extraC--, 1) : 0);
    }
  }
  const rows = order.map(n => by[n]);
  for (const r of rows) {
    r.paid = (r.paidC || 0) / 100;
    r.won = (r.wonC || 0) / 100;
    r.net = ((r.wonC || 0) - (r.paidC || 0)) / 100;
    delete r.paidC; delete r.wonC;
  }
  rows.sort((a, b) => (b.net - a.net) || (b.wins - a.wins) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { rows, weeks: counted, unsettled, stake: WEEKLY_STAKE };
}

/* ─────────────────────────────────────────────────────────────────────────────
   THE CREW SQUARES UP EVERY FOUR WEEKS (Mike, via Keith 2026-10-05).

   The 2025 sheet already said so — it subtotals in blocks of four before the Season Recap — but
   the app only ever showed the season column, so after Week 4 the board kept telling BRAD S he
   was up $550 when that money had already changed hands. What a player wants to know is what he
   owes AT THE NEXT SQUARE-UP; a run that is done is a record.

   A RUN IS FOUR REGULAR-SEASON WEEKS BY NUMBER: Weeks 1–4, 5–8, 9–12 … read off the slug
   (`2026-w05` → run 2), never off list position — a missing or rebuilt week must not shift
   every later run by one. A slug with no week number (`2026-pre1`) belongs to no run and is
   left out here; seasonLedger() still counts it, so the season column is unchanged.

   A RUN IS SQUARED UP once all four of its weeks are finalized. That is a derivation, not a
   record of cash actually moving — the app never sees the money — but it is exactly the moment
   the crew settles, and it needs nothing from the commissioner.

   Each run's money is seasonLedger() over that run's weeks — the same arithmetic, the same
   cent-splitting — so every run is zero-sum on its own and the runs sum to the season.
   ───────────────────────────────────────────────────────────────────────────── */
const RUN_WEEKS = 4;
/* THE SEASON ENDS WITH THE SUPER BOWL (Keith, 2026-12-16: "The NFL superbowl will be the end of
   the season"). Pool week N is NFL week N−1, so pool 19 = NFL week 18, 20 = Wild Card,
   21 = Divisional, 22 = Conference Championships, 23 = the Super Bowl. Runs of four therefore end
   17–20 and then a short run 21–23, which squares up when its three weeks are final. Before this
   the last run was "Weeks 21–24" and could never square up, because there is no week 24. */
const SEASON_WEEKS = 23;

// `2026-w05` → 5; anything without a week number → null.
function weekNumOf(w) {
  const m = /-w(\d+)$/i.exec(String((w && w.slug) || ''));
  return m ? Number(m[1]) : null;
}
// A week numbered above SEASON_WEEKS belongs to no run (seasonLedger still counts its money).
const runOf = (w) => { const n = weekNumOf(w); return n && n <= SEASON_WEEKS ? Math.ceil(n / RUN_WEEKS) : null; };

/* Returns { runs, current } — `runs` oldest first, each
     { run, first, last, size, label, weeks, played, squared, ledger },
   and `current` the run still being played: the first one not yet squared up, or — when every
   run so far is squared — the next one, empty, so the page can say "everyone starts at $0".
   Once the run holding SEASON_WEEKS is squared there is no next run (2026-12-16): `current` is
   that last run with `seasonOver: true`, and no run ever starts above SEASON_WEEKS. */
function runLedgers(weeks) {
  const byRun = {};
  for (const w of (weeks || [])) {
    const r = runOf(w);
    if (r) (byRun[r] = byRun[r] || []).push(w);
  }
  const mk = (r, ws) => {
    const first = (r - 1) * RUN_WEEKS + 1, last = Math.min(r * RUN_WEEKS, SEASON_WEEKS);
    ws = (ws || []).slice().sort((a, b) => weekNumOf(a) - weekNumOf(b));
    const finals = ws.filter(w => w.finalized);
    const nums = new Set(finals.map(weekNumOf));
    let squared = true;
    for (let n = first; n <= last; n++) if (!nums.has(n)) squared = false;
    return { run: r, first, last, size: last - first + 1, label: 'Weeks ' + first + '–' + last, weeks: ws,
             played: finals.length, squared, ledger: seasonLedger(ws) };
  };
  const nums = Object.keys(byRun).map(Number).sort((a, b) => a - b);
  const runs = nums.map(r => mk(r, byRun[r]));
  let current = runs.find(x => !x.squared);
  const lastRun = Math.ceil(SEASON_WEEKS / RUN_WEEKS);
  if (!current && nums.length && nums[nums.length - 1] >= lastRun) current = { ...runs[runs.length - 1], seasonOver: true };
  if (!current) current = mk((nums.length ? nums[nums.length - 1] : 0) + 1, []);
  return { runs, current };
}

/* Black gets, red pays — the sign is carried by the colour on the page, and by the +/- here so
   the number still reads correctly on a black-and-white printout. Cents appear only when the
   split actually produced them. */
function fmtMoney(n) {
  const v = Math.round(Number(n || 0) * 100) / 100, abs = Math.abs(v);
  return (v > 0 ? '+$' : v < 0 ? '-$' : '$') +
    abs.toLocaleString('en-US', { minimumFractionDigits: abs % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

/* Node can load this file to unit-test the pure rules — scripts/verify-pool-integrity.js does,
   because the deploy gate hits the deployed API and can otherwise say nothing at all about the
   client-side ordering. `module` is undefined in a browser, so this is inert there. */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    coverOf, scoreFor, marketLabel, weekPoints, boardOrder, slateOrder, unanimousPicks,
    rankOf, espnGameUrl, teamLabel, gameTitle, gameTitleHtml, leagueBadge,
    WEEKLY_STAKE, weekWinners, weekEntrants, seasonLedger, fmtMoney,
    RUN_WEEKS, SEASON_WEEKS, weekNumOf, runOf, runLedgers,
    liveScores, dayList, slateWindow,
  };
}
