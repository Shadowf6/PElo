const app = document.getElementById("app");
let events = [], elos = {};
// one folder per VEX game under seasons/<id>/{events,elos}.json (first = default); add a game by adding its folder and a line here
const GAMES = { Override: { name: "Override", maxScore: 638, no49: true }, PushBack: { name: "Push Back", maxScore: 206 }, HighStakes: { name: "High Stakes", maxScore: 95 } }; // maxScore = MAX_SCORE in consts.py; no49: scores never end in 4 or 9
const game = (g => g in GAMES ? g : Object.keys(GAMES)[0])(sessionStorage.getItem("game"));
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname); // locally, team analysis goes through website.py
const KEY = window.ROBOTEVENTS_KEY; // deployed: injected by the Pages workflow, and the browser calls RobotEvents itself (the limit is per visitor IP, not shared)

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// each date (YYYY-MM-DD, or MM-DD for an end date) stays on one line; a wrapped range breaks before "to" or the second date
const dateHtml = d => esc(d).replace(/(?:\d{4}-)?\d{2}-\d{2}/g, m => `<time class="nw">${m}</time>`);
const clean = s => s.replace(/(Competition|Override)�/g, "$1™");
const uniq = a => [...new Set(a.filter(Boolean))].sort();
// filters live in sessionStorage so they survive going back to a page
const saved = k => { try { return JSON.parse(sessionStorage.getItem(k)) || {}; } catch { return {}; } };
const save = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
const CHANGE = /^(\S+?)(?: \(([\d.]+)x\))?: ([+-]\d+) \((\d+) -> (\d+)\)$/;

function prep(e, i) {
  const [a, b] = e.Date.split(" to ");
  const matches = e.Divisions.flatMap(d => d.Matches);
  const teams = new Set();
  for (const m of matches) for (const t of m.Matchup.split(/ \+ | vs\. /)) teams.add(t);
  const cut = e.Region.lastIndexOf(", ");
  return { ...e, i, country: cut < 0 ? e.Region : e.Region.slice(cut + 2), state: cut < 0 ? "" : e.Region.slice(0, cut), sku: e.Link.match(/([^/]+)\.html$/)[1], Name: clean(e.Name), start: a, date: a === b ? a : a.slice(0, 4) === b.slice(0, 4) ? `${a} to ${b.slice(5)}` : e.Date, // end year dropped when it matches the start
           matches, teams, search: clean(e.Name).toLowerCase() };
}

const tabs = on => `<nav class="tabs"><a href="#/" class="${on === "t" ? "on" : ""}">Tournaments</a><a href="#/teams" class="${on === "m" ? "on" : ""}">Teams</a><a href="#/simulate" class="${on === "s" ? "on" : ""}">Simulator</a></nav>`;

// team -> { name, evs: [{ e, before, after, w, l }], elo, rank }, built on first use
let teamIdx;
function teamIndex() {
  if (teamIdx) return teamIdx;
  teamIdx = new Map();
  const chrono = [...events].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.i - b.i));
  for (const e of chrono) {
    const rec = new Map();
    for (const m of e.matches) {
      const ch = parseChanges(m);
      const sc = /^(\d+)-(\d+)$/.exec(m.Score);
      const red = m.Matchup.split(" vs. ")[0].split(" + ");
      for (const t of m.Matchup.split(/ \+ | vs\. /)) {
        if (!rec.has(t)) {
          const r = { e, before: null, after: null, w: 0, l: 0, t: 0, q: [0, 0, 0], el: [0, 0, 0] };
          rec.set(t, r);
          if (!teamIdx.has(t)) teamIdx.set(t, { name: t, evs: [], elo: null, scores: [] });
          teamIdx.get(t).evs.push(r);
        }
        if (sc) teamIdx.get(t).scores.push(+sc[red.includes(t) ? 1 : 2]); // alliance score, for median scores
        const c = ch.get(t), r = rec.get(t);
        if (!c) continue;
        if (r.before === null) r.before = c.before;
        r.after = c.after;
        if (!sc || +sc[1] + +sc[2] === 0) continue; // skip 0-0
        const i = sc[1] === sc[2] ? 2 : (+sc[1] > +sc[2]) === m.Matchup.split(" vs. ")[0].split(" + ").includes(t) ? 0 : 1;
        r["wlt"[i]]++;
        (m.Match.startsWith("Qual") ? r.q : r.el)[i]++;
      }
    }
  }
  for (const t of teamIdx.values()) t.elo = elos[t.name] ?? t.evs.findLast(r => r.after !== null)?.after ?? null;
  // stable sort, so ties keep elos.json's order
  // equal elos share a rank, and the next rank skips ahead (1, 2, 2, 4)
  let rank = 0, prev;
  Object.keys(elos).sort((a, b) => elos[b] - elos[a]).forEach((n, i) => { if (elos[n] !== prev) rank = i + 1; prev = elos[n]; if (teamIdx.has(n)) teamIdx.get(n).rank = rank; });
  return teamIdx;
}

