# Offshore Intel — Frontend Integration Spec

This document is everything a frontend (Next.js / React, e.g. generated with v0) needs to build the UI on top of the Offshore Intel backend. There are exactly **two API modules**: **Analyze** and **Discover**. A few optional read endpoints are listed at the end for the dashboard list view.

---

## 1. Setup

**Base URL** — configure one environment variable and prefix every request with it:

```
NEXT_PUBLIC_API_BASE_URL = http://localhost:3000        # local dev
NEXT_PUBLIC_API_BASE_URL = https://<your-deployed-url>  # production
```

**Content type** — all POST requests send and receive JSON:

```
Content-Type: application/json
```

**CORS** — the backend allows all origins, so a Next.js app on a different domain can call it directly from the browser.

**Timeouts (important for UX)** — these calls are slow because they run live AI:
- `POST /analyze` ≈ **8–15 seconds**
- `POST /discover` ≈ **25–55 seconds**

Set generous client timeouts (60s+) and always show a loading state. Do not let a fetch abort at the default browser timeout.

---

## 2. Authentication (login)

The backend endpoints are **open — no auth token is required**. The login is a **frontend-only gate** for the demo. Hardcode a single credential in the frontend and, on success, route to the dashboard:

```
email:    admin@offshoreintel.com
password: admin
```

Store a simple flag (e.g. `localStorage.setItem('authed','1')`) after login and guard the dashboard routes with it. No credential is sent to the API. (If this is ever deployed publicly, real auth should be added later — out of scope here.)

---

## 3. Module A — Analyze a company

Deep-dives one named company: collects ~6 months of public news, runs a two-stage AI pipeline, and returns an offshore-fit brief.

### Request

```
POST {BASE_URL}/analyze
Content-Type: application/json

{
  "companyName": "Aer Lingus"
}
```

| Field         | Type   | Required | Notes                          |
|---------------|--------|----------|--------------------------------|
| `companyName` | string | yes      | Non-empty. The company to analyze. |

### Success response (report)

```json
{
  "company": "Aer Lingus",
  "segment": "A",
  "score": 60,
  "dataQuality": "adequate",
  "dataNote": null,
  "timeline": [
    { "date": "2026-05", "event": "Announced management reduction program", "source": "Reuters" },
    { "date": "2026-03", "event": "Digital transformation initiative covered in trade press", "source": "The Irish Times" }
  ],
  "whyOffshore": "Aer Lingus is undergoing significant changes including management reductions and a digital transformation focus, which may indicate a need for offshore engineering capacity...",
  "talkingPoints": [
    "Ask how the digital transformation program is affecting their engineering roadmap.",
    "Explore whether the management restructuring has opened capacity questions.",
    "Reference their recent cost-efficiency drive as a fit for a dedicated offshore team."
  ],
  "blocked": false,
  "analyzedAt": "2026-07-11T18:30:00.000Z"
}
```

| Field           | Type                                   | Notes                                                                                     |
|-----------------|----------------------------------------|-------------------------------------------------------------------------------------------|
| `company`       | string                                 | Echoed company name.                                                                       |
| `segment`       | `"A"` \| `"B"` \| `null`               | A = large corporate displacing an outsourcer; B = mid-market scaling engineering.         |
| `score`         | number (0–100) \| `null`               | Offshore-likelihood score. **`null` when `dataQuality` is not `"adequate"`** (see below).  |
| `dataQuality`   | `"none"` \| `"thin"` \| `"adequate"` \| `null` | How much the score can be trusted (see the states table below).                     |
| `dataNote`      | string \| `null`                       | Present when data is `none`/`thin` — an actionable message explaining the gap.             |
| `timeline`      | array of `{ date, event, source }`     | `date` is `"YYYY-MM"`; `source` may be `null`. Can be empty.                               |
| `whyOffshore`   | string                                 | Plain-English reasoning. May state that data was insufficient.                             |
| `talkingPoints` | array of string                        | Usually 3 conversation openers. Can be empty when data is thin.                            |
| `blocked`       | boolean                                | Always `false` on this shape (see blocked shape below).                                    |
| `analyzedAt`    | string (ISO 8601)                      | When the analysis ran.                                                                     |

### `dataQuality` states — render these differently

This is the most important UI nuance. A low/absent score does **not** mean "bad company" — it often means "no public signal." Do not show a misleading number; show the note.

