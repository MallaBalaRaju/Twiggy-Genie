import { MAX_BUDGET_INR, MIN_BUDGET_INR } from '../../shared/constants';

export function normalizeBudgetDraft(raw: string): string {
  const trimmed = raw.trim();
  if (/^0+\d+$/.test(trimmed)) {
    return trimmed.replace(/^0+(?=\d)/, '');
  }
  return raw;
}

export function validateBudgetDraft(raw: string): { value: number } | { error: string } {
  const trimmed = raw.trim();
  const maxLabel = MAX_BUDGET_INR.toLocaleString('en-IN');
  if (!trimmed) {
    return {
      error: `Please enter a whole-rupee budget between ₹${MIN_BUDGET_INR} and ₹${maxLabel}.`,
    };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      error: `Budget must be a whole number in rupees (between ₹${MIN_BUDGET_INR} and ₹${maxLabel}).`,
    };
  }
  const num = Number(trimmed.replace(/^0+(?=\d)/, ''));
  if (!Number.isSafeInteger(num) || num < MIN_BUDGET_INR || num > MAX_BUDGET_INR) {
    return {
      error: `Budget must be between ₹${MIN_BUDGET_INR} and ₹${maxLabel}.`,
    };
  }
  return { value: num };
}

export function validateOptionalMaxPriceDraft(
  raw: string,
): { value: number | undefined } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: undefined };
  const maxLabel = MAX_BUDGET_INR.toLocaleString('en-IN');
  if (!/^\d+$/.test(trimmed)) {
    return { error: `Max price must be a whole number in rupees (up to ₹${maxLabel}).` };
  }
  const num = Number(trimmed.replace(/^0+(?=\d)/, ''));
  if (!Number.isSafeInteger(num) || num <= 0 || num > MAX_BUDGET_INR) {
    return { error: `Max price must be between ₹1 and ₹${maxLabel}.` };
  }
  return { value: num };
}