function teamsView() {
  app.innerHTML = `
    <h1>PElo</h1>${tabs("m")}
    <div class="controls"><input type="search" id="q" placeholder="Search by team number"><button type="button" class="clear">Clear filters</button></div>
    <div class="muted" id="count"></div>
    <table class="events ranks"><thead><tr><th>Rank</th><th>Team</th><th>Elo</th></tr></thead><tbody id="rows"></tbody></table><div class="pager"></div>`;
  const PER = 100;
  const q = app.querySelector("#q"), pagers = app.querySelectorAll(".pager");
  const all = [...teamIndex().values()].filter(t => t.rank !== undefined).sort((a, b) => b.elo - a.elo); // only teams in elos.json are ranked
  const prev = saved("teams");
  q.value = prev.q || "";
  let page = prev.page || 0;
  const render = () => {
    const s = q.value.trim().toLowerCase();
    const list = all.filter(t => t.name.toLowerCase().includes(s));
    const pages = Math.max(1, Math.ceil(list.length / PER));
    page = Math.min(page, pages - 1);
    save("teams", { q: q.value, page });
    const shown = list.slice(page * PER, (page + 1) * PER);
    app.querySelector("#count").textContent = `${shown.length} of ${list.length} teams`;
    app.querySelector("#rows").innerHTML = shown.map(t => `<tr>
      <td>${t.rank ?? "–"}</td><td><a href="#/team/${encodeURIComponent(t.name)}">${esc(t.name)}</a></td>
      <td>${t.elo ?? "–"}</td></tr>`).join("");
    const btn = (p, label = p + 1) => `<button data-page="${p}" ${p === page ? "class=on" : ""} ${p < 0 || p >= pages ? "disabled" : ""}>${label}</button>`;
    const nums = [...new Set([0, page - 2, page - 1, page, page + 1, page + 2, pages - 1])].filter(p => p >= 0 && p < pages).sort((a, b) => a - b);
    pagers.forEach(p => p.innerHTML = pages < 2 ? "" : btn(page - 1, "&lt;") + nums.map((p, i) => (i && p - nums[i - 1] > 1 ? "<span>…</span>" : "") + btn(p)).join("") + btn(page + 1, "&gt;"));
  };
  q.addEventListener("input", () => { page = 0; render(); });
  app.querySelector(".clear").addEventListener("click", () => { q.value = ""; page = 0; render(); });
  pagers.forEach(p => p.addEventListener("click", ev => {
    const p = ev.target.dataset?.page;
    if (p !== undefined) { page = +p; render(); }
  }));
  render();
}

const SCORES = ["Skills", "Matches", "Driving", "Auton", "Judging", "Overall"];

