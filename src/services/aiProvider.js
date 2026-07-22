import { GoogleGenerativeAI } from '@google/generative-ai';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import {
  buildExtractionPrompt,
  buildReasoningPrompt,
  buildDiscoveryPrompt,
  buildEnrichmentPrompt,
  buildVerificationPrompt,
} from './prompts.js';
import { isBlocked } from '../config/blocklist.js';

// Single entry point for all AI calls. All prompts flow through generateJson(),
// which dispatches to whichever provider LLM_PROVIDER selects. Adding a provider
// (or an ensemble) only touches this file.
//   - 'github' (default): GitHub Models (DeepSeek-V3) via the OpenAI-compatible endpoint. Free.
//   - 'gemini': Google AI Studio free tier (multi-key rotation).
//   - 'claude': Anthropic API — higher quality, billed per token (no free tier).
const PROVIDER = (process.env.LLM_PROVIDER || 'github').toLowerCase();

// ---- Gemini ----
// The free tier is only ~20 requests/key/day, so we support multiple keys and rotate to
// the next one when one hits its cap (each key = its own quota bucket). List them in
// GEMINI_API_KEYS (comma-separated); GEMINI_API_KEY (single) is still honored as a fallback.
const GEMINI_KEYS = (process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '')
  .split(',')
  .map((k) => k.trim())
  .filter(Boolean);

let geminiKeyIndex = 0;
const geminiClientsByKey = new Map();

function getGeminiModel() {
  if (GEMINI_KEYS.length === 0) {
    throw new Error('No Gemini API key set (GEMINI_API_KEYS or GEMINI_API_KEY)');
  }
  const key = GEMINI_KEYS[geminiKeyIndex];
  if (!geminiClientsByKey.has(key)) {
    geminiClientsByKey.set(key, new GoogleGenerativeAI(key));
  }
  const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  return geminiClientsByKey.get(key).getGenerativeModel({
    model: modelName,
    generationConfig: {
      // Low temperature keeps discovery/extraction repeatable run-to-run; forcing a JSON
      // mime type makes the model return parseable JSON without markdown code fences.
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });
}

async function callGemini(prompt) {
  const result = await getGeminiModel().generateContent(prompt);
  return result.response.text();
}

// ---- Claude (Anthropic API) ----
let claudeClient = null;

function getClaudeClient() {
  if (!claudeClient) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not set (required when LLM_PROVIDER=claude)');
    }
    claudeClient = new Anthropic({ apiKey });
  }
  return claudeClient;
}

