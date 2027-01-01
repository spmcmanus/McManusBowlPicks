// Fetches final scores from ESPN (and College Football Data if a key is set),
// then writes winners into Firestore `games/{id}.w` when sources agree.
import admin from 'firebase-admin';
import { resultFor, scoreFor, decide } from './match.mjs';

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
if (!sa) { console.error('FIREBASE_SERVICE_ACCOUNT secret is missing'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const fs = admin.firestore();

const now = Date.now();
const log = [], problems = [], applied = [];
const say = m => { console.log(m); log.push(m); };

const snap = await fs.collection('games').get();
const games = snap.docs.map(d => ({ id: d.id, ...d.data() }));
// Postponed games: id -> [original kickoff, new kickoff]. Only applied while the stored time is still the original.
const MOVED = { c23: ['2027-01-01T20:00:00-05:00', '2027-01-02T16:00:00-05:00'] };
for (const g of games) {
  const mv = MOVED[g.id];
  if (mv && Date.parse(g.t) === Date.parse(mv[0])) { await fs.doc('games/' + g.id).update({ t: mv[1] }); g.t = mv[1]; console.log(`RESCHEDULED ${g.n} -> ${mv[1]}`); }
}
const pending = games.filter(g => !g.w && g.a && g.b && Date.parse(g.t) < now);
// completed games that have a winner but no stored score yet (recent only)
const backfill = games.filter(g => g.w && g.sa == null && g.a && g.b && Date.parse(g.t) < now && now - Date.parse(g.t) < 5 * 24 * 3600e3);
const watch = [...pending, ...backfill];
if (!watch.length) { console.log('Nothing pending.'); await saveStatus('Nothing pending'); process.exit(0); }

const ymd = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
const minK = Math.min(...watch.map(g => Date.parse(g.t))) - 24 * 3600e3;
const maxK = Math.max(...watch.map(g => Date.parse(g.t))) + 24 * 3600e3;

async function espn() {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard';
  // one request per calendar day (UTC), simplest form ESPN accepts; try variants until one works
  const days = [];
  for (let t = minK; t <= maxK && days.length < 10; t += 24 * 3600e3) days.push(ymd(t));
  const variants = d => [`?dates=${d}&groups=80&limit=300`, `?dates=${d}&groups=80`, `?dates=${d}`];
  const events = [], seen = new Set();
  for (const d of [...new Set(days)]) {
    let ok = false, lastErr = '';
    for (const q of variants(d)) {
      const r = await fetch(base + q, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; McManusBowlPicks)', Accept: 'application/json' } });
      if (!r.ok) { lastErr = `HTTP ${r.status} for ${q}: ${(await r.text()).slice(0, 200)}`; console.log('espn try failed: ' + lastErr); continue; }
      const j = await r.json(); ok = true;
      for (const e of (j.events || [])) {
        if (seen.has(e.id)) continue; seen.add(e.id);
        const c = e.competitions?.[0]; if (!c || c.competitors?.length !== 2) continue;
        const st = e.status?.type || c.status?.type || {};
        events.push({
          start: Date.parse(e.date), completed: !!st.completed && st.name !== 'STATUS_CANCELED' && st.name !== 'STATUS_POSTPONED',
          teams: c.competitors.map(t => ({ names: [t.team?.displayName, t.team?.shortDisplayName, t.team?.location, t.team?.name ? `${t.team.location} ${t.team.name}` : ''], winner: typeof t.winner === 'boolean' ? t.winner : null, score: t.score })),
        });
      }
      break;
    }
    if (!ok) throw new Error(lastErr || 'no response');
  }
  return events;
}

async function cfbd() {
  const key = process.env.CFBD_API_KEY; if (!key) return null;
  const year = new Date(now).getUTCMonth() === 0 ? new Date(now).getUTCFullYear() - 1 : new Date(now).getUTCFullYear();
  const r = await fetch(`https://api.collegefootballdata.com/games?year=${year}&seasonType=postseason`, { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const pick = (o, a, b) => o[a] ?? o[b];
  return j.map(g => {
    const hp = pick(g, 'homePoints', 'home_points'), ap = pick(g, 'awayPoints', 'away_points');
    const done = !!g.completed && hp != null && ap != null;
    return {
      start: Date.parse(pick(g, 'startDate', 'start_date')), completed: done,
      teams: [
        { names: [pick(g, 'homeTeam', 'home_team')], winner: done ? hp > ap : null, score: done ? hp : null },
        { names: [pick(g, 'awayTeam', 'away_team')], winner: done ? ap > hp : null, score: done ? ap : null },
      ],
    };
  });
}

async function ncaa() {
  // Free community mirror of ncaa.com scoreboard JSON (https://github.com/henrygd/ncaa-api)
  const base = 'https://ncaa-api.henrygd.me/scoreboard/football/fbs/';
  const yr = new Date(now).getUTCMonth() === 0 ? new Date(now).getUTCFullYear() - 1 : new Date(now).getUTCFullYear();
  const paths = ['current/all-conf', `${yr}/P/all-conf`];
  const events = [], seen = new Set(); let any = false, lastErr = '';
  for (const p of paths) {
    const r = await fetch(base + p, { headers: { Accept: 'application/json' } });
    if (!r.ok) { lastErr = `HTTP ${r.status} for ${p}`; console.log('ncaa try failed: ' + lastErr); continue; }
    const j = await r.json(); any = true;
    for (const w of (j.games || [])) {
      const g = w.game || w; if (!g || !g.home || !g.away || seen.has(g.gameID)) continue; seen.add(g.gameID);
      const nm = t => [t.names?.full, t.names?.short, t.names?.seo?.replace(/-/g, ' ')];
      const epoch = Number(g.startTimeEpoch);
      events.push({
        start: epoch ? epoch * 1000 : Date.parse(g.startDate || ''),
        completed: String(g.gameState || '').toLowerCase() === 'final',
        teams: [g.home, g.away].map(t => ({ names: nm(t), winner: typeof t.winner === 'boolean' ? t.winner : null, score: t.score })),
      });
    }
  }
  if (!any) throw new Error(lastErr || 'no response');
  return events;
}

const sources = [['espn', espn], ['cfbd', cfbd], ['ncaa', ncaa]];
const data = {};
for (const [name, fn] of sources) {
  try { const ev = await fn(); if (ev) { data[name] = ev; say(`${name}: ${ev.length} events`); } else say(`${name}: not configured`); }
  catch (e) { say(`${name}: FAILED (${e.message})`); problems.push(`${name} fetch failed: ${e.message}`); }
}
const up = Object.keys(data);
if (!up.length) { problems.push('No score source responded'); await finish(); }

// First reported score (in our a/b order) that is consistent with the winner
function bestScore(g, kick, winner) {
  for (const s of up) {
    const sc = scoreFor(g, data[s], kick);
    if (sc && sc.a !== sc.b && (sc.a > sc.b ? 'a' : 'b') === winner) return sc;
  }
  return null;
}

for (const g of backfill) {
  const kick = Date.parse(g.t);
  const sc = bestScore(g, kick, g.w);
  if (sc) { await fs.doc('games/' + g.id).update({ sa: sc.a, sb: sc.b }); say(`SCORE ${g.n}: ${g.a} ${sc.a} - ${g.b} ${sc.b}`); }
  else say(`no score found yet for ${g.n}`);
}

for (const g of pending) {
  const kick = Date.parse(g.t);
  const votes = up.map(s => ({ source: s, result: resultFor(g, data[s], kick) }));
  const found = votes.filter(v => v.result !== 'none');
  const d = decide({ votes: found, sourcesUp: found.length, nowMs: now, kickMs: kick });
  const label = `${g.n}: ${g.a} vs ${g.b}`;
  if (!found.length) {
    say(`UNMATCHED ${label}`);
    if (now - kick > 6 * 3600e3) problems.push(`No source found a match for ${label}. Enter it manually or check team names.`);
  } else if (d.action === 'apply') {
    const sc = bestScore(g, kick, d.winner);
    await fs.doc('games/' + g.id).update({ w: d.winner, wa: 'auto', wt: new Date().toISOString(), ...(sc ? { sa: sc.a, sb: sc.b } : {}) });
    applied.push(`${label} -> ${d.winner === 'a' ? g.a : g.b}${sc ? ` ${sc.a}-${sc.b}` : ''} (${d.why})`); say(`APPLIED ${label} -> ${d.winner} (${d.why})`);
  } else if (d.action === 'conflict') {
    problems.push(`CONFLICT ${label}: ${d.why}`); say(`CONFLICT ${label}: ${d.why}`);
  } else say(`wait ${label}: ${d.why}`);
}
await finish();

async function saveStatus(msg) {
  await fs.doc('config/autoresults').set({ ts: new Date().toISOString(), msg, applied, problems });
}
async function finish() {
  await saveStatus(`${applied.length} applied, ${problems.length} need attention`);
  if (problems.length && process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY) {
    const api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/issues`;
    const h = { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, 'Content-Type': 'application/json', Accept: 'application/vnd.github+json' };
    const open = await (await fetch(api + '?state=open&per_page=50', { headers: h })).json();
    if (Array.isArray(open) && !open.some(i => i.title.startsWith('Results need attention'))) {
      await fetch(api, { method: 'POST', headers: h, body: JSON.stringify({ title: 'Results need attention', body: problems.map(p => '- ' + p).join('\n') + '\n\nEnter these in the Admin tab, then close this issue.' }) });
    }
  }
  process.exit(0);
}