// asks website.py to run eval.py for this team and shows the printed result
async function runEval(team, btn) {
  const out = app.querySelector("#evalout"), msg = app.querySelector("#evalmsg");
  btn.disabled = true; msg.textContent = " Running analysis…"; out.innerHTML = "";
  try {
    const text = LOCAL ? await (await fetch("eval?game=" + game + "&team=" + encodeURIComponent(team))).text() : await evalTeam(team, game, KEY);
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const scores = new Map(), notes = [];
    for (const l of lines) {
      const m = /^(\w+): (\d+)$/.exec(l);
      m && SCORES.includes(m[1]) ? scores.set(m[1], m[2]) : notes.push(l);
    }
    out.innerHTML = (scores.size ? `<div class="scores">${SCORES.filter(k => scores.has(k)).map(k =>
      `<div class="${k === "Overall" ? "overall" : ""}"><span>${k}</span>${scores.get(k)}</div>`).join("")}</div>` : "")
      + `<ul class="notes">${notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>`;
    msg.remove();
    btn.remove(); // results take the button's place
  } catch (err) {
    msg.textContent = LOCAL ? " Could not reach the server (is website.py running?)" : " " + err.message;
  }
  btn.disabled = false;
}

function teamView(t) {
  const sum = k => t.evs.reduce((a, r) => a.map((x, i) => x + (k === "all" ? [r.w, r.l, r.t][i] : r[k][i])), [0, 0, 0]).join("-");
  app.innerHTML = `
    <a href="#/teams">← All teams</a>
    <h1>${esc(t.name)}</h1>
    <div class="info">
      <div><span>Elo</span>${t.elo ?? "–"}</div><div><span>Rank</span>${t.rank ?? "–"}</div>
      <div><span>Events</span>${t.evs.length}</div><div><span>Match Record</span>${sum("all")}</div><div><span>Qual Record</span>${sum("q")}</div><div><span>Elim Record</span>${sum("el")}</div>
    </div>
    ${LOCAL || KEY ? `<div class="eval"><button id="eval">Run team analysis</button><span class="muted" id="evalmsg"></span><div id="evalout"></div></div>` : ""}
    <h2>Events</h2>
    <table class="events"><thead><tr><th>Date</th><th>Event</th><th>Record</th><th>Quals</th><th>Elo</th></tr></thead><tbody>
    ${[...t.evs].reverse().map(r => {
      const d = r.after === null ? "" : r.after - r.before;
      return `<tr><td>${dateHtml(r.e.date)}</td><td><a href="#/event/${encodeURIComponent(r.e.sku)}?team=${encodeURIComponent(t.name)}">${esc(r.e.Name)}</a></td>
      <td>${r.w}-${r.l}-${r.t}</td><td>${r.q.join("-")}</td><td>${r.after === null ? "–" : `${r.before} → ${r.after} <span class="d"><span class="${d >= 0 ? "up" : "down"}">(${d > 0 ? "+" : ""}${d})</span></span>`}</td></tr>`;
    }).join("")}</tbody></table>`;
  app.querySelector("#eval")?.addEventListener("click", ev => runEval(t.name, ev.target));
}

