-- Deterministic, host-independent corpus shared by the native Lua CLI,
-- Aurora's Lua 5.4.9 Wasm runtime and the Seis Tonos Lua-to-JS translator.
local checksum = 0
local digits = {}
for i = 1, 12000 do
  local value = (i * 37 + (i % 11) * 23) % 10007
  checksum = checksum + value
  if i <= 512 then digits[i] = string.char(48 + value % 10) end
end
local sample = table.concat(digits)
local count = 0
for _ in string.gmatch(sample, "%d") do count = count + 1 end
print(checksum, #sample, count, string.sub(sample, 17, 32))
