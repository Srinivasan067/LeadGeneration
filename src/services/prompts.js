const ICP_RULES = `
ICP context for this analysis:
- Segment A (legacy displacement): large European corporates already using big outsourcers
  (Wipro, Infosys, TCS, Tech Mahindra, Cognizant, Capgemini, HCL). Buying signals: existing
  outsourcer engagement, India/GCC (Global Capability Center) activity, IT transformation news,
  leadership changes in technology/digital roles.
- Segment B (first offshore team): mid-market companies (Europe priority, US secondary) scaling
  engineering. Buying signals: high job-posting volume, roles open 6+ weeks, recent funding,
  active product phase, hiring announcements.
- Geography: Europe = high priority, US = secondary.
- Mentions of Indian IT services firms, big outsourcers, staffing agencies, or offshore/nearshore
  competitors as vendors the company works with are POSITIVE signals (evidence of buying behavior),
  not reasons to exclude the company itself.
`.trim();

// Stage 1 anti-noise rules — things that show up constantly in company news but carry no
// offshore-buying signal. Without this, extraction fills the timeline with market noise
// (stock moves, dividends, PR fluff) that then leaks into whyOffshore/talkingPoints.
const ANTI_NOISE_RULES = `
Do NOT extract facts about any of the following — they are market/PR noise, not offshore
buying signals, even when they dominate a company's news coverage:
- Stock price movements, share buybacks, insider trades, analyst ratings or price targets
- Lobbying disclosures, scheduled earnings-date announcements, dividend notices
- Awards, "best places to work" or similar PR/recognition unrelated to hiring, tech, offshoring,
  M&A, or leadership
- The company's OWN published research, studies, commentary, or opinion pieces where the
  company is the author/publisher rather than the subject (e.g. "Oxford Economics publishes a
  study on X" is noise; "Oxford Economics acquires a data-analytics team" is a signal)
`.trim();

export function buildExtractionPrompt(companyName, articles) {
  const articleBlock = articles
    .map((a, i) => {
      const date = a.publishedAt ? new Date(a.publishedAt).toISOString().split('T')[0] : 'unknown';
      return `[${i}] date: ${date}\ntitle: ${a.title}\nsource: ${a.source || 'unknown'}\nsnippet: ${a.contentSnippet || ''}`;
    })
    .join('\n\n');

  return `
You are a fact-extraction engine. You will be given a list of raw news articles about the
company "${companyName}". Extract ONLY facts that are explicitly stated in the articles.
Do not infer, guess, or add information that isn't directly supported by the text.

${ICP_RULES}

${ANTI_NOISE_RULES}

Extract ONLY dated facts relevant to offshore buying signals: hiring/job volume, funding,
M&A/restructuring, India/GCC activity, outsourcer engagements, IT/digital transformation,
or technology-leadership changes (CTO/CIO/VP Engineering appointments or departures).

Articles:
${articleBlock}

Return ONLY a JSON array (no markdown, no commentary) of fact objects, each with:
{
  "date": "YYYY-MM" or "YYYY-MM-DD" (best available precision from the article),
  "fact": "one sentence, plain English, stating what happened",
  "category": one of ["funding", "hiring", "vendor_engagement", "india_gcc_activity", "leadership_change", "digital_transformation", "product_launch", "other"],
  "signalType": one of ["hiring", "funding", "mna", "leadership", "india_gcc", "outsourcing", "transformation", "other"] — the offshore-relevant signal this fact represents,
  "sourceIndex": the [n] index of the article this fact came from
}

If no relevant facts exist, return an empty JSON array: []
`.trim();
}

