export const SECTORS = [
  'Fintech',
  'eCommerce',
  'Logistics',
  'Mobility',
  'Edtech',
  'Healthtech',
  'Foodtech',
  'Agritech',
  'SaaS',
  'Media',
  'Internet search',
  'Online classifieds',
  'Food Delivery',
  'Travel',
  'Proptech',
  'Other',
];

export const CITIES = ['Dhaka', 'Chattogram', 'Sylhet', 'Khulna', 'Rajshahi', 'Other'];

export const FAILURE_CATEGORIES = [
  'No product-market fit',
  'Ran out of funding',
  'Unit economics / cash burn',
  'Regulatory / licensing',
  'Competition',
  'Team / co-founder conflict',
  'Governance / compliance issues',
  'Operations / logistics',
  'Market timing',
  'Macroeconomic (FX, inflation)',
  'Legal',
  'No business model',
  'Funding dependency',
  'Distribution and marketing',
  'Product quality and momentum',
  'Ownership and team continuity',
  'Customer trust',
  'Cash flow / funding model',
  'Other',
];

export const OUTCOMES = ['Shut down', 'Acquired', 'Dormant', 'Pivoted', 'Defunct'];

export const STATUSES = ['draft', 'published'];

export const SECTION_KEYS = [
  'executiveSummary',
  'companyBackground',
  'marketContext',
  'whatWentWrong',
  'whatCouldHaveBeenDone',
  'conclusion',
  'researchNotes',
];

// Bangla companions of SECTION_KEYS: executiveSummary -> executiveSummary_bn, and so on.
export const SECTION_KEYS_BN = SECTION_KEYS.map((k) => `${k}_bn`);

// "machine-draft" means unreviewed machine output; "reviewed" means a person approved it.
export const TRANSLATION_STATUSES = ['none', 'machine-draft', 'reviewed'];
// Statuses whose Bangla text the public API returns on request (?lang=bn). The public site must label
// "machine-draft" as unreviewed wherever it shows it.
export const PUBLIC_TRANSLATION_STATUSES = ['machine-draft', 'reviewed'];

export const CORRECTION_STATUSES = ['new', 'resolved'];

export const MESSAGE_KINDS = ['contact', 'suggestion'];
export const MESSAGE_STATUSES = ['new', 'read'];
