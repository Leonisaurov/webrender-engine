import { readFileSync, writeFileSync } from 'node:fs';

const [sourcePath, outputPath] = process.argv.slice(2);
if (!sourcePath || !outputPath) {
  throw new Error('usage: node patch-lua-string-budget.mjs <lstrlib.c> <output.c>');
}

let source = readFileSync(sourcePath, 'utf8');
const replacements = [
  [
    '#include "lauxlib.h"\n#include "lualib.h"',
    '#include "lauxlib.h"\n#include "lualib.h"\n\n#include "aurora_lua_budget.h"',
  ],
  [
    "      do {  /* look for a ']' */\n        if (l_unlikely(p == ms->p_end))",
    "      do {  /* look for a ']' */\n        aurora_lua_budget_consume(ms->L, 1);\n        if (l_unlikely(p == ms->p_end))",
  ],
  [
    'static int matchbracketclass (int c, const char *p, const char *ec) {',
    'static int matchbracketclass (MatchState *ms, int c, const char *p, const char *ec) {',
  ],
  [
    '  while (++p < ec) {\n    if (*p == L_ESC) {',
    '  while (++p < ec) {\n    aurora_lua_budget_consume(ms->L, 1);\n    if (*p == L_ESC) {',
  ],
  [
    'case \'[\': return matchbracketclass(c, p, ep-1);',
    'case \'[\': return matchbracketclass(ms, c, p, ep-1);',
  ],
  [
    'matchbracketclass(uchar(previous), p, ep - 1)',
    'matchbracketclass(ms, uchar(previous), p, ep - 1)',
  ],
  [
    'matchbracketclass(uchar(*s), p, ep - 1)',
    'matchbracketclass(ms, uchar(*s), p, ep - 1)',
  ],
  [
    '  while (++s < ms->src_end) {\n      if (*s == e) {',
    '  while (++s < ms->src_end) {\n      aurora_lua_budget_consume(ms->L, 1);\n      if (*s == e) {',
  ],
  [
    '  while (singlematch(ms, s + i, p, ep))\n    i++;',
    '  while (singlematch(ms, s + i, p, ep)) {\n    aurora_lua_budget_consume(ms->L, 1);\n    i++;\n  }',
  ],
  [
    "    else if (singlematch(ms, s, p, ep))\n      s++;  /* try with one more repetition */\n    else return NULL;",
    "    else {\n      aurora_lua_budget_consume(ms->L, 1);\n      if (singlematch(ms, s, p, ep))\n        s++;  /* try with one more repetition */\n      else return NULL;\n    }",
  ],
  [
    '  init: /* using goto to optimize tail recursion */\n  if (p != ms->p_end)',
    '  init: /* using goto to optimize tail recursion */\n  aurora_lua_budget_consume(ms->L, 1);\n  if (p != ms->p_end)',
  ],
  [
    'static const char *lmemfind (const char *s1, size_t l1,\n                               const char *s2, size_t l2) {\n  if (l2 == 0) return s1;  /* empty strings are everywhere */\n  else if (l2 > l1) return NULL;  /* avoids a negative \'l1\' */\n  else {\n    const char *init;  /* to search for a \'*s2\' inside \'s1\' */\n    l2--;  /* 1st char will be checked by \'memchr\' */\n    l1 = l1-l2;  /* \'s2\' cannot be found after that */\n    while (l1 > 0 && (init = (const char *)memchr(s1, *s2, l1)) != NULL) {\n      init++;   /* 1st char is already checked */\n      if (memcmp(init, s2+1, l2) == 0)\n        return init-1;\n      else {  /* correct \'l1\' and \'s1\' to try again */\n        l1 -= init-s1;\n        s1 = init;\n      }\n    }\n    return NULL;  /* not found */\n  }\n}',
    'static const char *lmemfind (lua_State *L, const char *s1, size_t l1,\n                               const char *s2, size_t l2) {\n  if (l2 == 0) return s1;  /* empty strings are everywhere */\n  else if (l2 > l1) return NULL;  /* avoids a negative \'l1\' */\n  else {\n    size_t candidates = l1 - l2 + 1;\n    while (candidates-- > 0) {\n      aurora_lua_budget_consume(L, 1);  /* candidate byte */\n      if (*s1 == *s2) {\n        aurora_lua_budget_consume(L, l2 - 1);  /* worst-case tail comparison */\n        if (memcmp(s1 + 1, s2 + 1, l2 - 1) == 0)\n          return s1;\n      }\n      s1++;\n    }\n    return NULL;  /* not found */\n  }\n}',
  ],
  [
    'const char *s2 = lmemfind(s + init, ls - init, p, lp);',
    'const char *s2 = lmemfind(L, s + init, ls - init, p, lp);',
  ],
  [
    '  if (l != CAP_POSITION)\n    lua_pushlstring(ms->L, cap, l);',
    '  if (l != CAP_POSITION) {\n    aurora_lua_budget_consume(ms->L, (size_t)l);\n    lua_pushlstring(ms->L, cap, l);\n  }',
  ],
  [
    '  const char *p;\n  while ((p = (char *)memchr(news, L_ESC, l)) != NULL) {',
    '  const char *p;\n  aurora_lua_budget_consume(L, l);\n  while ((p = (char *)memchr(news, L_ESC, l)) != NULL) {',
  ],
  [
    "else if (*p == '0')  /* '%0' */\n        luaL_addlstring(b, s, e - s);",
    "else if (*p == '0') {  /* '%0' */\n        aurora_lua_budget_consume(L, (size_t)(e - s));\n        luaL_addlstring(b, s, e - s);\n    }",
  ],
  [
    '      else\n        luaL_addlstring(b, cap, resl);',
    '      else {\n        aurora_lua_budget_consume(L, (size_t)resl);\n        luaL_addlstring(b, cap, resl);\n      }',
  ],
  [
    '  else {  /* something changed */\n    luaL_addlstring(&b, src, ms.src_end-src);\n    luaL_pushresult(&b);  /* create and return new string */\n  }',
    '  else {  /* something changed */\n    aurora_lua_budget_consume(L, (size_t)(ms.src_end - src));\n    luaL_addlstring(&b, src, ms.src_end-src);\n    luaL_pushresult(&b);  /* create and return new string */\n  }',
  ],
  [
    '  else {\n    luaL_addvalue(b);  /* add result to accumulator */\n    return 1;  /* something changed */\n  }',
    '  else {\n    size_t result_length;\n    (void)lua_tolstring(L, -1, &result_length);\n    aurora_lua_budget_consume(L, result_length);\n    luaL_addvalue(b);  /* add result to accumulator */\n    return 1;  /* something changed */\n  }',
  ],
];

for (const [before, after] of replacements) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`expected exactly one Lua ${sourcePath} patch target:\n${before.slice(0, 120)}`);
  }
  source = source.slice(0, first) + after + source.slice(first + before.length);
}

writeFileSync(outputPath, source);