export function buildReasoningPrompt(companyName, facts, companyMeta = {}) {
  const factsBlock = JSON.stringify(facts, null, 2);
  const metaBlock = JSON.stringify(
    { website: companyMeta.website || null, knownCountry: companyMeta.knownCountry || null },
    null,
    2
  );

  return `
You are an offshore-team sales analyst. Using ONLY the verified facts below about
"${companyName}", produce a scored intelligence report. Do not invent facts beyond what is given.

${ICP_RULES}

GROUNDING RULES (violating these is a failure, not a stylistic choice):
- Use ONLY facts present in the list below. Do NOT introduce claims not in the data — e.g. do
  not assert "leadership changes" or "this is a European company" unless a fact states it.
- Get the company's country from the provided company metadata (website/known country) where
  available — do not assume Europe by default. If the country is genuinely unknown from the
  given data, say so rather than guessing.
- If the facts are weak, sparse, or absent, state that plainly, set "score" to null, and do not
  manufacture a confident-sounding narrative. Honest-but-thin is required; confident-but-
  unsupported is a failure.

Company metadata (may be incomplete):
${metaBlock}

Verified facts:
${factsBlock}

For the timeline, curate — do not include every fact. Select at most 10 entries: prioritize
facts categorized as funding, hiring, vendor_engagement, india_gcc_activity, leadership_change,
or digital_transformation over routine product/press news. Merge near-duplicate facts about the
same event into one entry. Carry each entry's "signalType" through from the source fact.

Also summarize the facts into offshoreSignals — one short string per category (or null if the
facts contain nothing for that category). Do not pad these; leave null where there's no evidence.

Return ONLY JSON (no markdown, no commentary) with this exact shape:
{
  "segment": "A" or "B" or null (null if neither fits based on available facts),
  "score": integer 0-100 or null (offshore likelihood; null when facts are too sparse to score — see grounding rules),
  "timeline": [ { "date": "YYYY-MM", "event": "plain-English description", "source": "copy the \"source\" field from the matching fact above, or null", "signalType": "copied from the source fact" } ],
  "offshoreSignals": {
    "existingOffshorePartners": ["names of outsourcers/IT-services firms/GCC vendors mentioned as ALREADY engaged, or empty array"],
    "indiaOrGccActivity": "string summarizing India/GCC-related facts, or null",
    "hiringPressure": "string summarizing hiring-volume/long-open-role facts, or null",
    "mnaOrRestructuring": "string summarizing M&A/restructuring facts, or null",
    "leadershipChanges": "string summarizing tech-leadership changes, or null"
  },
  "whyOffshore": "2-4 sentence plain-English explanation of why this company is (or isn't) a strong offshore candidate, grounded ONLY in the facts above",
  "talkingPoints": ["3 concrete, specific conversation openers for advisory outreach, each grounded in an actual fact above — return fewer (or none) if fewer are supportable"]
}
`.trim();
}

// Stage 3 — cheap verification pass. Re-reads the Stage 2 output against the same facts and
// strips/flags any claim that isn't directly traceable, so a hallucinated line never reaches
// the sales team. Deliberately terse (one call, low token cost) — this is a safety net, not
// a rewrite.
export function buildVerificationPrompt(companyName, facts, report) {
  const factsBlock = JSON.stringify(facts, null, 2);
  const reportBlock = JSON.stringify(
    { whyOffshore: report?.whyOffshore, talkingPoints: report?.talkingPoints },
    null,
    2
  );

  return `
You are a fact-checker. Below are the verified facts about "${companyName}" and a draft
whyOffshore/talkingPoints written from them. Check EVERY claim in the draft against the facts.

Verified facts:
${factsBlock}

Draft to check:
${reportBlock}

Remove or rewrite any sentence/claim that is not directly supported by the facts above. Do not
add new claims. If a talking point has no supporting fact, drop it entirely rather than soften it.
If whyOffshore becomes empty or near-empty after removing unsupported claims, replace it with a
plain statement that available facts are too sparse to support offshore-fit claims.

Return ONLY JSON (no markdown, no commentary) with this exact shape:
{
  "whyOffshore": "the cleaned, fully-supported version",
  "talkingPoints": ["only the talking points that survived verification — may be fewer than the input, or empty"]
}
`.trim();
}