async function callClaude(prompt) {
  const model = process.env.CLAUDE_MODEL || 'claude-opus-4-8';
  const response = await getClaudeClient().messages.create({
    model,
    max_tokens: 16000,
    // Prompts already instruct "Return ONLY JSON"; we parse the text below.
    messages: [{ role: 'user', content: prompt }],
  });
  return response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

// ---- GitHub Models (DeepSeek-V3) via the OpenAI-compatible endpoint ----
let githubModelsClient = null;

function getGithubModelsClient() {
  if (!githubModelsClient) {
    const apiKey = process.env.GITHUB_TOKEN;
    if (!apiKey) {
      throw new Error('GITHUB_TOKEN is not set (used as the GitHub Models API key)');
    }
    githubModelsClient = new OpenAI({
      baseURL: process.env.AI_BASE_URL || 'https://models.github.ai/inference',
      apiKey,
    });
  }
  return githubModelsClient;
}

async function callGithubModels(prompt) {
  const model = process.env.AI_MODEL || 'deepseek/DeepSeek-V3-0324';
  const response = await getGithubModelsClient().chat.completions.create({
    model,
    messages: [{ role: 'user', content: prompt }],
    // NOTE: intentionally NOT 1000 — the reasoning/discovery JSON (timelines, multiple
    // leads with fitReason/whyMatched) runs well over that and would truncate into
    // invalid JSON. 8000 gives headroom; DeepSeek won't emit near that on these prompts.
    max_tokens: 8000,
    temperature: 0.3,
  });
  return response.choices?.[0]?.message?.content ?? '';
}

function callModel(prompt) {
  if (PROVIDER === 'claude') return callClaude(prompt);
  if (PROVIDER === 'gemini') return callGemini(prompt);
  return callGithubModels(prompt); // default: GitHub Models (DeepSeek-V3)
}

function stripCodeFence(text) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

// Gemini can be forced into pure-JSON mode; DeepSeek/Claude cannot, so they occasionally
// wrap the JSON in a code fence or a sentence. Strip fences first, then fall back to
// slicing out the outermost array/object before giving up.
function parseJsonLoose(text) {
  const cleaned = stripCodeFence(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'));
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Model did not return valid JSON');
  }
}

// Error thrown when a provider's quota/rate limit is exhausted, carrying a clean message.
export class QuotaError extends Error {
  constructor(message, { retryAfterSeconds, daily } = {}) {
    super(message);
    this.name = 'QuotaError';
    this.status = 429;
    this.retryAfterSeconds = retryAfterSeconds;
    this.daily = daily;
  }
}

// Normalize a 429 across providers. Gemini encodes retry/daily info in the message body;
// Anthropic returns a numeric `retry-after` header and has no daily free-tier cap.
function rateLimitInfo(err) {
  const isRateLimit = err?.status === 429 || /429/.test(err?.message || '');
  if (!isRateLimit) return { isRateLimit: false };

  // Claude and GitHub Models (OpenAI SDK) both surface a numeric `retry-after` header
  // and have no daily free-tier cap encoded in the message body.
  if (PROVIDER !== 'gemini') {
    const header = err?.headers?.['retry-after'];
    const retryAfterSeconds = header ? Math.ceil(Number(header)) : null;
    return { isRateLimit: true, retryAfterSeconds, daily: false };
  }

  const msg = err?.message || '';
  const retryMatch = msg.match(/retry(?:Delay)?["\s:]*([\d.]+)s/i);
  const retryAfterSeconds = retryMatch ? Math.ceil(Number(retryMatch[1])) : null;
  const daily = /PerDay|RequestsPerDay|free_tier_requests/i.test(msg);
  return { isRateLimit: true, retryAfterSeconds, daily };
}

function activeModelName() {
  if (PROVIDER === 'claude') return process.env.CLAUDE_MODEL || 'claude-opus-4-8';
  if (PROVIDER === 'gemini') return process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  return process.env.AI_MODEL || 'DeepSeek-V3-0324';
}

async function generateJson(prompt, { retries = 2 } = {}) {
  let attempt = 0;
  let keyRotations = 0;

  while (true) {
    try {
      const text = await callModel(prompt);
      return parseJsonLoose(text);
    } catch (err) {
      const { isRateLimit, retryAfterSeconds, daily } = rateLimitInfo(err);
      if (!isRateLimit) throw err;

      // On Gemini, each API key is its own daily quota bucket — rotate to a fresh key
      // before giving up (or backing off). This doesn't consume a backoff attempt.
      if (PROVIDER === 'gemini' && keyRotations < GEMINI_KEYS.length - 1) {
        geminiKeyIndex = (geminiKeyIndex + 1) % GEMINI_KEYS.length;
        keyRotations += 1;
        continue;
      }

      const modelName = activeModelName();

      // All keys exhausted (or a non-Gemini provider): a daily cap can't be waited out,
      // and a far-off reset can't hold a request open — fail fast with guidance.
      if (daily || (retryAfterSeconds ?? 0) > 8 || attempt >= retries) {
        throw new QuotaError(
          daily
            ? `All ${GEMINI_KEYS.length || 1} Gemini key(s) hit their daily free-tier cap for model "${modelName}" (~20/key/day). Resets at midnight Pacific — add another key to GEMINI_API_KEYS to extend headroom.`
            : `${PROVIDER} rate limit hit for model "${modelName}"${retryAfterSeconds ? `; retry in ~${retryAfterSeconds}s` : ''}.`,
          { retryAfterSeconds, daily }
        );
      }

      // Short per-minute burst — brief backoff then retry on the same key.
      const backoffMs = Math.max(2 ** attempt * 1000, (retryAfterSeconds ?? 0) * 1000);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      attempt += 1;
    }
  }
}

// Feeding 100 articles into one prompt makes the extraction call balloon in latency
// (and risks hitting output-token limits mid-JSON). Dedupe near-identical syndicated
// headlines and cap to the most recent N before extraction.
const MAX_ARTICLES_FOR_EXTRACTION = 30;

function dedupeAndCapArticles(articles) {
  const seenTitles = new Set();
  const deduped = [];
  for (const article of articles) {
    const key = (article.title || '').trim().toLowerCase();
    if (!key || seenTitles.has(key)) continue;
    seenTitles.add(key);
    deduped.push(article);
  }
  return deduped
    .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0))
    .slice(0, MAX_ARTICLES_FOR_EXTRACTION);
}

export async function extractFacts(companyName, articles) {
  if (articles.length === 0) {
    return [];
  }
  const capped = dedupeAndCapArticles(articles);
  const prompt = buildExtractionPrompt(companyName, capped);
  const rawFacts = await generateJson(prompt);
  if (!Array.isArray(rawFacts)) {
    return [];
  }

  // The reasoning stage never sees the original articles, only these facts —
  // resolve sourceIndex to a real source name/link now or "source" stays null forever.
  return rawFacts.map(({ sourceIndex, ...fact }) => {
    const article = capped[sourceIndex];
    return {
      ...fact,
      source: article?.source || null,
      sourceLink: article?.link || null,
    };
  });
}

export async function reasonAboutFacts(companyName, facts, companyMeta = {}) {
  const prompt = buildReasoningPrompt(companyName, facts, companyMeta);
  return generateJson(prompt);
}

// Stage 3 — cheap verification pass. Re-checks whyOffshore/talkingPoints against the same
// facts and strips anything unsupported. Defensive: on any failure, returns the original
// report unchanged rather than risking the whole /analyze call on a safety-net step.
export async function verifyReport(companyName, facts, reasoning) {
  if (!reasoning || (!reasoning.whyOffshore && !(reasoning.talkingPoints || []).length)) {
    return reasoning;
  }
  try {
    const prompt = buildVerificationPrompt(companyName, facts, reasoning);
    const cleaned = await generateJson(prompt);
    if (!cleaned || typeof cleaned !== 'object') return reasoning;
    return {
      ...reasoning,
      whyOffshore: typeof cleaned.whyOffshore === 'string' ? cleaned.whyOffshore : reasoning.whyOffshore,
      talkingPoints: Array.isArray(cleaned.talkingPoints) ? cleaned.talkingPoints : reasoning.talkingPoints,
    };
  } catch {
    return reasoning;
  }
}

export async function generateReport(companyName, articles, companyMeta = {}) {
  const facts = await extractFacts(companyName, articles);
  const rawReasoning = await reasonAboutFacts(companyName, facts, companyMeta);
  const reasoning = await verifyReport(companyName, facts, rawReasoning);
  return { facts, reasoning };
}

// Enrichment stage: given raw web-search results, produce the extra sales-brief sections
// (tech/AI research, key people, reconciled fit narrative, sources). Additive and defensive
// — returns null on empty input or any failure so it can never break /analyze.
export async function enrichReport(companyName, toolReport, webResults) {
  if (!Array.isArray(webResults) || webResults.length === 0) {
    return null;
  }
  try {
    const prompt = buildEnrichmentPrompt(companyName, toolReport, webResults);
    const out = await generateJson(prompt);
    if (!out || typeof out !== 'object') return null;
    return {
      additionalResearch: typeof out.additionalResearch === 'string' ? out.additionalResearch : '',
      keyPeople: Array.isArray(out.keyPeople)
        ? out.keyPeople
            .filter((p) => p && p.name && p.role)
            .map((p) => ({ name: p.name, role: p.role, whyRelevant: p.whyRelevant || '' }))
        : [],
      fitNarrative: typeof out.fitNarrative === 'string' ? out.fitNarrative : '',
      sources: Array.isArray(out.sources)
        ? out.sources.filter((s) => s && s.url).map((s) => ({ title: s.title || s.url, url: s.url }))
        : [],
    };
  } catch {
    return null;
  }
}

// The extraction categories that actually signal offshore buying intent (as opposed to
// routine product/press news). A company with articles but zero of these has public
// coverage but no ICP signal — thin, not necessarily a poor fit.
const SIGNAL_CATEGORIES = new Set([
  'funding',
  'hiring',
  'vendor_engagement',
  'india_gcc_activity',
  'leadership_change',
  'digital_transformation',
]);

// Separate "we couldn't see it in public news" from "it's a poor fit". A company the
// advisory team knows from meetings can be a great target while producing zero news.
//   none     — no articles at all (below the news radar)
//   thin     — articles exist but none carry an offshore buying signal
//   adequate — at least one real signal fact to reason from
export function assessDataQuality(articles, facts) {
  const articleCount = Array.isArray(articles) ? articles.length : 0;
  const signalFactCount = (Array.isArray(facts) ? facts : []).filter((f) =>
    SIGNAL_CATEGORIES.has(f?.category)
  ).length;

  let dataQuality;
  if (articleCount === 0) dataQuality = 'none';
  else if (signalFactCount === 0) dataQuality = 'thin';
  else dataQuality = 'adequate';

  return { dataQuality, articleCount, signalFactCount };
}

const REGION_RANK = { Europe: 2, US: 1, Other: 0 };

// Discovery: one AI call turns pooled signal-search articles into a ranked list of
// candidate lead companies. The prompt is told to exclude blocklisted/Indian firms,
// but we enforce the blocklist again in code since a demo can't afford a leaked vendor.
export async function discoverLeads(articles) {
  if (articles.length === 0) {
    return [];
  }
  const prompt = buildDiscoveryPrompt(articles);
  const rawLeads = await generateJson(prompt);
  if (!Array.isArray(rawLeads)) {
    return [];
  }

  const seen = new Set();
  const leads = [];
  for (const { sourceIndex, ...lead } of rawLeads) {
    const name = (lead.company || '').trim();
    if (!name) continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue; // dedupe across signal overlap
    if (isBlocked(name)) continue; // hard blocklist guard
    if (lead.region === 'India') continue; // ICP excludes Indian companies

    seen.add(key);
    const article = articles[sourceIndex];
    leads.push({
      ...lead,
      company: name,
      sourceLink: article?.link || null,
      sourceName: article?.source || null,
    });
  }

  // Rank strongest-fit first. fitScore already bakes in segment (A > B), geography, and
  // signal strength per the prompt rubric; region is only a tiebreaker for equal scores.
  return leads.sort((a, b) => {
    const byFit = (b.fitScore ?? 0) - (a.fitScore ?? 0);
    if (byFit !== 0) return byFit;
    return (REGION_RANK[b.region] ?? 0) - (REGION_RANK[a.region] ?? 0);
  });
}
