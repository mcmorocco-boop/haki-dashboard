// scripts/fetch-expa.js
//
// Server-side proxy for the AIESEC Morocco "Essence" feed, which already
// aggregates EXPA data hourly and needs NO access token. Run from GitHub
// Actions (a server, not a browser) because the feed sends no CORS headers
// and a browser on another origin (like our GitHub Pages site) can never
// call it directly — see EXPA_API_GUIDE_for_Rayen.md, section 1 and 2.
//
// Writes a small data.json at the repo root with just the numbers the
// dashboard needs. The dashboard fetches ./data.json same-origin — no
// token, no CORS problem, ever.

const PROGRAMME = { ogv: m => m.o_7 || 0, ogt: m => (m.o_8 || 0) + (m.o_9 || 0), igv: m => m.i_7 || 0, igte: m => m.i_9 || 0 };
const sumAll = (stageObj) => Object.values(stageObj || {}).reduce((a, v) => a + (v || 0), 0);

async function main() {
  const res = await fetch("https://essence.aiesecmorocco.com/api/core");
  if (!res.ok) throw new Error("essence feed returned HTTP " + res.status);
  const feed = await res.json();

  const term = feed.data && feed.data.term;
  if (!term || !term.mc) throw new Error("unexpected feed shape: no data.term.mc");
  const termPeriod = (feed.periods || []).find(p => p.id === "term") || {};

  const mc = term.mc;
  const su = mc.signups || 0;
  const apd = sumAll(mc.approved);       // APDs = all Approved applications, i+o, all programmes
  const realized = sumAll(mc.realized);

  const perProgramme = {};
  for (const [key, pick] of Object.entries(PROGRAMME)) {
    perProgramme[key] = {
      applied: pick(mc.applied || {}),
      an_accepted: pick(mc.an_accepted || {}),
      approved: pick(mc.approved || {}),
      realized: pick(mc.realized || {})
    };
  }

  const lcs = (term.lcs || [])
    .filter(l => !/closed/i.test(l.name || ""))
    .map(l => ({
      name: (l.name || "").replace(/^AIESEC in /, ""),
      signups: l.signups || 0,
      approved: sumAll(l.approved),
      realized: sumAll(l.realized)
    }));

  const out = {
    source: "https://essence.aiesecmorocco.com/api/core (public, no token — see EXPA_API_GUIDE_for_Rayen.md)",
    fetched_at: new Date().toISOString(),
    essence_updated_at: feed.updated_at,
    term: { label: termPeriod.label || "MC term", start: termPeriod.start, end: termPeriod.end },
    national: { su, apd, realized, perProgramme },
    lcs
  };

  const fs = await import("node:fs/promises");
  await fs.writeFile("data.json", JSON.stringify(out, null, 2) + "\n");
  console.log("wrote data.json:", JSON.stringify({ su, apd, realized, lcs: lcs.length }));
}

main().catch(err => { console.error(err); process.exit(1); });
