# EXPA data for a dashboard: how we connect it (guide for Rayen + Claude)

> **For Claude:** read this whole file before writing any code. It describes how Ali's
> AIESEC in Morocco dashboards (Essence / Core, MC Grand Line) get EXPA numbers. Every fact
> marked MEASURED was tested live against the real APIs between Sept and Dec 2026.
> Use the same approach. Don't guess endpoints or auth formats from memory.

---

## 1. The short version

There are **3 ways** to get EXPA numbers. Pick the first one that gives you what you need:

| # | Source | Token needed? | Gives you | Use it when |
|---|---|---|---|---|
| **A** | **Essence feed** `https://essence.aiesecmorocco.com/api/core` | **No** (public, totals only) | Morocco MC + every LC, applied / accepted / approved / realized… per product, for 11 periods, refreshed every hour | **A dashboard of numbers. Start here.** |
| B | EXPA **Analytics API** `analytics.api.aiesec.org/v2/applications/analyze.json` | Yes (access token in the URL) | Same kind of totals for any office and any date range | You need a custom date range or another office |
| C | EXPA **GraphQL API** `gis-api.aiesec.org/graphql` | Yes (access token in a header) | Records: people, applications, opportunities | You need lists or details, not only totals |

**The #1 reason "the same API doesn't work":** the Essence feed does **not** send CORS headers.
`fetch()` from a browser page on another domain (localhost, your Vercel site…) is **blocked by the browser**,
even though the URL works perfectly in a browser tab, in curl, or in Postman.
→ **Call it from a server function (proxy), never from the front-end directly.** See section 2.

---

## 2. Option A: the Essence feed (recommended)

### What it is
n8n, on Ali's server, calls the EXPA Analytics API every hour (07:15–23:15) and publishes the result as one JSON:
`GET https://essence.aiesecmorocco.com/api/core`. Totals only, no personal data, no token needed.

### The shape (MEASURED 2026-12-16)
```jsonc
{
  "updated_at": "2026-12-16T14:23:58.073Z",
  "expa_cached_at": "...",
  "periods": [
    { "id": "month", "label": "This month", "start": "2026-12-01", "end": "2026-12-16", "office": 1552 }
    // ids: today, week, lastweek, month, lastmonth, quarter, lastquarter, term, lcterm, same, lastterm
  ],
  "data": {
    "month": {
      "mc":  { /* Morocco totals */ },
      "lcs": [ { "id": 149, "name": "Ifrane (closed)", /* same fields as mc */ }, ... ]
    },
    "week": { ... }, ...
  },
  "ranks": {...}, "world_mc": {...}, "region_mc": {...}, "entity": ..., "entities": ...
}
```

Inside `mc` and each LC:
```jsonc
{
  "signups": 123,
  "applied":     { "i_7": 53, "i_8": 0, "i_9": 0, "o_7": 1298, "o_8": 395, "o_9": 134 },
  "an_accepted": { ... },   // "accepted" in AIESEC language
  "approved":    { ... },
  "realized":    { ... },
  "finished":    { ... },
  "completed":   { ... },
  "people":      { "applied": {...}, "an_accepted": {...} }   // unique people, not applications
}
```

### Key decoder
- `o_` = **outgoing** (oGX, Moroccans going abroad) · `i_` = **incoming** (iGX, foreigners coming to Morocco)
- `7` = **GV** (Global Volunteer) · `8` = **GTa** (Global Talent) · `9` = **GTe** (Global Teacher)
- So: `oGV = o_7`, `oGT = o_8 + o_9`, `iGV = i_7`, `iGTe = i_9`
- **Filter out closed LCs**: 11 of the 18 Moroccan LCs are closed in EXPA (`/closed/i.test(name)`).
- MC term starts **1 August**.

### Working proxy (this is exactly what MC Grand Line uses in production)
Vercel serverless function, `api/expa.js`:

