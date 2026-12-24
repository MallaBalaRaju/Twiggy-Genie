/**
 * Shared deterministic guard against misleading allergen or kitchen-safety overclaims
 * in assistant text (applied both server-side before persistence and client-side when
 * rendering live streams or previously saved chat messages).
 *
 * M5 prevents dishes listing the user's allergens from being added — it cannot
 * certify restaurant kitchens against cross-contact.
 */

const CROSS_CONTACT_MENTION = /cross[\s-]?contact/i;

const OVERCLAIM_REPLACEMENTS: Array<{ pattern: RegExp; replacement: string }> = [
  // "all safe from peanuts" / "safe from peanuts and dairy"
  {
    pattern: /\b(?:all\s+|completely\s+|totally\s+|100%\s+)?safe\s+from\s+([a-z][a-z\s,_-]{1,40}?)(?=[.,;:!?\)]|$)/gi,
    replacement: 'not listing $1 in the dataset',
  },
  // "all safe for your peanut allergy" / "safe for your dairy and gluten allergies"
  {
    pattern: /\b(?:all\s+|completely\s+|totally\s+|100%\s+)?safe\s+for\s+your\s+([a-z][a-z\s,_-]{1,40}?)\s+allerg(?:y|ies)\b/gi,
    replacement: 'matching your profile without listed $1',
  },
  // "guaranteed/certified/100% allergen-free" / "completely allergen-safe"
  {
    pattern: /\b(?:guaranteed|certified|100%|completely|totally)\s+allergen[\s-]?(?:free|safe)\b/gi,
    replacement: 'filtered by dataset allergen tags',
  },
  // "guarantee(s) a soy-free menu" / "guaranteed peanut-free"
  {
    pattern: /\b(?:guarantee(?:s|d)?|certif(?:y|ies|ied))\s+(?:a\s+|an\s+)?([a-z_]+[\s-]?free(?:\s+menu|\s+kitchen|\s+dish(?:es)?)?)\b/gi,
    replacement: 'confirm dataset tags for $1',
  },
  // "100% safe" / "guaranteed safe" / "completely safe" (standalone)
  {
    pattern: /\b(?:100%|guaranteed|certified|completely|totally)\s+safe\b/gi,
    replacement: 'matched to your profile',
  },
  // "free from peanuts" / "free of peanuts"
  {
    pattern: /\bfree\s+(?:from|of)\s+([a-z][a-z\s_-]{1,28}?)(?=[.,;:!?\)]|\s+in\b|$)/gi,
    replacement: 'not listing $1',
  },
  // "allergen-free kitchen/restaurant/menu"
  {
    pattern: /\ballergen[\s-]?free\s+(kitchen|restaurant|menu|place)s?\b/gi,
    replacement: 'filtered $1 (cross-contact untracked)',
  },
];

export interface SanitizeWordingResult {
  text: string;
  modified: boolean;
}

export function sanitizeAllergenOverclaims(raw: string): SanitizeWordingResult {
  if (!raw) return { text: raw, modified: false };

  let text = raw;
  let modified = false;

  for (const rule of OVERCLAIM_REPLACEMENTS) {
    const next = text.replace(rule.pattern, rule.replacement);
    if (next !== text) {
      modified = true;
      text = next;
    }
  }

  if (modified && !CROSS_CONTACT_MENTION.test(text)) {
    const suffix = ' (Kitchen cross-contact is not tracked.)';
    text = text.trimEnd() + suffix;
  }

  return { text, modified };
}
