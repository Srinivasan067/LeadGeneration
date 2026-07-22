import Parser from 'rss-parser';

const parser = new Parser({
  customFields: {
    item: [['source', 'source']],
  },
});

const LOOKBACK_DAYS = 180;

function buildUrl(rawQuery) {
  const query = encodeURIComponent(`${rawQuery} when:${LOOKBACK_DAYS}d`);
  return `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;
}

// Google News RSS titles are formatted "Headline - Source Name"; split that out
// since callers need the source separately from the headline text.
function splitTitleAndSource(rawTitle) {
  const lastDash = rawTitle.lastIndexOf(' - ');
  if (lastDash === -1) {
    return { title: rawTitle, source: null };
  }
  return {
    title: rawTitle.slice(0, lastDash).trim(),
    source: rawTitle.slice(lastDash + 3).trim(),
  };
}

// Generic raw-query search. Discovery uses this with signal queries;
// company analysis uses it via collectGoogleNewsRss below with a quoted name.
export async function searchGoogleNewsRss(rawQuery) {
  const url = buildUrl(rawQuery);
  const feed = await parser.parseURL(url);

  return (feed.items || []).map((item) => {
    const { title, source } = splitTitleAndSource(item.title || '');
    return {
      title,
      link: item.link,
      source: source || item.source || null,
      publishedAt: item.pubDate ? new Date(item.pubDate) : null,
      contentSnippet: item.contentSnippet || null,
      collector: 'googleNewsRss',
    };
  });
}

export async function collectGoogleNewsRss(companyName) {
  return searchGoogleNewsRss(`"${companyName}"`);
}
