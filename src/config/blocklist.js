// Companies/categories that must never be surfaced as leads.
// They may still appear inside a report as evidence (e.g. "uses TCS" is a buying signal).

export const BIG_OUTSOURCERS = [
  'wipro',
  'infosys',
  'tata consultancy services',
  'tcs',
  'tech mahindra',
  'cognizant',
  'capgemini',
  'hcl',
  'hcltech',
  'accenture',
  // European IT-services / outsourcing tier — sell offshore/digital-transformation services
  // themselves, so they are vendors, not prospects (found missing after Sopra Steria was
  // surfaced as a discovery "lead" — see project history).
  'sopra steria',
  'atos',
  'cgi',
  'cgi group',
  'tietoevry',
  't-systems',
  'reply',
  'devoteam',
  'nagarro',
];

export const INDIAN_IT_SERVICES = [
  'mindtree',
  'mphasis',
  'l&t infotech',
  'ltimindtree',
  'persistent systems',
  'birlasoft',
  'hexaware',
  'zensar',
  'happiest minds',
  'coforge',
  'sonata software',
];

export const STAFFING_AGENCIES = [
  'randstad',
  'adecco',
  'manpowergroup',
  'robert half',
  'hays',
  'kelly services',
  'toptal',
];

export const OFFSHORE_NEARSHORE_COMPETITORS = [
  'epam',
  'globant',
  'endava',
  'grid dynamics',
  'intetics',
  'iteo',
  'nearsure',
  'belatrix',
  // Talent-marketplace / EOR competitors — same "offshore team" value proposition
  // ('toptal' already covered under STAFFING_AGENCIES)
  'turing',
  'andela',
  'deel',
  'remote.com',
  'oyster hr',
  'x-team',
];

export const BLOCKLIST = [
  ...BIG_OUTSOURCERS,
  ...INDIAN_IT_SERVICES,
  ...STAFFING_AGENCIES,
  ...OFFSHORE_NEARSHORE_COMPETITORS,
];

function normalize(name) {
  return name.trim().toLowerCase();
}

export function isBlocked(companyName) {
  const normalized = normalize(companyName);
  return BLOCKLIST.some(
    (blocked) => normalized === blocked || normalized.includes(blocked)
  );
}

export function blockReason(companyName) {
  const normalized = normalize(companyName);
  if (BIG_OUTSOURCERS.some((b) => normalized.includes(b))) {
    return 'This is one of the large outsourcers itself, not a prospect.';
  }
  if (INDIAN_IT_SERVICES.some((b) => normalized.includes(b))) {
    return 'Indian IT services company — excluded per ICP geography rules.';
  }
  if (STAFFING_AGENCIES.some((b) => normalized.includes(b))) {
    return 'Staffing agency — not a target for offshore team advisory.';
  }
  if (OFFSHORE_NEARSHORE_COMPETITORS.some((b) => normalized.includes(b))) {
    return 'Offshore/nearshore competitor, not a prospect.';
  }
  return null;
}
