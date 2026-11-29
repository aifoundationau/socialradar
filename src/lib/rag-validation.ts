/**
 * Validation rules ensuring RAG corpus entries and user translations contain only
 * real sentences found in normal human writing — never code, programming syntax,
 * single-word test noise, or automated security test probes.
 */

export interface NaturalSentenceValidationOptions {
  minWords?: number;
  minLength?: number;
}

export interface NaturalSentenceValidationResult {
  valid: boolean;
  reason?: string;
}

const COMPACT_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;

const SECURITY_PROBE_RE =
  /\b(?:SEC_PROBE|XSS_PROBE|SQLI_PROBE|CSRF_PROBE|RCE_PROBE|LFI_PROBE|PENTEST|TEST_PAYLOAD|FUZZ_TEST|DUMMY_TEST|PROBE_(?:Q|T|ORIG|TRANS)[A-Za-z0-9_]*)\b/i;

const UNDERSCORE_IDENTIFIER_RE = /\b[A-Za-z0-9]+_[A-Za-z0-9_]+\b/;

const CODE_SYNTAX_PATTERNS: RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|svg|img|object|embed|style|link|meta|form|input|button|div|span|code|pre|body|html)\b[^>]*>/i,
  /\bon(?:load|error|click|mouseover|focus|submit|change)\s*=/i,
  /\b(?:javascript|vbscript)\s*:/i,
  /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=/,
  /\bfunction\s+[A-Za-z_$][\w$]*\s*\(/,
  /\b(?:import\s+[\w*{}\s,]+\s+from\s+|export\s+(?:default|const|let|var|function|class|async|interface|type)\b)/,
  /\b(?:SELECT\s+\*\s+FROM|SELECT\s+[A-Za-z_][A-Za-z0-9_.]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_.]*)+\s+FROM\s+[A-Za-z_]|SELECT\s+.+\s+FROM\s+[A-Za-z_][A-Za-z0-9_.]*\s+(?:WHERE|JOIN|INNER\s+JOIN|LEFT\s+JOIN|ORDER\s+BY|GROUP\s+BY|LIMIT)\b|INSERT\s+INTO\s+[A-Za-z_]|UPDATE\s+[A-Za-z_][A-Za-z0-9_]*\s+SET\s+[A-Za-z_]|DELETE\s+FROM\s+[A-Za-z_]|DROP\s+(?:TABLE|DATABASE)\s+[A-Za-z_]|UNION\s+(?:ALL\s+)?SELECT\b|WAITFOR\s+DELAY\b)/i,
  /\b(?:console\.(?:log|warn|error)|document\.(?:cookie|write|querySelector)|window\.(?:location|open)|process\.env|eval\s*\(|alert\s*\(|prompt\s*\(|confirm\s*\()\b/,
  /(?:=>|===|!==|&&|\|\||\$\{[^}]+\}|[)\]"']\s*;\s*$)/,
  new RegExp("/\\*|\\*/"),
  /[{}`]/,
];

/**
 * Validates that `text` reads as a real human sentence rather than code,
 * markup, programming syntax, a single test word, or an automated security probe.
 */
export function validateNaturalHumanSentence(
  text: string,
  fieldLabel = "Text",
  options?: NaturalSentenceValidationOptions,
): NaturalSentenceValidationResult {
  const normalized = text.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!normalized) {
    return { valid: false, reason: `${fieldLabel} cannot be empty.` };
  }

  if (SECURITY_PROBE_RE.test(normalized) || UNDERSCORE_IDENTIFIER_RE.test(normalized)) {
    return {
      valid: false,
      reason: `${fieldLabel} must be a real human sentence — security test probes and code identifiers are not allowed.`,
    };
  }

  for (const pattern of CODE_SYNTAX_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        valid: false,
        reason: `${fieldLabel} must be written in normal human prose — code, markup, or programming syntax is not allowed.`,
      };
    }
  }

  const nonWhitespaceChars = normalized.replace(/\s+/g, "");
  const letterOrMarkCount = (nonWhitespaceChars.match(/[\p{L}\p{M}]/gu) ?? []).length;
  const proseCharCount = (nonWhitespaceChars.match(/[\p{L}\p{M}\p{N}\p{P}$¥€£฿₫₭៛%+\-—–]/gu) ?? []).length;

  if (
    nonWhitespaceChars.length === 0 ||
    letterOrMarkCount / nonWhitespaceChars.length < 0.45 ||
    proseCharCount / nonWhitespaceChars.length < 0.75
  ) {
    return {
      valid: false,
      reason: `${fieldLabel} contains too many non-language symbols and does not read like normal human writing.`,
    };
  }

  const isCompactScript = COMPACT_SCRIPT_RE.test(normalized);
  const minLength = options?.minLength ?? (isCompactScript ? 6 : 12);
  const minWords = options?.minWords ?? 3;

  if (normalized.length < minLength || letterOrMarkCount < (isCompactScript ? 4 : 6)) {
    return {
      valid: false,
      reason: `${fieldLabel} must be a complete natural sentence (at least ${minWords} words and ${minLength} characters).`,
    };
  }

  if (!isCompactScript) {
    const wordTokens = normalized
      .split(/\s+/)
      .filter((token) => /\p{L}/u.test(token));
    if (wordTokens.length < minWords) {
      return {
        valid: false,
        reason: `${fieldLabel} must be a complete human sentence with at least ${minWords} words.`,
      };
    }
  }

  return { valid: true };
}

/** Boolean convenience guard for filtering stored or harvested RAG sentences. */
export function isNaturalHumanSentence(
  text: string | undefined | null,
  options?: NaturalSentenceValidationOptions,
): boolean {
  if (!text) return false;
  return validateNaturalHumanSentence(text, "Sentence", options).valid;
}
