// Discovery seeds. Unlike the analysis collectors (which search news for a KNOWN
// company name), discovery searches news for the BUYING SIGNALS themselves — the
// resulting articles mention companies we've never heard of, which become leads.
//
// Each seed is a Google News search query. Keep them specific enough to be ICP-relevant
// but broad enough to surface unknown companies. `when:180d` lookback is added by the collector.

export const SEGMENT_A_SIGNALS = [
  // Large European corporates already engaging big outsourcers / building GCCs
  'company "opens" "capability center" India',
  '"global capability center" Europe expansion',
  'European company "partners with" Infosys OR TCS OR Wipro OR Cognizant OR Capgemini',
  '"IT outsourcing" contract Europe enterprise',
  '"digital transformation" partner European enterprise',
  'European company "offshore" IT operations',
];

export const SEGMENT_B_SIGNALS = [
  // Mid-market companies scaling engineering, candidates for a first offshore team
  '"Series A" OR "Series B" funding "software engineers" Europe',
  'startup "raises" million "engineering team" Europe',
  '"scaling engineering team" hiring Europe',
  'company "hiring software engineers" "remote" Europe startup',
  '"expanding engineering" funded startup Europe',
];

export const DISCOVERY_SIGNALS = [
  ...SEGMENT_A_SIGNALS.map((query) => ({ query, segment: 'A' })),
  ...SEGMENT_B_SIGNALS.map((query) => ({ query, segment: 'B' })),
];

// Per-query article cap so pooling many signal searches doesn't overflow the extraction prompt.
export const MAX_ARTICLES_PER_SIGNAL = 12;
// Total articles handed to the single discovery extraction call.
export const MAX_POOLED_ARTICLES = 45;