| `dataQuality` | Meaning                                                         | UI treatment                                                                 |
|---------------|----------------------------------------------------------------|------------------------------------------------------------------------------|
| `"adequate"`  | Real public signal found; `score` is meaningful.               | Show the score badge normally (color-code by band, see §5).                  |
| `"thin"`      | News exists but no offshore buying signal; `score` is `null`.  | Hide the score. Show a neutral chip like **“Thin public data”** + `dataNote`.|
| `"none"`      | No public news at all; `score` is `null`.                      | Hide the score. Show **“No public signal”** + `dataNote`.                    |

### Blocked response

If the company is a blocklisted vendor (big outsourcer, Indian IT services firm, staffing agency, offshore competitor), no report is generated:

```json
{ "blocked": true, "reason": "This is one of the large outsourcers itself, not a prospect." }
```

UI: detect `blocked === true` and show the `reason` as an info banner instead of a report.

### Error responses

```json
{ "error": "companyName is required" }          // HTTP 400 — empty/missing input
```
```json
{ "error": "AI quota exceeded", "message": "...", "retryAfterSeconds": 46, "dailyQuota": false }  // HTTP 429
```

UI: on 400 show inline validation; on 429 show a "rate limit — try again in ~{retryAfterSeconds}s" toast.

---

## 4. Module B — Discover leads

Finds **new** companies (not named by the user) that show offshore buying signals in recent news, ranked by fit. One AI call; returns a ranked list.

### Request

```
POST {BASE_URL}/discover
Content-Type: application/json

{
  "segment": "B",
  "limit": 15
}
```

| Field     | Type              | Required | Notes                                                                 |
|-----------|-------------------|----------|-----------------------------------------------------------------------|
| `segment` | `"A"` \| `"B"`    | no       | Omit to search both segments. `A` = legacy displacement, `B` = scaling. |
| `limit`   | number            | no       | 1–30. Default 15. Max leads returned.                                 |

Both fields are optional — an empty body `{}` runs a full discovery across both segments.

### Success response

```json
{
  "count": 2,
  "leads": [
    {
      "id": "6a57c5c92a59f43baed7025a",
      "company": "Monumental",
      "segment": "B",
      "domain": "Construction Automation",
      "region": "Europe",
      "signal": "Series B funding",
      "fitScore": 75,
      "fitReason": "Monumental is a mid-market company in construction automation that recently secured significant funding, indicating potential for scaling engineering.",
      "whyMatched": "The company raised $32 million in Series B funding to accelerate construction automation.",
      "sourceLink": "https://news.google.com/rss/articles/...",
      "stage": "discovered",
      "score": null
    },
    {
      "id": "6a4d4bcb820d965088d02616",
      "company": "NeuralTrust",
      "segment": "B",
      "domain": "AI Security",
      "region": "Europe",
      "signal": "Funding for AI development",
      "fitScore": 65,
      "fitReason": "NeuralTrust is a mid-market AI security company that recently raised funding, indicating a need for engineering talent.",
      "whyMatched": "The company raised €17.2 million to secure and govern enterprise AI agents.",
      "sourceLink": "https://news.google.com/rss/articles/...",
      "stage": "analyzed",
      "score": 85
    }
  ]
}
```

| Field        | Type                                  | Notes                                                                              |
|--------------|---------------------------------------|------------------------------------------------------------------------------------|
| `count`      | number                                | Number of leads in `leads`.                                                        |
| `leads`      | array                                 | Ranked **best-fit first** (by `fitScore`).                                         |
| — `id`       | string                                | Backend id. Use it for deep-linking / dedupe.                                      |
| — `company`  | string                                | Lead company name. Pass this to `/analyze` for a deep-dive.                        |
| — `segment`  | `"A"` \| `"B"` \| `null`              | Same meaning as in Analyze.                                                        |
| — `domain`   | string \| `null`                      | Industry/sector (e.g. "AI Security", "Banking").                                   |
| — `region`   | `"Europe"` \| `"US"` \| `"Other"` \| `null` | Europe is highest priority.                                                  |
| — `signal`   | string \| `null`                      | Short label of the buying signal (e.g. "Series B funding", "opening India GCC").   |
| — `fitScore` | number (0–100) \| `null`              | Discovery-time strength estimate. **Primary sort/badge value.**                    |
| — `fitReason`| string \| `null`                      | One sentence on why it fits the offshore-team offering.                            |
| — `whyMatched`| string \| `null`                     | One sentence grounded in the source article.                                       |
| — `sourceLink`| string \| `null`                     | Link to the news item. Render as an external link.                                |
| — `stage`    | `"discovered"` \| `"analyzed"`        | `discovered` = surfaced only; `analyzed` = has been deep-analyzed already.         |
| — `score`    | number \| `null`                      | Full analysis score if already analyzed (`stage: "analyzed"`), else `null`.        |

