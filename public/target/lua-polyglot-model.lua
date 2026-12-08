-- Datos y componentes de la demo. Este módulo se precarga desde HTML y se
-- evalúa una vez cuando la aplicación llama require().

local steps = {
  { id = "intention", storageKey = "aurora-focus:intention" },
  { id = "focus", storageKey = "aurora-focus:focus" },
  { id = "distractions", storageKey = "aurora-focus:distractions" },
}

local Planner = {}
Planner.__index = Planner

function Planner.new(storage)
  local planner = setmetatable({ storage = storage, completed = {} }, Planner)
  for _, step in ipairs(steps) do
    local ok, saved = pcall(function()
      return storage:getItem(step.storageKey)
    end)
    planner.completed[step.id] = ok and saved == "done" or false
  end
  return planner
end

function Planner:isComplete(id)
  return self.completed[id] == true
end

function Planner:toggle(id)
  local stepToToggle
  for _, step in ipairs(steps) do
    if step.id == id then
      stepToToggle = step
      break
    end
  end
  if not stepToToggle then return false end

  local completed = not self.completed[id]
  self.completed[id] = completed
  pcall(function()
    if completed then
      self.storage:setItem(stepToToggle.storageKey, "done")
    else
      self.storage:removeItem(stepToToggle.storageKey)
    end
  end)
  return completed
end

-- Lua devuelve los tres valores por separado; la vista los consume con una
-- asignación múltiple, sin empaquetarlos en una tabla JavaScript-like.
function Planner:progress()
  local completed = 0
  for _, step in ipairs(steps) do
    if self.completed[step.id] then completed = completed + 1 end
  end
  local total = #steps
  local percent = total == 0 and 0 or math.floor(completed * 100 / total + 0.5)
  return completed, total, percent
end

-- Componente de presentación basado en metatable. Conserva referencias a los
-- nodos Aurora y solo cambia el DOM compartido mediante bindings Lua.
local ProgressMeter = {}
ProgressMeter.__index = ProgressMeter

function ProgressMeter.new(root, fill, countLabel, percentLabel)
  return setmetatable({
    root = root,
    fill = fill,
    countLabel = countLabel,
    percentLabel = percentLabel,
  }, ProgressMeter)
end

function ProgressMeter:render(completed, total, percent)
  self.fill.style:setProperty("width", tostring(percent) .. "%")
  self.root:setAttribute("aria-valuenow", tostring(percent))
  self.countLabel.textContent = tostring(completed) .. " de " .. tostring(total) .. " pasos"
  self.percentLabel.textContent = tostring(percent) .. "%"
end

local function coachingText(completed, total)
  if completed == total then return "Todo listo. Empieza con calma y protege ese primer paso." end
  if completed == 0 then return "Elige el primer paso cuando estés listo." end
  return "Buen comienzo. Cierra un paso más para preparar tu bloque."
end

return {
  steps = steps,
  Planner = Planner,
  ProgressMeter = ProgressMeter,
  coachingText = coachingText,
}
