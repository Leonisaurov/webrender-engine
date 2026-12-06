-- Primera adaptación de la partitura de Seis Tonos a la VM oficial de Aurora.
-- La estructura de las tres melodías proviene de seis-tonos/lua/partitura.lua
-- (MIT); el documento usa solo bindings DOM que Aurora ya ofrece.

local strings = {
  { name = "sol₂", hanzi = "一弦" },
  { name = "la₂", hanzi = "二弦" },
  { name = "do₃", hanzi = "三弦" },
  { name = "re₃", hanzi = "四弦" },
  { name = "mi₃", hanzi = "五弦" },
  { name = "sol₃", hanzi = "六弦" },
  { name = "la₃", hanzi = "七弦" },
}

-- Cuerdas de las notas, adaptadas de lua/partitura.lua del proyecto fuente.
local pieces = {
  {
    id = "escalera",
    name = "La escalera",
    description = "Nueve notas de ida y vuelta por la pentatónica.",
    notes = { 2, 3, 5, 6, 7, 6, 5, 3, 2 },
  },
  {
    id = "niebla",
    name = "Niebla en el río",
    description = "Una frase que desciende hasta la cuerda más grave.",
    notes = { 2, 3, 5, 6, 5, 3, 2, 1 },
  },
  {
    id = "ronda",
    name = "Ronda del grillo",
    description = "Saltos entre notas graves y agudas.",
    notes = { 7, 6, 5, 6, 7, 7, 6, 5, 3, 5, 6, 7, 6, 5, 3, 2 },
  },
}

local status = document:getElementById("status")
local description = document:getElementById("piece-description")
local score = document:getElementById("score")
local playButton = document:getElementById("play")
local storage = window.localStorage
local stringButtons = {}
local stepButtons = {}
local selected = 1
local selectedString = 1
local playing = false

local function restorePreferences()
  local pieceOk, savedPiece = pcall(function()
    return storage:getItem("seis-tonos:selected-piece")
  end)
  if pieceOk and savedPiece ~= nil then
    for index, piece in ipairs(pieces) do
      if piece.id == savedPiece then selected = index end
    end
  end

  local stringOk, savedString = pcall(function()
    return storage:getItem("seis-tonos:selected-string")
  end)
  local stringIndex = stringOk and tonumber(savedString) or nil
  if stringIndex and stringIndex >= 1 and stringIndex <= #strings and stringIndex == math.floor(stringIndex) then
    selectedString = stringIndex
  end
end

local function savePreferences()
  pcall(function()
    storage:setItem("seis-tonos:selected-piece", pieces[selected].id)
    storage:setItem("seis-tonos:selected-string", tostring(selectedString))
  end)
end

restorePreferences()

for stringIndex = 1, #strings do
  local index = stringIndex
  stringButtons[index] = document:getElementById("string-" .. index)
  stringButtons[index]:addEventListener("click", function()
    if playing then return end
    selectedString = index
    for buttonIndex = 1, #strings do
      stringButtons[buttonIndex].classList:toggle("selected", buttonIndex == index)
    end
    savePreferences()
    status.textContent = strings[index].hanzi .. " · cuerda " .. index .. " · " .. strings[index].name
  end)
end

local function renderPiece()
  local piece = pieces[selected]
  for i = 1, #strings do
    stringButtons[i].classList:toggle("selected", i == selectedString)
  end
  for i = 1, #pieces do
    document:getElementById("piece-" .. pieces[i].id).classList:toggle("selected", i == selected)
  end
  description.textContent = piece.description
  score.textContent = ""
  stepButtons = {}
  for stepIndex, stringIndex in ipairs(piece.notes) do
    local note = document:createElement("button")
    note.id = "lua-note-" .. stepIndex
    note.textContent = stepIndex .. " · " .. strings[stringIndex].name
    note.classList:add("score-note")
    note:setAttribute("type", "button")
    note:setAttribute("aria-label", "Nota " .. stepIndex .. ", cuerda " .. stringIndex)
    score:appendChild(note)
    stepButtons[stepIndex] = note
  end
end

for pieceIndex = 1, #pieces do
  local index = pieceIndex
  document:getElementById("piece-" .. pieces[index].id):addEventListener("click", function()
    if playing then return end
    selected = index
    renderPiece()
    savePreferences()
    status.textContent = "Pieza seleccionada: " .. pieces[index].name
  end)
end

local function playScore()
  if playing then return end
  playing = true
  playButton.disabled = true
  local piece = pieces[selected]
  task.spawn(function()
    for stepIndex, stringIndex in ipairs(piece.notes) do
      for i = 1, #stepButtons do
        stepButtons[i].classList:toggle("current", i == stepIndex)
      end
      for i = 1, #stringButtons do
        stringButtons[i].classList:toggle("selected", i == stringIndex)
      end
      status.textContent = piece.name .. " · nota " .. stepIndex .. "/" .. #piece.notes
      task.wait(180)
    end
    for i = 1, #stepButtons do stepButtons[i].classList:remove("current") end
    for i = 1, #stringButtons do
      stringButtons[i].classList:toggle("selected", i == selectedString)
    end
    playing = false
    playButton.disabled = false
    status.textContent = "Partitura terminada: " .. piece.name
  end)
end

playButton:addEventListener("click", playScore)
window:addEventListener("keydown", function(event)
  if playing then return end
  local key = event.key
  local stringIndex = key and tonumber(key) or nil
  if stringIndex and stringIndex >= 1 and stringIndex <= #strings and stringIndex == math.floor(stringIndex) then
    selectedString = stringIndex
    for index = 1, #strings do
      stringButtons[index].classList:toggle("selected", index == selectedString)
    end
    savePreferences()
    status.textContent = "Teclado · " .. strings[selectedString].hanzi .. " · cuerda " .. selectedString
    event:preventDefault()
  elseif key == " " then
    playScore()
    event:preventDefault()
  end
end)
renderPiece()
status.textContent = "Lua listo: elige una cuerda o usa 1–7; espacio recorre la partitura."
