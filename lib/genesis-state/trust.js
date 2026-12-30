'use strict';

/** Obvious secret patterns; shared store must not contain these. */
const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bghp_[a-zA-Z0-9]{20,}\b/,
  /\bgho_[a-zA-Z0-9]{20,}\b/,
  /\bsk-[a-zA-Z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bapi[_-]?key\s*[:=]\s*['"]?[a-zA-Z0-9_\-]{16,}/i,
];

/**
 * @param {string} text
 */
function assertNoSecretsInText(text) {
  for (const re of SECRET_PATTERNS) {
    if (re.test(text)) {
      throw new Error('Committed state must not contain secret-like material');
    }
  }
}

/**
 * @param {unknown} record
 * @param {string} label
 */
function assertTrustedShape(record, label) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`${label} must be a plain object`);
  }
  const json = JSON.stringify(record);
  if (json.length > 512 * 1024) {
    throw new Error(`${label} exceeds maximum size`);
  }
  assertNoSecretsInText(json);
}

module.exports = {
  assertNoSecretsInText,
  assertTrustedShape,
  SECRET_PATTERNS,
};