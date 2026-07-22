import axios from 'axios';

const NEWSAPI_URL = 'https://newsapi.org/v2/everything';
const FREE_TIER_LOOKBACK_DAYS = 30; // NewsAPI free tier only serves the last 30 days

function daysAgoIso(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

export async function collectNewsApi(companyName) {
  const apiKey = process.env.NEWS_API_KEY;
  if (!apiKey) {
    return [];
  }

  let response;
  try {
    response = await axios.get(NEWSAPI_URL, {
      params: {
        q: `"${companyName}"`,
        from: daysAgoIso(FREE_TIER_LOOKBACK_DAYS),
        sortBy: 'publishedAt',
        language: 'en',
        apiKey,
      },
      timeout: 10000,
    });
  } catch (err) {
    // Free tier: rate limits or 426 (window exceeded) shouldn't kill the whole request —
    // Google News RSS still covers the 6-month lookback on its own.
    return [];
  }

  const articles = response.data?.articles || [];
  return articles.map((article) => ({
    title: article.title,
    link: article.url,
    source: article.source?.name || null,
    publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
    contentSnippet: article.description || null,
    collector: 'newsApi',
  }));
}
