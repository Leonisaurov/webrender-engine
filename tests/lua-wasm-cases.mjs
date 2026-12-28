// Supplementary cases for official Lua VM behavior that the Seis Tonos corpus
// does not exercise. Keep these focused on language semantics, not host APIs.
export const luaWasmCases = [
  {
    name: 'bytes Lua no UTF-8',
    source: `local value = string.char(0, 127, 128, 254, 255)
print(#value, string.byte(value, 1, #value))`,
  },
  {
    name: 'enteros exactos frente a flotantes sobre 2^53',
    source: `local exact = 9007199254740993
local rounded = 9007199254740993.0
print(math.type(exact), math.type(rounded), exact, rounded, exact == rounded, exact - 9007199254740992)`,
  },
  {
    name: 'closures hermanas comparten upvalue mutable',
    source: `local function make()
  local value = 41
  return function() return value end,
         function(delta) value = value + delta; return value end,
         function(nextValue) value = nextValue end
end
local read, add, replace = make()
print(read(), add(1), read())
replace(9007199254740993)
print(read(), add(-1))`,
  },
  {
    name: 'pairs respeta __pairs',
    source: `local proxy = setmetatable({}, {
  __pairs = function()
    local index = 0
    local values = { { 'a', 2 }, { 'b', 4 } }
    return function()
      index = index + 1
      local pair = values[index]
      if pair then return pair[1], pair[2] end
    end
  end
})
local result = {}
for key, value in pairs(proxy) do
  result[#result + 1] = key .. ':' .. value
end
print(table.concat(result, ','))`,
  },
];
