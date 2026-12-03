/** Built-in CSS counter styles implemented by list markers and counter(). */
export const BUILTIN_COUNTER_STYLES = new Set([
  'none', 'disc', 'circle', 'square', 'decimal', 'decimal-leading-zero',
  'lower-roman', 'upper-roman', 'lower-alpha', 'upper-alpha',
  'lower-latin', 'upper-latin', 'lower-greek', 'disclosure-open', 'disclosure-closed',
  'arabic-indic', 'bengali', 'cambodian', 'devanagari', 'gujarati', 'gurmukhi',
  'kannada', 'khmer', 'lao', 'malayalam', 'mongolian', 'myanmar', 'oriya',
  'persian', 'telugu', 'thai', 'tibetan', 'cjk-decimal',
  'cjk-earthly-branch', 'cjk-heavenly-stem',
]);

const DECIMAL_ZERO: Record<string, number> = {
  'arabic-indic': 0x0660,
  bengali: 0x09e6,
  cambodian: 0x17e0,
  devanagari: 0x0966,
  gujarati: 0x0ae6,
  gurmukhi: 0x0a66,
  kannada: 0x0ce6,
  khmer: 0x17e0,
  lao: 0x0ed0,
  malayalam: 0x0d66,
  mongolian: 0x1810,
  myanmar: 0x1040,
  oriya: 0x0b66,
  persian: 0x06f0,
  telugu: 0x0c66,
  thai: 0x0e50,
  tibetan: 0x0f20,
};

const CJK_DIGITS = [...'〇一二三四五六七八九'];
const SYMBOLS: Record<string, string[]> = {
  'cjk-earthly-branch': [...'子丑寅卯辰巳午未申酉戌亥'],
  'cjk-heavenly-stem': [...'甲乙丙丁戊己庚辛壬癸'],
};

/** Formats a built-in positional or cyclic counter style, or returns null. */
export function formatExtendedCounterStyle(type: string, value: number): string | null {
  if (!Number.isSafeInteger(value)) return null;
  if (type === 'cjk-decimal') {
    const sign = value < 0 ? '-' : '';
    return sign + String(Math.abs(value)).split('').map(digit => CJK_DIGITS[Number(digit)]).join('');
  }
  const zero = DECIMAL_ZERO[type];
  if (zero !== undefined) {
    const sign = value < 0 ? '-' : '';
    const digits = String(Math.abs(value)).split('').map(digit =>
      String.fromCodePoint(zero + Number(digit))).join('');
    return sign + digits;
  }
  const symbols = SYMBOLS[type];
  if (symbols) {
    if (value < 1) return null;
    return symbols[(value - 1) % symbols.length];
  }
  return null;
}