function listView() {
  app.innerHTML = `
    <h1>PElo</h1>${tabs("t")}<div class="muted" id="count"></div>
    <div class="controls">
      <input type="search" id="q" placeholder="Search by event name">
      <select id="type"><option value="">All types</option>${[...new Set(events.map(e => e.Type))].sort().map(t => `<option>${esc(t)}</option>`).join("")}</select>
      <select id="country"><option value="">All countries</option>${uniq(events.map(e => e.country)).map(c => `<option>${esc(c)}</option>`).join("")}</select>
      <select id="region"></select>
      <select id="sort"><option value="new">Newest first</option><option value="old">Oldest first</option></select>
      <button type="button" class="clear">Clear filters</button>
    </div>
    <table class="events"><thead><tr><th>Date</th><th>Event</th><th class="hide-sm">Region</th><th class="hide-sm">Type</th></tr></thead><tbody id="rows"></tbody></table>`;
  const q = app.querySelector("#q"), type = app.querySelector("#type"), sort = app.querySelector("#sort"), region = app.querySelector("#region"), country = app.querySelector("#country");
  const fillRegions = () => {
    const regions = uniq(events.filter(e => !country.value || e.country === country.value).map(e => e.state));
    region.innerHTML = `<option value="">All regions</option>` + regions.map(r => `<option>${esc(r)}</option>`).join("");
    region.disabled = !country.value;
  };
  const prev = saved("list");
  q.value = prev.q || ""; type.value = prev.type || ""; country.value = prev.country || ""; sort.value = prev.sort || "new";
  fillRegions();
  region.value = prev.region || "";
  country.addEventListener("input", fillRegions);
  const render = () => {
    save("list", { q: q.value, type: type.value, country: country.value, region: region.value, sort: sort.value });
    const s = q.value.trim().toLowerCase();
    const list = events.filter(e => (!type.value || e.Type === type.value) && (!country.value || e.country === country.value) && (!region.value || e.state === region.value) && e.search.includes(s));
    list.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.i - b.i) * (sort.value === "new" ? -1 : 1));
    app.querySelector("#count").textContent = `${list.length} of ${events.length} events`;
    app.querySelector("#rows").innerHTML = list.map(e => `<tr>
      <td>${dateHtml(e.date)}</td><td><a href="#/event/${encodeURIComponent(e.sku)}">${esc(e.Name)}</a></td>
      <td class="hide-sm">${esc(e.Region)}</td>
      <td class="hide-sm"><span class="tag t-${e.Type.split(" ")[0].toLowerCase()}">${esc(e.Type)}</span></td></tr>`).join("");
  };
  [q, type, country, region, sort].forEach(el => el.addEventListener("input", render));
  app.querySelector(".clear").addEventListener("click", () => {
    q.value = type.value = country.value = "";
    sort.value = "new";
    fillRegions();
    render();
  });
  render();
}

// red: elo on the outer left, name by the score; blue is the mirror image
function teamCell(name, ch, red) {
  const c = ch.get(name);
  const d = c ? `<span class="d"><span class="${c.delta > 0 ? "up" : "down"}">${c.delta > 0 ? "+" : ""}${c.delta}</span> (${c.before} → ${c.after})</span>` : "";
  const a = `<a href="#/team/${encodeURIComponent(name)}">${esc(name)}</a>`;
  return `<div class="team ${red ? "r" : ""}">${red ? d + a : a + d}</div>`;
}

function parseChanges(m) {
  const ch = new Map();
  for (const line of m.Changes || []) {
    const r = CHANGE.exec(line);
    if (r) ch.set(r[1], { delta: +r[3], before: +r[4], after: +r[5] });
  }
  return ch;
}

function matchRow(m) {
  const ch = parseChanges(m);
  const [red, blue] = m.Matchup.split(" vs. ").map(s => s.split(" + "));
  const sc = /^(\d+)-(\d+)$/.exec(m.Score);
  const score = sc
    ? `<b class="${+sc[1] > +sc[2] ? "red" : ""}">${sc[1]}</b> – <b class="${+sc[2] > +sc[1] ? "blue" : ""}">${sc[2]}</b>`
    : `<span class="dq">${{ "Blue DQ": `<b class="red">Blue DQ</b>`, "Red DQ": `<b class="blue">Red DQ</b>` }[m.Score] || esc(m.Score)}</span>`;
  const win = sc ? Math.sign(sc[1] - sc[2]) : { "Blue DQ": 1, "Red DQ": -1 }[m.Score] ?? 0;
  return `<tr data-teams=" ${esc(red.concat(blue).join(" ").toLowerCase())} " data-red=" ${esc(red.join(" ").toLowerCase())} " data-win="${win}">
    <td class="match-id">${esc(m.Match)}</td>
    <td class="red">${red.map(t => teamCell(t, ch, true)).join("")}</td>
    <td class="score">${score}<div class="res"></div></td>
    <td class="blue">${blue.map(t => teamCell(t, ch)).join("")}</td></tr>`;
}

// names that start with the query come first, then ones that merely contain it
const matches = (names, q) => [...names.filter(n => n.toUpperCase().startsWith(q)), ...names.filter(n => !n.toUpperCase().startsWith(q) && n.toUpperCase().includes(q))];

