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

local rhythm = require("./rhythm")
local pieces = rhythm.pieces

local status = document:getElementById("status")
local description = document:getElementById("piece-description")
local score = document:getElementById("score")
local playButton = document:getElementById("play")
local rhythmRoot = document:getElementById("rhythm-game")
local rhythmBoard = document:getElementById("rhythm-board")
local rhythmNotesLayer = document:getElementById("rhythm-notes")
local rhythmStartButton = document:getElementById("rhythm-start")
local rhythmRestartButton = document:getElementById("rhythm-restart")
local practiceButton = document:getElementById("rhythm-mode-practice")
local concertButton = document:getElementById("rhythm-mode-concert")
local rhythmStatus = document:getElementById("rhythm-status")
local hitsOutput = document:getElementById("rhythm-hits")
local missesOutput = document:getElementById("rhythm-misses")
local streakOutput = document:getElementById("rhythm-streak")
local bestOutput = document:getElementById("rhythm-best")
local pointsOutput = document:getElementById("rhythm-points")
local comboOutput = document:getElementById("rhythm-combo")
local livesOutput = document:getElementById("rhythm-lives")
local recordOutput = document:getElementById("rhythm-record")
local storage = window.localStorage
local stringButtons = {}
local stepButtons = {}
local laneButtons = {}
local selected = 1
local selectedString = 1
local scorePlaying = false
local selectedMode = "practice"
local gameRunning = false
local gameFrameId = nil
local gameStartTime = nil
local gameClock = -rhythm.fallMs
local gameNotes = {}
local gameHits, gameMisses, gameStreak, gamePoints, gameLives = 0, 0, 0, 0, 0
local practiceBest, concertRecord = 0, 0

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

local function savedNumber(key)
  local ok, value = pcall(function() return storage:getItem(key) end)
  local number = ok and tonumber(value) or nil
  if number and number > 0 then return math.floor(number) end
  return 0
end

local function saveNumber(key, value)
  pcall(function() storage:setItem(key, tostring(value)) end)
end

local finishGame, renderGameNotes, updateRhythmStats

restorePreferences()
practiceBest = savedNumber("seis-tonos:rhythm-practice-best")
concertRecord = savedNumber("seis-tonos:rhythm-record:" .. pieces[selected].id)

for stringIndex = 1, #strings do
  local index = stringIndex
  stringButtons[index] = document:getElementById("string-" .. index)
  stringButtons[index]:addEventListener("click", function()
    if scorePlaying or gameRunning then return end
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
  for stepIndex, rhythmNote in ipairs(piece.notes) do
    local stringIndex = rhythmNote.s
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
    if scorePlaying then return end
    if gameRunning then finishGame("stopped") end
    selected = index
    concertRecord = savedNumber("seis-tonos:rhythm-record:" .. pieces[selected].id)
    renderPiece()
    renderGameNotes()
    updateRhythmStats()
    savePreferences()
    status.textContent = "Pieza seleccionada: " .. pieces[index].name
  end)
end

local function playScore()
  if scorePlaying or gameRunning then return end
  scorePlaying = true
  playButton.disabled = true
  local piece = pieces[selected]
  task.spawn(function()
    for stepIndex, rhythmNote in ipairs(piece.notes) do
      local stringIndex = rhythmNote.s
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
    scorePlaying = false
    playButton.disabled = false
    status.textContent = "Partitura terminada: " .. piece.name
  end)
end

local function integerText(value)
  return tostring(math.floor(value))
end

local function livesText()
  local out = {}
  for index = 1, rhythm.concertLives do
    out[index] = index <= gameLives and "♥" or "♡"
  end
  return table.concat(out, "")
end

updateRhythmStats = function()
  hitsOutput.textContent = integerText(gameHits)
  missesOutput.textContent = integerText(gameMisses)
  streakOutput.textContent = integerText(gameStreak)
  bestOutput.textContent = practiceBest > 0 and integerText(practiceBest) or "—"
  pointsOutput.textContent = integerText(gamePoints)
  comboOutput.textContent = "×" .. integerText(rhythm.multiplier(gameStreak + 1))
  livesOutput.textContent = livesText()
  recordOutput.textContent = concertRecord > 0 and integerText(concertRecord) or "—"
