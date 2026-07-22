// ICP enforcement — never silently score an out-of-ICP company; return the verdict + reason
// instead. Geography and employee-count checks feed icpFit on every /analyze response.

export const ICP = {
  employeeMin: 1000,
  fintechFlex: true, // fintech/financial-services companies may go below employeeMin
  geographies: ['UK', 'IE', 'Western Europe', 'Northern Europe', 'US'],
  personasByTier: {
    economicBuyer: ['CEO', 'CFO', 'COO', 'CTO'],
    technicalBuyer: ['VP Engineering', 'Head of Engineering', 'Director of Engineering'],
    champion: ['HR', 'People & Culture', 'Procurement'],
  },
};

// Countries treated as within the ICP's Europe/UK/Ireland/US footprint. Loose matching on
// whatever HQ/geography string the pipeline could establish (website TLD, news, enrichment).
const IN_ICP_COUNTRIES = new Set([
  'uk', 'united kingdom', 'gb', 'britain', 'england', 'scotland', 'wales', 'northern ireland',
  'ie', 'ireland',
  'us', 'usa', 'united states', 'united states of america',
  // Western Europe
  'germany', 'france', 'netherlands', 'belgium', 'austria', 'switzerland', 'luxembourg',
  // Northern Europe
  'denmark', 'sweden', 'norway', 'finland', 'iceland',
]);

const FINTECH_KEYWORDS = [
  'fintech', 'bank', 'banking', 'payments', 'payment', 'wealth', 'invest', 'insurance',
  'lending', 'finance', 'financial',
];

function isFintechVertical(vertical) {
  const v = (vertical || '').toLowerCase();
  return FINTECH_KEYWORDS.some((k) => v.includes(k));
}

// Normalizes a free-text geography guess (from website TLD / news / enrichment) to whether
// it falls inside the ICP's target geographies, plus a clean display label for the report.
export function resolveGeography(rawGeography) {
  const g = (rawGeography || '').trim();
  if (!g) {
    // Genuinely unknown (e.g. only a .com website, no HQ data yet) is NOT the same as
    // "known and outside the ICP" — conflating the two would wrongly reject good-fit
    // companies whenever the cheap TLD guess comes back empty (the common case).
    return { geography: 'Unknown', geographyInIcp: null };
  }
  const key = g.toLowerCase();
  const inIcp = IN_ICP_COUNTRIES.has(key);
  return { geography: g, geographyInIcp: inIcp };
}

// Computes the icpFit block. All inputs are best-effort strings/numbers the pipeline has
// already established — this function only applies the ICP rules, it does not invent data.
export function computeIcpFit({ geography, employeeEstimate, employeeSource, vertical, segment }) {
  const { geography: resolvedGeo, geographyInIcp } = resolveGeography(geography);

  const hasEmployeeCount = typeof employeeEstimate === 'number' && employeeEstimate > 0;
  const meetsThreshold = hasEmployeeCount && employeeEstimate >= ICP.employeeMin;
  const fintech = ICP.fintechFlex && isFintechVertical(vertical);
  const employeeInIcp = hasEmployeeCount ? meetsThreshold || fintech : null; // null = unknown

  let verdict = 'out-of-ICP';
  let verdictReason;

  if (geographyInIcp === null) {
    verdict = 'borderline';
    verdictReason = `Geography could not be established from available data (website TLD, news, enrichment) — verify HQ country manually before treating this as in- or out-of-ICP.`;
  } else if (!geographyInIcp) {
    verdict = 'out-of-ICP';
    verdictReason = `Geography "${resolvedGeo}" is outside the target ICP geographies (${ICP.geographies.join(', ')}).`;
  } else if (employeeInIcp === null) {
    verdict = 'borderline';
    verdictReason = 'Employee count could not be established from available data — geography fits, size is unverified.';
  } else if (employeeInIcp) {
    verdict = 'in-ICP';
    verdictReason = meetsThreshold
      ? `${resolvedGeo} HQ, ~${employeeEstimate} employees, meets the ${ICP.employeeMin}+ threshold.`
      : `${resolvedGeo} HQ, ~${employeeEstimate} employees — below ${ICP.employeeMin} but admitted under the fintech-flex rule for "${vertical}".`;
  } else {
    verdict = 'borderline';
    verdictReason = `${resolvedGeo} HQ, ~${employeeEstimate} employees — below the ${ICP.employeeMin} threshold and not eligible for fintech-flex.`;
  }

  return {
    geography: resolvedGeo,
    geographyInIcp,
    employeeEstimate: hasEmployeeCount ? employeeEstimate : null,
    employeeSource: employeeSource || null,
    employeeInIcp,
    vertical: vertical || null,
    verdict,
    verdictReason,
    recommendedPersonas: recommendPersonas(segment),
  };
}

// "Who to speak to" by role tier, not a named-contact lookup (that's a separate concern —
// keyPeople in enrichment, sourced from actual web results, never invented here).
export function recommendPersonas(segment) {
  const { economicBuyer, technicalBuyer, champion } = ICP.personasByTier;
  if (segment === 'A') return [economicBuyer[3], economicBuyer[2], technicalBuyer[0]]; // CTO, COO, VP Eng
  if (segment === 'B') return [technicalBuyer[0], technicalBuyer[1], champion[0]]; // VP Eng, Head of Eng, HR
  return [technicalBuyer[0], economicBuyer[3]]; // VP Eng, CTO — reasonable default
}