// styled dropdown under an <input> (inside .combo): options(QUERY) lists names, onPick(name) runs when one is chosen.
// strict: Enter with nothing highlighted picks the typed name if it is an option, else the first one.
function combo(input, { options, onPick, detail = () => "", strict = false, limit = 50 }) {
  const list = input.nextElementSibling;
  let shown = [], cur = -1;
  const close = () => { list.hidden = true; cur = -1; };
  const paint = () => {
    list.innerHTML = shown.map((n, i) => `<li data-n="${esc(n)}" class="${i === cur ? "on" : ""}" role="option"><b>${esc(n)}</b><span class="d">${esc(detail(n))}</span></li>`).join("");
    list.hidden = !shown.length;
    list.children[cur]?.scrollIntoView({ block: "nearest" });
  };
  const open = () => { shown = options(input.value.trim().toUpperCase()).slice(0, limit); cur = -1; paint(); };
  const pick = n => { close(); onPick(n); };
  input.addEventListener("focus", open);
  input.addEventListener("input", open);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", ev => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (list.hidden) return open();
      cur = (cur + (ev.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
      paint();
    } else if (ev.key === "Enter" && !list.hidden && (cur >= 0 || (strict && shown.length))) {
      ev.preventDefault();
      const q = input.value.trim().toUpperCase();
      pick(cur >= 0 ? shown[cur] : shown.find(n => n.toUpperCase() === q) ?? shown[0]);
    } else if (ev.key === "Escape") close();
  });
  list.addEventListener("mousedown", ev => { // before blur, so the click lands
    ev.preventDefault();
    const li = ev.target.closest("li[data-n]");
    if (li) pick(li.dataset.n);
  });
}

function eventView(e) {
  app.innerHTML = `
    <a href="#/">← All tournaments</a>
    <h1>${esc(e.Name)}</h1>
    <div class="info">
      <div class="nw"><span>Date</span>${dateHtml(e.date)}</div><div><span>Region</span>${esc(e.Region)}</div>
      <div><span>Type</span>${esc(e.Type)}</div><div><span>Teams</span>${e.teams.size}</div>
      <div><span>Matches</span>${e.matches.length}</div>
      <div><span>Event page</span><a href="${esc(e.Link)}" target="_blank" rel="noopener">events.vex.com</a></div>
    </div>
    <div class="controls">
      <div class="combo"><input type="search" id="team" placeholder="Select a team (e.g. 3477D)" autocomplete="off" role="combobox" aria-autocomplete="list"><ul class="opts" role="listbox" hidden></ul></div>
      <select id="round"><option value="">All rounds</option><option value="Qual">Qualifications</option><option value="elim">Eliminations</option></select>
      <button type="button" class="clear">Clear filters</button>
    </div>
    <div id="divs">${e.Divisions.map((d, n) => `<details${e.Divisions.length > 1 ? "" : " open"}><summary><h2>${esc(d.Name || `Division ${n + 1}`)}</h2></summary>
      <table class="matches"><thead><tr><th>Match</th><th class="red">Red alliance</th><th></th><th class="blue">Blue alliance</th></tr></thead>
      <tbody>${d.Matches.map(matchRow).join("")}</tbody></table></details>`).join("")}</div>`;
  const team = app.querySelector("#team"), round = app.querySelector("#round");
  const names = [...e.teams].sort(byTeam), byUpperName = new Map(names.map(n => [n.toUpperCase(), n]));
  const prev = saved("event:" + e.sku);
  // a team only filters once it is selected from the list, so typing 10 never also matches 6210B
  let sel = byUpperName.get((new URLSearchParams(location.hash.split("?")[1]).get("team") || prev.team || "").trim().toUpperCase()) ?? "";
  team.value = sel;
  round.value = prev.round || "";
  const rows = [...app.querySelectorAll("tbody tr")];
  // unfold: open the divisions the selected team played in (and fold multi-division events back up when it is cleared)
  const apply = unfold => {
    save("event:" + e.sku, { team: sel, round: round.value });
    const t = sel.toLowerCase();
    rows.forEach((r, i) => {
      const isQual = e.matches[i].Match.startsWith("Qual");
      const exact = t && r.dataset.teams.includes(` ${t} `);
      const res = r.querySelector(".res");
      const w = exact ? +r.dataset.win * (r.dataset.red.includes(` ${t} `) ? 1 : -1) : null;
      res.textContent = w === null ? "" : w > 0 ? "W" : w < 0 ? "L" : "T";
      res.className = "res" + (w === null ? "" : w > 0 ? " w" : w < 0 ? " l" : " t");
      r.hidden = !((!t || exact) && (!round.value || (round.value === "Qual") === isQual));
    });
    app.querySelectorAll("#divs details").forEach(s => {
      const any = !!s.querySelector("tbody tr:not([hidden])");
      s.hidden = !any;
      if (unfold) s.open = e.Divisions.length < 2 || (!!t && any);
    });
  };
  const choose = n => { sel = n; team.value = n; apply(true); };
  combo(team, { options: q => (q ? matches(names, q) : names), onPick: choose, strict: true, limit: Infinity });
  team.addEventListener("input", () => { if (team.value === "" && sel) choose(""); }); // the search box's own clear button
  team.addEventListener("blur", () => { team.value = sel; }); // unselected text doesn't filter, so don't leave it showing
  round.addEventListener("input", () => apply(false));
  app.querySelector(".clear").addEventListener("click", () => { round.value = ""; choose(""); });
  apply(true);
  // first click filters the event to that team, clicking it again follows the link to the team page
  app.querySelector("#divs").addEventListener("click", ev => {
    const a = ev.target.closest(".team a");
    if (!a || sel.toLowerCase() === a.textContent.trim().toLowerCase()) return;
    ev.preventDefault();
    const n = a.textContent.trim();
    choose(byUpperName.get(n.toUpperCase()) ?? n);
  });
}

