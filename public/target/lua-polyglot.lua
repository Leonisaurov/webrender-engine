local status = document:getElementById("status")
local button = document:getElementById("action")
local clicks = 0

status.textContent = "Script Lua externo ejecutado"

button:addEventListener("click", function(event)
  clicks = clicks + 1
  status.textContent = "Clicks Lua: " .. clicks
  status.classList:toggle("active")
  event:preventDefault()
end)

task.spawn(function()
  task.wait(200)
  status:setAttribute("data-task", "resumed")
end)
