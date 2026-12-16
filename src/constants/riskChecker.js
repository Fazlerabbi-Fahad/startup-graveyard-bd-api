/** The six questions of the public /risk-checker. Fixed: the matching code knows them by key. */
export const RISK_INPUT_KEYS = ['industry', 'model', 'customer', 'revenue', 'acquisition', 'dependencies'];

/** Starts with a letter, so object key order on the public side is always insertion order. */
export const RISK_KEY_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

export const RISK_CONFIG_ID = 'default';
