import { searchGoogleNewsRss } from './googleNewsRss.js';
import {
  DISCOVERY_SIGNALS,
  MAX_ARTICLES_PER_SIGNAL,
  MAX_POOLED_ARTICLES,
} from '../config/signals.js';

// Runs every discovery signal query against Google News RSS, pools the results,
// dedupes near-identical headlines, and caps the total so the extraction prompt
// stays a manageable size. Each article carries the signal/segment that surfaced it.
export async function collectDiscoveryArticles({ segment } = {}) {
  const seeds = segment
    ? DISCOVERY_SIGNALS.filter((s) => s.segment === segment)
    : DISCOVERY_SIGNALS;

  const perSignalResults = await Promise.all(
    seeds.map(async (seed) => {
      try {
        const articles = await searchGoogleNewsRss(seed.query);
        return articles.slice(0, MAX_ARTICLES_PER_SIGNAL).map((article) => ({
          ...article,
          signalQuery: seed.query,
          signalSegment: seed.segment,
        }));
      } catch {
        // A single failed signal search shouldn't sink the whole discovery run.
        return [];
      }
    })
  );

  const seenTitles = new Set();
  const pooled = [];
  for (const article of perSignalResults.flat()) {
    const key = (article.title || '').trim().toLowerCase();
    if (!key || seenTitles.has(key)) continue;
    seenTitles.add(key);
    pooled.push(article);
  }

  return pooled
    .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0))
    .slice(0, MAX_POOLED_ARTICLES);
}