// same constants as consts.py; simulated matches are local qualification matches with no volatility, like simulateMatch()
const MAX_SCORE = GAMES[game].maxScore, BASE = 40, DEFAULT_ELO = 1000, ODDS = 400 / Math.log10(2);
const allianceElo = (a, b) => (a ** 3 + b ** 3) / Math.max(1, a ** 2 + b ** 2);
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// mirrors match.py calculateChanges; outcome is 1 for a red win, -1 for a blue win, 0 for a draw
function simChanges(elo, outcome, margin) {
  const red = allianceElo(elo[0], elo[1]), blue = allianceElo(elo[2], elo[3]);
  const amount = BASE * (1 + margin / (MAX_SCORE / 2));
  return elo.map((e, i) => {
    const p = 1 / (1 + 10 ** (((i < 2 ? blue : red) - e) / ODDS)); // chance this robot beats the other alliance
    const side = i < 2 ? outcome : -outcome;
    if (side > 0) return Math.max(1, Math.trunc(amount * (1 - p)));
    if (side < 0) return -Math.max(1, Math.trunc(amount * p));
    return Math.trunc(amount * (0.5 - p));
  });
}

// 2A < 10A < 100B: by the number first, then the letters; names without a leading number go last
const teamKey = n => { const m = /^(\d+)(.*)$/.exec(n); return m ? [+m[1], m[2]] : [Infinity, n]; };
const byTeam = (a, b) => { const [x, s] = teamKey(a), [y, t] = teamKey(b); return x - y || s.localeCompare(t); };

