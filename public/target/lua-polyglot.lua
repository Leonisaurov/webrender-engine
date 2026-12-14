-- Aplicación de página Lua: el DOM y el scheduler pertenecen a Aurora.
local model = require("./lua-polyglot-model")
local planner = model.Planner.new(window.localStorage)

local app = document:getElementById("app")
local mode = document:getElementById("runtime-mode")
local progress = model.ProgressMeter.new(
  document:getElementById("progress"),
  document:getElementById("progress-fill"),
  document:getElementById("progress-count"),
  document:getElementById("progress-percent")
)
local coach = document:getElementById("coach")

local function renderProgress()
  -- Asignación múltiple recibe los retornos nativos de Planner:progress().
  local completed, total, percent = planner:progress()
  progress:render(completed, total, percent)
  coach.textContent = model.coachingText(completed, total)
  app:setAttribute("data-progress", completed .. "/" .. total .. "/" .. percent)
end

for _, step in ipairs(model.steps) do
  local id = step.id -- snapshot local para cada callback
  local button = document:getElementById("step-" .. id)
  local completed = planner:isComplete(id)
  button.classList:toggle("is-done", completed)
  button:setAttribute("aria-pressed", completed and "true" or "false")
  button:addEventListener("click", function()
    local isComplete = planner:toggle(id)
    button.classList:toggle("is-done", isComplete)
    button:setAttribute("aria-pressed", isComplete and "true" or "false")
    renderProgress()
  end)
end

renderProgress()
mode.textContent = "Solo Lua · JavaScript de página desactivado"
mode:setAttribute("data-runtime", "lua-only")
mode:setAttribute("data-dcl", mode:getAttribute("data-dcl") or "pending")
document:getElementById("module-note").textContent = " · El módulo del plan ya está en uso."
app:setAttribute("data-ready", "yes")

local timerState = document:getElementById("timer-state")
local startButton = document:getElementById("start-pause")
local resetButton = document:getElementById("reset-pause")
local pauseVersion = 0
local pauseRunning = false

local function resetPause()
  pauseVersion = pauseVersion + 1
  pauseRunning = false
  startButton.disabled = false
  timerState.textContent = "Lista cuando tú quieras."
  app:setAttribute("data-pause", "ready")
end

startButton:addEventListener("click", function()
  if pauseRunning then return end
  pauseRunning = true
  pauseVersion = pauseVersion + 1
  local thisRun = pauseVersion
  startButton.disabled = true
  app:setAttribute("data-pause", "running")

  task.spawn(function()
    local breaths = { "Inhala", "Sostén", "Exhala" }
    for index, breath in ipairs(breaths) do
      if thisRun ~= pauseVersion then return end
      timerState.textContent = breath .. " · respiración " .. index .. " de " .. #breaths
      task.wait(700)
    end
    if thisRun ~= pauseVersion then return end
    pauseRunning = false
    startButton.disabled = false
    timerState.textContent = "Pausa completa · vuelve a tu siguiente paso."
    app:setAttribute("data-pause", "complete")
  end)
end)

resetButton:addEventListener("click", resetPause)
