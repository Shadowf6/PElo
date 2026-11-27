// Browser port of src/eval.py (keep the two in sync). Returns the same printed lines runEval() parses.
// Per-game numbers mirror GAMES in src/consts.py.
const EVAL = {
  HighStakes: { season: 190, awp: 0.4, win: 0.85, auton: 0.75, median: 40, award: 4, autonWin: 6 },
  PushBack:   { season: 197, awp: 0.5, win: 0.9,  auton: 0.8,  median: 70, award: 4, autonWin: 10 },
  Override:   { season: 204, awp: 0.1, win: 0.85, auton: 0.8,  median: 140, award: 4, autonWin: 12 },
};
const AWARDS = { Excellence: 10, Design: 7, Amaze: 5, Innovate: 4, Think: 4, Build: 3, Create: 3, Judges: 3, Inspire: 1, Sportsmanship: 1, Energy: 1, Champion: 1 };
// Python rounds halves to even; match it so scores agree with eval.py
const rnd = x => { const f = Math.floor(x); return x - f === 0.5 ? (f % 2 ? f + 1 : f) : Math.round(x); };
const pct = (n, d) => (rnd(1000 * n / d) / 10).toFixed(1);
const API = "https://events.vex.com/api/v2";

function awardValue(name, qual) {
  let v = qual.filter(q => q.includes("World Championship")).length * 3 + (name.includes("WC") ? 5 : 0);
  const a = Object.keys(AWARDS).find(k => name.includes(k));
  return a ? v + AWARDS[a] : v;
}

async function evalTeam(number, game, key) {
  const c = EVAL[game], out = [];
  const get = async (path, params = []) => {
    const r = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
    if (r.status === 429) throw new Error("Rate limited, try again in a minute.");
    if (!r.ok) throw new Error(`RobotEvents API returned ${r.status}.`);
    return r.json();
  };
  const sum = a => a.reduce((x, y) => x + y, 0);

  const found = (await get("/teams", [["number", number], ["program", 1]])).data;
  if (!found?.length) return "\nInvalid Team Number.";
  const id = found[0].id, season = ["season", c.season];

  let rank = 0, total = 1;
  for (const level of ["High+School", "Middle+School"]) { // the skills list is public: no key, and it's ~1.7 MB
    const list = await (await fetch(`https://events.vex.com/api/seasons/${c.season}/skills/?search=&grade_level=${level}`)).json();
    total = list.length + 1;
    rank = list.findIndex(s => s.team.id === id) + 1;
    if (rank) break;
  }
  out.push(`Skills Rank: #${rank}`);
  const skills = rank ? rnd(100 * (total - rank + 1) / total) : 0;

  const m = await get(`/teams/${id}/matches`, [season, ...[2, 3, 4, 5, 6, 7].map(r => ["round[]", r]), ["per_page", 250]]);
  if (!m.data?.length) return out.concat("No matches found.").join("\n");
  const totalMatches = m.meta.total;
  let wins = 0, quals = 0;
  const scores = [];
  for (const x of m.data) {
    if (x.round === 2) quals++;
    const [blue, red] = x.alliances;
    if (red.teams.length !== 2 || blue.teams.length !== 2) continue;
    const ids = [...red.teams, ...blue.teams].map(t => t.team.id), i = ids.indexOf(id);
    if (i < 0) continue;
    const [mine, theirs] = i <= 1 ? [red, blue] : [blue, red];
    wins += mine.score > theirs.score;
    scores.push(mine.score);
  }
  const winrate = rnd(Math.min(100, 100 * wins / totalMatches / c.win));
  out.push(`Wins: ${wins} out of ${totalMatches} matches (${pct(wins, totalMatches)}%)`);
  if (!scores.length || !quals) return out.concat("No qualification matches found.").join("\n");
  scores.sort((a, b) => a - b);
  const mid = scores.length >> 1, med = rnd(scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2);
  out.push(`Median Score: ${med}`);
  const driving = rnd(Math.min(100, 100 * med / c.median));

  const rk = await get(`/teams/${id}/rankings`, [season]);
  if (!rk.data?.length) return out.concat("No events found.").join("\n");
  const awp = Math.min(quals, sum(rk.data.map(r => r.wp - 2 * r.wins - r.ties)));
  const ap = sum(rk.data.map(r => r.ap / c.autonWin));
  out.push(`AWP: ${awp} over ${quals} quals (${pct(awp, quals)}%)`);
  out.push(`Auton Wins: ${ap} over ${quals} quals (${pct(ap, quals)}%)`);
  const auton = rnd(0.5 * rnd(Math.min(100, 100 * ap / quals / c.auton)) + 0.5 * rnd(Math.min(100, 100 * awp / quals / c.awp)));

  const aw = await get(`/teams/${id}/awards`, [season]);
  const events = await get(`/teams/${id}/events`, [season, ["end", new Date().toISOString().slice(0, 10)]]);
  const comps = events.meta.total, won = aw.meta.total > 0 ? aw.data : [];
  const awardTotal = sum(won.map(a => awardValue(a.title, a.qualifications)));
  out.push(`Awards Won: ${won.length}`);
  out.push(`Judged Awards Valuation: ${awardTotal} over ${comps} competition${comps > 1 ? "s" : ""}`);
  const judging = comps ? Math.min(100, rnd(100 * awardTotal / (comps * c.award))) : 0;

  const overall = rnd(0.4 * skills + 0.2 * winrate + 0.2 * driving + 0.1 * auton + 0.1 * judging);
  out.push("", `Skills: ${skills}`, `Matches: ${winrate}`, `Driving: ${driving}`, `Auton: ${auton}`, `Judging: ${judging}`, "", `Overall: ${overall}`);
  return out.join("\n");
}