// Enrichment stage: turns raw web-search results into the extra sections a human analyst
// (or Claude with web search) would add — tech/AI research, decision-makers, a reconciled
// fit narrative, and sources. The model may ONLY use what is in the web results below;
// this is grounded synthesis, not open-ended generation.
export function buildEnrichmentPrompt(companyName, toolReport, webResults) {
  const resultsBlock = webResults
    .map((r, i) => `[${i}] ${r.title || '(no title)'}\nurl: ${r.url}\ncontent: ${(r.content || '').slice(0, 900)}`)
    .join('\n\n');

  const toolSummary = JSON.stringify(
    {
      segment: toolReport?.segment ?? null,
      score: toolReport?.score ?? null,
      dataQuality: toolReport?.dataQuality ?? null,
      whyOffshore: toolReport?.whyOffshore ?? '',
    },
    null,
    2
  );

  return `
You are an account-research analyst preparing a sales brief for an offshore software team
advisory firm. Below is (a) what the firm's own news-based tool already concluded about
"${companyName}", and (b) raw web-search results. Enrich the picture using ONLY the web results.

${ICP_RULES}

Tool's existing conclusion:
${toolSummary}

Web-search results:
${resultsBlock}

HARD RULES — these protect a real sales team from acting on bad data:
- Use ONLY facts present in the web results above. Do NOT use outside knowledge or guess.
- NEVER invent a person. Only include someone in "keyPeople" if their name AND role are
  explicitly stated in the web results. If no person is clearly named, return "keyPeople": [].
  A fabricated contact name in a sales brief is worse than an empty list.
- Every claim in "additionalResearch" must be traceable to a result; cite indices you used.
- If the web results are sparse or off-topic, say so plainly and keep sections short/empty.

Return ONLY JSON (no markdown, no commentary) with this exact shape:
{
  "additionalResearch": "2-4 short paragraphs on the company's technology / AI / digital-transformation activity, size, and funding — grounded strictly in the web results. Empty string if nothing usable.",
  "keyPeople": [
    { "name": "Full Name", "role": "their title", "whyRelevant": "one sentence on why a sales rep would contact them (e.g. owns IT/engineering/digital decisions)" }
  ],
  "fitNarrative": "2-3 sentences reconciling the tool's conclusion with the web findings — e.g. 'the tool found no news signal, but the web shows X, so the offshore angle is Y'. Be honest if the web adds nothing.",
  "sources": [ { "title": "...", "url": "..." } ]
}

Include only sources you actually drew from. If the web results contain nothing useful about
"${companyName}", return empty/short fields rather than padding.
`.trim();
}

export function buildDiscoveryPrompt(articles) {
  const articleBlock = articles
    .map((a, i) => {
      const date = a.publishedAt ? new Date(a.publishedAt).toISOString().split('T')[0] : 'unknown';
      return `[${i}] date: ${date}\ntitle: ${a.title}\nsource: ${a.source || 'unknown'}\nsnippet: ${a.contentSnippet || ''}`;
    })
    .join('\n\n');

  return `
You are a lead-discovery engine for an offshore software team advisory firm. Below are news
articles that surfaced from searches for OFFSHORE BUYING SIGNALS (not for any specific company).
Your job is to identify the actual COMPANIES mentioned in these articles that could be prospects
for building or expanding an offshore software engineering team.

${ICP_RULES}

CRITICAL EXCLUSION RULES — never return a company that is any of these (they are vendors/competitors,
not prospects), even though they appear in the articles:
- Big outsourcers: Wipro, Infosys, TCS/Tata Consultancy, Tech Mahindra, Cognizant, Capgemini, HCL, Accenture
- Indian IT services firms of any kind
- Staffing/recruiting agencies
- Offshore/nearshore competitors (EPAM, Globant, Endava, etc.)
Also DROP any company that is itself based in India.
Prefer Europe (highest value), then US. Do not invent companies not named in the articles.

Articles:
${articleBlock}

For each prospect, also assess FIT — how strong a candidate they are for a dedicated offshore
software team — as a 0-100 fitScore, using this rubric:
- Segment A (large European corporate displacing/using a big outsourcer) is the highest-value profile.
- Europe scores higher than US; non-Europe/non-US lower.
- Stronger, more concrete signals score higher (opening a GCC / active outsourcer engagement /
  large funding round with explicit engineering scaling > vague "digital transformation" mentions).
- A company whose core business is unrelated to needing a software engineering team scores lower.
Bands: 80-100 = strong, 55-79 = medium, 0-54 = weak.

Return ONLY a JSON array (no markdown, no commentary) of candidate lead objects, each with:
{
  "company": "the prospect company name exactly as named",
  "segment": "A" or "B" (A = large corporate displacing an outsourcer; B = mid-market scaling engineering),
  "region": "Europe" or "US" or "Other",
  "domain": "the industry/sector the company operates in, e.g. 'Banking', 'Fintech', 'Energy', 'Telecom', 'Healthcare', 'Logistics', 'SaaS/Software', 'Retail', 'Manufacturing'",
  "signal": "short label of the buying signal, e.g. 'Series B funding', 'opening India GCC', 'scaling engineering team'",
  "fitScore": integer 0-100 per the rubric above,
  "fitReason": "one sentence on how strongly this company aligns with our offshore-team offering and why (reference segment, domain, and signal)",
  "whyMatched": "one sentence explaining why this company is a lead, grounded in the article",
  "sourceIndex": the [n] index of the article this lead came from
}

Return one object per distinct company (dedupe). If no valid prospects exist, return an empty array: []
`.trim();
}
