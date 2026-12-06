export interface TextTransformDefinition {
  caseMode: 'capitalize' | 'uppercase' | 'lowercase' | null;
  fullWidth: boolean;
  fullSizeKana: boolean;
  mathAuto: boolean;
}

const kanaPairs = '3041:3042 3043:3044 3045:3046 3047:3048 3049:304A 3095:304B 3096:3051 1B132:3053 3063:3064 3083:3084 3085:3086 3087:3088 308E:308F 1B150:3090 1B151:3091 1B152:3092 30A1:30A2 30A3:30A4 30A5:30A6 30A7:30A8 30A9:30AA 30F5:30AB 31F0:30AF 30F6:30B1 1B155:30B3 31F1:30B7 31F2:30B9 30C3:30C4 31F3:30C8 31F4:30CC 31F5:30CF 31F6:30D2 31F7:30D5 31F8:30D8 31F9:30DB 31FA:30E0 30E3:30E4 30E5:30E6 30E7:30E8 31FB:30E9 31FC:30EA 31FD:30EB 31FE:30EC 31FF:30ED 30EE:30EF 1B164:30F0 1B165:30F1 1B166:30F2 1B167:30F3 FF67:FF71 FF68:FF72 FF69:FF73 FF6A:FF74 FF6B:FF75 FF6F:FF82 FF6C:FF94 FF6D:FF95 FF6E:FF96';
const fullSizeKana = new Map<number, number>(kanaPairs.split(' ').map(pair => {
  const [from, to] = pair.split(':');
  return [Number.parseInt(from, 16), Number.parseInt(to, 16)];
}));

const fullWidthExtras = new Map<number, number>([
  [0x00a2, 0xffe0], [0x00a3, 0xffe1], [0x00a5, 0xffe5], [0x00a6, 0xffe4],
  [0x00ac, 0xffe2], [0x00af, 0xffe3], [0x20a9, 0xffe6], [0x2985, 0xff5f],
  [0x2986, 0xff60], [0xffe8, 0x2502], [0xffe9, 0x2190], [0xffea, 0x2191],
  [0xffeb, 0x2192], [0xffec, 0x2193], [0xffed, 0x25a0], [0xffee, 0x25cb],
]);

function mathItalic(codePoint: number): number | null {
  if (codePoint >= 0x41 && codePoint <= 0x5a) return codePoint + 0x1d3f3;
  if (codePoint >= 0x61 && codePoint <= 0x67) return codePoint + 0x1d3ed;
  if (codePoint === 0x68) return 0x210e;
  if (codePoint >= 0x69 && codePoint <= 0x7a) return codePoint + 0x1d3ed;
  if (codePoint === 0x0131) return 0x1d6a4;
  if (codePoint === 0x0237) return 0x1d6a5;
  if (codePoint >= 0x0391 && codePoint <= 0x03a1) return 0x1d6e2 + codePoint - 0x0391;
  if (codePoint === 0x03f4) return 0x1d6f3;
  if (codePoint >= 0x03a3 && codePoint <= 0x03a9) return 0x1d6f4 + codePoint - 0x03a3;
  if (codePoint === 0x2207) return 0x1d6fb;
  if (codePoint >= 0x03b1 && codePoint <= 0x03c9) return 0x1d6fc + codePoint - 0x03b1;
  if (codePoint === 0x2202) return 0x1d715;
  const symbolMappings: Record<number, number> = {
    0x03f5: 0x1d716, 0x03d1: 0x1d717, 0x03f0: 0x1d718,
    0x03d5: 0x1d719, 0x03f1: 0x1d71a, 0x03d6: 0x1d71b,
  };
  return symbolMappings[codePoint] ?? null;
}

function fullWidthCharacter(character: string): string {
  const codePoint = character.codePointAt(0)!;
  if (codePoint === 0x20) return '\u3000';
  if (codePoint >= 0x21 && codePoint <= 0x7e) return String.fromCodePoint(codePoint + 0xfee0);
  const extra = fullWidthExtras.get(codePoint);
  if (extra !== undefined) return String.fromCodePoint(extra);
  // Unicode's <narrow> decompositions define the half-width kana and Hangul
  // forms; NFKC applies precisely those compatibility mappings for this range.
  if (codePoint >= 0xff61 && codePoint <= 0xffdc) return character.normalize('NFKC');
  return character;
}

export function parseTextTransform(value: string): TextTransformDefinition {
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return {
    caseMode: (tokens.find(token => token === 'capitalize' || token === 'uppercase' || token === 'lowercase') as TextTransformDefinition['caseMode']) ?? null,
    fullWidth: tokens.includes('full-width'),
    fullSizeKana: tokens.includes('full-size-kana'),
    mathAuto: tokens.includes('math-auto'),
  };
}

export function isTextTransformWordBoundary(character: string): boolean {
  return /[\s(\[{]/u.test(character);
}

export function transformTextCharacter(
  character: string,
  transform: TextTransformDefinition,
  capitalizeNext: boolean,
  mathAutoSingleCharacter: boolean,
): string {
  if (transform.mathAuto && mathAutoSingleCharacter) {
    const italic = mathItalic(character.codePointAt(0)!);
    if (italic !== null) return String.fromCodePoint(italic);
  }
  let result = character;
  if (transform.caseMode === 'uppercase') result = result.toUpperCase();
  else if (transform.caseMode === 'lowercase') result = result.toLowerCase();
  else if (transform.caseMode === 'capitalize' && capitalizeNext && /^\p{Ll}$/u.test(result)) result = result.toUpperCase();
  if (transform.fullWidth) result = Array.from(result, fullWidthCharacter).join('');
  if (transform.fullSizeKana) {
    result = Array.from(result, unit => {
      const fullSize = fullSizeKana.get(unit.codePointAt(0)!);
      return fullSize === undefined ? unit : String.fromCodePoint(fullSize);
    }).join('');
  }
  return result;
}

export function applyCssTextTransform(text: string, value: string): string {
  const transform = parseTextTransform(value);
  if (value === 'none' || !value.trim()) return text;
  const mathAutoSingleCharacter = Array.from(text).length === 1;
  let output = '';
  let capitalizeNext = true;
  for (const character of text) {
    output += transformTextCharacter(character, transform, capitalizeNext, mathAutoSingleCharacter);
    capitalizeNext = isTextTransformWordBoundary(character);
  }
  return output;
}
