/* Shared CPU budget layout and charging helper for Aurora's Lua 5.4 VM. */
#ifndef AURORA_LUA_BUDGET_H
#define AURORA_LUA_BUDGET_H

#include <stddef.h>

#include "lua.h"
#include "lauxlib.h"

typedef struct AuroraLuaBudget {
  size_t instructions_remaining;
  int instruction_limit_hit;
} AuroraLuaBudget;

static inline AuroraLuaBudget *aurora_lua_budget(lua_State *L) {
  return *(AuroraLuaBudget **)lua_getextraspace(L);
}

static inline void aurora_lua_budget_consume(lua_State *L, size_t amount) {
  AuroraLuaBudget *budget = aurora_lua_budget(L);
  if (budget == NULL || amount > budget->instructions_remaining) {
    if (budget != NULL) {
      budget->instruction_limit_hit = 1;
      budget->instructions_remaining = 0;
    }
    luaL_error(L, "Lua instruction budget exceeded");
    return;
  }
  budget->instructions_remaining -= amount;
}

#endif
