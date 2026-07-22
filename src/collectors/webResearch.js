import axios from 'axios';

// Web-research collector. The tool's own model (gpt-4o-mini via GitHub Models) cannot
// browse, so to enrich a report the way a human + Claude would, we fetch the web here
// and hand the results to the model. This is deliberately pluggable: swap `searchWeb`
// for a different provider (Brave, Serper, Google CSE) without touching the pipeline.
//
// Default provider: Tavily (https://tavily.com) — LLM-oriented search, free tier ~1,000/mo,
// returns clean page content. Set TAVILY_API_KEY to enable. With no key, this returns []
// and enrichment is skipped gracefully — existing behaviour is unchanged.

const TAVILY_URL = 'https://api.tavily.com/search';

async function searchWeb(query, { maxResults = 5 } = {}) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return [];

  try {
    const { data } = await axios.post(
      TAVILY_URL,
      {
        api_key: apiKey,
        query,
        max_results: maxResults,
        search_depth: 'basic',
      },
      { timeout: 15000 }
    );
    return (data?.results || []).map((r) => ({
      title: r.title,
      url: r.url,
      content: r.content, // Tavily returns a clean, relevant snippet per result
    }));
  } catch {
    // A failed search must never sink /analyze — enrichment is additive.
    return [];
  }
}

// The angles a sales rep would research by hand: what the company does with tech/AI,
// who the decision-makers are, and its size/funding. Kept to a few queries to respect
// the free tier (each /analyze that enriches spends ~3 searches).
function enrichmentQueries(companyName) {
  return [
    `${companyName} technology AI digital transformation engineering initiatives`,
    `${companyName} CEO CIO CTO leadership executives team`,
    `${companyName} headquarters employees revenue funding company profile`,
  ];
}

export function webEnrichmentEnabled() {
  return !!process.env.TAVILY_API_KEY;
}

// Runs the research queries, pools and de-dupes results by URL, and returns a capped
// list of { title, url, content } for the enrichment model to reason over.
export async function collectWebResearch(companyName, { maxTotal = 12 } = {}) {
  if (!webEnrichmentEnabled()) return [];

  const batches = await Promise.all(
    enrichmentQueries(companyName).map((q) => searchWeb(q))
  );

  const seen = new Set();
  const pooled = [];
  for (const r of batches.flat()) {
    if (!r.url || seen.has(r.url)) continue;
    seen.add(r.url);
    pooled.push(r);
  }
  return pooled.slice(0, maxTotal);
}
