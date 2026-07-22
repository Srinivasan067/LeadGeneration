import mongoose from 'mongoose';

const { Schema } = mongoose;

const SIGNAL_TYPES = [
  'hiring', 'funding', 'mna', 'leadership', 'india_gcc', 'outsourcing', 'transformation', 'other',
];

const timelineEventSchema = new Schema(
  {
    date: { type: String, required: true }, // e.g. "2026-01" or "2026-01-15"
    event: { type: String, required: true },
    source: { type: String },
    signalType: { type: String, enum: SIGNAL_TYPES, default: 'other' },
  },
  { _id: false }
);

const longOpenRoleSchema = new Schema(
  {
    title: { type: String },
    location: { type: String },
    firstSeenAt: { type: Date },
    lastSeenAt: { type: Date },
    ageDays: { type: Number },
    url: { type: String },
  },
  { _id: false }
);

const rawArticleSchema = new Schema(
  {
    title: { type: String, required: true },
    link: { type: String },
    source: { type: String },
    publishedAt: { type: Date },
    contentSnippet: { type: String },
    collector: { type: String, enum: ['googleNewsRss', 'newsApi'], required: true },
  },
  { _id: false }
);

const companySchema = new Schema(
  {
    name: { type: String, required: true, index: true },
    companyDisplayName: { type: String }, // e.g. "Appian Corporation" vs. the short `name`
    website: { type: String },
    normalizedName: { type: String, required: true, index: true },
    blocked: { type: Boolean, default: false },
    blockReason: { type: String },

    // Lifecycle: a lead is first "discovered" (found by /discover from a signal),
    // then "analyzed" once the full pipeline has run via /analyze.
    stage: { type: String, enum: ['discovered', 'analyzed'], default: 'analyzed' },

    // Discovery metadata — why this company surfaced as a lead before deep analysis.
    discoverySignal: { type: String },
    whyMatched: { type: String },
    region: { type: String },
    domain: { type: String }, // industry/sector, e.g. Banking, Energy, Fintech
    fitScore: { type: Number, min: 0, max: 100 }, // discovery-time strength estimate (pre deep analysis)
    fitReason: { type: String },
    sourceLink: { type: String },
    discoveredAt: { type: Date },

    segment: { type: String, enum: ['A', 'B', null], default: null },
    score: { type: Number, min: 0, max: 100 },

    // How much the score can be trusted: 'adequate' = real public signal;
    // 'thin'/'none' = insufficient public data (score is nulled, see dataNote).
    dataQuality: { type: String, enum: ['none', 'thin', 'adequate', null], default: null },
    dataNote: { type: String },

    // ICP enforcement result — computed by src/config/icp.js, never silently skipped.
    icpFit: {
      geography: { type: String },
      geographyInIcp: { type: Boolean },
      employeeEstimate: { type: Number },
      employeeSource: { type: String },
      employeeInIcp: { type: Boolean, default: null },
      vertical: { type: String },
      verdict: { type: String, enum: ['in-ICP', 'borderline', 'out-of-ICP', null], default: null },
      verdictReason: { type: String },
      recommendedPersonas: [{ type: String }],
    },

    // Offshore-buying-signal categories, summarized from the extracted facts/timeline.
    offshoreSignals: {
      existingOffshorePartners: [{ type: String }],
      indiaOrGccActivity: { type: String, default: null },
      hiringPressure: { type: String, default: null },
      mnaOrRestructuring: { type: String, default: null },
      leadershipChanges: { type: String, default: null },
    },

    // Jobs collector output (Phase 3 — populated once the ATS/job-board collector is wired).
    jobs: {
      source: {
        type: String,
        enum: ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'personio', 'adzuna', 'careers-jsonld', 'none'],
        default: 'none',
      },
      totalOpenEngineeringRoles: { type: Number, default: 0 },
      longOpenRoles: [longOpenRoleSchema],
      techStack: [{ type: String }],
      note: { type: String, default: null },
    },

    timeline: [timelineEventSchema],
    whyOffshore: { type: String },
    talkingPoints: [{ type: String }],

    // Web-research enrichment (only present when the web-search key is set). Mirrors the
    // extra sections a human/Claude adds by hand: tech research, decision-makers, sources.
    // keyPeople/sources follow the output-contract shape; additionalResearch/fitNarrative are
    // an additive superset used by the richer report view.
    enrichment: {
      additionalResearch: { type: String },
      keyPeople: [{ name: String, role: String, whyRelevant: String, source: String }],
      fitNarrative: { type: String },
      sources: [{ title: String, url: String }],
    },

    rawArticles: [rawArticleSchema],
    extractedFacts: [{ type: Schema.Types.Mixed }],

    analyzedAt: { type: Date },
  },
  { timestamps: true }
);

export default mongoose.model('Company', companySchema);
