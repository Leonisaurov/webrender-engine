
function mark(id) document:getElementById(id).classList:add("ok") end
if document:getElementById("jsStart").classList:contains("ok") then mark("luaSawJS") end
if POLY_PRIVATE == nil then mark("luaIsolated") end
POLY_PRIVATE = "lua-only"
if io == nil and os == nil and window == nil and AuroraAndroid == nil and not pcall(function() require("/leak-module") end) then mark("luaBoundary") end
document:getElementById("trigger"):addEventListener("click", function(e)
 if e.type == "click" and POLY_PRIVATE == "lua-only" and document:getElementById("jsStart").classList:contains("ok") then mark("luaClick") end
 queueMicrotask(function() mark("luaMicro") end)
 setTimeout(function() mark("luaTimer") end,700)
end)
document:getElementById("arm"):addEventListener("click",function() setTimeout(function() mark("stale") end,2500) end)