end

renderGameNotes = function()
  rhythmNotesLayer.textContent = ""
  gameNotes = rhythm.makeNotes(pieces[selected])
  for index, noteData in ipairs(gameNotes) do
    local note = document:createElement("span")
    note.id = "rhythm-note-" .. index
    note.textContent = tostring(noteData.lane)
    note.classList:add("rhythm-note")
    note:setAttribute("data-index", tostring(index))
    note:setAttribute("data-lane", tostring(noteData.lane))
    note:setAttribute("data-target-ms", tostring(noteData.targetMs))
    note:setAttribute("data-state", "pending")
    note.style:setProperty("--lane", tostring(noteData.lane))
    note.style:setProperty("--t", tostring(noteData.targetMs))
    rhythmNotesLayer:appendChild(note)
    noteData.element = note
  end
end

local function resetRhythmRound()
  gameHits, gameMisses, gameStreak, gamePoints = 0, 0, 0, 0
  gameLives = selectedMode == "concert" and rhythm.concertLives or 0
  gameClock = -rhythm.fallMs
  gameStartTime = nil
  rhythmBoard.style:setProperty("--clock", tostring(gameClock))
  renderGameNotes()
  updateRhythmStats()
end

local function updateModeUi()
  rhythmRoot.classList:toggle("mode-practice", selectedMode == "practice")
  rhythmRoot.classList:toggle("mode-concert", selectedMode == "concert")
  practiceButton.classList:toggle("selected", selectedMode == "practice")
  concertButton.classList:toggle("selected", selectedMode == "concert")
  practiceButton:setAttribute("aria-pressed", selectedMode == "practice" and "true" or "false")
  concertButton:setAttribute("aria-pressed", selectedMode == "concert" and "true" or "false")
end

