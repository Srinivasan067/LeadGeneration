import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import mongoose from 'mongoose';

import Company from './models/Company.js';
import { isBlocked, blockReason } from './config/blocklist.js';
import { computeIcpFit } from './config/icp.js';
import { collectGoogleNewsRss } from './collectors/googleNewsRss.js';
import { collectNewsApi } from './collectors/newsApi.js';
import { collectDiscoveryArticles } from './collectors/discovery.js';
import {
  generateReport,
  discoverLeads,
  assessDataQuality,
  enrichReport,
  QuotaError,
} from './services/aiProvider.js';
import { collectWebResearch, webEnrichmentEnabled } from './collectors/webResearch.js';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // avoid re-burning free-tier quota on repeat lookups
const BATCH_GAP_MS = 12000; // sequential gap between batch companies — respects free-tier RPM

function normalize(name) {
  return name.trim().toLowerCase();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Best-effort geography guess from a website's TLD — a cheap fallback until the jobs/employee
// collector (Phase 3) supplies a firmer HQ country. Never invents a country beyond this signal.
function guessGeographyFromWebsite(website) {
  if (!website) return null;
  const m = website.match(/\.([a-z]{2,3})(?:\/|$)/i);
  const tld = m ? m[1].toLowerCase() : null;
  const map = { uk: 'UK', ie: 'IE', de: 'Germany', fr: 'France', nl: 'Netherlands',
    dk: 'Denmark', se: 'Sweden', no: 'Norway', fi: 'Finland', ch: 'Switzerland',
    at: 'Austria', be: 'Belgium', us: 'US' };
  return map[tld] || (tld === 'com' ? null : null);
}

// Output-contract response shape (see FRONTEND_INTEGRATION.md / build spec §1).
// Fields with no data are returned as explicit null/[] — never fabricated placeholders.
function toResponse(companyDoc) {
  return {
    company: companyDoc.normalizedName,
    companyDisplayName: companyDoc.companyDisplayName || companyDoc.name,
    website: companyDoc.website || null,
    segment: companyDoc.segment,
    score: companyDoc.score,
    dataQuality: companyDoc.dataQuality,
    dataNote: companyDoc.dataNote,
    icpFit: companyDoc.icpFit || null,
    timeline: companyDoc.timeline,
    offshoreSignals: companyDoc.offshoreSignals || {
      existingOffshorePartners: [],
      indiaOrGccActivity: null,
      hiringPressure: null,
      mnaOrRestructuring: null,
      leadershipChanges: null,
    },
    jobs: companyDoc.jobs || {
      source: 'none',
      totalOpenEngineeringRoles: 0,
      longOpenRoles: [],
      techStack: [],
      note: 'Jobs collector not yet run for this company.',
    },
    whyOffshore: companyDoc.whyOffshore,
    talkingPoints: companyDoc.talkingPoints,
    enrichment: companyDoc.enrichment
      ? {
          keyPeople: companyDoc.enrichment.keyPeople || [],
          sources: (companyDoc.enrichment.sources || []).map((s) => s.url),
          // additive fields beyond the minimal contract, kept for the richer report view
          additionalResearch: companyDoc.enrichment.additionalResearch || '',
          fitNarrative: companyDoc.enrichment.fitNarrative || '',
        }
      : { keyPeople: [], sources: [] },
    blocked: companyDoc.blocked,
    blockReason: companyDoc.blockReason || null,
    analyzedAt: companyDoc.analyzedAt,
  };
}

// When public data can't support a score, say so and tell the team what to do —
// rather than emitting a low number that reads like "poor fit".
function buildDataNote(name, dataQuality, articleCount) {
  if (dataQuality === 'none') {
    return `No public news found for "${name}" in the last ~6 months — it's below the news radar, so the tool can't score it from public signals. Enrich manually: company site, LinkedIn headcount/open roles, CRM, or notes from the meeting itself.`;
  }
  if (dataQuality === 'thin') {
    return `Found ${articleCount} news item(s) for "${name}" but none carry an offshore buying signal (funding, hiring, India/GCC, outsourcer engagement, IT transformation). Public data is insufficient to score fit — treat as low-confidence and enrich manually.`;
  }
  return null;
}

async function buildServer() {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });

  // Turn Gemini quota exhaustion into a clean, actionable 429 instead of leaking the raw error.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof QuotaError) {
      return reply.code(429).send({
        error: 'AI quota exceeded',
        message: err.message,
        retryAfterSeconds: err.retryAfterSeconds ?? null,
        dailyQuota: !!err.daily,
      });
    }
    request.log.error(err);
    return reply.code(err.statusCode || 500).send({ error: err.message });
  });

  // Core single-company pipeline, shared by single and batch /analyze requests.
  // `companyInput` may be a bare string or { name, website, newsQuery, atsSlug }.
  async function analyzeOneCompany(companyInput) {
    const isObj = companyInput && typeof companyInput === 'object';
    const rawName = isObj ? companyInput.name : companyInput;
    if (!rawName || typeof rawName !== 'string' || !rawName.trim()) {
      throw Object.assign(new Error('company name is required'), { statusCode: 400 });
    }

    const trimmedName = rawName.trim();
    const website = isObj ? companyInput.website || null : null;
    // newsQuery disambiguates entities (e.g. "Starling" bird vs Starling Bank) — falls back
    // to the bare name if the caller didn't supply one (matches the existing single-name flow).
    const newsQuery = (isObj && companyInput.newsQuery) || trimmedName;
    const normalizedName = normalize(trimmedName);

    if (isBlocked(trimmedName)) {
      return { blocked: true, blockReason: blockReason(trimmedName), company: trimmedName };
    }

    const existing = await Company.findOne({ normalizedName }).sort({ analyzedAt: -1 });
    if (existing?.analyzedAt && Date.now() - existing.analyzedAt.getTime() < CACHE_TTL_MS) {
      return toResponse(existing);
    }

    // News collectors and web research run in parallel — the web search (if enabled) doesn't
    // add to total latency since it overlaps the news fetch.
    const [rssArticles, newsApiArticles, webResults] = await Promise.all([
      collectGoogleNewsRss(newsQuery).catch((err) => {
        app.log.warn({ err }, 'googleNewsRss collector failed');
        return [];
      }),
      collectNewsApi(newsQuery).catch((err) => {
        app.log.warn({ err }, 'newsApi collector failed');
        return [];
      }),
      collectWebResearch(website ? `${trimmedName} ${website}` : trimmedName).catch((err) => {
        app.log.warn({ err }, 'webResearch collector failed');
        return [];
      }),
    ]);

    const rawArticles = [...rssArticles, ...newsApiArticles];
    const companyMeta = { website, knownCountry: guessGeographyFromWebsite(website) };
    const { facts, reasoning } = await generateReport(trimmedName, rawArticles, companyMeta);

    // Gate the score on data quality: don't emit a number the public data can't support.
    const { dataQuality, articleCount } = assessDataQuality(rawArticles, facts);
    const insufficient = dataQuality !== 'adequate';
    const score = insufficient ? null : reasoning?.score ?? null;
    const dataNote = buildDataNote(trimmedName, dataQuality, articleCount);

    // ICP enforcement — never silently skipped. Employee count isn't established until the
    // Phase 3 jobs/employee collector runs, so employeeInIcp reports as unknown until then.
    const icpFit = computeIcpFit({
      geography: guessGeographyFromWebsite(website),
      // employeeEstimate/vertical aren't established until the Phase 3 jobs/employee
      // collector runs — left null rather than guessed.
      employeeEstimate: null,
      employeeSource: null,
      vertical: null,
      segment: reasoning?.segment ?? null,
    });

    // Web enrichment (only when a search key is configured). Additive — never blocks the report.
    const enrichment = webEnrichmentEnabled()
      ? await enrichReport(trimmedName, { ...reasoning, dataQuality }, webResults).catch((err) => {
          app.log.warn({ err }, 'enrichment failed');
          return null;
        })
      : null;

    const companyDoc = await Company.findOneAndUpdate(
      { normalizedName },
      {
        name: trimmedName,
        companyDisplayName: trimmedName,
        website,
        normalizedName,
        blocked: false,
        blockReason: null,
        stage: 'analyzed',
        segment: reasoning?.segment ?? null,
        score,
        dataQuality,
        dataNote,
        icpFit,
        offshoreSignals: reasoning?.offshoreSignals ?? undefined,
        timeline: reasoning?.timeline ?? [],
        whyOffshore: reasoning?.whyOffshore ?? '',
        talkingPoints: reasoning?.talkingPoints ?? [],
        enrichment: enrichment ?? undefined,
        rawArticles,
        extractedFacts: facts,
        analyzedAt: new Date(),
      },
      { upsert: true, new: true }
    );

    return toResponse(companyDoc);
  }

  app.post('/analyze', async (request, reply) => {
    const body = request.body || {};
    const { companyName, company, companies } = body;

    // Batch mode: { companies: [...] }. Runs sequentially with a gap between calls to
    // respect free-tier per-minute limits (build spec §6, provider abstraction section).
    if (Array.isArray(companies)) {
      if (companies.length === 0) {
        return reply.code(400).send({ error: 'companies must be a non-empty array' });
      }
      const results = [];
      for (let i = 0; i < companies.length; i++) {
        try {
          results.push(await analyzeOneCompany(companies[i]));
        } catch (err) {
          if (err.statusCode === 400) {
            results.push({ error: err.message, input: companies[i] });
          } else {
            throw err;
          }
        }
        if (i < companies.length - 1) await sleep(BATCH_GAP_MS);
      }
      return reply.send({ count: results.length, results });
    }

    // Single-company mode: accepts `company` (object or string, per the build spec) or the
    // original `companyName` string for backward compatibility.
    const single = company !== undefined ? company : companyName;
    try {
      const result = await analyzeOneCompany(single);
      return reply.send(result);
    } catch (err) {
      if (err.statusCode === 400) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  // Lead discovery: find NEW companies (not named by the caller) that show offshore
  // buying signals in recent news, then persist them as leads for later deep analysis.
  app.post('/discover', async (request, reply) => {
    const { segment, limit } = request.body || {};
    if (segment && segment !== 'A' && segment !== 'B') {
      return reply.code(400).send({ error: "segment must be 'A', 'B', or omitted" });
    }
    const maxLeads = Math.min(Math.max(Number(limit) || 15, 1), 30);

    const articles = await collectDiscoveryArticles({ segment });
    const leads = (await discoverLeads(articles)).slice(0, maxLeads);

    // Persist each lead without clobbering any company that's already been fully analyzed.
    const saved = await Promise.all(
      leads.map((lead) => {
        const normalizedName = normalize(lead.company);
        return Company.findOneAndUpdate(
          { normalizedName },
          {
            $setOnInsert: {
              name: lead.company,
              normalizedName,
              stage: 'discovered',
              segment: lead.segment ?? null,
            },
            $set: {
              discoverySignal: lead.signal ?? null,
              whyMatched: lead.whyMatched ?? null,
              region: lead.region ?? null,
              domain: lead.domain ?? null,
              fitScore: lead.fitScore ?? null,
              fitReason: lead.fitReason ?? null,
              sourceLink: lead.sourceLink ?? null,
              discoveredAt: new Date(),
            },
          },
          { upsert: true, new: true }
        );
      })
    );

    // Promise.all preserves input order, so `saved` is already in fit-ranked order.
    return reply.send({
      count: saved.length,
      leads: saved.map((doc) => ({
        id: doc._id,
        company: doc.name,
        segment: doc.segment,
        domain: doc.domain,
        region: doc.region,
        signal: doc.discoverySignal,
        fitScore: doc.fitScore ?? null,
        fitReason: doc.fitReason,
        whyMatched: doc.whyMatched,
        sourceLink: doc.sourceLink,
        stage: doc.stage,
        score: doc.score ?? null,
      })),
    });
  });

  app.get('/companies', async () => {
    const companies = await Company.find(
      {},
      'name companyDisplayName segment score dataQuality icpFit.verdict fitScore domain region stage discoverySignal blocked analyzedAt discoveredAt'
    ).sort({ fitScore: -1, updatedAt: -1 });
    return companies;
  });

  app.get('/companies/:id', async (request, reply) => {
    const company = await Company.findById(request.params.id);
    if (!company) {
      return reply.code(404).send({ error: 'Company not found' });
    }
    return company;
  });

  // Placeholder for the Phase 3 jobs collector (ATS endpoints + snapshot diffing + node-cron).
  // Returns a clear not-yet-implemented signal rather than a bare 404 so callers building
  // against the build-spec contract get an honest status.
  app.post('/jobs/refresh', async (request, reply) => {
    return reply.code(501).send({
      error: 'not_implemented',
      message: 'The jobs collector (ATS endpoints, snapshot diffing, long-open-role detection) is a planned next phase — not yet built.',
    });
  });

  return app;
}

async function start() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI is not set');
  }
  await mongoose.connect(mongoUri);

  const app = await buildServer();
  const port = Number(process.env.PORT) || 3000;
  await app.listen({ port, host: '0.0.0.0' });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
