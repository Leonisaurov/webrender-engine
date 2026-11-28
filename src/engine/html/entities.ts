// Entidades HTML — decodificación de referencias de caracteres.
// Conjunto ampliado de entidades nombradas + numéricas (dec/hex).

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0',
  copy: '\u00A9', reg: '\u00AE', trade: '\u2122', hellip: '\u2026',
  mdash: '\u2014', ndash: '\u2013', lsquo: '\u2018', rsquo: '\u2019',
  ldquo: '\u201C', rdquo: '\u201D', bull: '\u2022', middot: '\u00B7',
  dagger: '\u2020', sect: '\u00A7', para: '\u00B6', times: '\u00D7',
  divide: '\u00F7', plusmn: '\u00B1', deg: '\u00B0', micro: '\u00B5',
  larr: '\u2190', rarr: '\u2192', uarr: '\u2191', darr: '\u2193',
  harr: '\u2194', ne: '\u2260', le: '\u2264', ge: '\u2265',
  infin: '\u221E', sum: '\u2211', prod: '\u220F', radic: '\u221A',
  asymp: '\u2248', equiv: '\u2261', alpha: '\u03B1', beta: '\u03B2',
  gamma: '\u03B3', pi: '\u03C0', omega: '\u03C9', euro: '\u20AC',
  pound: '\u00A3', yen: '\u00A5', cent: '\u00A2', curren: '\u00A4',
  shy: '\u00AD', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  zwnj: '\u200C', zwj: '\u200D', lrm: '\u200E', rlm: '\u200F',
  sbquo: '\u201A', bdquo: '\u201E', oline: '\u203E', frasl: '\u2044',
  iexcl: '\u00A1', iquest: '\u00BF', laquo: '\u00AB', raquo: '\u00BB',
  agrave: '\u00E0', eacute: '\u00E9', ecirc: '\u00EA', egrave: '\u00E8',
  ccedil: '\u00E7', uuml: '\u00FC', ouml: '\u00F6', auml: '\u00E4',
  ntilde: '\u00F1', uacute: '\u00FA', iacute: '\u00ED', oacute: '\u00F3',
  aacute: '\u00E1', nbsp2: '\u00A0',
};

/** Decodifica entidades en texto HTML. */
export function decodeEntities(input: string): string {
  if (!input.includes('&')) return input;
  let out = '';
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    if (ch !== '&') { out += ch; i++; continue; }
    let j = i + 1;
    if (j < n && input[j] === '#') {
      // Referencia numérica
      j++;
      let hex = false;
      if (j < n && (input[j] === 'x' || input[j] === 'X')) { hex = true; j++; }
      let digits = '';
      while (j < n && (hex ? /[0-9a-fA-F]/.test(input[j]) : /[0-9]/.test(input[j]))) {
        digits += input[j]; j++;
      }
      if (digits.length > 0 && j < n && input[j] === ';') {
        const code = parseInt(digits, hex ? 16 : 10);
        if (code > 0 && code <= 0x10FFFF) {
          out += String.fromCodePoint(code);
          i = j + 1;
          continue;
        }
      }
      out += '&'; i++; continue;
    }
    // Nombrada
    let name = '';
    let k = j;
    while (k < n && /[a-zA-Z0-9]/.test(input[k]) && k - j < 12) { name += input[k]; k++; }
    if (name && NAMED[name] !== undefined) {
      out += NAMED[name];
      if (k < n && input[k] === ';') i = k + 1;
      else i = k;
      continue;
    }
    out += '&'; i++;
  }
  return out;
}

/** Escapa texto para serialización HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
