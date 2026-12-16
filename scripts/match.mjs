// Pure helpers: team-name matching and result decisions. No network, no Firebase.
export const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\bst\b/g, 'state').replace(/\s+/g, ' ').trim();

// Our game name (normalized) -> extra names other sources use (normalized)
const ALIASES = {
  'uconn': ['connecticut'],
  'miami ohio': ['miami oh', 'miami redhawks', 'miami university'],
  'miami': ['miami fl', 'miami florida', 'miami hurricanes'],
  'appalachian state': ['app state'],
  'pittsburgh': ['pitt'],
  'utsa': ['ut san antonio', 'texas san antonio'],
  'ole miss': ['mississippi'],
  'ucf': ['central florida'],
  'smu': ['southern methodist'],
  'usc': ['southern california'],
  'lsu': ['louisiana state'],
  'byu': ['brigham young'],
  'unlv': ['nevada las vegas'],
  'north dakota state': ['ndsu', 'north dakota st'],
  'hawaii': ['hawai i'],
};

export function teamMatches(gameTeam, names) {
  const want = [norm(gameTeam), ...(ALIASES[norm(gameTeam)] || [])];
  const have = names.map(norm).filter(Boolean);
  return want.some(w => have.includes(w));
}

// event: {start:ms, completed:bool, teams:[{names:[], winner:bool|null}, {…}]}
// Returns 'a' | 'b' | null (not final / unknown) | 'none' (no matching event)
export function resultFor(game, events, kickMs, maxDriftMs = 20 * 3600e3) {
  for (const ev of events) {
    if (Math.abs(ev.start - kickMs) > maxDriftMs) continue;
    const [t1, t2] = ev.teams;
    const aIs1 = teamMatches(game.a, t1.names) && teamMatches(game.b, t2.names);
    const aIs2 = teamMatches(game.a, t2.names) && teamMatches(game.b, t1.names);
    if (!aIs1 && !aIs2) continue;
    if (!ev.completed) return null;
    const w1 = t1.winner, w2 = t2.winner;
    if (w1 === w2) return null; // tie or unknown: leave for a human
    const winner1 = !!w1;
    return (aIs1 === winner1) ? 'a' : 'b';
  }
  return 'none';
}

// votes: [{source, result}] from sources that matched the game. Returns {action, winner, why}
// Rule: apply when at least 2 sources agree and they outnumber any dissent.
export function decide({ votes, sourcesUp, nowMs, kickMs, fallbackAfterMs = 4 * 3600e3 }) {
  const finals = votes.filter(v => v.result === 'a' || v.result === 'b');
  if (!finals.length) return { action: 'wait', why: 'no source reports a final yet' };
  const a = finals.filter(v => v.result === 'a'), b = finals.filter(v => v.result === 'b');
  const names = l => l.map(v => v.source).join(' + ');
  if (a.length >= 2 && a.length > b.length) return { action: 'apply', winner: 'a', why: 'confirmed by ' + names(a) };
  if (b.length >= 2 && b.length > a.length) return { action: 'apply', winner: 'b', why: 'confirmed by ' + names(b) };
  if (a.length && b.length) return { action: 'conflict', why: 'sources disagree: ' + finals.map(v => `${v.source}=${v.result}`).join(', ') };
  const winner = a.length ? 'a' : 'b';
  if (sourcesUp <= 1) return { action: 'apply', winner, why: 'only source available: ' + finals[0].source };
  if (nowMs - kickMs >= fallbackAfterMs) return { action: 'apply', winner, why: 'single source after waiting: ' + finals[0].source };
  return { action: 'wait', why: 'waiting for a second source to confirm' };
}

// Final score for a game from one source's events: {a, b} (numbers, in our a/b order) or null
export function scoreFor(game, events, kickMs, maxDriftMs = 20 * 3600e3) {
  for (const ev of events) {
    if (Math.abs(ev.start - kickMs) > maxDriftMs || !ev.completed) continue;
    const [t1, t2] = ev.teams;
    const aIs1 = teamMatches(game.a, t1.names) && teamMatches(game.b, t2.names);
    const aIs2 = teamMatches(game.a, t2.names) && teamMatches(game.b, t1.names);
    if (!aIs1 && !aIs2) continue;
    const s1 = Number(t1.score), s2 = Number(t2.score);
    if (t1.score == null || t2.score == null || t1.score === '' || t2.score === '' || !isFinite(s1) || !isFinite(s2)) return null;
    return aIs1 ? { a: s1, b: s2 } : { a: s2, b: s1 };
  }
  return null;
}