```js
// api/expa.js — server-side proxy to the Essence feed (no CORS problem, cached at the edge)
const FUNCS = { ogv: m => m.o_7 || 0, ogt: m => (m.o_8 || 0) + (m.o_9 || 0), igv: m => m.i_7 || 0, igte: m => m.i_9 || 0 };
const STAGES = ['applied', 'an_accepted', 'approved', 'realized'];
const PERIODS = ['week', 'lastweek', 'month', 'lastmonth', 'term', 'same'];

function flat(x) {
  const row = { signups: x.signups || 0 };
  for (const [f, pick] of Object.entries(FUNCS)) for (const s of STAGES) row[`${f}_${s}`] = pick(x[s] || {});
  return row;
}

export default async function handler(req, res) {
  const r = await fetch('https://essence.aiesecmorocco.com/api/core');
  if (!r.ok) return res.status(502).json({ error: 'essence ' + r.status });
  const d = await r.json(), out = { updated_at: d.updated_at, periods: {} };
  for (const p of PERIODS) {
    const block = d.data[p]; if (!block || !block.mc) continue;
    const per = d.periods.find(x => x.id === p) || {};
    const lcs = (block.lcs || [])
      .filter(l => !/closed/i.test(l.name))
      .map(l => ({ name: l.name.replace(/^AIESEC in /, ''), ...flat(l) }));
    out.periods[p] = { label: per.label, start: per.start, end: per.end, ...flat(block.mc), lcs };
  }
  res.setHeader('cache-control', 'public, s-maxage=600, stale-while-revalidate=3600');
  res.status(200).json(out);
}
```
The front-end then calls **your own** `/api/expa` (same domain → no CORS):
```js
const data = await (await fetch('/api/expa')).json();
console.log(data.periods.month.ogv_approved);
```
Not on Vercel? Same idea with Next.js route handlers, Netlify functions, Express, n8n webhook, etc.:
**any server code can call the feed, a browser page on another domain cannot.**

---

## 3. Option B: EXPA Analytics API (if you need your own ranges)

```
GET https://analytics.api.aiesec.org/v2/applications/analyze.json
    ?access_token=<TOKEN>
    &start_date=2026-08-01
    &end_date=2026-12-16
    &performance_v3[office_id]=1552
```
(URL-encode the brackets: `performance_v3%5Boffice_id%5D=1552`)