function simulateView() {
  const idx = teamIndex();
  const all = [...new Set([...idx.keys(), ...Object.keys(elos)])].sort(byTeam);
  const byUpper = new Map(all.map(n => [n.toUpperCase(), n]));
  const top = Object.keys(elos).sort((a, b) => elos[b] - elos[a]); // shown before anything is typed
  const ids = ["r1", "r2", "b1", "b2", "rs", "bs"];
  const team = (id, ph) => `<div class="combo"><input id="${id}" placeholder="${ph}" autocomplete="off" role="combobox" aria-autocomplete="list"><ul class="opts" role="listbox" hidden></ul></div>`;
  app.innerHTML = `
    <h1>PElo</h1>${tabs("s")}
    <div class="sim">
      <div class="side red"><h2>Red Alliance</h2>${team("r1", "Team 1")}${team("r2", "Team 2")}
        <input type="number" id="rs" min="0" max="${MAX_SCORE}" placeholder="Score (optional)"></div>
      <div class="side blue"><h2>Blue Alliance</h2>${team("b1", "Team 1")}${team("b2", "Team 2")}
        <input type="number" id="bs" min="0" max="${MAX_SCORE}" placeholder="Score (optional)"></div>
    </div>
    <div class="controls"><button type="button" class="clear">Clear</button></div>
    <div id="simout"></div>`;
  const el = Object.fromEntries(ids.map(id => [id, app.querySelector("#" + id)]));
  const out = app.querySelector("#simout");
  const prev = saved("sim");
  ids.forEach(id => { el[id].value = prev[id] || ""; });

  const render = () => {
    ["rs", "bs"].forEach(id => { if (+el[id].value > MAX_SCORE) el[id].value = MAX_SCORE; }); // max= doesn't stop typing past it
    save("sim", Object.fromEntries(ids.map(id => [id, el[id].value])));
    const typed = ["r1", "r2", "b1", "b2"].map(id => el[id].value.trim());
    // a full team number ends in a letter, e.g. 10B
    if (typed.some(n => !/\d[A-Za-z]$/.test(n))) { out.innerHTML = `<p class="muted">Pick four teams to simulate a match.</p>`; return; }

    const dup = typed.find((n, i) => typed.findIndex(m => m.toUpperCase() === n.toUpperCase()) !== i);
    if (dup) { out.innerHTML = `<p class="muted">${esc(byUpper.get(dup.toUpperCase()) ?? dup)} is entered more than once. Each team can only play once per match.</p>`; return; }

    const t = typed.map(n => byUpper.get(n.toUpperCase()) ?? n);
    const elo = t.map(n => elos[n] ?? DEFAULT_ELO);
    const unknown = t.filter(n => elos[n] === undefined);
    const redProb = 1 / (1 + 10 ** ((allianceElo(elo[2], elo[3]) - allianceElo(elo[0], elo[1])) / ODDS));
    const pct = p => (100 * p).toFixed(2);

    const meanMedian = pair => {
      const m = pair.map(n => idx.get(n)?.scores).filter(s => s?.length).map(median);
      return m.length ? m.reduce((a, b) => a + b, 0) / m.length : null;
    };
    // keep the combined points, but split them between the scores' own share and the win probability
    const PROB_WEIGHT = 0.9; // 0.5 would be an even blend, higher leans harder on win probability
    const rawRed = meanMedian([t[0], t[1]]), rawBlue = meanMedian([t[2], t[3]]);
    let expRed = rawRed, expBlue = rawBlue;
    if (rawRed !== null && rawBlue !== null && rawRed + rawBlue > 0) {
      const total = rawRed + rawBlue;
      expRed = total * ((1 - PROB_WEIGHT) * rawRed / total + PROB_WEIGHT * redProb);
      expBlue = total - expRed;
    }
    // capped at MAX_SCORE; in Override scores can't end in 4 or 9 (no 6-point bonus), so those drop to 3 and 8
    const show = x => { if (x === null) return "–"; const r = Math.min(MAX_SCORE, Math.round(x)); return GAMES[game].no49 && (r % 10 === 4 || r % 10 === 9) ? r - 1 : r; };

    const R = el.rs.value === "" ? NaN : +el.rs.value, B = el.bs.value === "" ? NaN : +el.bs.value;
    const scored = R >= 0 && B >= 0;
    const delta = c => `<b class="delta ${c >= 0 ? "up" : "down"}">${c > 0 ? "+" : ""}${c}</b>`;
    const after = (i, c) => `${elo[i]} → ${Math.max(0, elo[i] + c)}`;
    const name = n => idx.has(n) ? `<a href="#/team/${encodeURIComponent(n)}">${esc(n)}</a>` : esc(n);
    const side = i => (i < 2 ? "red" : "blue");

    let head, rows;
    if (scored) {
      const ch = simChanges(elo, Math.sign(R - B), Math.abs(R - B));
      head = `<th>Team</th><th>Elo</th><th>Change</th>`;
      rows = t.map((n, i) => `<tr><td class="${side(i)}"><b>${name(n)}</b></td><td class="${side(i)}">${elo[i]}</td><td class="${side(i)}">${delta(ch[i])} <span class="d">(${after(i, ch[i])})</span></td></tr>`);
    } else {
      const rw = simChanges(elo, 1, 0), bw = simChanges(elo, -1, 0);
      head = `<th>Team</th><th>Elo</th><th>If Red Wins</th><th>If Blue Wins</th>`;
      rows = t.map((n, i) => `<tr><td class="${side(i)}"><b>${name(n)}</b></td><td class="${side(i)}">${elo[i]}</td>
        <td class="${side(i)}">${delta(rw[i])} <span class="d">(${after(i, rw[i])})</span></td><td class="${side(i)}">${delta(bw[i])} <span class="d">(${after(i, bw[i])})</span></td></tr>`);
    }

    out.innerHTML = `
      <h2>Win Probability</h2>
      <div class="bar"><div class="r" style="width:${pct(redProb)}%">${pct(redProb)}%</div><div class="b" style="width:${pct(1 - redProb)}%">${pct(1 - redProb)}%</div></div>
      <h2>Expected Score</h2>
      <div class="expected"><div class="r"><span>Red</span>${show(expRed)}</div><div class="b"><span>Blue</span>${show(expBlue)}</div></div>
      <div class="muted"></div>
      <h2>${scored ? `Elo Changes for ${R}–${B}` : "Elo Changes"}</h2>
      <table class="matches"><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table>
      ${scored ? "" : `<div class="muted"></div>`}
      ${unknown.length ? `<div class="muted">No rating found for ${esc(unknown.join(", "))}, using ${DEFAULT_ELO}.</div>` : ""}`;
  };
  ids.forEach(id => el[id].addEventListener("input", render));

  const slots = ["r1", "r2", "b1", "b2"];
  slots.forEach(id => combo(el[id], {
    options: q => {
      const taken = slots.filter(o => o !== id).map(o => el[o].value.trim().toUpperCase()); // already in another slot
      return (q ? matches(all, q) : top).filter(n => !taken.includes(n.toUpperCase()));
    },
    onPick: n => { el[id].value = n; render(); },
    detail: n => elos[n] ?? "",
  }));
  app.querySelector(".clear").addEventListener("click", () => { ids.forEach(id => { el[id].value = ""; }); render(); });
  render();
}