Errors: `400 { "error": "segment must be 'A', 'B', or omitted" }`, or `429` (same quota shape as Analyze).

---

## 5. Suggested UI (what to build with v0)

Four screens, kept minimal but polished — this is a sales-prep tool, so clarity beats decoration.

**Login** — email + password fields, hardcoded `admin@offshoreintel.com` / `admin`, then route to Dashboard.

**Dashboard (Accounts)** — the home screen. A search box at top ("Analyze a company") that calls `POST /analyze` and opens the Report. Below it, a table/cards of previously analyzed companies (from `GET /companies`, §6) showing name, segment chip (A/B), and either a score badge or a data-quality chip. Each row opens the Report. A secondary "Discover leads" button opens the Discover view.

**Report (Analyze result)** — the brief for one company: header with company name, a **score badge** (or a "Thin public data" / "No public signal" chip when `dataQuality` isn't `adequate`, showing `dataNote`), segment chip, a vertical **timeline** (date → event → source link), the **whyOffshore** paragraph, and **talking points** as a numbered list. Include a **"Download PDF"** button (see §7). Handle the `blocked` case with an info banner.

**Discover** — a small form (segment: All / A / B, and a limit slider 1–30) that calls `POST /discover`, then renders ranked **lead cards** sorted by `fitScore`: company name, fitScore badge, segment + domain + region chips, the `signal`, `whyMatched`, `fitReason`, and an external `sourceLink`. Each card has an **"Analyze"** action that calls `/analyze` with that `company` and opens the Report.

**Score badge color bands** (apply to both `score` and `fitScore`): 80–100 = green (strong), 55–79 = amber (medium), 0–54 = grey (weak). When the value is `null`, show the data-quality chip instead of a badge.

**States to handle everywhere:** loading spinner (calls are slow — see §1), empty results, the `blocked` banner, the thin/none data note, and the 429 rate-limit toast.

---

## 6. Optional read endpoints (for the dashboard list)

Not part of the two core modules, but the Accounts list needs a way to show previously analyzed companies. These are simple GETs, no body:

```
GET {BASE_URL}/companies
```
Returns an array sorted by `fitScore` (desc). Each item:
```json
{
  "_id": "…", "name": "Aer Lingus", "segment": "A", "score": 60,
  "dataQuality": "adequate", "fitScore": null, "domain": null, "region": null,
  "stage": "analyzed", "discoverySignal": null, "blocked": false,
  "analyzedAt": "2026-07-11T18:30:00.000Z", "discoveredAt": null
}
```

```
GET {BASE_URL}/companies/{id}
```
Returns the full stored document for one company (all fields, including `timeline`, `whyOffshore`, `talkingPoints`, `rawArticles`, `extractedFacts`). Use for a detail view if you don't want to re-run `/analyze`.

---

## 7. PDF export (frontend-only)

The report should be downloadable as a PDF from the Report screen. This is purely a frontend concern — no API involved. Recommended options for a Next.js/React app:
- `html2canvas` + `jspdf` — snapshot the rendered report DOM to a PDF (simplest).
- `@react-pdf/renderer` — build a dedicated PDF layout from the report data (cleaner output).

Name the file after the company, e.g. `offshore-intel-aer-lingus.pdf`.

---

## 8. Quick reference

| Module    | Method | Path         | Body                                  | Returns                          |
|-----------|--------|--------------|---------------------------------------|----------------------------------|
| Analyze   | POST   | `/analyze`   | `{ companyName }`                     | Report (or blocked / error)      |
| Discover  | POST   | `/discover`  | `{ segment?, limit? }`                | `{ count, leads[] }` ranked      |
| List      | GET    | `/companies` | —                                     | Array of company summaries       |
| Detail    | GET    | `/companies/:id` | —                                 | Full company document            |

That's the whole integration surface. Two POST modules, two optional GETs, a hardcoded login, and a PDF export on the report.
