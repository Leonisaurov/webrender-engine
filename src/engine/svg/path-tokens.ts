/** SVG path numbers are not generic whitespace-separated tokens. A decimal
 * point or sign may begin the next number without a separator, and arc flags
 * consume exactly one binary digit each. Preserve the valid complete prefix
 * on malformed input so incomplete groups cannot steal the next command. */
export function tokenizeSvgPathData(data: string): string[] {
  const tokens: string[] = [];
  const number = /[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/y;
  const commandPattern = /^[MmZzLlHhVvCcSsQqTtAa]$/;
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
  let offset = 0, command = '';
  const skip = () => { while (offset < data.length && /[\t\n\r\f ,]/.test(data[offset])) offset++; };
  while (offset < data.length) {
    skip();
    if (offset >= data.length) break;
    let explicit = '';
    const ch = data[offset];
    if (commandPattern.test(ch)) {
      command = explicit = ch; offset++;
      if (ch === 'Z' || ch === 'z') { tokens.push(ch); command = ''; continue; }
    } else if (!command) break;
    const upper = command.toUpperCase(), count = arity[upper];
    if (!count) break;
    const group: string[] = [];
    for (let index = 0; index < count; index++) {
      skip();
      if (upper === 'A' && (index === 3 || index === 4)) {
        const flag = data[offset];
        if (flag !== '0' && flag !== '1') break;
        group.push(flag); offset++; continue;
      }
      number.lastIndex = offset;
      const match = number.exec(data);
      if (!match || !Number.isFinite(Number(match[0]))) break;
      group.push(match[0]); offset = number.lastIndex;
    }
    if (group.length !== count) break;
    if (explicit) tokens.push(explicit);
    tokens.push(...group);
  }
  return tokens;
}

