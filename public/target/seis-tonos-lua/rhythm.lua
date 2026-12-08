-- Datos y reglas del tablero visual de Seis Tonos.
-- Las tres piezas se adaptan de seis-tonos/lua/partitura.lua (MIT).
-- Aurora todavía no ofrece reproducción de audio a páginas Lua.

local rhythm = {
  fallMs = 1500,
  beatMs = 620,
  hitWindowMs = 240,
  cleanWindowMs = 90,
  pointsPerHit = 100,
  concertLives = 3,
}

rhythm.pieces = {
  {
    id = "escalera",
    name = "La escalera",
    description = "Nueve notas de ida y vuelta por la pentatónica.",
    notes = {
      { s = 2 }, { s = 3 }, { s = 5 }, { s = 6 },
      { s = 7, p = 5 }, { s = 6 }, { s = 5 },
      { s = 3, p = 3 }, { s = 2, p = 2 },
    },
  },
  {
    id = "niebla",
    name = "Niebla en el río",
    description = "Catorce notas que se mecen hasta la cuerda más grave.",
    notes = {
      { s = 2 }, { s = 3 }, { s = 5 }, { s = 6 },
      { s = 5, p = 3 }, { s = 3, p = 3 }, { s = 2, p = 3 }, { s = 1, p = 3 },
      { s = 2 }, { s = 3 }, { s = 5 },
      { s = 3, p = 3 }, { s = 2, p = 2 }, { s = 1, p = 2 },
    },
  },
  {
    id = "ronda",
    name = "Ronda del grillo",
    description = "Dieciséis saltos entre notas graves y agudas.",
    notes = {
      { s = 7, p = 6 }, { s = 6, p = 5 }, { s = 5, p = 5 }, { s = 6, p = 4 },
      { s = 7, p = 5 }, { s = 7, p = 6 }, { s = 6, p = 4 }, { s = 5, p = 4 },
      { s = 3, p = 3 }, { s = 5, p = 4 }, { s = 6, p = 4 }, { s = 7, p = 5 },
      { s = 6, p = 4 }, { s = 5, p = 3 }, { s = 3, p = 3 }, { s = 2, p = 2 },
    },
  },
}

function rhythm.makeNotes(piece)
  local notes = {}
  for index, note in ipairs(piece.notes) do
    notes[index] = {
      lane = note.s,
      targetMs = (index - 1) * rhythm.beatMs,
      resolved = false,
    }
  end
  return notes
end

-- The argument includes the hit currently being scored.
function rhythm.multiplier(streak)
  if streak >= 8 then return 4 end
  if streak >= 4 then return 3 end
  if streak >= 2 then return 2 end
  return 1
end

return rhythm