MEASURED facts:
- Token goes **in the query string** `?access_token=` here (NOT a header).
- No/bad token → **HTTP 402** `{"error":"Unauthorized"}` (yes, 402, not 401).
- The body is **wrapped**: `{ is_cached_response, cached_at, response }`. The real data is in `.response`
  (the official guide shows it unwrapped, so that's wrong).
- `response` keys look like `o_approved_7: { doc_count, applicants: { value } }`, plus `*_total`, `open_*`
  (sign-ups), and one numeric key per sub-office (each LC) with the same structure.
  Stages: applied, matched, an_accepted, approved, realized, finished, completed, remote_realized.
- One call for office 1552 returns Morocco **and all its LCs**.
- Long ranges are cached by AIESEC up to ~1 day; `start=end=today` is live.
- It sometimes answers HTTP 500 once: **retry** (we use 5 tries, 5 s apart). Space calls ~800 ms. No published rate limit.
- Works for offices above Morocco too: 1632 = MEA region, 1626 = AIESEC International (careful: at 1626 every exchange
  is counted twice, i + o).
- Usable history: from ~2020 only.

---

## 4. Option C: EXPA GraphQL API (records)

```
POST https://gis-api.aiesec.org/graphql
Authorization: <TOKEN>          ← raw token, as in the official guide
Content-Type: application/json
{"query": "{ allPeople(per_page: 1, filters: {home_committee: [1552]}) { paging { total_items } } }"}
```
MEASURED facts:
- **Errors come back as HTTP 200 with an `errors` array.** Always check `body.errors`, never only the status.
- Expired/bad token → HTTP 401 `{"status":{"code":401,"sub_code":"invalid_token",...}}`.
- No token at all → HTTP 402.
- `PeopleFilter` has no `home_mc`: use `home_committee: [1552]` or `mcs: [1552]`.
- The **member-facing** token (app "AIESEC in Morocco") only searches Morocco's own data. To list **foreign**
  opportunities you need the **customer-facing** token ("Opportunity Search").
- `createPerson` is refused (`access_denied`) for every token we have, even the MC President's. Don't build on it.
- ⚠️ The member token can read ~138,000 Moroccan people records = personal data (Law 09-08).
  Never put it in front-end code, a public repo, or a dashboard. Server only, totals only.

---

## 5. Tokens: where most bugs come from

Rayen, you created the "AIESEC in Morocco" app in EXPA, so you can see this page:
`auth.aiesec.org/developers/oauth_applications`

Each app shows **3 different values**. Only ONE goes into API calls:
| Value | Use |
|---|---|
| Application UID | OAuth login only. **Not** for API calls |
| Secret | OAuth login only. **Not** for API calls |
| **Access token** (created with a button on the app page) | ✅ this is the one for API calls |

Other measured pitfalls:
- **Production tokens never work on staging** (`staging-jruby.aiesec.org`, `expa-staging…`) → always 401. Staging needs
  its own app created inside EXPA staging. Use production URLs.
- The `aiesec_token` from EXPA's browser localStorage **expires in ~2 h**. Fine for a quick test, useless for a dashboard.
- Access level = the token **owner's** EXPA role (LC member → LC data, MC member → all Morocco).
- GraphQL wants the token in the `Authorization` header, Analytics wants it in `?access_token=`. Mixing them = failure.
- Never ship a token to the browser. Keep it in a server env variable (e.g. `EXPA_TOKEN` in Vercel settings).

---

## 6. Office IDs

| Office | ID |
|---|---|
| MC Morocco | **1552** |
| Middle East & Africa region | 1632 |
| AIESEC International | 1626 |
| Marrakech | 249 |
| Oujda | 6746 |
| "Morocco (MC)" (unallocated people) | 1785 |
| Other MCs: Türkiye 1622, Egypt 1609, Brazil 1606, Tunisia 1559, Indonesia 1539 | |

All Moroccan LCs and their names are in the feed (`data.term.lcs[].id / name`).

---

## 7. Debug checklist (go through it in order)

1. Open `https://essence.aiesecmorocco.com/api/core` in a browser tab. JSON shows? → the source is fine.
2. Browser console says **CORS** / "blocked by CORS policy" / `TypeError: Failed to fetch`? → you are calling it from
   the front-end. Move the call into a server function (section 2).
3. Reading `data.month.approved` and getting `undefined`? → it's `data.data.month.mc.approved.o_7` (note `data.data` and `.mc`).
4. Calling EXPA directly and getting **402** → token missing / in the wrong place. **401** → token expired, from
   staging, or it's the UID/Secret instead of an access token.
5. GraphQL returns 200 but no numbers → read `body.errors`.
6. Analytics returns data but your fields are empty → you forgot `.response` (the body is wrapped).
7. Numbers too high compared to EXPA → you didn't drop closed LCs, or you summed i + o at AI level (1626).
8. Still stuck → send Ali the exact URL, the HTTP status and the first 300 characters of the response
   (**never the token**).

---

## 8. Ready-to-paste prompt for Claude

> I'm building an AIESEC in Morocco dashboard. Read `EXPA_API_GUIDE_for_Rayen.md` first.
> Use Option A (Essence feed through a server-side proxy at `/api/expa`, the exact code in section 2).
> Don't call `essence.aiesecmorocco.com` from browser code, because it has no CORS headers.
> Don't use any EXPA token in the front-end. Programme keys: o_7 oGV, o_8+o_9 oGT, i_7 iGV, i_9 iGTe.
> Filter out LCs whose name contains "closed". Show: [describe your dashboard here].