finishGame = function(reason)
  if not gameRunning then return end
  gameRunning = false
  if gameFrameId ~= nil then
    cancelAnimationFrame(gameFrameId)
    gameFrameId = nil
  end
  rhythmBoard.classList:remove("active")
  rhythmStartButton.textContent = "Empezar"

  if selectedMode == "concert" and gamePoints > concertRecord then
    concertRecord = gamePoints
    saveNumber("seis-tonos:rhythm-record:" .. pieces[selected].id, concertRecord)
  end
  updateRhythmStats()

  if reason == "lost" then
    rhythmStatus.textContent = "Sin vidas tras " .. integerText(gameMisses) .. " fallos · " .. integerText(gamePoints) .. " puntos."
  elseif reason == "complete" and selectedMode == "concert" then
    rhythmStatus.textContent = "Pieza completa con " .. integerText(gameLives) .. " vidas · " .. integerText(gamePoints) .. " puntos."
  elseif reason == "complete" then
    rhythmStatus.textContent = integerText(gameHits) .. " de " .. integerText(#gameNotes) .. " notas · " .. integerText(gameMisses) .. " fallos."
  else
    rhythmStatus.textContent = "Partida detenida · " .. integerText(gameHits) .. " aciertos · " .. integerText(gameMisses) .. " fallos."
  end
end

local function recordMiss(message)
  gameMisses = gameMisses + 1
  gameStreak = 0
  if selectedMode == "concert" then gameLives = gameLives - 1 end
  updateRhythmStats()
  if selectedMode == "concert" and gameLives <= 0 then
    finishGame("lost")
  else
    rhythmStatus.textContent = message .. " · " .. integerText(gameHits) .. " aciertos · " .. integerText(gameMisses) .. " fallos."
  end
end

local function hitLane(lane)
  if not gameRunning then return end
  local target = nil
  local nearest = rhythm.hitWindowMs + 1
  for _, note in ipairs(gameNotes) do
    if not note.resolved and note.lane == lane then
      local delta = note.targetMs - gameClock
      local distance = math.abs(delta)
      if distance <= rhythm.hitWindowMs and distance < nearest then
        target, nearest = note, distance
      end
    end
  end

  if target == nil then
    recordMiss("Pulsación fuera de tiempo")
    return
  end

  target.resolved = true
  target.element:setAttribute("data-state", "hit")
  target.element.classList:add("hit")
  gameHits = gameHits + 1
  gameStreak = gameStreak + 1
  local clean = target.targetMs - gameClock < rhythm.cleanWindowMs
    and target.targetMs - gameClock > -rhythm.cleanWindowMs
  if selectedMode == "concert" then
    local base = rhythm.pointsPerHit + (clean and rhythm.pointsPerHit or 0)
    gamePoints = gamePoints + base * rhythm.multiplier(gameStreak)
  elseif gameHits > practiceBest then
    practiceBest = gameHits
    saveNumber("seis-tonos:rhythm-practice-best", practiceBest)
  end
  updateRhythmStats()
  rhythmStatus.textContent = (clean and "Golpe limpio" or "Acierto") .. " · " .. integerText(gameHits) .. " de " .. integerText(#gameNotes) .. " notas."
end

local function rhythmFrame(timestamp)
  gameFrameId = nil
  if not gameRunning then return end
  local now = tonumber(timestamp) or 0
  if gameStartTime == nil then gameStartTime = now end
  gameClock = -rhythm.fallMs + math.floor(now - gameStartTime)
  rhythmBoard.style:setProperty("--clock", tostring(gameClock))

  for _, note in ipairs(gameNotes) do
    if not note.resolved and note.targetMs < gameClock - rhythm.hitWindowMs then
      note.resolved = true
      note.element:setAttribute("data-state", "miss")
      note.element.classList:add("miss")
      recordMiss("Nota perdida")
      if not gameRunning then return end
    end
  end

  local lastNote = gameNotes[#gameNotes]
  if lastNote and gameClock > lastNote.targetMs + rhythm.hitWindowMs + 500 then
    finishGame("complete")
    return
  end
  gameFrameId = requestAnimationFrame(rhythmFrame)
end

local function startRhythmGame()
  if scorePlaying then
    rhythmStatus.textContent = "Espera a que termine el recorrido de la partitura."
    return
  end
  if gameRunning then return end
  resetRhythmRound()
  gameRunning = true
  rhythmBoard.classList:add("active")
  rhythmStartButton.textContent = "Parar"
  rhythmStatus.textContent = pieces[selected].name .. " · golpea las calles 1–7."
  gameFrameId = requestAnimationFrame(rhythmFrame)
end

local function toggleRhythmGame()
  if gameRunning then finishGame("stopped") else startRhythmGame() end
end

local function restartRhythmGame()
  if scorePlaying then return end
  if gameRunning then finishGame("stopped") end
  startRhythmGame()
end

local function selectRhythmMode(nextMode)
  if gameRunning then finishGame("stopped") end
  selectedMode = nextMode
  updateModeUi()
  resetRhythmRound()
  rhythmStatus.textContent = nextMode == "concert" and "Concierto: tres vidas por pieza." or "Práctica: aprende sin perder vidas."
end

for lane = 1, 7 do
  local laneIndex = lane
  laneButtons[laneIndex] = document:getElementById("rhythm-lane-" .. laneIndex)
  laneButtons[laneIndex]:addEventListener("click", function()
    hitLane(laneIndex)
  end)
end

rhythmStartButton:addEventListener("click", toggleRhythmGame)
rhythmRestartButton:addEventListener("click", restartRhythmGame)
practiceButton:addEventListener("click", function() selectRhythmMode("practice") end)
concertButton:addEventListener("click", function() selectRhythmMode("concert") end)

playButton:addEventListener("click", playScore)
window:addEventListener("keydown", function(event)
  if scorePlaying then return end
  local key = event.key
  local stringIndex = key and tonumber(key) or nil
  if gameRunning then
    if stringIndex and stringIndex >= 1 and stringIndex <= 7 and stringIndex == math.floor(stringIndex) then
      hitLane(stringIndex)
      event:preventDefault()
    elseif key == " " then
      finishGame("stopped")
      event:preventDefault()
    end
    return
  end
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

updateModeUi()
renderPiece()
renderGameNotes()
updateRhythmStats()
rhythmStatus.textContent = "Práctica visual · elige una pieza y empieza."
status.textContent = "Lua listo: elige una cuerda o usa 1–7; espacio recorre la partitura."