function route() {
  const m = /^#\/event\/([^/?]+)/.exec(location.hash);
  const e = m && events.find(e => e.sku === decodeURIComponent(m[1]));
  const t = /^#\/team\/([^/?]+)/.exec(location.hash);
  if (e) eventView(e);
  else if (t && teamIndex().has(decodeURIComponent(t[1]))) teamView(teamIndex().get(decodeURIComponent(t[1])));
  else if (location.hash.startsWith("#/teams")) teamsView();
  else if (location.hash.startsWith("#/simulate")) simulateView();
  else listView();
  window.scrollTo(0, 0);
}

document.querySelector("header").innerHTML = `<div class="wrap"><select id="game" aria-label="Game">${Object.entries(GAMES).map(([id, n]) => `<option value="${id}"${id === game ? " selected" : ""}>${esc(n.name)}</option>`).join("")}</select></div>`;
document.getElementById("game").onchange = e => { sessionStorage.clear(); sessionStorage.setItem("game", e.target.value); location.hash = "#/"; location.reload(); };

Promise.all(["events", "elos"].map(f => fetch(`seasons/${game}/${f}.json`).then(r => r.json()))).then(([d, e]) => {
  events = d.map(prep);
  elos = e;
  window.addEventListener("hashchange", route);
  route();
}).catch(err => { app.textContent = "Could not load data: " + err; });
