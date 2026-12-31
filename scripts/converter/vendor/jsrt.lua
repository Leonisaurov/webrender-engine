--[[
  jsrt.lua — prelude JavaScript sobre Lua 5.4.

  Contraparte de `src/emit.ts`: allí Lua se traduce a JavaScript; aquí
  JavaScript se traduce a Lua (`src/jsToLua.ts`), y todo lo que el Lua generado
  necesita del entorno es ESTA tabla, `J`: la semántica de JavaScript expresada
  en Lua 5.4 puro, sin dependencias y sin tocar el intérprete. Corre en el
  binario oficial (`~/.cache/lua/lua-5.4.7/src/lua`) y en `src/interp.ts`.

  ---------------------------------------------------------------------------
  EL MODELO DE VALORES
  ---------------------------------------------------------------------------
  · número JS  → canal ENTERO de Lua (bigint en el intérprete) si el valor es
    entero y |v| < 2^53; canal FLOTANTE en el resto, incluidos `nan`,
    ±`Infinity` y `-0` (Lua no tiene cero negativo entero: -0 vive en el canal
    flotante). Así `6/3` da `2` y no `2.0`, y `2^53` da flotante porque un doble
    ya no lo representa exactamente. Toda aritmética del prelude calcula en
    doubles y luego normaliza al canal entero, que es lo que hace JavaScript.
  · cadena JS  → cadena Lua (bytes UTF-8). Toda longitud e índice cuenta PUNTOS
    DE CÓDIGO (exigencia del contrato; `#s` sólo vale para ASCII). Difiere de
    JavaScript sólo con caracteres astrales, que JS mide en unidades UTF-16.
  · `true`/`false` → booleanos de Lua.
  · `undefined` → `nil`. LÍMITE: `null` también es `nil` para el traductor y no
    se pueden distinguir. El prelude acepta el centinela `J.NULO` si el
    traductor prefiere emitir `J.NULO` para `null`: con él, `String(null)` da
    "null", `Number(null)` da 0, `typeof null` da "object" y `null == undefined`
    da true, todo exacto.
  · objeto JS  → tabla Lua SIN metatabla (o con la de seguimiento de `J.obj`).
    El orden de inserción se guarda en la clave de control `"\1ord"` (ninguna
    clave JavaScript legible la produce).
  · arreglo JS → tabla Lua con claves 0,1,2…, el campo `n` con la longitud y la
    metatabla compartida `J.ARRA`, que resuelve métodos por `__index` y
    mantiene `n` por `__newindex`.
  · función JS → función Lua que recibe el receptor primero cuando es método.
  · `Map`/`Set` → tabla con metatabla `J.MAPA` / `J.SETA`.
  LÍMITE: un arreglo con una propiedad llamada `n` colisiona con la longitud.

  ---------------------------------------------------------------------------
  CONVENIOS QUE USA EL LUA GENERADO (src/jsToLua.ts)
  ---------------------------------------------------------------------------
  · Llamada:  `f(J.argsMulti(J.despl(v, "texto", "final")))` es la forma que
    emite el traductor: la lista entera pasa por `J.argsMulti`, que aplana los
    envoltorios y devuelve los valores sueltos. `J.arr(1, J.despl(v), 2)`
    aplana en el literal; `J.ext(v)` es `[...v]` suelto. `J.despl` NO es
    invocable: es un envoltorio, y `f(J.despl(v))` por sí solo mandaría UN
    argumento (el envoltorio). Los dos argumentos de texto y ruta sólo los usa
    el mensaje del `TypeError` cuando el valor no es iterable.
  · `local ns = J.args(...)`  ->  ARREGLO JavaScript (índice 0..n-1). Para
    recibir los valores sueltos, `J.argsMulti(...)`. `J.argsRest` es alias.
  · `for (const x of it)`  ->  `for _, x in J.it(it)`: J.it devuelve una FUNCIÓN
    (Lua sólo admite una función como iterador del `for`). Para encadenar
    métodos se usa la tabla: `J.iterador(v):map(f)`, `:join(",")`.
  · Propiedades: `J.prop/J.at/J.escribe/J.borra/J.pertenece/J.claves/J.rest/
    J.restObj/J.extinto`. `J.extinto(dst, a, b)` copia varios orígenes
    (`{...a, ...b}`) y un Map/Set no aporta nada, como en JS.
  · Métodos: `J.met(o,"m")` devuelve la función CRUDa con el receptor como
    primer argumento: `(J.met(s,"slice"))(s,1)`. Con `.` sobre la cadena vale
    `"abc":slice(1)` porque el prelude amplía la metatabla de `string`; sobre
    números y booleanos no hay atajo y hay que usar J.met.
  · LÍMITE de sintaxis: los nombres que son palabras reservadas de Lua se
    escriben entre corchetes — `(J.met(s,"repeat"))(s,2)` — porque `s:repeat(2)`
    no compila. Lo mismo para `end`, `in`, `not`…
  · Clases: `J.clase(base, ctor)` (base nil = J.OBJETO), `J.nuevo`, `J.super`,
    `J.SUPER` (llamable y indexable: funciona desde el marco del constructor,
    que `J.nuevo` empuja), `J.campo`, `J.campoEstatico`, `J.instanceOf`.
  · Errores: `Error`, `TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`,
    `EvalError`, `URIError` son clases globales (también `J.Error`, …), así que
    `J.nuevo(Error,"x")`, `e.name`, `e.message`, `e instanceof Error` y
    `console.log(e)` («Error: x») se comportan como en JavaScript.
    `J.errorAJS(v)` quita los prefijos `archivo:línea:` de Lua y saca el nombre;
    si `v` es una cadena que no parece un error la devuelve tal cual, que es
    justo lo que hace `throw "adios"`.
  · Colecciones: `J.map`/`J.set` y sus métodos por `J.met` o con dos puntos
    (`m:forEach(f)`, `m.size`). Iterar: `for _, v in J.it(mapa)`.
  · Números: `J.String(n)`, `n` con `J.met(n,"toFixed")`, `J.Math` (incluidos
    clz32/imul/fround con redondeo al par), `J.parseInt` respeta 0x/0b/0o,
    `J.parseFloat` toma el prefijo numérico.
  · `console.log/warn/error/info` formatea como `util.inspect` de Node. LÍMITE:
    el corte a multilínea es un umbral de 71 caracteres; Node usa una heurística
    que además depende del número y el tamaño de las entradas, así que para
    contenedores largos el corte puede diferir (el contenido no).
  · `J.cierra(f)` para `finally`, con `<close>`.
  · Objetos: en una tabla SIN metatabla `J.escribe` guarda también la forma de
    cadena de una clave numérica, para que `o[5]` y `o["5"]` coincidan aunque el
    Lua generado indexee de una de las dos maneras.

  En el resto del archivo, cada función del contrato lleva encima su firma y un
  ejemplo de uso desde el Lua generado.
]]

-- Todo el prelude va en un `do … end` por una razón de Lua 5.4: el chunk
-- principal tiene un tope de 200 locales ACTIVOS a la vez, y aquí se declaran
-- ~190 para las funciones de biblioteca. Sin el bloque, un programa traducido
-- con 20 locales propios ya no compila («too many local variables»). Con él, los
-- 190 del prelude se liberan al cerrar el bloque y el programa usa los suyos.
do

local J = {}

-- ------------------------------------------------------------------ constantes

local NAN = 0.0 / 0.0
local INF = math.huge
local MAX_SEGURO = 9007199254740991        -- 2^53 - 1
local LIM_CANAL = 9007199254740992.0       -- 2^53: a partir de aquí, flotante
local DOS32 = 4294967296.0                 -- 2^32
local DOS31 = 2147483648                   -- 2^31
local ORD = "\1ord"                        -- orden de inserción de un objeto

--- Clave débil de objetos congelados (`Object.freeze`). Declarada aquí porque
--- la necesitan `ARRA.__newindex`, `escribeClave` y las instancias.
local CONGELADO = setmetatable({}, { __mode = "k" })

local function congelado(o)
  return type(o) == "table" and CONGELADO[o] == true
end

--- Mismo criterio, para el Lua generado que quiera preguntarlo.
function J._congelado(o)
  return congelado(o)
end

--- Apunta la clave al orden de inserción del objeto (lo observable de JS).
--- Definida aquí porque la usan tanto `ARRA.__newindex` como `J.obj`.
local function ordenAade(o, k)
  local ord = rawget(o, ORD)
  if ord == nil then
    ord = {}
    rawset(o, ORD, ord)
  end
  ord[#ord + 1] = k
end

local function ordenQuita(o, k)
  local ord = rawget(o, ORD)
  if ord == nil then return end
  for i = 1, #ord do
    if ord[i] == k then
      table.remove(ord, i)
      return
    end
  end
end
local CLAVE_NIL = "\1nil"                  -- marca de clave en J.restObj
local PRESENTE = "\1u"                     -- claves propias con valor `undefined`
local PADRON = "\1patrón"                  -- marca de un RegExp sin traducir

-- ------------------------------------------------------------------- utilidades

--- ¿es finito? (con `nan` da false, que es lo que queremos en todos los bordes)
local function finito(v)
  return v > -INF and v < INF
end

--- canal flotante conservando el signo de cero
local function aFloat(v)
  return v * 1.0
end

--- Normaliza un resultado numérico al modelo: entero si es entero y cabe
--- exactamente en un doble (|v| < 2^53), flotante en el resto. `nan`, ±inf y
--- `-0` se quedan en el canal flotante.
local function canon(v)
  if v ~= v then return v end
  if v == INF or v == -INF then return v end
  local f = v * 1.0
  if f == 0 then
    if 1.0 / f < 0 then return -0.0 end
    return 0
  end
  if f > -LIM_CANAL and f < LIM_CANAL then
    local e = math.floor(f)
    if e == f then
      local i = math.tointeger(e)
      if i then return i end
    end
  end
  return f
end

-- ------------------------------------------------------------ Number::toString
--
-- Algoritmo del estándar (22.1.1.26) sobre la representación de döpp: se buscan
-- los dígitos más cortos que vuelven al mismo doble (`%.0e`…`%.16e` con
-- comprobación de ida y vuelta) y luego se escribe en notación fija o
-- exponencial según el exponente. Node imprime lo mismo.

local function digitosExp(x)
  for p = 1, 17 do
    local s = string.format("%." .. (p - 1) .. "e", x)
    local d, r, sg, ex = s:match("^(-?%d+)%.?(%d*)e([+-])(%d+)$")
    if d ~= nil and tonumber(s) == x then
      local digs = (d .. r):gsub("0+$", "")
      if digs == "" then digs = "0" end
      local E = tonumber(sg .. ex)
      if E == nil then E = 0 end
      E = math.tointeger(E) or E
      return digs, E
    end
  end
  local s = string.format("%.17e", x)
  local d, r, sg, ex = s:match("^(-?%d+)%.?(%d*)e([+-])(%d+)$")
  local digs = (d .. r):gsub("0+$", "")
  if digs == "" then digs = "0" end
  return digs, tonumber(sg .. ex) or 0
end

--- ToString de un número, con la notación de JavaScript.
local function numAstr(v)
  if v ~= v then return "NaN" end
  if v == INF then return "Infinity" end
  if v == -INF then return "-Infinity" end
  if v == 0 then return "0" end                     -- -0 también da "0"
  if math.type(v) == "integer" then return tostring(v) end
  local neg = v < 0
  local a = neg and -v or v
  local digs, E = digitosExp(a)
  local cuerpo
  if E < -6 or E >= 21 then
    cuerpo = digs:sub(1, 1)
    if #digs > 1 then cuerpo = cuerpo .. "." .. digs:sub(2) end
    cuerpo = cuerpo .. "e" .. (E >= 0 and "+" or "-") .. tostring(E < 0 and -E or E)
  elseif E < 0 then
    cuerpo = "0." .. string.rep("0", -E - 1) .. digs
  elseif E >= #digs - 1 then
    cuerpo = digs .. string.rep("0", E - (#digs - 1))
  else
    cuerpo = digs:sub(1, E + 1) .. "." .. digs:sub(E + 2)
  end
  if neg then cuerpo = "-" .. cuerpo end
  return cuerpo
end

-- ------------------------------------------------------------------ cadenas UTF-8
--
-- Índices en puntos de código. Una cadena inválida no rompe nada: cada byte de
-- continuación suelto cuenta como una unidad (como una sustituta suelta en JS).

local CPOFS = setmetatable({}, { __mode = "kv" })
local LARGO_CACHE = 2048

local function largoSec(s, i)
  local b = string.byte(s, i)
  if b == nil then return 1 end
  if b < 0x80 or b >= 0xC0 then
    local need
    if b < 0x80 then need = 0
    elseif b < 0xE0 then need = 1
    elseif b < 0xF0 then need = 2
    else need = 3 end
    for k = 1, need do
      local c = string.byte(s, i + k)
      if c == nil or c < 0x80 or c >= 0xC0 then return k end
    end
    return need + 1
  end
  return 1
end

--- Tabla de arranques de punto de código: o[1] = 1, o[n+1] = #s+1.
local function trozos(s)
  local cached = CPOFS[s]
  if cached then return cached end
  local o = { 1 }
  local i = 1
  local n = #s
  while i <= n do
    i = i + largoSec(s, i)
    o[#o + 1] = i
  end
  if n <= LARGO_CACHE then CPOFS[s] = o end
  return o
end

--- Longitud en puntos de código (lo que JS llama `.length` salvo astrales).
local function cpLen(s)
  return #trozos(s) - 1
end

--- Subcadena en puntos de código, intervalo `[desde, hasta)` 0-based.
local function cpSub(s, desde, hasta)
  local o = trozos(s)
  local n = #o - 1
  if desde < 0 then desde = 0 end
  if hasta > n then hasta = n end
  if hasta <= desde then return "" end
  return string.sub(s, o[desde + 1], o[hasta + 1] - 1)
end

--- Punto de código en el índice 0-based `i`, o nil.
local function cpEn(s, i)
  local o = trozos(s)
  local n = #o - 1
  if i < 0 or i >= n then return nil end
  return string.sub(s, o[i + 1], o[i + 2] - 1)
end

--- Índice del punto de código que empieza en el byte `b` (1-based), o nil.
local function idxByte(s, b)
  local o = trozos(s)
  for i = 1, #o - 1 do
    if o[i] == b then return i - 1 end
  end
  return nil
end

--- Puntos de código como arreglo JS.
local function cpArreglo(s)
  local t = J.arr()
  local o = trozos(s)
  for i = 1, #o - 1 do
    rawset(t, i - 1, string.sub(s, o[i], o[i + 1] - 1))
  end
  rawset(t, "\1n", #o - 1)
  return t
end

-- ---------------------------------------------------------------------- tipos

local ARRA = {}
local MAPA = {}
local SETA = {}
--- Rellenado abajo, cuando existe `escribeFunc` (el registro de propiedades de
--- una función se declara después de `J.obj`, así que aquí no se puede llamar).
local NOMBRA_FUNC = function() end
--- Texto fuente de una función. En JavaScript `String(f)` devuelve el código de
--- la función, espacios y comentarios incluidos, no «function»; el traductor lo
--- guarda aquí porque el código Lua generado ya no se le parece. Se declara
--- arriba porque `J.str` lo consulta.
local FUENTE_FN = setmetatable({}, { __mode = "k" })
--- Texto fuente de una CLASE (`String(clase)` da `class A { … }`, con los
--- espacios y comentarios del original, como las funciones). Vacío mientras la
--- clase no se ha marcado: entonces `String` da el `[object Object]` de una
--- tabla normal, que es lo que no queremos que pase en una clase real.
local FUENTE_CLASE = setmetatable({}, { __mode = "k" })
--- `typeof` de una clase es `"function"` en JavaScript (es invocable, aunque
--- llamarla sin `new` lance). Se rellena abajo, cuando existe `CLASE`; antes de
--- eso no hay clases y siempre da `false`.
local ES_CLASE = function() return false end
--- Tablas de la biblioteca que en JavaScript son FUNCIONES (`Object`, `Array`,
--- `String`, `Number`, `Boolean`): `typeof Object === "function"`. `JSON`,
--- `Math` y `console` son objetos y no entran aquí. Se rellena abajo.
local FN_NATIVA = {}
--- Centinela de «entrada borrada» en `\1ks`. No puede ser `false`: un `Set`
--- con el valor `false` (`new Set([1, false])`) tendría una entrada que
--- `J.iterador` saltaría, y el valor desaparecía al recorrerlo.
local BORRADA = {}
local NUMERO = {}                         -- métodos de Number/Boolean (toString, toFixed)
local MET_STR = {}                        -- métodos de String (vía J.met / `s.x`)
local MET_MAPA = {}                       -- métodos de Map
local MET_SETA = {}                       -- métodos de Set
J.STR = MET_STR
J.NUMERO = NUMERO

J.ARRA = ARRA
J.MAPA = MAPA
J.SETA = SETA
J.DESPL = DESPL                          -- metatabla de un envoltorio de `...`

-- Centinelas del propio prelude.
local DESPL = { __name = "spread" }              -- metatabla de los envoltorios de `...`
local NULO = setmetatable({}, { __name = "null" })
J.NULO = NULO
J.SPREAD = DESPL                          -- etiqueta que emite `...` en un arreglo literal

function J.t(v)
  if v == nil or v == false then return false end
  if v == NULO then return false end
  local tv = type(v)
  if tv == "number" then
    if v ~= v then return false end       -- nan
    if v == 0 then return false end       -- 0 y -0 (en Lua -0 == 0)
    return true
  end
  if tv == "string" then return v ~= "" end
  return true                             -- tablas y funciones, siempre
end

function J.tipoDe(v)
  if v == nil then return "undefined" end
  if v == NULO then return "object" end
  local tv = type(v)
  if tv == "boolean" then return "boolean" end
  if tv == "number" then return "number" end
  if tv == "string" then return "string" end
  -- Una clase es una tabla con metatabla, pero JavaScript la ve como función:
  -- `typeof class K {} === "function"` (y `typeof K` también). Sin esto,
  -- `typeof p === "function" ? p(1) : "sin"` tomaba la rama falsa.
  if ES_CLASE(v) or FN_NATIVA[v] then return "function" end
  if tv == "function" then return "function" end
  return "object"
end

function J.esArreglo(v)
  return type(v) == "table" and getmetatable(v) == ARRA
end

function J.esObjeto(v)
  if type(v) ~= "table" then return false end
  local m = getmetatable(v)
  if m == ARRA or m == MAPA or m == SETA or m == DESPL then return false end
  return true
end

function J.esMapa(v)
  return type(v) == "table" and getmetatable(v) == MAPA
end

function J.esSet(v)
  return type(v) == "table" and getmetatable(v) == SETA
end

function J.esNum(v)
  return type(v) == "number"
end

--- Clave normalizada: «17» y 17 son el mismo índice en JS.
local function esIndiceNum(k)
  local tk = type(k)
  if tk == "number" then
    if k ~= k then return false end
    if math.type(k) == "integer" then return k >= 0 end
    if k > 0 and k < LIM_CANAL then return math.floor(k) == k end
    return false
  elseif tk == "string" then
    if k == "" then return false end
    if not k:match("^[0-9]+$") then return false end
    if #k > 1 and k:sub(1, 1) == "0" then return false end
    local n = tonumber(k)
    if n == nil then return false end
    return n < LIM_CANAL
  end
  return false
end

--- Índice de ARREGLO de JavaScript: `0 <= n < 2^32-1`. Sólo ésos van primero,
--- en orden ascendente, en el recorrido de propiedades (`Object.keys`). Una
--- clave entera mayor (`4294967295`, `1000000000000000`) es una propiedad de
--- texto más y va en el orden de inserción, aunque `o[5]` y `o["5"]` sigan
--- siendo la misma propiedad.
local INDICE_ARREGLO_TOPE = 4294967295
local function esIndiceArreglo(k)
  if type(k) == "number" then
    return k == math.floor(k) and k >= 0 and k < INDICE_ARREGLO_TOPE
  end
  if type(k) ~= "string" or k == "" then return false end
  if not k:match("^[0-9]+$") then return false end
  if #k > 1 and k:sub(1, 1) == "0" then return false end
  local n = tonumber(k)
  return n ~= nil and n < INDICE_ARREGLO_TOPE
end

--- Convierte una clave de índice a número del canal entero.
local function indiceNum(k)
  if type(k) == "string" then
    local n = tonumber(k)
    return math.tointeger(n) or canon(n)
  end
  return canon(k)
end

-- ------------------------------------------------------------------ ToPrimitive

--- `hint`: "numero" | "cadena" | "por defecto". Devuelve primitivo o nil si la
--- tabla no se puede degradar (el objeto tal cual).
local function aPrimitivo(v, hint)
  -- Una función también es objeto para ToPrimitive, y su `toString` da el
  -- texto fuente: `f + ""` es el código de la función, no «function».
  if type(v) == "function" then
    local fuente = FUENTE_FN[v]
    if fuente ~= nil then return fuente end
    return "function"
  end
  if type(v) ~= "table" then return v end
  if getmetatable(v) == ARRA then
    -- valueOf devuelve el arreglo; toString devuelve el join → ToPrimitive usa toString
    return J._join(v, ",")
  elseif getmetatable(v) == MAPA then
    return "[object Map]"
  elseif getmetatable(v) == SETA then
    return "[object Set]"
  end
  -- objeto llano: ni valueOf ni toString propios en este modelo
  return v
end

-- ---------------------------------------------------------------------- ToNumber

local ESPACIOS = "^[%s\194\160\194\185\226\128\128\226\128\129\226\128\130\226\128\131" ..
  "\226\128\132\226\128\133\226\128\134\226\128\135\226\128\136\226\128\137" ..
  "\226\128\138\226\128\139\226\128\141\226\128\142\226\128\143\226\128\144" ..
  "\226\128\152\226\128\153\226\128\157\226\136\160\239\187\191]+$"

local function recorta(s)
  local a = s:match("^[%s\194\160\226\128\128\194\185\239\187\191]*(.-)[%s\194\160\226\128\128\194\185\239\187\191]*$")
  return a or s
end

local function numDeCadena(s)
  local t = recorta(s)
  if t == "" then return 0 end
  if t == "Infinity" or t == "+Infinity" then return INF end
  if t == "-Infinity" then return -INF end
  -- Lua acepta "inf"/"nan" en tonumber; JavaScript no (salvo nan → NaN, igual).
  local baja = t:lower()
  if baja:match("^%+?inf") or baja:match("^%+?nan") then return NAN end
  local sign = ""
  local dig = t
  if dig:sub(1, 1) == "+" then dig = dig:sub(2)
  elseif dig:sub(1, 1) == "-" then sign = "-" dig = dig:sub(2) end
  local pre = dig:sub(1, 2):lower()
  if pre == "0x" or pre == "0X" then
    local hex = dig:sub(3)
    if hex == "" or not hex:match("^[0-9a-fA-F]+$") then return NAN end
    local n = tonumber(hex, 16)
    if n == nil then return NAN end
    return canon(sign == "-" and -n * 1.0 or n * 1.0)
  elseif pre == "0b" or pre == "0B" then
    local d = dig:sub(3)
    if d == "" or not d:match("^[01]+$") then return NAN end
    local acc = 0
    for i = 1, #d do acc = acc * 2 + (tonumber(d:sub(i, i)) or 0) end
    return canon(sign == "-" and -acc or acc)
  elseif pre == "0o" or pre == "0O" then
    local d = dig:sub(3)
    if d == "" or not d:match("^[0-7]+$") then return NAN end
    local acc = 0
    for i = 1, #d do acc = acc * 8 + (tonumber(d:sub(i, i)) or 0) end
    return canon(sign == "-" and -acc or acc)
  end
  local solo = dig:lower()
  if not solo:match("^[0-9%.]") then return NAN end
  if not solo:match("^[0-9%.]*e?[+%-]?[0-9.]*$") then return NAN end
  local n = tonumber(dig)
  if n == nil then return NAN end
  if type(n) == "number" and math.type(n) == "integer" then
    return sign == "-" and -n or n
  end
  return canon(sign == "-" and -n * 1.0 or n * 1.0)
end

--- ToNumber de JavaScript. `nil` (undefined) da NaN: el traductor mapea
--- también `null` a nil, así que `Number(null)` sale 0 en JS y NaN aquí.
function J.num(v)
  local tv = type(v)
  if tv == "number" then return canon(v) end
  if tv == "boolean" then return v and 1 or 0 end
  if tv == "string" then return numDeCadena(v) end
  if v == nil then return NAN end
  if v == NULO then return 0 end
  if tv == "table" then
    if getmetatable(v) == ARRA then
      local s = J._join(v, ",")
      return numDeCadena(s)
    end
    return NAN
  end
  return NAN
end

-- ---------------------------------------------------------------------- ToString

--- ToString de JavaScript.
function J.str(v)
  if v == nil then return "undefined" end
  if v == NULO then return "null" end
  local tv = type(v)
  if tv == "string" then return v end
  if tv == "boolean" then return v and "true" or "false" end
  if tv == "number" then return numAstr(canon(v)) end
  if tv == "function" then
    -- `String(f)` es el texto fuente; sin él (nativa del prelude) es
    -- «function», que es lo que da Node con una función de biblioteca.
    local fuente = FUENTE_FN[v]
    if fuente ~= nil then return fuente end
    return "function"
  end
  if tv == "table" then
    local fuenteClase = FUENTE_CLASE[v]
    if fuenteClase ~= nil then return fuenteClase end
    local m = getmetatable(v)
    if m == ARRA then return J._join(v, ",") end
    if m == MAPA then return "[object Map]" end
    if m == SETA then return "[object Set]" end
    if m == ERROR_MT then return tostring(v) end
    -- toString() de la clase, si la tiene (String(obj) usa toString en JavaScript)
    local f = J.met(v, "toString")
    if type(f) == "function" then
      local r = f(v)
      if type(r) == "string" then return r end
      if type(r) == "number" then return numAstr(canon(r)) end
    end
    return "[object Object]"
  end
  return tostring(v)
end

--- ¿ToPrimitive puede dar una cadena? (para `+` y los relacionales)
local function primitivo(v, hint)
  local p = aPrimitivo(v, hint)
  return p
end

-- ------------------------------------------------------------------------ igual `==`

local function esObjetoVal(v)
  return (type(v) == "table" or type(v) == "function") and v ~= NULO
end

--- igualdad entre primitivos del estándar (número, cadena, booleano, null, undefined)
local function eqPrimitivo(a, b)
  local an = (a == nil or a == NULO)
  local bn = (b == nil or b == NULO)
  if an or bn then return an and bn end            -- null == undefined, nada más
  local ta, tb = type(a), type(b)
  if ta == "boolean" or tb == "boolean" then
    if ta == "boolean" and tb == "boolean" then return a == b end
    local nx, ny = J.num(a), J.num(b)
    if nx ~= nx then return false end
    if ny ~= ny then return false end
    return nx == ny
  end
  if ta == "number" and tb == "number" then
    if a ~= a then return false end
    if b ~= b then return false end
    return a == b                                  -- -0 == 0, como en JS
  end
  if ta == "string" and tb == "string" then return a == b end
  if ta == "number" and tb == "string" then
    local y = J.num(b)
    if a ~= a or y ~= y then return false end
    return a == y
  end
  if ta == "string" and tb == "number" then
    local x = J.num(a)
    if x ~= x or b ~= b then return false end
    return x == b
  end
  return a == b
end

--- `==` de JavaScript entre primitivos (con las coerciones del estándar);
--- tablas y funciones, por identidad.
function J.eq(a, b)
  local oa, ob = esObjetoVal(a), esObjetoVal(b)
  if oa and ob then return a == b end
  if oa then
    local p = primitivo(a, "numero")
    if esObjetoVal(p) then return false end
    return J.eq(p, b)
  end
  if ob then
    local p = primitivo(b, "numero")
    if esObjetoVal(p) then return false end
    return J.eq(a, p)
  end
  return eqPrimitivo(a, b)
end

--- `===` de JavaScript. El traductor emite `==` de Lua para esto; existe sólo
--- para poder comparar los bordes en las pruebas.
function J.strictEq(a, b)
  if a == NULO or b == NULO then return a == b end
  local ta, tb = type(a), type(b)
  if ta ~= tb then return false end
  if ta == "number" then
    if a ~= a then return false end
    if b ~= b then return false end
    return a == b          -- `===` equipara -0 y 0 (lo que distingue NaN es Object.is)
  end
  return a == b
end

-- -------------------------------------------------------------------- aritmética

--- `+`: si algún operando se degrada a cadena, concatenación con ToString;
--- si no, suma de dobles.
function J.add(a, b)
  local pa = primitivo(a, "numero")
  local pb = primitivo(b, "numero")
  if type(pa) == "table" and pa ~= NULO then pa = J.str(pa) end
  if type(pb) == "table" and pb ~= NULO then pb = J.str(pb) end
  if type(pa) == "string" or type(pb) == "string" then
    return J.str(pa) .. J.str(pb)
  end
  return canon(aFloat(J.num(pa)) + aFloat(J.num(pb)))
end

function J.sub(a, b)
  return canon(aFloat(J.num(a)) - aFloat(J.num(b)))
end

function J.mul(a, b)
  local x = aFloat(J.num(a))
  local y = aFloat(J.num(b))
  if x ~= x then return x end
  if y ~= y then return y end
  if x == 0 or y == 0 then
    -- el signo del producto hace falta para conservar -0
    if ((1 / x) < 0) ~= ((1 / y) < 0) then return -0.0 end
    return 0
  end
  return canon(x * y)
end

function J.div(a, b)
  local x = aFloat(J.num(a))
  local y = aFloat(J.num(b))
  if x ~= x or y ~= y then return NAN end
  -- signo del cociente: negativo si los operandos tienen signos distintos
  local nx = (x < 0) or (x == 0 and (1 / x) < 0)
  local ny = (y < 0) or (y == 0 and (1 / y) < 0)
  if y == 0 then
    if x == 0 then return NAN end
    if nx ~= ny then return -INF end
    return INF
  end
  if x == INF or x == -INF then
    if y == INF or y == -INF then return NAN end
    if nx ~= ny then return -INF end
    return INF
  end
  if y == INF or y == -INF then
    if x == 0 and nx ~= ny then return -0.0 end
    if x ~= 0 and nx ~= ny then return -0.0 end
    return 0
  end
  if x == 0 and nx then return -0.0 end
  return canon(x / y)
end

--- `%` de JavaScript: resto con el signo del dividendo (fmod), no el suelo de Lua.
function J.mod(a, b)
  local x = aFloat(J.num(a))
  local y = aFloat(J.num(b))
  if x ~= x or y ~= y then return NAN end
  if x == INF or x == -INF or y == INF or y == -INF or y == 0 then return NAN end
  local xn = (x < 0) or (x == 0 and (1 / x) < 0)
  local yn = (y < 0) or (y == 0 and (1 / y) < 0)
  if x == 0 then return xn and -0.0 or 0 end
  -- `math.fmod` y no `%`: en Lua `%` es el resto EUCLÍDEO (signo del divisor) y
  -- la corrección `r - y` restaba dos números enormes y casi iguales, con
  -- cancelación catastrófica: `-2/3 % 9007199254740992` daba -1 donde JavaScript
  -- da -0.6666666666666666. `fmod` trunca, que es exactamente el `%` de
  -- JavaScript (el signo es el del dividendo).
  local r = math.fmod(x, y)
  if r == 0 then return xn and -0.0 or 0 end
  return canon(r)
end

--- `**` con la tabla de casos del estándar (Lua se confunde con infinitos).
function J.pow(a, b)
  local x = aFloat(J.num(a))
  local y = aFloat(J.num(b))
  if y == 0 then return 1 end                       -- todo número ** 0, incluido NaN
  if x ~= x or y ~= y then return NAN end
  if y == INF then
    if x > 1 or x < -1 then return INF end
    if x == 1 or x == -1 then return NAN end   -- 1**Infinity y (-1)**Infinity: NaN
    if x == 0 then
      return NAN                                -- 0**Infinity: NaN en el estándar
    end
    return 0
  end
  if y == -INF then
    if x > 1 or x < -1 then return 0 end
    if x == 1 or x == -1 then return NAN end
    if x == 0 then return NAN end
    return INF
  end
  if x == INF then return y > 0 and INF or 0 end
  if x == -INF then
    if y > 0 then
      local impar = y % 2 == 1
      if impar then return -INF end
      return INF
    end
    return 0
  end
  if x == 0 then
    local nx = (1 / x) < 0
    local impar = y % 2 == 1
    if y > 0 then
      if nx and impar then return -0.0 end
      return 0
    end
    if nx and impar then return -INF end
    return INF
  end
  if x < 0 then
    if math.floor(y) ~= y then return NAN end
    local impar = y % 2 == 1
    local v = (-x) ^ y
    return canon(impar and -v or v)
  end
  return canon(x ^ y)
end

function J.neg(a)
  local x = aFloat(J.num(a))
  if x ~= x then return x end
  if x == 0 then
    if (1 / x) < 0 then return 0.0 end
    return -0.0
  end
  if x == INF then return -INF end
  if x == -INF then return INF end
  return canon(-x)
end

--- Incremento para `++` y `--`: el traductor emite `x = x + J.nsum(1)`.
--- Devuelve el incremento como número. LÍMITE: la suma la hace el Lua emitido
--- con `+`, así que sólo es exacta si `x` ya es número; con `x` cadena la
--- versión fiel es `J.add(x, 1)`.
function J.nsum(k)
  if k == nil then return 1 end
  return J.num(k)
end

function J.inc(a) return J.add(a, 1) end
function J.dec(a) return J.sub(a, 1) end

-- -------------------------------------------------------------- bit a bit (int32)

--- ToUint32: trunca hacia cero y reduce módulo 2^32. La resta final es exacta
--- porque `t / 2^32` no redondea (potencia de dos) y el resto vale menos de 2^32.
local function touint32(v)
  local x = J.num(v)
  if x ~= x or not finito(x) then return 0 end
  local t = (x >= 0 and math.floor(x) or math.ceil(x)) * 1.0
  local r = t - DOS32 * math.floor(t / DOS32)
  if r < 0 then r = r + DOS32 end
  if r >= DOS32 then r = r - DOS32 end
  return math.tointeger(r) or 0
end

local function toint32(v)
  local r = touint32(v)
  if r >= DOS31 then r = r - 4294967296 end
  return r
end

local function contador(v)
  return touint32(v) % 32
end

function J.band(a, b) return toint32(a) & toint32(b) end
function J.bor(a, b) return toint32(a) | toint32(b) end
function J.bxor(a, b) return toint32(a) ~ toint32(b) end
function J.bnot(a) return toint32(a) ~ -1 end

function J.shl(a, b)
  local x = touint32(a)
  local r = (x << contador(b)) & 0xFFFFFFFF
  if r >= DOS31 then r = r - 4294967296 end
  return r
end

-- Lua desplaza a la derecha como si fuera unsigned: para el `>>` aritmético de
-- JavaScript hay que dividir hacia abajo.
function J.shr(a, b)
  local x = toint32(a)
  local n = contador(b)
  if x < 0 then return math.floor(x / (1 << n)) end
  return x >> n
end

function J.shr32(a, b)
  return touint32(a) >> contador(b)
end

-- ------------------------------------------------------------------- relacionales

--- Devuelve "cadena", a, b cuando las dos primas son cadena; "numero", x, y si no.
local function parPrimas(a, b)
  local pa, pb = primitivo(a, "numero"), primitivo(b, "numero")
  if type(pa) == "table" and pa ~= NULO then pa = J.str(pa) end
  if type(pb) == "table" and pb ~= NULO then pb = J.str(pb) end
  if type(pa) == "string" and type(pb) == "string" then
    return "cadena", pa, pb
  end
  return "numero", J.num(pa), J.num(pb)
end

local function menosNum(x, y)
  if x ~= x then return false end
  if y ~= y then return false end
  if x == INF then return false end
  if y == -INF then return false end
  if x == -INF then return true end
  if y == INF then return true end
  if x == y then return false end
  return x < y
end

--- `<`: ToPrimitive en ambos lados; comparación de cadenas si los dos son cadena.
function J.menor(a, b)
  local clase, x, y = parPrimas(a, b)
  if clase == "cadena" then return x < y end
  return menosNum(x, y)
end

function J.mayor(a, b)
  return J.menor(b, a)
end

function J.menorIg(a, b)
  local clase, x, y = parPrimas(a, b)
  if clase == "cadena" then return not (y < x) end
  if x ~= x or y ~= y then return false end
  return not menosNum(y, x)
end

function J.mayorIg(a, b)
  local clase, x, y = parPrimas(a, b)
  if clase == "cadena" then return not (x < y) end
  if x ~= x or y ~= y then return false end
  return not menosNum(x, y)
end
-- ================================================================================
-- ARREGLOS
-- ================================================================================

local function largo(t)
  return rawget(t, "\1n") or 0
end

local function ponLargo(t, v)
  rawset(t, "\1n", v)
end

--- HUECO de un literal (`[1,,3]`). Es un valor distinto de `undefined`: en
--- JavaScript `1 in [1,,3]` es false y `forEach` no lo visita, pero
--- `[1, undefined, 3]` sí lo tiene y sí lo visita. En Lua los dos son `nil`,
--- así que la diferencia se lleva en el conjunto `\1h` del arreglo y el
--- centinela sólo sirve para que `J.arr` sepa dónde marcarlo.
local HUECO = setmetatable({}, { __name = "hole" })
J.HUECO = HUECO

--- Hueco de un literal, para el código generado: `[1,,3]` → `J.arr(1, J.hueco(), 3)`.
function J.hueco()
  return HUECO
end

local function huecosDe(t)
  local h = rawget(t, "\1h")
  if h == nil then
    h = {}
    rawset(t, "\1h", h)
  end
  return h
end

--- ¿La ranura `i` está VACÍA? (`i in a` da false y `forEach` la salta).
local function esHueco(t, i)
  local h = rawget(t, "\1h")
  return h ~= nil and h[i] == true
end
J._esHueco = esHueco

--- ¿La ranura `i` EXISTE? `undefined` es un valor presente (`[undefined]` tiene
--- la ranura 0); el hueco `[1,,3]` no. Es lo que separa `forEach` (salta el
--- hueco y visita el `undefined`) de `Object.keys`.
local function presente(t, i)
  return not esHueco(t, i)
end

local function marcaHueco(t, i)
  huecosDe(t)[i] = true
end

local function quitaHueco(t, i)
  local h = rawget(t, "\1h")
  if h ~= nil then h[i] = nil end
end

--- Marca `[desde, hasta)` como hueco. Lo usa crecer un arreglo de golpe
--- (`a[5] = 1` deja 0..4 vacías) y el `length` que se alarga.
local function marcarRango(t, desde, hasta)
  if hasta <= desde then return end
  local h = huecosDe(t)
  for i = desde, hasta - 1 do h[i] = true end
end

local function limpiarHuecosDesde(t, desde)
  local h = rawget(t, "\1h")
  if h == nil then return end
  for i in pairs(h) do
    if i >= desde then h[i] = nil end
  end
end

--- Largo de un arreglo para el código generado. El campo `n` es INTERNO (Lua
--- indexa desde 0 y necesita el largo aparte) y no debe verse como propiedad
--- JavaScript: `arr.n` vale `undefined` en JS. El traductor escribe `J.largo(x)`.
function J.largo(t)
  return largo(t)
end

--- `J.arr(v1, v2, …)` — arreglo JavaScript. Un `nil` es `undefined` PRESENTE
--- (`[undefined]` tiene la ranura 0 y `Object.keys` la ve); el hueco de
--- `[1,,3]` llega como `J.hueco()` y se marca aparte, porque en Lua los dos
--- son el mismo `nil`.
function J.arr(...)
  local t = setmetatable({}, ARRA)
  local cnt = select("#", ...)
  local n = 0
  local hs = nil
  for i = 1, cnt do
    local v = select(i, ...)
    if getmetatable(v) == DESPL then
      local items = J.iterador(rawget(v, "val"), rawget(v, "texto"), rawget(v, "ruta"))
      for k = 0, largo(items) - 1 do
        if esHueco(items, k) then
          hs = hs or huecosDe(t); hs[n] = true
        else
          rawset(t, n, rawget(items, k))
        end
        n = n + 1
      end
    elseif v == HUECO then
      hs = hs or huecosDe(t); hs[n] = true
      n = n + 1
    else
      rawset(t, n, v)
      n = n + 1
    end
  end
  ponLargo(t, n)
  return t
end

--- Desde una tabla Lua 1-based (uso interno del propio prelude).
function J.arrDe(t)
  local r = setmetatable({}, ARRA)
  local n = 0
  while rawget(t, n + 1) ~= nil do
    rawset(r, n, rawget(t, n + 1))
    n = n + 1
  end
  ponLargo(r, n)
  return r
end

--- Arreglo JavaScript a partir de una tabla Lua 1-based dada por el usuario.
function J.lista(t)
  return J.arrDe(t)
end

-- ------------------------------------------------------- envoltorios de `...`

--- Texto que V8 pone en el `TypeError` cuando algo no es iterable. Hay TRES
--- rutas en el motor, y el texto cambia con ellas:
---
---  · protocolo de iteración (`for…of`, `[...v]`, desestructuración): el
---    `CallPrinter` localiza el nodo y da «<texto> is not iterable». El texto es
---    el de `textoDeLlamada` del emisor (plegado de constantes incluido), y una
---    llamada que no es función da «… is not a function or its return value is
---    not iterable».
---  · `...` que NO es el último argumento: el motor empuja el iterador sin
---    consultar `Symbol.iterator` y el mensaje es «<tipo> <valor> is not
---    iterable (cannot read property Symbol(Symbol.iterator))», con el valor
---    formateado como `BuildDefaultCallSite` (un `null` sale «object null», un
---    arreglo/objeto «object» a secas).
---  · `...` ÚLTIMO argumento: `CallWithSpread` sí consulta la propiedad, y si no
---    es función el mensaje es la constante «Spread syntax requires
---    ...iterable[Symbol.iterator] to be a function»; si el valor es
---    `null`/`undefined` ni siquiera llega ahí y dice «<texto> is not iterable
---    (cannot read property null)».
---
--- `texto` es lo que imprimiría el `CallPrinter` para la expresión del `...`
--- (lo calcula `src/jsCallText.ts`); se guarda en el envoltorio porque en Lua el
--- valor ya no lleva esa información.
function J.noIterable(v, texto, ruta)
  -- `J.NULO` y no `JNULO`: la tabla de `null` se declara más abajo y una
  -- referencia adelantada en Lua resuelve a un GLOBAL (`nil`), así que la
  -- comparación no distinguía `null` de un valor cualquiera.
  local nulo = (v == J.NULO)
  if ruta == "final" then
    if v ~= nil and not nulo then
      return J._lanzaTypeError("Spread syntax requires ...iterable[Symbol.iterator] to be a function")
    end
    local prop = (v == nil) and "undefined" or "null"
    return J._lanzaTypeError(texto .. " is not iterable (cannot read property " .. prop .. ")")
  end
  if ruta == "resto" then
    -- `BuildDefaultCallSite`: `typeof` y, para los primitivos con valor, el
    -- valor. Un `-0` sale «number 0» (NumberToString), y `undefined` sale tal
    -- cual (sin «object» delante); `null` sí es «object null`.
    local t = J.tipoDe(v)
    local cuerpo = t
    if nulo then
      cuerpo = "object null"
    elseif t == "number" then
      cuerpo = "number " .. J.str(v)
    elseif t == "boolean" then
      cuerpo = "boolean " .. (v and "true" or "false")
    elseif t == "string" then
      cuerpo = 'string "' .. cpSub(v, 0, 100) .. '"'
    end
    return J._lanzaTypeError(cuerpo .. " is not iterable (cannot read property Symbol(Symbol.iterator))")
  end
  -- protocolo normal: «<texto> is not iterable»; si la expresión era una
  -- llamada —el `CallPrinter` la imprime con `(...)`—, V8 usa la variante «… is
  -- not a function or its return value is not iterable» (`for (const x of
  -- o.M())`), porque el error puede venir de la llamada o del valor devuelto.
  if texto ~= nil and texto ~= "" then
    if texto:find("(...)", 1, true) then
      return J._lanzaTypeError(texto .. " is not a function or its return value is not iterable")
    end
    return J._lanzaTypeError(texto .. " is not iterable")
  end
  return J._lanzaTypeError(tostring(v) .. " is not iterable")
end

local function desplaza(v, texto, ruta)
  if getmetatable(v) == DESPL then return v end
  local e = setmetatable({}, DESPL)
  rawset(e, "val", v)
  rawset(e, "texto", texto)
  rawset(e, "ruta", ruta)
  return e
end

local function esDespl(v)
  return type(v) == "table" and getmetatable(v) == DESPL
end

--- `...` dentro de un literal de arreglo: `J.arr(1, J.ext(resto), 3)`.
function J.ext(v, texto)
  return desplaza(v, texto, "protocolo")
end

--- `...` en argumentos de llamada. Devuelve UN valor (no dos): Lua recorta a
--- una sola los valores de un `...` que no va al final de la lista, así que un
--- par `(marcador, arreglo)` se rompería en cuanto hubiera un argumento detrás.
--- El envoltorio se comporta como el arreglo que expande (`#`, índice, métodos)
--- y `J.args` lo despleiega cuando se le pasa la lista entera.
function J.despl(a, texto, ruta)
  return desplaza(a, texto, ruta)
end

--- Apla los envoltorios de `...` de una lista de argumentos de llamada. Si el
--- Lua generado escribe `f(x, J.despl(v), y)`, la llamada correcta es
--- `f(J.args(x, J.despl(v), y))`: devuelve los valores ya extendidos.
function J.args(...)
  -- `function f(...ns)` se traduce por `local ns = J.args(...)`: un arreglo de
  -- JavaScript con índices desde 0 y los envoltorios de `J.despl` aplastados.
  -- Para expandir en una llamada no hace falta: `f(J.despl(v))` ya se expande.
  local cnt = select("#", ...)
  local llano, m = {}, 0
  for i = 1, cnt do
    local v = select(i, ...)
    if type(v) == "table" and getmetatable(v) == DESPL then
      local items = J.iterador(rawget(v, "val"), rawget(v, "texto"), rawget(v, "ruta"))
      for k = 0, largo(items) - 1 do
        m = m + 1
        llano[m] = rawget(items, k)
      end
    else
      m = m + 1
      llano[m] = v
    end
  end
  return J.arr(table.unpack(llano, 1, m))
end

--- Los mismos argumentos, devueltos como valores sueltos para `f(J.argsMulti(...))`.
function J.argsMulti(...)
  local arr = J.args(...)
  local n = largo(arr)
  local out = {}
  for i = 0, n - 1 do out[i + 1] = rawget(arr, i) end
  return table.unpack(out, 1, n)
end

--- Igual que J.args pero devuelve una tabla 1-based con `n` (para guardarla).
function J.argsTabla(...)
  local cnt = select("#", ...)
  local out = {}
  local n = 0
  for i = 1, cnt do
    local v = select(i, ...)
    if getmetatable(v) == DESPL then
      local items = J.iterador(rawget(v, "val"), rawget(v, "texto"), rawget(v, "ruta"))
      for k = 0, largo(items) - 1 do n = n + 1; out[n] = rawget(items, k) end
    else
      n = n + 1
      out[n] = v
    end
  end
  out.n = n
  return out
end

-- ------------------------------------------------------------------ iteradores

-- JavaScript distingue NaN como clave de Map (SameValueZero) y Lua no puede
-- usar nan como clave recuperable: se normaliza a un centinela.
local NANCLAVE = {}

--- `undefined` y `null` SON claves válidas de `Map`/`Set` en JavaScript, y en
--- Lua `nil` no puede ser clave de una tabla (`table index is nil`). Los dos
--- tienen su centinela: `undefined` = `nil` en este modelo, así que se guarda
--- `NILCLAVE`; `null` ya es `J.NULO` (una tabla) y no hace falta traducirlo.
local NILCLAVE = setmetatable({}, { __name = "undefined" })

local function normaliza(k)
  if k == nil then return NILCLAVE end
  if type(k) == "number" then
    if k ~= k then return NANCLAVE end
    -- `SameValueZero` de `Map`/`Set`: `-0` y `0` son la MISMA clave, y la que
    -- se guarda (y la que se ve en `keys()`/`values()`) es `0`. Sin esto,
    -- `new Set([-2 % 2])` guardaba `-0` y `Object.is([...s][0], -0)` daba true.
    if k == 0 then return 0 end
  end
  return k
end

local function desnormaliza(k)
  if k == NILCLAVE then return nil end
  if k == NANCLAVE then return NAN end
  return k
end

--- El envoltorio de `...` se comporta como el arreglo que expande.
DESPL.__name = "spread"
function DESPL.__index(t, k)
  if k == "length" then return largo(J.iterador(rawget(t, "val"))) end
  return J.prop(J.iterador(rawget(t, "val")), k)
end
function DESPL.__len(t)
  return largo(J.iterador(rawget(t, "val")))
end

--- `J.iterador(v)`: arreglo → el mismo; cadena → arreglo de caracteres;
--- `Map` → arreglo de entradas; `Set` → arreglo de valores. Lo demás es el
--- error de JavaScript «is not iterable».
function J.iterador(v, texto, ruta)
  if type(v) == "table" then
    local m = getmetatable(v)
    if m == ARRA then return v end
    if m == DESPL then
      return J.iterador(rawget(v, "val"), texto or rawget(v, "texto"), ruta or rawget(v, "ruta"))
    end
    if m == MAPA then
      local orden = rawget(v, "\1ks") or {}
      local vals = rawget(v, "\1vs") or {}
      local r = J.arr()
      for i = 1, #orden do
        if orden[i] ~= BORRADA then
          rawset(r, largo(r), J.arr(desnormaliza(orden[i]), rawget(vals, i)))
          ponLargo(r, largo(r) + 1)
        end
      end
      return r
    end
    if m == SETA then
      local orden = rawget(v, "\1ks") or {}
      local r = J.arr()
      for i = 1, #orden do
        if orden[i] ~= BORRADA then
          rawset(r, largo(r), desnormaliza(orden[i]))
          ponLargo(r, largo(r) + 1)
        end
      end
      return r
    end
  end
  if type(v) == "string" then return cpArreglo(v) end
  -- El texto y la ruta los pone el emisor (`src/jsCallText.ts`): el mensaje de
  -- V8 depende de dónde esté el valor (protocolo de iteración, `...` final o
  -- `...` con algo detrás). Ver `noIterable`.
  return J.noIterable(v, texto, ruta or "protocolo")
end

--- Alias que usa el traductor en `for (const x of …)`: devuelve una FUNCIÓN de
--- Lua, que es lo único que admite el `for` genérico; los índices van desde 0 y
--- el valor es el segundo retorno. Para encadenar métodos (`:map`, `:join`) se
--- usa `J.iterador(v)`, que da la tabla-array correspondiente (Lua no permite
--- ponerle metatabla a una función, así que las dos cosas en un solo valor
--- serían imposibles). Índices desde 0 y el valor como segundo retorno.
function J.it(v)
  local lista = J.iterador(v)
  local n = largo(lista)
  return function(_, i)
    local j = (i == nil) and 0 or (i + 1)
    if j >= n then return nil end
    return j, rawget(lista, j)
  end
end

-- ------------------------------------------------------------------ internos

local function empuja(t, v)
  local n = largo(t)
  if v == HUECO then
    -- Un `empuja(HUECO)` conserva el hueco (`slice`, `concat`, `map`).
    marcaHueco(t, n)
  elseif v ~= nil then
    rawset(t, n, v)
  end
  ponLargo(t, n + 1)
end

--- Lista 1-based con los envoltorios de `...` ya extendidos (la usan `Math.max`,
--- `push`, `J.arr`, …).
function J._varargs(...)
  local cnt = select("#", ...)
  local out, m = {}, 0
  for i = 1, cnt do
    local v = select(i, ...)
    if getmetatable(v) == DESPL then
      local items = J.iterador(rawget(v, "val"), rawget(v, "texto"), rawget(v, "ruta"))
      for k = 0, largo(items) - 1 do
        m = m + 1
        out[m] = rawget(items, k)
      end
    else
      m = m + 1
      out[m] = v
    end
  end
  -- El tope va aparte: `out[#out + 1] = nil` no avanza y `#out` se queda corto,
  -- así que `Math.max(1, undefined)` perdía el `undefined` —que es NaN— y daba
  -- 1 donde Node da NaN. Los llamadores piden `local vs, cnt = J._varargs(...)`.
  return out, m
end

local function desdeVarargs(...)
  local r = J.arr()
  local vs, cnt = J._varargs(...)
  for i = 1, cnt do empuja(r, vs[i]) end
  return r
end

--- `ToIntegerOrInfinity` del estándar.
function J._enteroInf(v)
  if v == nil then return 0 end
  local x = J.num(v)
  if x ~= x then return 0 end
  if x == INF then return INF end
  if x == -INF then return -INF end
  return (x >= 0 and math.floor(x) or math.ceil(x)) * 1.0
end

local enteroInf = J._enteroInf

--- Entero de índice: `nan`→0, negativos cuentan desde el final, se recorta.
local function indiceRel(v, n, porDefecto)
  if v == nil then return porDefecto end
  local x = enteroInf(v)
  if x == INF then return n end
  if x == -INF then return 0 end
  if x < 0 then
    x = n + x
    if x < 0 then x = 0 end
  end
  if x > n then x = n end
  return canon(x)
end

local function enteroClampNum(x)
  if x ~= x then return nil end
  if x < 0 then return nil end
  if x == INF then return nil end
  if math.floor(x) ~= x then return nil end
  if x >= LIM_CANAL then return nil end
  return canon(x)
end


-- ================================================================================
-- MARCOS DE MÉTODO (lo usa el enlazador de `__index` y `J.SUPER`)
-- ================================================================================

local REG_F = setmetatable({}, { __mode = "k" })   -- propiedades de una función
local CLASE = setmetatable({}, { __mode = "k" })   -- clase → { base = … }
local MARCA = setmetatable({}, { __mode = "k" })   -- función → clase donde está definida
ES_CLASE = function(v)
  return type(v) == "table" and CLASE[v] ~= nil
end
--- Busca un método estático en la cadena de clases. Se rellena más abajo,
--- cuando existe `ESTATICOS`; se declara aquí porque `J.prop` lo consulta y un
--- `local` de más abajo no se vería desde arriba.
local estaticoDe
local METODOS, NOMBRE_CLASE
local PILA = {}                                    -- marcos de método (para J.SUPER)
local JNULO = NULO

-- Aridad de JavaScript de las funciones del prelude. `Function.length` no se
-- puede deducir de una función Lua: el traductor pone el receptor delante y
-- `…` no lleva cuenta. Se declara aquí (y `debug.getinfo` cubre lo demás).
local ARIDAD = setmetatable({}, { __mode = "k" })
J._aridad = ARIDAD

--- Funciones que **no** esperan receptor. En JavaScript `{ g: f }.g(3)` llama a
--- `f` con `this` = el objeto, pero una función normal que no usa `this` no lo
--- mira: sus argumentos empiezan en el primero. El Lua generado pasa el
--- receptor SIEMPRE (`J.met(o,"m")(o, 3)`), y sin esta marca el `3` entraba como
--- `self` y el parámetro quedaba `nil` (`p.g(3)` daba `NaN`). El emisor marca
--- con `J.sinReceptor` las funciones cuya cabecera no lleva `self`, y la llamada
--- de método lo consulta. Es un registro aparte y no un valor de `MARCA` porque
--- `MARCA` significa «método de la clase C» para `super` y la inspección.
-- En `J` y no en un `local`: el chunk está en el tope de 200 locales activos.
J._sinReceptor = setmetatable({}, { __mode = "k" })
function J.sinReceptor(f)
  if type(f) == "function" then J._sinReceptor[f] = true end
  return f
end
function J.esSinReceptor(f) return J._sinReceptor[f] == true end

local function marcoPone(clase, self)
  PILA[#PILA + 1] = { clase = clase, self = self }
  return #PILA
end

local function marcoQuita(i)
  if PILA[i] ~= nil then PILA[i] = nil end
  while #PILA > 0 and PILA[#PILA] == nil do
    table.remove(PILA)
  end
end

--- Llama a un método con el marco activo (lo que usa `J.SUPER`).
local function correMarco(f, clase, self, ...)
  local i = marcoPone(clase, self)
  local r = table.pack(pcall(f, self, ...))
  marcoQuita(i)
  if not r[1] then error(r[2], 0) end
  return table.unpack(r, 2, r.n)
end

--- Enlaza el receptor a un método. Admite las dos formas de Lua: `a.map(f)`
--- (punto: el prelude añade el receptor) y `a:map(f)` (dos puntos: ya viene,
--- se reconoce porque el primer argumento ES el receptor). LÍMITE: pasar el
--- propio receptor como primer argumento (`a.push(a)`) se toma por `a:push()`.
local function ligador(f, receptor, clase)
  if clase == nil then
    return function(...)
      if select("#", ...) > 0 and select(1, ...) == receptor then return f(...) end
      return f(receptor, ...)
    end
  end
  return function(...)
    if select("#", ...) > 0 and select(1, ...) == receptor then
      return correMarco(f, clase, ...)
    end
    return correMarco(f, clase, receptor, ...)
  end
end

local function enlazada(f, receptor, clase)
  return ligador(f, receptor, clase)
end


-- ------------------------------------------------------- metatabla de arreglos

local MET_ARR = {}

--- `__index` de un arreglo: `length`, los métodos de `J.ARRA` (enlazados, para
--- que `a.map(f)` funcione tal cual) y las propiedades propias.
function ARRA.__index(t, k)
  if k == "length" then return largo(t) end
  local m = MET_ARR[k]
  if m ~= nil then return ligador(m, t, nil) end
  -- El largo interno vive en la clave `\1n` (no en `n`) precisamente para que
  -- `a.n` sea la propiedad de JavaScript que el programa puso, o `undefined`.
  -- `a[-1]` y `a["-1"]` son la misma propiedad en JavaScript; se guarda como
  -- texto (ver `ARRA.__newindex`), así que la lectura numérica se convierte.
  if type(k) == "number" then
    local vn = rawget(t, numAstr(canon(k)))
    if vn ~= nil then return vn end
  end
  local v = rawget(t, k)
  if v ~= nil then return v end
  if getmetatable(t) == DESPL then
    -- un envoltorio de `...` se comporta como el arreglo que expande
    local inner = rawget(t, "val")
    if inner ~= nil then return J.prop(inner, k) end
  end
  return nil
end

--- `__newindex` de un arreglo: mantiene `n` al día y traduce `a.length = k`.
function ARRA.__newindex(t, k, v)
  if congelado(t) then return end
  if k == "length" then
    local n = largo(t)
    if v == nil then v = 0 end
    local nuevo = enteroClampNum(J.num(v))
    if nuevo == nil then
      return J._lanzaTypeError("Invalid array length")
    end
    if nuevo < n then
      for i = nuevo, n - 1 do rawset(t, i, nil) end
      limpiarHuecosDesde(t, nuevo)
    elseif nuevo > n then
      -- `a.length = 5` crea ranuras VACÍAS, no `undefined`.
      marcarRango(t, n, nuevo)
    end
    rawset(t, "\1n", nuevo)
    return
  end
  if esIndiceNum(k) then
    local i = indiceNum(k)
    local n = largo(t)
    if i > n then marcarRango(t, n, i) end
    quitaHueco(t, i)
    rawset(t, i, v)
    if i + 1 > n then rawset(t, "\1n", i + 1) end
    return
  end
  -- Propiedad extra (no índice de arreglo). La clave numérica se guarda en su
  -- forma de texto, como en un objeto: en JavaScript `a[-1]` y `a["-1"]` son la
  -- MISMA propiedad, y con la clave cruda `a["-1"]` leía `nil`.
  if type(k) == "number" then k = numAstr(canon(k)) end
  if v == nil then
    rawset(t, k, nil)
    ordenQuita(t, k)
    return
  end
  -- va en orden de inserción, como en JavaScript
  if rawget(t, k) == nil then ordenAade(t, k) end
  rawset(t, k, v)
end

function ARRA.__len(t)
  return largo(t)
end

function ARRA.__eq(a, b)
  return rawequal(a, b)
end

-- ---------------------------------------------------------------- join / toString

--- `join` interno, también usado por `String(arreglo)` y por `+`.
---
--- Un arreglo que se contiene a sí mismo da "" en su hueco: Node lo corta así
--- (`var a = []; a[0] = a; a.join(",")` es "") en vez de recurrir sin fin.
--- Aquí `J.str` del elemento vuelve a entrar en `_join` del MISMO arreglo, así
--- que se marca el que está en curso.
function J._join(t, sep)
  -- el registro vive en `J` y no en un `local` nuevo: el chunk ya está en el
  -- tope de 200 locales activos de Lua («too many local variables»).
  local curso = J._joinCurso
  if curso == nil then
    curso = setmetatable({}, { __mode = "k" })
    J._joinCurso = curso
  end
  if curso[t] then return "" end
  curso[t] = true
  local n = largo(t)
  local partes = {}
  for i = 0, n - 1 do
    local v = rawget(t, i)
    if v == nil or v == NULO then
      partes[#partes + 1] = ""
    else
      partes[#partes + 1] = J.str(v)
    end
  end
  curso[t] = nil
  return table.concat(partes, sep)
end

function MET_ARR.toString(t)
  return J._join(t, ",")
end

function MET_ARR.join(t, sep)
  if sep == nil then sep = "," end
  return J._join(t, J.str(sep))
end

-- ---------------------------------------------------------------- pila y cola

function MET_ARR.push(t, ...)
  local items = desdeVarargs(...)
  for i = 0, largo(items) - 1 do empuja(t, rawget(items, i)) end
  return largo(t)
end

function MET_ARR.pop(t)
  local n = largo(t)
  if n <= 0 then return nil end
  local v = rawget(t, n - 1)
  rawset(t, n - 1, nil)
  quitaHueco(t, n - 1)
  ponLargo(t, n - 1)
  return v
end

function MET_ARR.shift(t)
  local n = largo(t)
  if n <= 0 then return nil end
  local v = rawget(t, 0)
  local h = rawget(t, "\1h")
  local nuevoH = nil
  for i = 1, n - 1 do
    rawset(t, i - 1, rawget(t, i))
    if h ~= nil and h[i] == true then
      nuevoH = nuevoH or {}
      nuevoH[i - 1] = true
    end
  end
  rawset(t, n - 1, nil)
  if nuevoH ~= nil then rawset(t, "\1h", nuevoH) else rawset(t, "\1h", nil) end
  ponLargo(t, n - 1)
  return v
end

function MET_ARR.unshift(t, ...)
  local items = desdeVarargs(...)
  local k = largo(items)
  local n = largo(t)
  local h = rawget(t, "\1h")
  local nuevoH = nil
  for i = n - 1, 0, -1 do
    rawset(t, i + k, rawget(t, i))
    if h ~= nil and h[i] == true then
      nuevoH = nuevoH or {}
      nuevoH[i + k] = true
    end
  end
  for i = 0, k - 1 do
    rawset(t, i, rawget(items, i))
    if esHueco(items, i) then
      nuevoH = nuevoH or {}
      nuevoH[i] = true
    end
  end
  rawset(t, "\1h", nuevoH)
  ponLargo(t, n + k)
  return n + k
end

--- `flat([profundidad])`: aplana subarreglos (por índice, como JavaScript).
function MET_ARR.flat(t, profundidad)
  local d = (profundidad == nil) and 1 or enteroInf(profundidad)
  local r = J.arr()
  local function meter(x, nivel)
    if nivel > 0 and type(x) == "table" and (getmetatable(x) == ARRA or J.esMapa(x) or J.esSet(x)) then
      local items = J.iterador(x)
      for i = 0, largo(items) - 1 do meter(rawget(items, i), nivel - 1) end
    else
      empuja(r, x)
    end
  end
  local n = largo(t)
  for i = 0, n - 1 do
    if presente(t, i) then meter(rawget(t, i), d) end
  end
  return r
end

--- `flatMap(f)`: `map` + `flat(1)`.
function MET_ARR.flatMap(t, fn, esto)
  J._callback(fn)
  local m = MET_ARR.map(t, fn, esto)
  return MET_ARR.flat(m, 1)
end

--- `copyWithin(destino, inicio[, hasta])`.
function MET_ARR.copyWithin(t, destino, inicio, hasta)
  local n = largo(t)
  local function ent(v, pred)
    if v == nil then return pred end
    local x = enteroInf(v)
    if x ~= x then return 0 end
    if x < 0 then x = n + x end
    if x < 0 then x = 0 elseif x > n then x = n end
    return x
  end
  local d = ent(destino, 0)
  local i = ent(inicio, d)
  local f = (hasta == nil) and n or ent(hasta, n)
  local cuenta = math.min(f - i, n - d)
  if cuenta <= 0 then return t end
  local copia = {}
  for k = 0, cuenta - 1 do copia[k] = rawget(t, i + k) end
  for k = 0, cuenta - 1 do
    if copia[k] == nil then
      rawset(t, tostring(d + k), nil)
    else
      rawset(t, d + k, copia[k])
    end
  end
  return t
end

function MET_ARR.keys(t)
  local r = J.arr()
  for i = 0, largo(t) - 1 do empuja(r, i) end
  return r
end

function MET_ARR.values(t)
  -- `values()` SÍ recorre los huecos: da `undefined` por cada uno.
  local r = J.arr()
  for i = 0, largo(t) - 1 do empuja(r, rawget(t, i)) end
  return r
end

function MET_ARR.entries(t)
  local r = J.arr()
  for i = 0, largo(t) - 1 do empuja(r, J.arr(i, rawget(t, i))) end
  return r
end

function MET_ARR.findLast(t, fn, esto)
  J._callback(fn)
  local callback = (esto == nil) and fn or function(v, i, a) return fn(esto, v, i, a) end
  for i = largo(t) - 1, 0, -1 do
    local el = J.at(t, i)
    if callback(el, i, t) == true then return el end
  end
  return nil
end

function MET_ARR.findLastIndex(t, fn, esto)
  J._callback(fn)
  local callback = (esto == nil) and fn or function(v, i, a) return fn(esto, v, i, a) end
  for i = largo(t) - 1, 0, -1 do
    if callback(J.at(t, i), i, t) == true then return i end
  end
  return -1
end

function MET_ARR.concat(t, ...)
  local r = J.arr()
  for i = 0, largo(t) - 1 do
    if esHueco(t, i) then empuja(r, HUECO) else empuja(r, rawget(t, i)) end
  end
  local cnt = select("#", ...)
  for i = 1, cnt do
    local v = select(i, ...)
    if getmetatable(v) == DESPL then
      local items = J.iterador(rawget(v, "val"))
      for k = 0, largo(items) - 1 do
        if esHueco(items, k) then empuja(r, HUECO) else empuja(r, rawget(items, k)) end
      end
    elseif J.esArreglo(v) then
      for k = 0, largo(v) - 1 do
        if esHueco(v, k) then empuja(r, HUECO) else empuja(r, rawget(v, k)) end
      end
    else
      empuja(r, v)
    end
  end
  return r
end

function MET_ARR.slice(t, ini, fin)
  local n = largo(t)
  local a = indiceRel(ini, n, 0)
  local b = (fin == nil) and n or indiceRel(fin, n, n)
  local r = J.arr()
  if b > a then
    local h = nil
    for i = a, b - 1 do
      if esHueco(t, i) then
        h = h or huecosDe(r); h[i - a] = true
      else
        rawset(r, i - a, rawget(t, i))
      end
    end
    ponLargo(r, b - a)
  end
  return r
end

function MET_ARR.splice(t, ini, cuantos, ...)
  local n = largo(t)
  local a = indiceRel(ini, n, 0)
  a = canon(a)
  local del
  if cuantos == nil then
    del = n - a
  else
    del = enteroInf(cuantos)
    if del == INF then del = n - a end
    if del == -INF then del = 0 end
    if del < 0 then del = 0 end
    if del > n - a then del = n - a end
    del = math.floor(del)
  end
  local sacados = J.arr()
  for i = 0, del - 1 do rawset(sacados, i, rawget(t, a + i)) end
  ponLargo(sacados, del)
  local items = desdeVarargs(...)
  local k = largo(items)
  local nuevos = {}
  for i = 0, a - 1 do nuevos[#nuevos + 1] = rawget(t, i) end
  for i = 0, k - 1 do nuevos[#nuevos + 1] = rawget(items, i) end
  for i = a + del, n - 1 do nuevos[#nuevos + 1] = rawget(t, i) end
  for i = 0, n - 1 do rawset(t, i, nil) end
  for i = 1, #nuevos do rawset(t, i - 1, nuevos[i]) end
  ponLargo(t, #nuevos)
  return sacados
end
-- ------------------------------------------------------------------ búsqueda

function MET_ARR.indexOf(t, buscado, desde)
  local n = largo(t)
  if n == 0 then return -1 end
  local i = enteroInf(desde)
  if i == -INF then i = 0 end
  if i == INF then return -1 end
  if i < 0 then i = n + i; if i < 0 then i = 0 end end
  i = math.floor(i)
  for k = i, n - 1 do
    if presente(t, k) and J.eq(rawget(t, k), buscado) then return k end
  end
  return -1
end

function MET_ARR.lastIndexOf(t, buscado, desde)
  local n = largo(t)
  if n == 0 then return -1 end
  local i
  if desde == nil then i = n - 1 else
    i = enteroInf(desde)
    if i == INF then i = n - 1 end
    if i == -INF then return -1 end
    if i < 0 then i = n + i end
  end
  if i >= n then i = n - 1 end
  i = math.floor(i)
  for k = i, 0, -1 do
    if presente(t, k) and J.eq(rawget(t, k), buscado) then return k end
  end
  return -1
end

function MET_ARR.includes(t, v, desde)
  local n = largo(t)
  local i = enteroInf(desde)
  if i == -INF then i = 0 end
  if i == INF then return false end
  if i < 0 then i = n + i; if i < 0 then i = 0 end end
  i = math.floor(i)
  for k = i, n - 1 do
    local x = rawget(t, k)
    if x == v then return true end
    -- Un hueco es `undefined` para `includes` (`[,].includes(undefined)` es
    -- true) y también para `indexOf`, que lo devuelve como `-1` porque
    -- `includes` usa SameValueZero e `indexOf` usa igualdad estricta.
    if x ~= nil and v ~= nil and J.eq(x, v) then return true end
  end
  return false
end

function MET_ARR.at(t, i)
  local n = largo(t)
  local k = enteroInf(i)
  if k == INF or k == -INF then return nil end
  k = math.floor(k)
  if k < 0 then k = n + k end
  if k < 0 or k >= n then return nil end
  return rawget(t, k)
end

-- -------------------------------------------------------------- recorridos

function MET_ARR.forEach(t, fn, este)
  J._callback(fn)
  local n = largo(t)
  for i = 0, n - 1 do
    local v = rawget(t, i)
    if presente(t, i) then                        -- los huecos se saltan, como en JS
      if este ~= nil then fn(v, i, t, este) else fn(v, i, t) end
    end
  end
  return nil
end

function MET_ARR.map(t, fn, este)
  J._callback(fn)
  local n = largo(t)
  local r = J.arr()
  local h = nil
  for i = 0, n - 1 do
    if presente(t, i) then
      local s
      if este ~= nil then s = fn(rawget(t, i), i, t, este) else s = fn(rawget(t, i), i, t) end
      if s == HUECO then
        h = h or huecosDe(r); h[i] = true
      else
        rawset(r, i, s)
      end
    else
      -- el hueco se conserva como hueco, no se convierte en `undefined`
      h = h or huecosDe(r); h[i] = true
    end
  end
  ponLargo(r, n)
  return r
end

function MET_ARR.filter(t, fn, este)
  J._callback(fn)
  local n = largo(t)
  local r = J.arr()
  for i = 0, n - 1 do
    local v = rawget(t, i)
    if presente(t, i) then
      local ok
      if este ~= nil then ok = fn(v, i, t, este) else ok = fn(v, i, t) end
      if J.t(ok) then empuja(r, v) end
    end
  end
  return r
end

function MET_ARR.some(t, fn, este)
  J._callback(fn)
  for i = 0, largo(t) - 1 do
    local v = rawget(t, i)
    if presente(t, i) then
      local ok = (este ~= nil) and fn(v, i, t, este) or fn(v, i, t)
      if J.t(ok) then return true end
    end
  end
  return false
end

function MET_ARR.every(t, fn, este)
  J._callback(fn)
  for i = 0, largo(t) - 1 do
    local v = rawget(t, i)
    if presente(t, i) then
      local ok = (este ~= nil) and fn(v, i, t, este) or fn(v, i, t)
      if not J.t(ok) then return false end
    end
  end
  return true
end

function MET_ARR.find(t, fn, este)
  J._callback(fn)
  for i = 0, largo(t) - 1 do
    local v = rawget(t, i)
    if presente(t, i) then
      local ok = (este ~= nil) and fn(v, i, t, este) or fn(v, i, t)
      if J.t(ok) then return v end
    end
  end
  return nil
end

function MET_ARR.findIndex(t, fn, este)
  J._callback(fn)
  for i = 0, largo(t) - 1 do
    local v = rawget(t, i)
    if presente(t, i) then
      local ok = (este ~= nil) and fn(v, i, t, este) or fn(v, i, t)
      if J.t(ok) then return i end
    end
  end
  return -1
end

function MET_ARR.reduce(t, fn, ini)
  local n = largo(t)
  local i = 0
  local acc
  if ini == nil then
    -- sin valor inicial: la primera entrada PRESENTE es el acumulador
    while i < n and not presente(t, i) do i = i + 1 end
    if i >= n then return J._lanzaTypeError("Reduce of empty array with no initial value") end
    acc = rawget(t, i)
    i = i + 1
  else
    acc = ini
  end
  while i < n do
    if presente(t, i) then acc = fn(acc, rawget(t, i), i, t) end
    i = i + 1
  end
  return acc
end

function MET_ARR.reduceRight(t, fn, ini)
  local n = largo(t)
  local i = n - 1
  local acc
  if ini == nil then
    while i >= 0 and not presente(t, i) do i = i - 1 end
    if i < 0 then return J._lanzaTypeError("Reduce of empty array with no initial value") end
    acc = rawget(t, i)
    i = i - 1
  else
    acc = ini
  end
  while i >= 0 do
    if presente(t, i) then acc = fn(acc, rawget(t, i), i, t) end
    i = i - 1
  end
  return acc
end

function MET_ARR.reverse(t)
  local n = largo(t)
  local i, j = 0, n - 1
  while i < j do
    local a, b = rawget(t, i), rawget(t, j)
    rawset(t, i, b)
    rawset(t, j, a)
    i, j = i + 1, j - 1
  end
  return t
end

function MET_ARR.fill(t, v, ini, fin)
  local n = largo(t)
  local a = indiceRel(ini, n, 0)
  local b = (fin == nil) and n or indiceRel(fin, n, n)
  for i = a, b - 1 do
    quitaHueco(t, i)
    rawset(t, i, v)
  end
  return t
end
-- ---------------------------------------------------------------------- orden

local AUSENTE = setmetatable({}, { __name = "undefined" })

--- `table.sort` de Lua no es estable; el de JavaScript sí, así que mergesort
--- de abajo arriba (sin recursion: no gasta pila).
local function ordenaEstable(s, n, antes)
  if n < 2 then return end
  local tmp = {}
  local w = 1
  while w < n do
    for left = 1, n, 2 * w do
      local mid = left + w
      if mid > n + 1 then mid = n + 1 end
      local right = left + 2 * w
      if right > n + 1 then right = n + 1 end
      local i, j, k = left, mid, left
      while i < mid and j < right do
        if antes(s[i], s[j]) <= 0 then
          tmp[k] = s[i]
          i = i + 1
        else
          tmp[k] = s[j]
          j = j + 1
        end
        k = k + 1
      end
      while i < mid do tmp[k] = s[i] i = i + 1 k = k + 1 end
      while j < right do tmp[k] = s[j] j = j + 1 k = k + 1 end
    end
    for i = 1, n do s[i] = tmp[i] end
    w = w * 2
  end
end

--- `undefined` explícito dentro de un `sort`. En JavaScript el orden por
--- defecto lo manda al final igual que un hueco, y el comparador tampoco llega
--- a verlo; la diferencia es al escribir de vuelta: el hueco queda ausente y el
--- `undefined` queda presente.
local INDEFINIDO = setmetatable({}, { __name = "undefined" })

local function esFinal(v)
  return v == AUSENTE or v == INDEFINIDO
end

local function antesPorCadena(a, b)
  if esFinal(a) then
    if esFinal(b) then return 0 end
    return 1
  end
  if esFinal(b) then return -1 end
  local x, y = J.str(a), J.str(b)
  if x == y then return 0 end
  return x < y and -1 or 1
end

local function antesPorComparador(fn)
  -- El comparador de JavaScript NO se llama con `undefined` ni con huecos: la
  -- especificación los aparta al final antes de ordenar. Llamarlo con `nil` (lo
  -- que hacía antes) hacía que un comparador que devuelve 0 dejara el hueco al
  -- principio: `[, 0, "a"].sort((x,y)=>0)` imprimía el hueco delante.
  return function(a, b)
    if esFinal(a) then
      if esFinal(b) then return 0 end
      return 1
    end
    if esFinal(b) then return -1 end
    local v = J.num(fn(a, b))
    if v ~= v then return 0 end       -- NaN se toma como +0
    if v < 0 then return -1 end
    if v > 0 then return 1 end
    return 0
  end
end

function MET_ARR.sort(t, cmp)
  local n = largo(t)
  if cmp ~= nil and type(cmp) ~= "function" then
    return J._lanzaTypeError("Compare must be a function")
  end
  -- Los huecos no se ordenan: van al final, y en su orden original. `AUSENTE`
  -- los representa en el mergesort; la marca `h` se rehace al volver.
  local s = {}
  -- `rawget(t, i) or AUSENTE` era un error: `false` es un valor y el `or` lo
  -- convertía en hueco, así que `[, false, true].sort()` perdía el `false`.
  -- El hueco se reconoce por la marca `\1h`, no por ser falsy; un `nil` sin
  -- marca es un `undefined` explícito y va al final igualmente.
  local marca = rawget(t, "\1h")
  for i = 0, n - 1 do
    local v = rawget(t, i)
    if v == nil then
      v = (marca ~= nil and marca[i]) and AUSENTE or INDEFINIDO
    end
    s[i + 1] = v
  end
  local antes = cmp and antesPorComparador(cmp) or antesPorCadena
  ordenaEstable(s, n, antes)
  local huecos = nil
  for i = 0, n - 1 do
    local v = s[i + 1]
    if v == AUSENTE then
      rawset(t, i, nil)
      huecos = huecos or {}
      huecos[i] = true
    elseif v == INDEFINIDO then
      rawset(t, i, nil)
    else
      rawset(t, i, v)
    end
  end
  rawset(t, "\1h", huecos)
  return t
end

-- `J.rest(a, desde)`: arreglo nuevo desde un índice (rest en desestructuración).
function J.rest(a, desde)
  if a == nil then return J.arr() end
  local items = J.iterador(a)
  local d = enteroInf(desde)
  if d == -INF then d = 0 end
  if d == INF then return J.arr() end
  d = math.floor(d)
  if d < 0 then d = 0 end
  local r = J.arr()
  local n = largo(items)
  for i = d, n - 1 do empuja(r, rawget(items, i)) end
  return r
end

-- ================================================================================
-- OBJETOS Y PROPIEDADES
-- ================================================================================

local OBJETO_MT

--- En JavaScript `undefined` es un VALOR: `{k: undefined}` tiene la propiedad
--- «k», `o.z = undefined` la crea, y `"k" in o` es true; sólo `delete` la
--- quita. En Lua `undefined` es `nil`, y una clave con `nil` no existe. Se
--- apunta la clave en `\1u` para no perder esa diferencia (es el mismo recurso
--- que la marca `\1h` de los huecos de un arreglo).
local function marcaPresente(o, k)
  local u = rawget(o, PRESENTE)
  if u == nil then
    u = {}
    rawset(o, PRESENTE, u)
  end
  u[k] = true
end

local function quitaPresente(o, k)
  local u = rawget(o, PRESENTE)
  if u ~= nil then u[k] = nil end
end

local function esPresente(o, k)
  local u = rawget(o, PRESENTE)
  return u ~= nil and u[k] == true
end

--- Escritura propia en un objeto, con seguimiento de orden.
local function escribeClave(o, k, v)
  if congelado(o) then return nil end          -- objeto congelado: se ignora
  if type(o) == "table" then
    if v == nil then
      -- `undefined` deja la propiedad PRESENTE (sólo `delete` la borra).
      if rawget(o, k) == nil and k ~= ORD and k ~= PRESENTE then ordenAade(o, k) end
      marcaPresente(o, k)
      rawset(o, k, nil)
      return nil
    end
    quitaPresente(o, k)
    if rawget(o, k) == nil and (k ~= ORD and k ~= "\1n") then ordenAade(o, k) end
    if getmetatable(o) == nil then setmetatable(o, OBJETO_MT) end
    rawset(o, k, v)
    return v
  end
  return nil
end

OBJETO_MT = {
  __index = function(o, k)
    -- `o[3]` y `o["3"]` son la misma propiedad en JavaScript; aquí las claves
    -- se guardan ya convertidas, así que sólo hace falta convertir la lectura.
    if type(k) == "number" then
      return rawget(o, numAstr(canon(k)))
    end
    return nil
  end,
  __newindex = function(o, k, v)
    if type(k) == "number" then k = numAstr(canon(k)) end
    if v == nil then
      ordenAade(o, k)
      marcaPresente(o, k)
      rawset(o, k, nil)
      return
    end
    quitaPresente(o, k)
    if rawget(o, k) == nil then ordenAade(o, k) end
    rawset(o, k, v)
  end,
}

--- `J.obj(clave1, valor1, clave2, valor2, …)` — objeto literal de JavaScript.
--- La forma de pares es la única que conserva el orden de inserción que JS
--- observable; también se acepta `J.obj(tablaLua)` (orden arbitrario) y
--- `J.obj(tabla, k, v, …)` para empezar de una base.
function J.obj(...)
  local cnt = select("#", ...)
  local o = setmetatable({}, OBJETO_MT)
  rawset(o, ORD, {})
  local i = 1
  local function copiaFuente(v)
    if getmetatable(v) == ARRA then
      for idx = 0, largo(v) - 1 do
        local kk = tostring(idx)
        ordenAade(o, kk)
        rawset(o, kk, rawget(v, idx))
      end
      return
    end
    -- La clave se lee con `J.prop`, no con `rawget`: en una cadena las
    -- propiedades son sus caracteres y no están en la tabla. `{ ..."ab" }` da
    -- `{ "0": "a", "1": "b" }` y con `rawget` salía vacío.
    for _, k in J.it(J.claves(v)) do
      if type(k) == "number" then k = numAstr(canon(k)) elseif type(k) ~= "string" then k = tostring(k) end
      ordenAade(o, k)
      local vv = J.prop(v, k)
      -- copiar `{...o}` conserva las propiedades con `undefined` (siguen
      -- estando en `Object.keys`): van marcadas con PRESENTE, como en `J.obj`.
      -- Y si el origen PISA un valor anterior con `undefined`, el valor se
      -- borra: `{ a: 1, ...{ a: undefined } }` tiene la `a` presente y con
      -- `undefined`, así que `JSON.stringify` la omite (`{}`) y `o.a` es
      -- undefined. Faltaba el `rawset(o, k, nil)`: quedaba la `a: 1`.
      if vv == nil then
        rawset(o, k, nil)
        marcaPresente(o, k)
      else
        rawset(o, k, vv)
      end
    end
  end
  if cnt == 1 then
    local v = select(1, ...)
    if type(v) == "table" then
      copiaFuente(v)
      return o
    end
  end
  if cnt % 2 == 1 then
    local v = select(1, ...)
    if type(v) == "table" then
      copiaFuente(v)
      i = 2
    end
  end
  while i <= cnt do
    local k = select(i, ...)
    if type(k) == "table" then
      -- Un origen `{...otro}` en medio del literal: el traductor emite
      -- `J.obj(J.extinto(a), "k", v, ...)`, así que una tabla en posición de
      -- clave es una fuente, no una clave. Las claves calculadas llegan ya
      -- convertidas con `J.clave` (ToPropertyKey), así que una tabla aquí sólo
      -- puede ser una fuente.
      copiaFuente(k)
      i = i + 1
    else
      local v = select(i + 1, ...)
      if k ~= nil then
        -- Una clave numérica de un literal (`{ [2.5]: 10 }`) es la propiedad
        -- «2.5» en JavaScript: si se guarda como número, `Object.keys` y
        -- `JSON.stringify` no la ven (el recorrido filtra cadenas) y `o["2.5"]`
        -- da nil. Se guarda ya en su forma de texto, que es la que usa el resto
        -- del prelude para las claves de objeto.
        --
        -- Lo mismo con las demás claves calculadas: `{[false && 3]: true}` tiene
        -- la propiedad «false», y `{[null]: 1, [undefined]: 2}` las propiedades
        -- «null» y «undefined». En Lua una clave booleana vive en el hash sin
        -- ser cadena y el recorrido no la ve: se perdía sin avisar. El
        -- traductor convierte la clave con `J.clave`; esto es sólo el respaldo
        -- por si alguna llega cruda.
        if type(k) ~= "string" and k ~= nil then
          k = J.clave(k)
          if type(k) ~= "string" then k = nil end
        end
        if k ~= nil then ordenAade(o, k) end
        -- `{ do7() {} }` / `{ do7: function () {} }`: en JavaScript la función
        -- anónima hereda el nombre de la clave (`om6.do7.name === "do7"`), y eso
        -- se ve en `console.log`.
        --
        -- OJO: Node SÓLO infiere el nombre cuando el valor es un LITERAL de
        -- función dentro del literal. `{ f31 }` con `f31 = cl29()` deja
        -- `[Function (anonymous)]`, porque ahí sólo se copia una referencia.
        -- Como aquí no se distingue, el nombre lo pone el emisor
        -- (`J.nombraFn` en `fnComoExpr`) y no se inventa a partir de la clave.
        -- (Antes se nombraba siempre, y `console.log({f31})` decía
        -- `[Function: f31]` donde Node dice `[Function (anonymous)]`.)
        if k ~= nil then
          -- `{ w5: undefined }` deja la propiedad PRESENTE (`"w5" in o` es true
          -- y `Object.keys(o)` la lista). Si se hiciera `rawset(o, k, nil)` la
          -- clave desaparecía: en Lua `nil` no es un valor guardable.
          if v == nil then marcaPresente(o, k) else rawset(o, k, v) end
        end
      end
      i = i + 2
    end
  end
  return o
end

--- `ToPropertyKey` de JavaScript: una clave calculada (`o[x]`, `{[x]: 1}`) se
--- convierte en cadena. Sin esto, `{[false && 3]: true}` guardaba la clave
--- booleana en el hash, que el recorrido de propiedades no ve, y la propiedad
--- desaparecía. Los números van por `numAstr` (el formato de JavaScript) y el
--- resto por `ToString`.
function J.clave(k)
  if type(k) == "string" then return k end
  if type(k) == "number" then return numAstr(canon(k)) end
  return J.str(k)
end

--- Claves internas de las tablas del prelude: no son propiedades de JavaScript.
local function noInterna(k)
  if k == "length" or k == "\1n" or k == ORD then return false end
  return string.byte(k, 1) ~= 1 and string.byte(k, 1) ~= 2
end

--- `{ ...resto }` dentro de un literal de objeto: copia cada origen en orden.
--- Acepta varios (`J.extinto(dst, a, b)` = `{...a, ...b}`). Un Map o un Set no
--- aportan nada enumerable, una cadena aporta sus caracteres por índice y un
--- arreglo sus elementos; los números y booleanos no aportan nada, igual que en
--- JavaScript.
function J.extinto(dst, ...)
  local o = dst
  if o == nil then o = J.obj() end
  local cnt = select("#", ...)
  for i = 1, cnt do
    local src = select(i, ...)
    if src ~= nil and src ~= NULO then
      local mt = getmetatable(src)
      if type(src) == "table" and (mt == MAPA or mt == SETA) then
        -- sin propiedades propias enumerables
      elseif type(src) == "table" then
        if mt == ARRA then
          local n = largo(src)
          for j = 0, n - 1 do
            local v = rawget(src, j)
            if v ~= nil then J.escribe(o, j, v) end
          end
          for k, v in pairs(src) do
            if type(k) == "string" and noInterna(k) and not esIndiceNum(k) then
              J.escribe(o, k, v)
            end
          end
        else
          for _, k in J.it(J.claves(src)) do
            local pr = primitivo(k, "string")
            J.escribe(o, pr, J.prop(src, pr))
          end
        end
      elseif type(src) == "string" then
        local nn = utf8.len(src)
        if nn == nil then nn = #src end
        for j = 0, nn - 1 do
          J.escribe(o, j, cpSub(src, j, j + 1))
        end
      end
    end
  end
  return o
end

-- ------------------------------------------------------------------ propiedades

local FN_CRUDA          -- se rellena justo después de `escribeFunc`

local function propFunc(f, k)
  if k == "apply" or k == "call" or k == "bind" then
    return FN_CRUDA[k]
  end
  local t = REG_F[f]
  if k == "length" then
    if t ~= nil then
      local v = rawget(t, "length")
      if v ~= nil then return v end
    end
    local a = ARIDAD[f]
    if a ~= nil then return a end
    local info = type(debug) == "table" and debug.getinfo(f, "u") or nil
    if info ~= nil and not info.isvararg then return info.nparams end
    return 0
  end
  if k == "name" then
    if t ~= nil then
      local v = rawget(t, "name")
      if v ~= nil then return v end
    end
    return ""
  end
  if t == nil then return nil end
  return rawget(t, k)
end

local function escribeFunc(f, k, v)
  local t = REG_F[f]
  if t == nil then
    t = setmetatable({}, OBJETO_MT)
    rawset(t, ORD, {})
    REG_F[f] = t
  end
  escribeClave(t, k, v)
end
NOMBRA_FUNC = escribeFunc

--- `J.fuenteFn(función, "texto fuente")`: el traductor envuelve cada función
--- con esto para que `String(f)` salga como en Node.
function J.fuenteFn(f, fuente)
  FUENTE_FN[f] = fuente
  return f
end

--- `J.fuenteClase(clase, "class A { … }")`: `String(A)` en Node devuelve el
--- texto de la clase, no `[object Object]` (ni `class A {}` sin formato).
function J.fuenteClase(C, fuente)
  FUENTE_CLASE[C] = fuente
  return C
end

--- `f.name = "x"` si la función aún no tiene nombre. Lo emite el traductor tras
--- una declaración de función (`function fn11(){}` → `fn11.name === "fn11"`).
function J.nombraFn(f, nombre)
  if type(f) ~= "function" then return f end
  local ya = propFunc(f, "name")
  if ya == nil or ya == "" then escribeFunc(f, "name", nombre) end
  return f
end

--- `Function.prototype.apply / call / bind`. El Lua generado no modela `this`:
--- el receptor se pasa delante sólo cuando la función es método de clase (lo
--- dice `MARCA`); en el resto de los casos el primer argumento se ignora, que
--- es lo que hace JavaScript cuando la función no usa `this`.
FN_CRUDA = {
  apply = function(f, este, args)
    local lista, n = {}, 0
    if args ~= nil and args ~= NULO then
      local it = J.iterador(args)
      n = largo(it)
      for i = 0, n - 1 do lista[i + 1] = rawget(it, i) end
    end
    if MARCA[f] ~= nil then
      return f(este, table.unpack(lista, 1, n))
    end
    return f(table.unpack(lista, 1, n))
  end,
  call = function(f, este, ...)
    if MARCA[f] ~= nil then return f(este, ...) end
    return f(...)
  end,
  bind = function(f, este, ...)
    local fijos = table.pack(...)
    local cnt = fijos.n
    local cab = {}
    for i = 1, cnt do cab[i] = fijos[i] end
    local ligada = function(...)
      local extra = table.pack(...)
      local m = extra.n
      local args = {}
      for i = 1, cnt do args[i] = cab[i] end
      for i = 1, m do args[cnt + i] = extra[i] end
      if MARCA[f] ~= nil then return f(este, table.unpack(args, 1, cnt + m)) end
      return f(table.unpack(args, 1, cnt + m))
    end
    local largoBase = J.met(f, "length")
    escribeFunc(ligada, "length", math.max(0, J.num(largoBase) - cnt))
    escribeFunc(ligada, "name", "bound " .. J.str(J.met(f, "name")))
    return ligada
  end,
}

function J._propFn(f, k)
  return propFunc(f, k)
end

-- Object literal prototype: bounded own-property method on J.obj. Internal
-- bookkeeping keys are never guest-visible; undefined still counts as an own
-- property, and an own method (including undefined) shadows the inherited one.
function J._plainHasOwnProperty(o, k)
  if type(o) ~= "table" or getmetatable(o) ~= OBJETO_MT then
    return J._lanzaTypeError("hasOwnProperty requires a plain object in this profile")
  end
  k = J.clave(k)
  if string.byte(k, 1) == 1 or string.byte(k, 1) == 2 then return false end
  return rawget(o, k) ~= nil or esPresente(o, k)
end
function J._plainInheritedOwnMethod(o, k)
  return getmetatable(o) == OBJETO_MT and k == "hasOwnProperty" and rawget(o,k) == nil and not esPresente(o,k)
end

--- Lectura de propiedad. `nil` lanza el TypeError de JavaScript.
function J.prop(o, k)
  if o == nil then
    return J._lanzaTypeError("Cannot read properties of undefined (reading '" .. J._claveTexto(k) .. "')")
  end
  if o == JNULO then
    return J._lanzaTypeError("Cannot read properties of null (reading '" .. J._claveTexto(k) .. "')")
  end
  local tk = type(o)
  if tk == "string" then
    if k == "length" then return cpLen(o) end
    if esIndiceNum(k) then return cpEn(o, indiceNum(k)) end
    local m = MET_STR[k]
    if m ~= nil then return function(...) return m(o, ...) end end
    return nil
  end
  if tk == "number" or tk == "boolean" then
    local m = NUMERO[k]
    if m ~= nil then return function(...) return m(o, ...) end end
    return nil
  end
  if tk == "function" then
    return propFunc(o, k)
  end
  local m = getmetatable(o)
  if J._plainInheritedOwnMethod(o,k) then return J._plainHasOwnProperty end
  if m == ARRA then
    if k == "length" then return largo(o) end
    if esIndiceNum(k) then return rawget(o, indiceNum(k)) end
    local v = rawget(o, k)
    if v ~= nil then return v end
    return ARRA.__index(o, k)
  end
  if m == MAPA or m == SETA then
    if k == "size" then return J._tamano(o) end
    local v = rawget(o, k)
    if v ~= nil then return v end
    return (m == MAPA) and MET_MAPA[k] or MET_SETA[k]
  end
  if m == DESPL then
    if k == "length" then return largo(J.iterador(rawget(o, "val"))) end
    return J.prop(J.iterador(rawget(o, "val")), k)
  end
  -- objeto (o instancia de clase): rawget y luego __index natural
  local v = rawget(o, k)
  if v ~= nil then return v end
  if esIndiceNum(k) then
    local n = indiceNum(k)
    v = rawget(o, n)
    if v ~= nil then return v end
    v = rawget(o, numAstr(n))
    if v ~= nil then return v end
  elseif type(k) == "number" then
    v = rawget(o, numAstr(k))
    if v ~= nil then return v end
  end
  -- `A.metodo` leído como propiedad: el estático del registro oculto.
  if CLASE[o] ~= nil then
    local e = estaticoDe(o, k)
    if e ~= nil then return e end
  end
  if m ~= nil then return o[k] end
  return nil
end

--- Acceso con corchetes: mismo reparto, con `i` ya convertido.
function J.at(o, i)
  return J.prop(o, i)
end

--- Escritura con corchetes. Las cadenas lanzan el TypeError de modo estricto.
function J.escribe(o, i, v)
  if o == nil then
    return J._lanzaTypeError("Cannot set properties of undefined (setting '" .. J._claveTexto(i) .. "')")
  end
  if o == JNULO then
    return J._lanzaTypeError("Cannot set properties of null (setting '" .. J._claveTexto(i) .. "')")
  end
  local tk = type(o)
  if tk == "string" then
    -- En modo SUELTO (el que usa Node con un `.js` CommonJS, que es contra lo
    -- que se compara el traductor) escribir en una cadena es un no-op
    -- silencioso: `let s = "x"; s.c = 1` no lanza y `s.c` sigue `undefined`.
    -- En modo estricto sería un TypeError; el traductor no pide `"use strict"`.
    return nil
  end
  if tk == "number" or tk == "boolean" then
    return nil
  end
  if tk == "function" then
    escribeFunc(o, i, v)
    return v
  end
  local m = getmetatable(o)
  if m == ARRA then
    ARRA.__newindex(o, i, v)
    return v
  end
  if m == DESPL then
    return J.escribe(rawget(o, "val"), i, v)
  end
  if m == nil then
    -- Tabla Lua cruda (el traductor emite `{}` para un objeto vacío): no hay
    -- __index que convierta, así que la clave se guarda también en su forma de
    -- JavaScript. `o[5]` y `o["5"]` son la misma propiedad en JS, y el código
    -- generado usa indistintamente una y otra.
    if congelado(o) then return v end
    if type(i) == "number" then
      local txt = numAstr(canon(i))
      if v == nil then
        rawset(o, i, nil)
        rawset(o, txt, nil)
      else
        rawset(o, i, v)
        rawset(o, txt, v)
      end
    else
      rawset(o, i, v)
    end
    return v
  end
  if m == MAPA or m == SETA or m == OBJETO_MT then
    escribeClave(o, i, v)
    return v
  end
  -- instancia de clase / tabla con metatabla propia. `this.x = undefined`
  -- deja la propiedad PRESENTE (Node la lista en `Object.keys`), y este camino
  -- lo usa el constructor de clase (`J.escribe(self, "mm7", nil)`), que con un
  -- `rawset` se saltaba `escribeInstancia` y perdía la marca.
  if v == nil then
    if rawget(o, i) == nil and not esPresente(o, i) then ordenAade(o, i) end
    marcaPresente(o, i)
    rawset(o, i, nil)
    return v
  end
  quitaPresente(o, i)
  if rawget(o, i) == nil then ordenAade(o, i) end
  rawset(o, i, v)
  return v
end

--- `delete o[k]` → siempre true en este modelo (nada no configurable).
function J._borraCruda(o, k)
  if type(k) == "number" then
    local txt = numAstr(canon(k))
    local habia = rawget(o, k) ~= nil or rawget(o, txt) ~= nil
    rawset(o, k, nil)
    rawset(o, txt, nil)
    return habia
  end
  local habia = rawget(o, k) ~= nil
  rawset(o, k, nil)
  return habia
end

function J.borra(o, k)
  if o == nil or o == JNULO then return true end
  if type(o) ~= "table" then return true end
  if congelado(o) then return false end        -- `delete` no borra en un freeze
  local m = getmetatable(o)
  if m == ARRA then
    if esIndiceNum(k) then
      local i = indiceNum(k)
      rawset(o, i, nil)                     -- hueco: `n` no cambia, como en JS
      if i < largo(o) then marcaHueco(o, i) end
    else
      rawset(o, k, nil)
      ordenQuita(o, k)
    end
    return true
  end
  if type(o) == "function" then
    local t = REG_F[o]
    if t then rawset(t, k, nil) ordenQuita(t, k) end
    return true
  end
  rawset(o, k, nil)
  ordenQuita(o, k)
  quitaPresente(o, k)
  if m == MAPA or m == SETA then return true end
  return true
end

--- `k in o`.
function J.pertenece(o, k)
  if type(o) ~= "table" or o == NULO then
    if type(o) == "string" then
      return J._lanzaTypeError("Cannot use 'in' operator to search for '" .. J._claveTexto(k) .. "' in " .. o)
    end
    return J._lanzaTypeError("Cannot use 'in' operator to search for '" .. J._claveTexto(k) .. "' in " .. J.str(o))
  end
  local m = getmetatable(o)
  if m == ARRA then
    if k == "length" then return true end
    if esIndiceNum(k) then
      local i = indiceNum(k)
      if i < 0 or i >= largo(o) then return false end
      return not esHueco(o, i)
    end
    if rawget(o, k) ~= nil then return true end
    return MET_ARR[k] ~= nil
  end
  if m == MAPA or m == SETA then
    if k == "size" then return true end
    if rawget(o, k) ~= nil then return true end
    -- Ojo con `(m == MAPA and MET_MAPA[k]) or (m == SETA and MET_SETA[k])`:
    -- en una rama que no es la suya da `false`, y `false ~= nil` es CIERTO en
    -- Lua, así que `"x" in unMapa` salía true siempre (también tras `delete`).
    local met = (m == MAPA) and MET_MAPA[k] or MET_SETA[k]
    return met ~= nil
  end
  if rawget(o, k) ~= nil then return true end
  if esPresente(o, k) then return true end
  if esIndiceNum(k) then
    local n = indiceNum(k)
    if rawget(o, n) ~= nil or esPresente(o, n) then return true end
    if rawget(o, numAstr(n)) ~= nil or esPresente(o, numAstr(n)) then return true end
  end
  if m ~= nil then return o[k] ~= nil end
  return false
end

local function esInterno(k)
  if type(k) ~= "string" then return false end
  if k:sub(1, 1) == "\1" then return true end
  return k == "__index" or k == "__newindex" or k == "__name"
end

--- Orden *observable* de `Object.keys` / `for-in`: primero las claves numéricas
--- enteras en orden ascendente, luego las demás en orden de inserción.
function J.claves(o)
  local r = J.arr()
  if o == nil or o == JNULO then return r end
  local tk = type(o)
  if tk == "string" then
    for i = 0, cpLen(o) - 1 do empuja(r, tostring(i)) end
    return r
  end
  if tk ~= "table" and tk ~= "function" then return r end
  if tk == "function" then
    local t = REG_F[o]
    if t then
      local nums, textos = {}, {}
      for _, k in ipairs(rawget(t, ORD) or {}) do
        if esIndiceArreglo(k) then nums[#nums + 1] = indiceNum(k) else textos[#textos + 1] = k end
      end
      table.sort(nums)
      for _, k in ipairs(nums) do empuja(r, tostring(k)) end
      for _, k in ipairs(textos) do empuja(r, k) end
    end
    return r
  end
  local m = getmetatable(o)
  if m == ARRA then
    -- Los índices de un arreglo son propiedades PRESENTES: un hueco `[1,,3]`
    -- no está en `Object.keys`, y `[1, undefined, 3]` sí.
    for i = 0, largo(o) - 1 do
      if not esHueco(o, i) then empuja(r, tostring(i)) end
    end
    local ord = rawget(o, ORD)
    if ord ~= nil then
      for _, k in ipairs(ord) do
        if type(k) == "string" and k ~= "\1n" and not esIndiceNum(k) and not esInterno(k)
          and rawget(o, k) ~= nil then empuja(r, k) end
      end
      return r
    end
    for k in pairs(o) do
      if type(k) == "string" and k ~= "\1n" and not esInterno(k) then empuja(r, k) end
    end
    return r
  end
  local esClase = CLASE[o] ~= nil
  local nums, textos = {}, {}
  for k in pairs(o) do
    -- `constructor` de una clase no es enumerable en JavaScript (la propiedad
    -- vive en `prototype`), y el prelude la guarda en la propia tabla.
    if k ~= ORD and not esInterno(k) and (k ~= "\1n" or m ~= ARRA) and not (esClase and k == "constructor") then
      if esIndiceArreglo(k) then
        nums[#nums + 1] = indiceNum(k)
      elseif type(k) == "string" then
        textos[#textos + 1] = k
      end
    end
  end
  table.sort(nums)
  local vistos = {}
  for _, k in ipairs(nums) do
    local s = tostring(k)
    if not vistos[s] then vistos[s] = true empuja(r, s) end
  end
  local ord = rawget(o, ORD)
  if ord then
    for _, k in ipairs(ord) do
      -- Una propiedad asignada `undefined` CUENTA en `Object.keys`
      -- (`o.z = undefined` da ["z"]); sólo `delete` la quita. `pairs` no la ve
      -- porque el valor es `nil`, así que la marca `PRESENTE` es la que decide.
      local viva = rawget(o, k) ~= nil or esPresente(o, k)
      if viva and esIndiceArreglo(k) then
        local s = tostring(indiceNum(k))
        if not vistos[s] then vistos[s] = true empuja(r, s) end
      elseif viva and type(k) == "string" and not vistos[k] then
        vistos[k] = true
        empuja(r, k)
      end
    end
  end
  for _, k in ipairs(textos) do
    if not vistos[k] then vistos[k] = true empuja(r, k) end
  end
  return r
end

--- `{ a, ...resto }`: copia las claves propias que no estén en `excluir`.
function J.restObj(o, excluir)
  local r = J.obj()
  if o == nil then return r end
  local salta = {}
  if type(excluir) == "table" then
    if getmetatable(excluir) == ARRA then
      for i = 0, largo(excluir) - 1 do salta[J.str(rawget(excluir, i))] = true end
    else
      for _, v in pairs(excluir) do
        if type(v) == "string" or type(v) == "number" then salta[J.str(v)] = true end
      end
    end
  end
  local ks = J.claves(o)
  for i = 0, largo(ks) - 1 do
    local k = rawget(ks, i)
    if not salta[k] and not salta[J.num(k)] then
      ordenAade(r, k)
      rawset(r, k, J.prop(o, k))
    end
  end
  return r
end

-- ================================================================================
-- CLASES
-- ================================================================================

--- Sube la cadena de clases buscando `k` (crudo, sin enlazar). Primero mira
--- los métodos declarados en el cuerpo de la clase, que en JavaScript NO son
--- enumerables (`Object.keys(A)` no los ve) y por eso viven en un registro
--- aparte; después, la tabla de la clase (constructor, campos estáticos y lo
--- que el programa asigne con `A.x = …`, que sí es enumerable).
local function buscaEnClase(C, k)
  local paso = C
  while paso ~= nil do
    if type(paso) ~= "table" then return nil end
    local t = METODOS[paso]
    if t ~= nil and t[k] ~= nil then return t[k], paso end
    local v = rawget(paso, k)
    if v ~= nil then return v, paso end
    local reg = CLASE[paso]
    paso = reg and reg.base or nil
  end
  return nil
end

--- `__index` de las instancias: encadena la clase con sus bases y enlaza el
--- receptor, que es lo que hace JavaScript con `obj.metodo()`.
local function indiceInstancia(inst, k)
  local C = getmetatable(inst)
  local v, donde = buscaEnClase(C, k)
  if v == nil then return nil end
  -- `constructor` NO se enlaza: en JavaScript es el valor tal cual
  -- (`e.constructor === TypeError`, `C.prototype.constructor === C`) y llamarlo
  -- no pasa el receptor. Enlazada rompa la identidad y perda el nombre
  -- (`e.constructor.name` sala vaco).
  if k == "constructor" then return v end
  if type(v) == "function" then return enlazada(v, inst, donde) end
  return v
end

local function escribeInstancia(inst, k, v)
  if congelado(inst) then return end
  if v == nil then
    -- Campo de clase `x = undefined`: la propiedad EXISTE con `undefined`.
    if rawget(inst, k) == nil then ordenAade(inst, k) end
    marcaPresente(inst, k)
    rawset(inst, k, nil)
    return
  end
  quitaPresente(inst, k)
  if rawget(inst, k) == nil then ordenAade(inst, k) end
  rawset(inst, k, v)
end
local NOOP
local function ctorVacio() return nil end
NOOP = ctorVacio

--- `J.clase(base, constructor)` → tabla-clase. `base` puede ser nil (se usa
--- `J.OBJETO`). Los métodos se asignan en la tabla (`C.m = function(self, …)`);
--- `__index` de la metatabla encadena con la base, así que heredan métodos,
--- estáticos y constructor. `C:fin()` cierra la declaración.
function J.clase(base, ctor)
  if base == nil then base = J.OBJETO end
  local C = {}
  CLASE[C] = { base = base }
  rawset(C, "__index", indiceInstancia)
  rawset(C, "__newindex", escribeInstancia)
  if ctor ~= nil then
    MARCA[ctor] = C
    rawset(C, "constructor", ctor)
  end
  setmetatable(C, {
    __index = function(_, k)
      if k == "fin" then return J._fin end
      if k == "name" then return NOMBRE_CLASE[C] or "" end
      local v, donde = buscaEnClase(base, k)
      if v == nil then return nil end
      if type(v) == "function" then return enlazada(v, C, donde) end
      return v
    end,
    __newindex = function(_, k, v)
      if type(v) == "function" then MARCA[v] = C end
      rawset(C, k, v)
    end,
    -- Llamar una clase SIN `new` es un TypeError en JavaScript, y con su propio
    -- mensaje (en plural si no tiene nombre): `Class constructor K cannot be
    -- invoked without 'new'`. Antes el `__call` construía, así que `[1].map(K)`
    -- devolvía una instancia en vez de lanzar.
    __call = function(_, ...)
      local nombre = NOMBRE_CLASE[C] or ""
      if nombre ~= "" then
        return J._lanzaTypeError("Class constructor " .. nombre .. " cannot be invoked without 'new'")
      end
      return J._lanzaTypeError("Class constructors cannot be invoked without 'new'")
    end,
  })
  return C
end

--- Cierra la declaración de la clase (el traductor emite `C:fin()` después de
--- los métodos). Garantiza que exista constructor y devuelve la clase.
function J._fin(C)
  local f = C ~= nil and buscaEnClase(C, "constructor") or nil
  if f == nil and CLASE[C] == nil then
    rawset(C, "constructor", ctorVacio)
  end
  return C
end

--- `new C(…)`
function J.nuevo(C, ...)
  if type(C) == "function" then
    local proto = propFunc(C, "prototype")
    local inst
    if type(proto) == "table" then
      inst = setmetatable({}, { __index = proto, __newindex = escribeInstancia })
    else
      inst = J.obj()
    end
    local r = table.pack(pcall(C, inst, ...))
    if not r[1] then error(r[2], 0) end
    local v = r[2]
    if esObjetoVal(v) then return v end
    return inst
  end
  if type(C) ~= "table" then
    return J._lanzaTypeError(J.str(C) .. " is not a constructor")
  end
  local inst = setmetatable({}, C)
  local f = buscaEnClase(C, "constructor")
  if f ~= nil and f ~= ctorVacio then
    -- con marco: así `super(...)` (J.SUPER) encuentra la clase que se construye
    local mi = marcoPone(C, inst)
    local r = table.pack(pcall(f, inst, ...))
    marcoQuita(mi)
    if not r[1] then error(r[2], 0) end
    local v = r[2]
    if esObjetoVal(v) then return v end
  end
  return inst
end

--- `super(…)` dentro de un constructor: `J.super(esta_padre, self, args…)`.
function J.super(Base, self, ...)
  if type(Base) ~= "table" then return self end
  local f, donde = buscaEnClase(Base, "constructor")
  if f == nil or f == ctorVacio then return self end
  correMarco(f, donde, self, ...)
  return self
end

--- Forma explícita de `super.metodo(…)` con el receptor a la vista.
function J.superMet(Base, self, k)
  if type(Base) ~= "table" then return nil end
  local v, donde = buscaEnClase(Base, k)
  if v == nil then return nil end
  if type(v) == "function" then return enlazada(v, self, donde) end
  return v
end

--- `super.metodo(…)` tal como lo emite el traductor: resuelve en la clase base
--- del método que se está ejecutando (pila de marcos de `J.nuevo`/`J.super`).
J.SUPER = setmetatable({}, {
  __index = function(_, k)
    local marco = PILA[#PILA]
    if marco == nil or marco.clase == nil then
      return J._lanzaTypeError("super." .. J._claveTexto(k) ..
        " fuera del cuerpo de un método de clase: emite J.superMet(BASE, self, \"" ..
        J._claveTexto(k) .. "\")")
    end
    local reg = CLASE[marco.clase]
    local base = reg and reg.base
    if base == nil then return nil end
    local v, donde = buscaEnClase(base, k)
    if v == nil then return nil end
    if type(v) == "function" then return enlazada(v, marco.self, donde) end
    return v
  end,
  __call = function(_, ...)
    local marco = PILA[#PILA]
    if marco == nil or marco.clase == nil then
      return J._lanzaTypeError("super() fuera del cuerpo de un constructor")
    end
    local reg = CLASE[marco.clase]
    if reg == nil or reg.base == nil then return marco.self end
    return J.super(reg.base, marco.self, ...)
  end,
})

--- `x instanceof C`: sube la cadena de clases.
function J.instanceOf(x, C)
  if C == J.OBJETO then
    return type(x) == "table" or type(x) == "function"
  end
  -- `Array`, `Function`, `String`, `Number` y `Boolean` no son clases del
  -- prelude sino tablas de funciones: se reconocen por el tipo del valor.
  if C == J.Array then
    return J.esArreglo(x)
  end
  if C == J.Function then
    return type(x) == "function"
  end
  if C == J.String then
    return type(x) == "string"
  end
  if C == J.Number then
    return type(x) == "number"
  end
  if C == J.Boolean then
    return type(x) == "boolean"
  end
  if type(x) ~= "table" and type(x) ~= "function" then return false end
  local m = getmetatable(x)
  local guardas = 256
  while m ~= nil and guardas > 0 do
    if m == C then return true end
    local reg = CLASE[m]
    if reg ~= nil then
      m = reg.base
    else
      local idx = rawget(m, "__index")
      if type(idx) == "table" then
        m = getmetatable(idx)
      else
        m = nil
      end
    end
    guardas = guardas - 1
  end
  -- una instancia de arreglo u objeto normal también es `instanceof Array`
  -- cuando el traductor emite la clase global; se resuelve por metatabla
  return false
end

--- Sentinela para `f instanceof Function` (las funciones de Lua no tienen
--- metatabla, así que no hay cadena de prototipos que subir).
J.Function = setmetatable({}, { __name = "Function" })
_G.Function = J.Function

--- Campo de instancia: el traductor los emite al principio del constructor.
function J.campo(inst, nombre, valor)
  if inst == nil then return valor end
  if rawget(inst, nombre) == nil then ordenAade(inst, nombre) end
  rawset(inst, nombre, valor)
  return valor
end

--- Campo estático (`static x = …`). Es una propiedad ENUMERABLE de la clase en
--- JavaScript, así que se guarda en la propia tabla (y con orden de inserción).
function J.campoEstatico(C, nombre, valor)
  if type(valor) == "function" then MARCA[valor] = C end
  if rawget(C, nombre) == nil then ordenAade(C, nombre) end
  rawset(C, nombre, valor)
  return valor
end

--- Métodos estáticos: en JavaScript NO son enumerables (`Object.keys(A)` no los
--- ve), así que no pueden vivir en la tabla de la clase como los campos. Van en
--- este registro y `J.prop`/`J.met` los consultan al leer `A.metodo`.
local ESTATICOS = setmetatable({}, { __mode = "k" })
--- Métodos del cuerpo de una clase (`class A { m() {} }`): en JavaScript son
--- propiedades de `A.prototype`, no de `A`, así que no salen en
--- `Object.keys(A)` ni se pueden pisar con `A.m = …` sin tapar el de la
--- instancia. Se guardan aquí por clase.
METODOS = setmetatable({}, { __mode = "k" })
--- Nombre de la clase (`A.name === "A"`). No es enumerable ni propio.
NOMBRE_CLASE = setmetatable({}, { __mode = "k" })

--- Declara un método de instancia del cuerpo de la clase.
function J.metodo(C, nombre, f)
  local t = METODOS[C]
  if t == nil then
    t = {}
    METODOS[C] = t
  end
  t[nombre] = f
  if type(f) == "function" then MARCA[f] = C end
  return f
end

--- Nombre de la clase: `e.name`.
function J.nombraClase(C, nombre)
  NOMBRE_CLASE[C] = nombre
  return C
end

function J.metodoEstatico(C, nombre, f)
  local t = ESTATICOS[C]
  if t == nil then
    t = {}
    ESTATICOS[C] = t
  end
  t[nombre] = f
  if type(f) == "function" then MARCA[f] = C end
  return f
end

--- Busca un estático subiendo la cadena de clases (`class B extends A` hereda
--- los estáticos de `A`). Sólo para la clase, nunca para una instancia.
function estaticoDe_(C, k)
  local paso = C
  while paso ~= nil do
    local t = ESTATICOS[paso]
    if t ~= nil and t[k] ~= nil then return t[k] end
    local reg = CLASE[paso]
    paso = reg and reg.base or nil
  end
  return nil
end
estaticoDe = estaticoDe_

-- La raíz de todo: `class X { }` se emite como `J.clase(J.OBJETO, …)`.
J.OBJETO = {}
do
  local O = J.OBJETO
  rawset(O, "__index", indiceInstancia)
  rawset(O, "__newindex", escribeInstancia)
  rawset(O, "constructor", ctorVacio)
  setmetatable(O, {
    __call = function(_, ...) return J.nuevo(O, ...) end,
  })
end

-- ================================================================================
-- ERRORES
-- ================================================================================

ERROR_MT = {}

function ERROR_MT.__index(e, k)
  if k == "message" then return rawget(e, "\1msg") or "" end
  if k == "name" then return rawget(e, "\1nom") or "Error" end
  if k == "stack" then return J.str(e) .. "\n\9at <anonymous>" end
  if k == "constructor" then return { name = rawget(e, "\1nom") or "Error" } end
  if k == "toString" then
    return function() return J.str(e) end
  end
  return rawget(e, k)
end

function ERROR_MT.__newindex(e, k, v)
  if k == "message" then
    rawset(e, "\1msg", v)
  elseif k == "name" then
    rawset(e, "\1nom", v)
  else
    rawset(e, k, v)
  end
end

function ERROR_MT.__tostring(e)
  local m = rawget(e, "\1msg") or ""
  local n = rawget(e, "\1nom") or "Error"
  if m == "" then return n end
  return n .. ": " .. m
end

--- Texto de una clave para los mensajes de JavaScript.
function J._claveTexto(k)
  if k == nil then return "undefined" end
  if type(k) == "string" then return k end
  if type(k) == "number" then return numAstr(k) end
  return J.str(k)
end

local NOMBRES_ERROR = {
  TypeError = true, RangeError = true, SyntaxError = true, ReferenceError = true,
  EvalError = true, URIError = true,
}

--- Error de JavaScript con nombre conocido y mensaje.
local function errorJS(nombre, msg)
  return setmetatable({ [ORD] = {}, ["\1nom"] = nombre, ["\1msg"] = msg }, ERROR_MT)
end

function J._lanzaTypeError(msg)
  return error(errorJS("TypeError", msg))
end

function J._lanzaRange(msg)
  return error(errorJS("RangeError", msg))
end

--- `ReferenceError` de JavaScript. La emite el traductor en una lectura que el
--- análisis de ámbitos sabe que lanza: un nombre que no existe o uno en zona
--- muerta temporal. Sin esto el Lua leía `nil` y el programa seguía.
function J.referencia(msg)
  return error(errorJS("ReferenceError", msg))
end

--- `J.noEsFuncion(texto)`: el `TypeError` de JavaScript al llamar a algo que no
--- es función. El `texto` es el callejón tal como lo escribe Node
--- (`o.zz`, `{}.noMetodo`, `1 + "a"`) y lo compone `src/jsCallText.ts`, que es
--- el port del `CallPrinter` de V8: el mensaje tiene que ser el mismo, porque es
--- lo que lee quien depura.
function J.noEsFuncion(texto)
  return error(errorJS("TypeError", texto .. " is not a function"))
end

--- Texto de un valor para el mensaje de arriba cuando el callejón no se puede
--- imprimir (una llamada a un resultado, `f()()`): V8 pone el marcador.
J.TEXTO_INTERMEDIO = "(intermediate value)"

--- Igual que `J.noEsFuncion`, pero mirando el valor: si ya es función lo
--- devuelve tal cual y si no lanza. Es lo que usa `J.met` al resolver un método
--- que no existe (`o.noMetodo()`), que en Lua sería un `nil` y un error de Lua.
function J.llamable(f, texto)
  if type(f) == "function" then return f end
  return J.noEsFuncion(texto)
end

--- `J.aplica(f, receptor, ...)`: la llamada de método que respeta a quién
--- pertenece la función. Un método de clase, un método de objeto con `this` y
--- una primitiva del prelude (`a.map`, `s.slice`) esperan el receptor delante;
--- una función normal guardada en una propiedad NO (`{ g: f }.g(3)` llama a
--- `f(3)`, no a `f({}, 3)`). El emisor marca las segundas con `J.sinReceptor`.
function J.aplica(f, receptor, ...)
  if J._sinReceptor[f] then return f(...) end
  return f(receptor, ...)
end

--- Texto de V8 cuando un método recibe un callback que no es función:
--- `TypeError: number 0 is not a function`. NO es el texto de `CallPrinter`
--- (que sólo describe la POSICIÓN, `[1].map(0)`); aquí el mensaje nombra el
--- VALOR. Se comprobó contra Node con `[].map(0)`, `[].map("x")`, `[].map({})`,
--- `[].map(null)`, `[].map(undefined)` y `[].map(true)`. Las cadenas largas se
--- recortan a 100 caracteres más `<...>` (medido: 100 caben, 101 no).
function J._noEsFuncionValor(v)
  local tv = type(v)
  local desc
  if v == nil then
    desc = "undefined"
  elseif v == NULO then
    desc = "object null"
  elseif tv == "number" then
    desc = "number " .. numAstr(canon(v))
  elseif tv == "string" then
    -- V8 NO escapa nada dentro de las comillas: `map('a"b')` dice
    -- `string "a"b" is not a function` (medido). Y recorta a 100 caracteres.
    local s = v
    if cpLen(s) > 100 then s = cpSub(s, 0, 100) .. "<...>" end
    desc = "string \"" .. s .. "\""
  elseif tv == "boolean" then
    desc = "boolean " .. (v and "true" or "false")
  elseif tv == "table" then
    -- Arreglos, Map, Set, objetos y errores son todos `object` para V8 (el
    -- `typeof` de JavaScript), no `table` de Lua.
    desc = "object"
  else
    desc = tv
  end
  return error(errorJS("TypeError", desc .. " is not a function"))
end

--- Comprueba el callback de un método (`map`, `forEach`, `filter`, …): en
--- JavaScript el TypeError sale ANTES de recorrer nada, también con el
--- arreglo vacío (`[].map(0)` lanza). Devuelve la función tal cual si lo es.
function J._callback(fn)
  -- Una CLASE cuenta como invocable (`IsCallable` es true): `[].map(class K {})`
  -- NO lanza en Node, y `[1].map(class K {})` lanza al llamarla, no antes. El
  -- error de la clase vive en su `__call` (abajo), no aquí.
  if type(fn) == "function" then return fn end
  if type(fn) == "table" and CLASE[fn] ~= nil then return fn end
  return J._noEsFuncionValor(fn)
end

--- `J.lanza(v)` — `throw v`: preserva el valor exacto (sin prefijo de archivo).
function J.lanza(v)
  return error(v, 0)
end

--- Valor de un `catch` a partir del error de Lua: quita el `archivo:línea: ` y
--- saca el nombre (`TypeError`, `RangeError`, …) cuando el texto lo trae.
function J.errorAJS(v)
  if type(v) == "table" then
    -- ya es un error (o un objeto lanzado con `J.lanza`): se devuelve tal cual
    local mt = getmetatable(v)
    if mt == ERROR or mt == ARRA then return v end
    if rawget(v, "name") ~= nil and rawget(v, "message") ~= nil then return v end
    -- un objeto de clase Error, TypeError, ... traducido: se toma la clase
    local cls = rawget(v, "__clase")
    if cls ~= nil then
      local nm = rawget(cls, "name")
      if nm ~= nil and nm ~= "Object" then return v end
    end
    return v
  end
  -- Un `throw` de un valor que no es cadena ni error llega tal cual al `catch`
  -- (`throw 0` → `e === 0`, y `0 instanceof Error` es false). Antes se envolvía
  -- en un Error y la prueba veía `true`. Los errores nativos de Lua son cadenas,
  -- así que aquí no hay nada que convertir.
  if type(v) ~= "string" then return v end
  local msg = v
  -- El intérprete anteponen `chunk:línea:` o `chunk:línea:columna:` al error;
  -- JavaScript no. Pueden venir varios prefijos apilados: se quitan todos.
  local habiaPrefijo = false
  while true do
    local pref = string.match(msg, "^[^\n]-:%d+:?%d*: ")
    if pref == nil then break end
    habiaPrefijo = true
    msg = string.sub(msg, #pref + 1)
  end
  -- `throw "adios"` en JavaScript llega al catch como la cadena exacta; sólo se
  -- construye un Error si el texto viene marcado como tal (prefijo del
  -- intérprete, o «TypeError: …» del propio prelude).
  if not habiaPrefijo and not string.match(msg, "^%a[%a%d]*Error[:%s]") then
    return v
  end
  local nombre = "Error"
  local n = msg:match("^(%a+Error): ")
  if n and NOMBRES_ERROR[n] then
    nombre = n
    msg = msg:sub(#n + 3)
  elseif NOMBRES_ERROR[msg:match("^(%a+Error)$")] then
    nombre = msg
    msg = ""
  end
  return errorJS(nombre, msg)
end

--- Alias que emite el traductor en `catch (e)`.
function J.pilaError(v)
  return J.errorAJS(v)
end

-- Clases de error: `new Error("x")`, `J.nuevo(TypeError, "x")`, `e instanceof
-- Error`. Se emiten como clases normales, así que el Lua generado por
-- `new Error(...)` —`J.nuevo(Error, …)`— funciona sin caso especial.
local ErrorBase = J.clase(J.OBJETO, function(self, msg)
  if msg ~= nil then self.message = J.str(msg) end
end)
ErrorBase.name = "Error"
ErrorBase.message = ""
function ErrorBase:toString()
  local m = self.message
  local n = self.name
  if m == nil or m == "" then return n end
  return n .. ": " .. m
end
function ErrorBase:valueOf() return J.str(self) end
ErrorBase.stack = ""
ErrorBase:fin()
-- `e.constructor.name` tiene que dar el nombre de la clase. El constructor que
-- fabrica `J.clase` es una funcin annima y `Function.prototype.name` sala vaco;
-- se renombra aqu, que es donde se conoce el nombre de cada clase de error.
escribeFunc(rawget(ErrorBase, "constructor"), "name", "Error")

local CLASES_ERROR = { Error = ErrorBase }

local function subError(nombre)
  local C = J.clase(ErrorBase, function(self, msg)
    if msg ~= nil then self.message = J.str(msg) end
  end)
  C.name = nombre
  C:fin()
  escribeFunc(rawget(C, "constructor"), "name", nombre)
  CLASES_ERROR[nombre] = C
  return C
end

local TypeError_ = subError("TypeError")
local RangeError_ = subError("RangeError")
local SyntaxError_ = subError("SyntaxError")
local ReferenceError_ = subError("ReferenceError")
local EvalError_ = subError("EvalError")
local URIError_ = subError("URIError")

-- Un solo modo de fabricar errores: los del propio prelude usan la clase, así
-- que `instanceof Error`, `.name`, `.message` y `String(e)` valen siempre.
errorJS = function(nombre, msg)
  local C = CLASES_ERROR[nombre]
  if C == nil then
    return setmetatable({ [ORD] = {}, ["\1nom"] = nombre, ["\1msg"] = msg }, ERROR_MT)
  end
  local e = J.nuevo(C, msg)
  rawset(e, "stack", nombre .. ": " .. (msg or "") .. "\n\9at <anonymous>")
  return e
end

--- `Array` como global: `Array.from(iterable)` y `Array.isArray(v)`. El
--- traductor ya sabe que `from` es `J.iterador`, pero el Lua generado puede
--- escribir `J.Array.from(...)` y tiene que funcionar igual.
local matriz = {}
function matriz.from(v, fn, esto)
  -- `Array.from(o)` sólo lanza con `undefined`/`null` (`Array.from(7)` da `[]`:
  -- un número no es iterable pero tampoco tiene `length`, y el constructor
  -- array-like devuelve un arreglo vacío). El código de abajo ya da `[]` para
  -- cualquier primitivo sin `length`.
  -- `Array.from(x, fn)` con `fn` que no es función lanza ANTES de mirar `x`
  -- (medido: `Array.from(7, 0)` y `Array.from({p:6}, -0.5)` dan «number … is not
  -- a function»). Con `Array.from(1, 0)` el mensaje es el mismo.
  if fn ~= nil then J._callback(fn) end
  local esTabla = type(v) == "table"
  local iterable = esTabla and (getmetatable(v) == ARRA or getmetatable(v) == MAPA or getmetatable(v) == SETA or getmetatable(v) == DESPL)
  if not iterable and type(v) ~= "string" then
    if v == nil or v == JNULO then return J._lanzaTypeError(J.str(v) .. " is not iterable") end
    local n = J.prop(v, "length")
    local largoObj = type(n) == "number" and n or 0
    local arr = J.arr()
    for i = 0, largoObj - 1 do
      empuja(arr, J.prop(v, i))
    end
    if fn == nil then return arr end
    local r = J.arr()
    for i = 0, largo(arr) - 1 do
      local x = rawget(arr, i)
      empuja(r, esto == nil and fn(x, i, arr) or fn(esto, x, i, arr))
    end
    return r
  end
  local arr = J.iterador(v)
  if fn == nil then return arr end
  local r = J.arr()
  for i = 0, largo(arr) - 1 do
    local x = rawget(arr, i)
    empuja(r, esto == nil and fn(x, i, arr) or fn(esto, x, i, arr))
  end
  return r
end
function matriz.of(...) return J.arr(...) end
matriz.isArray = J.esArreglo
J.Array = matriz
_G.Array = matriz

J.Error = ErrorBase
J.TypeError = TypeError_
J.RangeError = RangeError_
J.SyntaxError = SyntaxError_
J.ReferenceError = ReferenceError_
J.EvalError = EvalError_
J.URIError = URIError_
for nombre, C in pairs(CLASES_ERROR) do
  rawset(_G, nombre, C)
end

--- `J.esError(v)`: true para cualquier objeto Error (de clase o del prelude).
function J.esError(v)
  if type(v) ~= "table" then return false end
  if getmetatable(v) == ERROR_MT then return true end
  -- la cadena de clases: la metatabla de una instancia ES su clase
  local cls = getmetatable(v)
  local guardas = 0
  while cls ~= nil and guardas < 32 do
    guardas = guardas + 1
    if CLASES_ERROR[rawget(cls, "name")] ~= nil then return true end
    local info = CLASE[cls]
    cls = info and info.base
  end
  return false
end

-- `J.cierra(f)`: objeto con `__close` para `try/finally`.
local CIERRE = {}
function CIERRE.__close(o)
  local f = rawget(o, "fn")
  if f ~= nil then return f() end
end

function J.cierra(f)
  return setmetatable({ fn = f }, CIERRE)
end

-- ================================================================================
-- Map y Set
-- ================================================================================

local function coleccionNueva(mt, inicial)
  local m = setmetatable({}, mt)
  rawset(m, "\1ks", {})          -- orden de inserción (BORRADA = borrada)
  rawset(m, "\1vs", {})          -- índice → valor (Map)
  rawset(m, "\1pos", {})         -- clave normalizada → índice
  rawset(m, "\1cnt", 0)
  if inicial ~= nil and inicial ~= NULO then
    local items = J.iterador(inicial)
    for i = 0, largo(items) - 1 do
      local e = rawget(items, i)
      if mt == MAPA then
        J._mapaPone(m, J.prop(e, 0), J.prop(e, 1))
      else
        J._setAade(m, e)
      end
    end
  end
  return m
end

function J.map(inicial)
  return coleccionNueva(MAPA, inicial)
end

function J.set(inicial)
  return coleccionNueva(SETA, inicial)
end

function J._tamano(m)
  return rawget(m, "\1cnt") or 0
end

-- Indexado directo de una colección: `m:forEach(f)`, `m.size`, `st:has(x)`.
-- Devuelve lo mismo que J.met, que ya enlaza el receptor y maneja el convenio
-- "el primer argumento es el receptor" de los métodos traducidos con dos puntos.
MAPA.__index = function(t, k) return J.met(t, k) end
SETA.__index = function(t, k) return J.met(t, k) end

function J._mapaPone(m, k, v)
  local kk = normaliza(k)
  local pos = rawget(m, "\1pos")
  local ks = rawget(m, "\1ks")
  local vs = rawget(m, "\1vs")
  local i = pos[kk]
  if i == nil then
    ks[#ks + 1] = kk
    pos[kk] = #ks
    rawset(m, "\1cnt", (rawget(m, "\1cnt") or 0) + 1)
    i = #ks
  end
  vs[i] = v
  return m
end

function MET_MAPA.set(t, k, v)
  return J._mapaPone(t, k, v)
end

function MET_MAPA.get(t, k)
  local pos = rawget(t, "\1pos")
  local i = pos[normaliza(k)]
  if i == nil then return nil end
  return rawget(t, "\1vs")[i]
end

function MET_MAPA.has(t, k)
  return rawget(t, "\1pos")[normaliza(k)] ~= nil
end

function MET_MAPA.delete(t, k)
  local pos = rawget(t, "\1pos")
  local i = pos[normaliza(k)]
  if i == nil then return false end
  pos[normaliza(k)] = nil
  rawget(t, "\1ks")[i] = BORRADA
  rawget(t, "\1vs")[i] = nil
  rawset(t, "\1cnt", (rawget(t, "\1cnt") or 0) - 1)
  return true
end

function MET_MAPA.clear(t)
  rawset(t, "\1ks", {})
  rawset(t, "\1vs", {})
  rawset(t, "\1pos", {})
  rawset(t, "\1cnt", 0)
  return nil
end

function MET_MAPA.forEach(t, fn)
  local items = J.iterador(t)
  for i = 0, largo(items) - 1 do
    local e = rawget(items, i)
    fn(J.prop(e, 1), J.prop(e, 0), t)
  end
  return nil
end

function MET_MAPA.keys(t)
  local items = J.iterador(t)
  local r = J.arr()
  for i = 0, largo(items) - 1 do empuja(r, J.prop(rawget(items, i), 0)) end
  return r
end

function MET_MAPA.values(t)
  local items = J.iterador(t)
  local r = J.arr()
  for i = 0, largo(items) - 1 do empuja(r, J.prop(rawget(items, i), 1)) end
  return r
end

function MET_MAPA.entries(t)
  return J.iterador(t)
end

function J._setAade(m, k)
  local kk = normaliza(k)
  local pos = rawget(m, "\1pos")
  if pos[kk] ~= nil then return m end
  local ks = rawget(m, "\1ks")
  ks[#ks + 1] = kk
  pos[kk] = #ks
  rawset(m, "\1cnt", (rawget(m, "\1cnt") or 0) + 1)
  return m
end

function MET_SETA.add(t, k)
  return J._setAade(t, k)
end

function MET_SETA.has(t, k)
  return rawget(t, "\1pos")[normaliza(k)] ~= nil
end

function MET_SETA.delete(t, k)
  local pos = rawget(t, "\1pos")
  local kk = normaliza(k)
  local i = pos[kk]
  if i == nil then return false end
  pos[kk] = nil
  rawget(t, "\1ks")[i] = BORRADA
  rawset(t, "\1cnt", (rawget(t, "\1cnt") or 0) - 1)
  return true
end

function MET_SETA.clear(t)
  rawset(t, "\1ks", {})
  rawset(t, "\1pos", {})
  rawset(t, "\1cnt", 0)
  return nil
end

function MET_SETA.forEach(t, fn)
  local items = J.iterador(t)
  for i = 0, largo(items) - 1 do
    local v = rawget(items, i)
    fn(v, v, t)
  end
  return nil
end

MET_SETA.keys = function(t) return J.iterador(t) end
MET_SETA.values = function(t) return J.iterador(t) end
MET_SETA.entries = function(t)
  local items = J.iterador(t)
  local r = J.arr()
  for i = 0, largo(items) - 1 do
    local v = rawget(items, i)
    empuja(r, J.arr(v, v))
  end
  return r
end

-- Puente para que el Lua generado pueda escribir también `"abc":slice(1)`.
-- respeta la biblioteca `string` de Lua: lo que no es método de JavaScript
-- sigue resolverse como hasta ahora.
do
  local smt = getmetatable("")
  if smt ~= nil then
    local original = smt.__index
    smt.__index = function(s, k)
      if k == "length" then return cpLen(s) end
      local m = MET_STR[k]
      if m ~= nil then
        -- Se devuelve el método crudo, con el receptor como primer argumento:
        -- así `"abc":slice(1)` (con dos puntos, que ya pasa el receptor) llega
        -- como slice("abc", 1). Si se enlazara aquí, el receptor iría dos veces.
        return m
      end
      if type(original) == "table" then
        return rawget(original, k)
      end
      return nil
    end
  end
end

-- ================================================================================
-- J.met: el método por el tipo del receptor
-- ================================================================================

--- `J.met(o, nombre)` → callable que RECIBE EL RECEPTOR PRIMERO:
---   `(J.met(a, "map"))(a, function(self, v, i, arr) … end)`
--- Para cadenas devuelve el método de `J.STR`; para arreglos, el de `J.ARRA`
--- crudo (no enlazado: `a.map(f)` vía `__index` sí enlaza).
function J.met(o, nombre)
  if o == nil then
    return J._lanzaTypeError("Cannot read properties of undefined (reading '" .. J._claveTexto(nombre) .. "')")
  end
  if o == JNULO then
    return J._lanzaTypeError("Cannot read properties of null (reading '" .. J._claveTexto(nombre) .. "')")
  end
  local tk = type(o)
  if tk == "string" then
    if nombre == "length" then return cpLen(o) end
    return MET_STR[nombre]
  end
  if tk == "number" or tk == "boolean" then
    return NUMERO[nombre]
  end
  if tk == "function" then
    local v = propFunc(o, nombre)
    return v
  end
  local m = getmetatable(o)
  if J._plainInheritedOwnMethod(o,nombre) then return J._plainHasOwnProperty end
  if m == ARRA then
    if nombre == "length" then return largo(o) end
    local f = MET_ARR[nombre]
    if f ~= nil then return f end
    return rawget(o, nombre)
  end
  if m == MAPA then
    if nombre == "size" then return J._tamano(o) end
    local f = MET_MAPA[nombre]
    if f ~= nil then return f end
    return rawget(o, nombre)
  end
  if m == SETA then
    if nombre == "size" then return J._tamano(o) end
    local f = MET_SETA[nombre]
    if f ~= nil then return f end
    return rawget(o, nombre)
  end
  if m == DESPL then
    local f = MET_ARR[nombre]
    if f ~= nil then return f end
    return J.met(rawget(o, "val"), nombre)
  end
  -- instancia de clase: la función cruda, con el receptor por delante
  if CLASE[m] ~= nil then
    local v = buscaEnClase(m, nombre)
    if v ~= nil then return v end
    return rawget(o, nombre)
  end
  -- `A.metodo()`: los estáticos no están en la tabla (no son enumerables).
  if CLASE[o] ~= nil then
    local e = estaticoDe(o, nombre)
    if e ~= nil then return e end
  end
  return o[nombre]
end

--- Resolve a single optional-chain method reference. Pure JS tables use the
--- same property lookup (including numeric-string keys and own overrides).
--- Primitive and external typed guest objects keep the existing J.met adapter.
function J.chainMethod(o,k)
  local m = getmetatable(o)
  if m == ARRA or m == MAPA or m == SETA or m == OBJETO_MT or m == DESPL or CLASE[m] ~= nil or CLASE[o] ~= nil then
    return J.prop(o,k)
  end
  return J.met(o,k)
end

-- ================================================================================
-- CADENAS (índices y longitudes en puntos de código)
-- ================================================================================

-- El conjunto de espacios de JavaScript (WhiteSpace + LineTerminator).
local BLANCOS = {
  [0x09] = true, [0x0A] = true, [0x0B] = true, [0x0C] = true, [0x0D] = true,
  [0x20] = true, [0xA0] = true, [0x1680] = true,
  [0x2000] = true, [0x2001] = true, [0x2002] = true, [0x2003] = true,
  [0x2004] = true, [0x2005] = true, [0x2006] = true, [0x2007] = true,
  [0x2008] = true, [0x2009] = true, [0x200A] = true, [0x2028] = true,
  [0x2029] = true, [0x202F] = true, [0x205F] = true, [0x3000] = true,
  [0xFEFF] = true,
}

local function esBlanco(c)
  return BLANCOS[c] == true
end

--- Recorta por los dos lados (ToString de los espacios de JavaScript).
local function recortaJS(s)
  local o = trozos(s)
  local n = #o - 1
  local a, b = 1, n
  while a <= b and esBlanco(utf8.codepoint(s, o[a])) do a = a + 1 end
  while b >= a and esBlanco(utf8.codepoint(s, o[b])) do b = b - 1 end
  return string.sub(s, o[a], o[b + 1] - 1)
end

local function recortaIzq(s)
  local o = trozos(s)
  local n = #o - 1
  local a = 1
  while a <= n and esBlanco(utf8.codepoint(s, o[a])) do a = a + 1 end
  return string.sub(s, o[a], #s)
end

local function recortaDer(s)
  local o = trozos(s)
  local n = #o - 1
  local b = n
  while b >= 1 and esBlanco(utf8.codepoint(s, o[b])) do b = b - 1 end
  if b == 0 then return "" end
  return string.sub(s, 1, o[b + 1] - 1)
end

--- Mayúsculas/minúsculas: ASCII + Latin-1 + unas pocas excepciones. LÍMITE:
--- otros alfabetos (griego, cirílico, Latin extendido B) salen sin cambiar.
local MAYUS = { [0xFF] = 0x178, [0x131] = 0x49, [0x149] = 0x4E }
local MINUS = { [0x178] = 0xFF, [0x49] = 0x69 }

local function aMayus(s)
  local out = {}
  local o = trozos(s)
  for i = 1, #o - 1 do
    local trozo = string.sub(s, o[i], o[i + 1] - 1)
    local c = utf8.codepoint(trozo)
    if c >= 97 and c <= 122 then
      out[#out + 1] = string.char(c - 32)
    elseif c == 0xDF then
      out[#out + 1] = "SS"                -- ß → SS (como JavaScript)
    elseif MAYUS[c] then
      out[#out + 1] = utf8.char(MAYUS[c])
    elseif c >= 0xE0 and c <= 0xFE and c ~= 0xF7 and c ~= 0xDF then
      out[#out + 1] = utf8.char(c - 0x20)
    else
      out[#out + 1] = trozo
    end
  end
  return table.concat(out)
end

local function aMinus(s)
  local out = {}
  local o = trozos(s)
  for i = 1, #o - 1 do
    local trozo = string.sub(s, o[i], o[i + 1] - 1)
    local c = utf8.codepoint(trozo)
    if c >= 65 and c <= 90 then
      out[#out + 1] = string.char(c + 32)
    elseif MINUS[c] then
      out[#out + 1] = utf8.char(MINUS[c])
    elseif c >= 0xC0 and c <= 0xDE and c ~= 0xD7 then
      out[#out + 1] = utf8.char(c + 0x20)
    else
      out[#out + 1] = trozo
    end
  end
  return table.concat(out)
end

--- Índice de byte (1-based) del punto de código `i`; `i == n` da #s+1.
local function byteDe(s, i)
  local o = trozos(s)
  if i < 0 or i + 1 > #o then return nil end
  return o[i + 1]
end

function MET_STR.toString(s) return s end
function MET_STR.valueOf(s) return s end

function MET_STR.charAt(s, i)
  local k = math.floor(enteroInf(i))
  return cpEn(s, k) or ""
end

function MET_STR.charCodeAt(s, i)
  local k = math.floor(enteroInf(i))
  local c = cpEn(s, k)
  if c == nil then return NAN end
  return utf8.codepoint(c)
end

function MET_STR.codePointAt(s, i)
  local k = math.floor(enteroInf(i))
  local c = cpEn(s, k)
  -- Fuera de rango devuelve `undefined`, no `NaN` (`"".codePointAt(0)` es
  -- undefined y `"".charCodeAt(0)` es NaN: son distintos en JavaScript).
  if c == nil then return nil end
  return utf8.codepoint(c)
end

function MET_STR.at(s, i)
  local n = cpLen(s)
  local k = enteroInf(i)
  if k == INF or k == -INF then return nil end
  k = math.floor(k)
  if k < 0 then k = n + k end
  if k < 0 or k >= n then return nil end
  return cpEn(s, k)
end

function MET_STR.indexOf(s, busc, desde)
  busc = J.str(busc)
  local n = cpLen(s)
  local f = enteroInf(desde)
  if f == -INF then f = 0 end
  if f ~= f then f = 0 end
  if f < 0 then f = n + f; if f < 0 then f = 0 end end
  if f > n then return -1 end
  if busc == "" then return canon(f) end
  local ini = byteDe(s, math.floor(f))
  if ini == nil then return -1 end
  local pos = string.find(s, busc, ini, true)
  if pos == nil then return -1 end
  return canon(idxByte(s, pos) or -1)
end

function MET_STR.lastIndexOf(s, busc, desde)
  busc = J.str(busc)
  local n = cpLen(s)
  local f
  if desde == nil then f = n else
    f = enteroInf(desde)
    if f == INF then f = n end
    if f == -INF then f = 0 end
    if f < 0 then f = n + f end
    if f < 0 then return -1 end
    if f > n then f = n end
  end
  if busc == "" then return canon(math.floor(f)) end
  local tope = byteDe(s, math.floor(f))
  if tope == nil then tope = #s + 1 end
  local pos
  local desde2 = 1
  while true do
    local p = string.find(s, busc, desde2, true)
    if p == nil or p > tope then break end
    pos = p
    desde2 = p + 1
  end
  if pos == nil then return -1 end
  return canon(idxByte(s, pos) or -1)
end

function MET_STR.includes(s, busc, desde)
  return MET_STR.indexOf(s, busc, desde) >= 0
end

function MET_STR.startsWith(s, t, pos)
  t = J.str(t)
  local f = enteroInf(pos)
  if #t == 0 then return true end
  if f == INF then return false end
  if f < 0 then f = 0 end
  -- Walk only to the requested codepoint, then compare the exact prefix.
  -- Preserve malformed-byte segmentation at the endpoint; a partial UTF-8
  -- codepoint is not a match. Never build a table of the entire receiver.
  local i, n = 1, #s
  while f > 0 and i <= n do i = i + largoSec(s, i); f = f - 1 end
  local fin = i + #t
  if fin > n + 1 or string.sub(s, i, fin - 1) ~= t then return false end
  while i < fin do i = i + largoSec(s, i) end
  return i == fin
end

function MET_STR.endsWith(s, t, hasta)
  t = J.str(t)
  local n = cpLen(s)
  local e
  if hasta == nil or hasta == INF then e = n else
    e = enteroInf(hasta)
    if e == -INF then e = 0 end
    if e < 0 then e = 0 end
    if e > n then e = n end
  end
  e = math.floor(e)
  local m = cpLen(t)
  if m > e then return false end
  return cpSub(s, e - m, e) == t
end

function MET_STR.slice(s, a, b)
  local n = cpLen(s)
  local i = indiceRel(a, n, 0)
  local j = (b == nil) and n or indiceRel(b, n, n)
  if j < i then return "" end
  return cpSub(s, i, j)
end

function MET_STR.substring(s, a, b)
  local n = cpLen(s)
  -- `enteroInf(nil)` es 0 (ToIntegerOrInfinity de `undefined`), así que el
  -- «sin segundo argumento» hay que verlo ANTES: si no, `"abc".substring(2)`
  -- quedaba en `i=2, j=0`, se intercambiaban y devolvía "ab" en vez de "c".
  local i = enteroInf(a)
  local j = (b == nil) and n or enteroInf(b)
  if i ~= i or i == -INF then i = 0 end
  if i == INF then i = n end
  if j ~= j or j == -INF then j = 0 end
  if j == INF then j = n end
  i, j = math.floor(i), math.floor(j)
  if i > n then i = n end
  if j > n then j = n end
  if i > j then i, j = j, i end
  return cpSub(s, i, j)
end

function MET_STR.substr(s, a, largo_)
  local n = cpLen(s)
  local i = enteroInf(a)
  if i == -INF then i = 0 end
  if i ~= i then i = 0 end
  if i < 0 then i = math.max(0, n + i) end
  i = math.floor(i)
  if i > n then i = n end
  local cnt
  if largo_ == nil then
    cnt = n - i
  else
    cnt = enteroInf(largo_)
    if cnt == INF then cnt = n - i end
    if cnt == -INF or cnt ~= cnt then cnt = 0 end
    cnt = math.floor(cnt)
    if cnt < 0 then cnt = 0 end
    if i + cnt > n then cnt = n - i end
  end
  return cpSub(s, i, i + cnt)
end

--- ¿Patrón regular sin traducir? Sólo ésos lanzan «patrón sin traducir»: una
--- tabla normal es un separador o un buscador más y se convierte con
--- `ToString`, como hace JavaScript (`"abc".replace(["b"], "X")` vale `"aXc"`:
--- un arreglo se une con comas, un objeto da `«[object Object]»`, nil vale
--- `"undefined"` y una cadena no vacía que no aparece se deja igual).
local function esPatronCrudo(v)
  if type(v) ~= "table" or rawget(v, PADRON) == nil then return false end
  return getmetatable(v) ~= ARRA and not J.esError(v)
end

--- Marca un patrón regular que el traductor **no** tradujo (JavaScript tiene
--- regex; Lua no, y `jsToLua.ts` se niega). Sirve para que un patrón que llegue
--- hasta aquí falle claro en vez de tomarse como texto literal.
function J.regexp(fuente)
  local t = J.obj()
  rawset(t, PADRON, J.str(fuente == nil and "" or fuente))
  return t
end

function J.esRegExp(v)
  return esPatronCrudo(v)
end

function MET_STR.split(s, sep, limite)
  local r = J.arr()
  if sep == nil or sep == NULO then
    empuja(r, s)
    return r
  end
  if esPatronCrudo(sep) then
    return J._lanzaTypeError("patrón sin traducir: split(RegExp)")
  end
  local p = J.str(sep)
  local tope
  if limite == nil then tope = math.huge else
    tope = enteroInf(limite)
    if tope < 0 then tope = 0 end
    if tope == math.huge then tope = math.huge end
    tope = math.floor(tope)
  end
  if tope == 0 then return r end
  if p == "" then
    local o = trozos(s)
    for i = 1, #o - 1 do
      if largo(r) >= tope then break end
      empuja(r, string.sub(s, o[i], o[i + 1] - 1))
    end
    return r
  end
  local desde = 1
  while true do
    local a, b = string.find(s, p, desde, true)
    if a == nil then
      empuja(r, string.sub(s, desde))
      break
    end
    empuja(r, string.sub(s, desde, a - 1))
    if largo(r) >= tope then return r end
    desde = b + 1
  end
  while largo(r) > tope do
    rawset(r, largo(r) - 1, nil)
    ponLargo(r, largo(r) - 1)
  end
  return r
end

--- Texto que sustituye a `patron`, con las reglas de reemplazo de JavaScript
--- (`$$`, `$&`, `` $` ``, `$'`). Sin grupos: un patrón regular no se traduce, así
--- que `$1` se queda como está (que es lo que hace Node con un patrón de texto).
local function reemplazo(reemp, hallado, antes, despues)
  local r = J.str(reemp)
  local out = {}
  local i = 1
  while i <= #r do
    local c = string.sub(r, i, i + 1)
    if c == "$$" then
      out[#out + 1] = "$"
      i = i + 2
    elseif c == "$&" then
      out[#out + 1] = hallado
      i = i + 2
    elseif c == "$`" then
      out[#out + 1] = antes
      i = i + 2
    elseif c == "$'" then
      out[#out + 1] = despues
      i = i + 2
    else
      out[#out + 1] = string.sub(r, i, i)
      i = i + 1
    end
  end
  return table.concat(out)
end

local function buscaTexto(s, patron, desdeUno)
  local p = J.str(patron)
  if p == "" then return desdeUno, desdeUno - 1 end
  local a, b = string.find(s, p, desdeUno, true)
  return a, b
end

--- Los metacaracteres que convierten un patrón de `search` en una expresión
--- regular. `search` SIEMPRE compila su argumento como regex (también una
--- cadena: `"abc".search("a.c")` es 0), así que un patrón con éstos no se puede
--- responder con una búsqueda de texto. Se avisa con el mismo error que un
--- RegExp literal en vez de dar un resultado que no es el de JavaScript.
--- El registro vive en `J` y no en un `local` nuevo: el chunk ya está en el
--- tope de 200 locales activos de Lua y un local más lo revienta.
function J.tieneMeta(p)
  local meta = J._metacaracteres
  if meta == nil then
    meta = { "^", "$", ".", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|", "\\" }
    J._metacaracteres = meta
  end
  for _, c in ipairs(meta) do
    if string.find(p, c, 1, true) ~= nil then return true end
  end
  return false
end

function MET_STR.search(s, patron)
  if esPatronCrudo(patron) then return J._lanzaTypeError("patrón sin traducir: search(RegExp)") end
  local texto = J.str(patron)
  if texto ~= "" and J.tieneMeta(texto) then
    return J._lanzaTypeError("patrón sin traducir: search(RegExp)")
  end
  local a = buscaTexto(s, patron, 1)
  if a == nil then return -1 end
  -- `search` da el índice en PUNTOS DE CÓDIGO, no en bytes.
  return utf8.len(string.sub(s, 1, a - 1)) or 0
end

function MET_STR.replace(s, patron, reemp)
  if esPatronCrudo(patron) then return J._lanzaTypeError("patrón sin traducir: replace(RegExp)") end
  local a, b = buscaTexto(s, patron, 1)
  if a == nil then return s end
  local hallado = string.sub(s, a, b)
  return string.sub(s, 1, a - 1) .. reemplazo(reemp, hallado, string.sub(s, 1, a - 1), string.sub(s, b + 1)) .. string.sub(s, b + 1)
end

function MET_STR.replaceAll(s, patron, reemp)
  if esPatronCrudo(patron) then return J._lanzaTypeError("patrón sin traducir: replaceAll(RegExp)") end
  local p = J.str(patron)
  local out = {}
  if p == "" then
    -- `replaceAll("", x)` mete el reemplazo entre TODOS los puntos de código.
    local o = trozos(s)
    for i = 1, #o - 1 do
      out[#out + 1] = reemplazo(reemp, "", string.sub(s, 1, o[i] - 1), string.sub(s, o[i]))
    end
    out[#out + 1] = reemplazo(reemp, "", s, "")
    return table.concat(out)
  end
  local desde = 1
  while true do
    local a, b = string.find(s, p, desde, true)
    if a == nil then
      out[#out + 1] = string.sub(s, desde)
      break
    end
    out[#out + 1] = string.sub(s, desde, a - 1)
    out[#out + 1] = reemplazo(reemp, string.sub(s, a, b), string.sub(s, 1, a - 1), string.sub(s, b + 1))
    desde = b + 1
  end
  return table.concat(out)
end

function MET_STR.toUpperCase(s) return aMayus(s) end
function MET_STR.toLowerCase(s) return aMinus(s) end
function MET_STR.toLocaleUpperCase(s) return aMayus(s) end
function MET_STR.toLocaleLowerCase(s) return aMinus(s) end
function MET_STR.trim(s) return recortaJS(s) end
function MET_STR.trimStart(s) return recortaIzq(s) end
function MET_STR.trimLeft(s) return recortaIzq(s) end
function MET_STR.trimEnd(s) return recortaDer(s) end
function MET_STR.trimRight(s) return recortaDer(s) end

--- Collation de `localeCompare` sin locale. ICU compara en tres pasadas:
--- primaria (qué letras, sin acentos ni caja), secundaria (qué acentos, en su
--- orden) y terciaria (mayúsculas). Aquí se replica para texto latino; los
--- signos llevan peso propio y el resto de alfabetos cae al punto de código,
--- que es donde el modelo deja de ser exacto.
---
--- El orden de los acentos NO es el de sus puntos de código: ICU pone `á` antes
--- que `à`. Se derivó ordenando las variantes acentuadas de cada letra base.
local ACENTO = { [769]=1, [768]=2, [774]=3, [770]=4, [780]=5, [778]=6, [776]=7, [779]=8, [771]=9, [775]=10, [807]=11, [808]=12, [772]=13, [777]=14, [783]=15, [785]=16, [795]=17, [803]=18, [805]=19, [804]=20, [814]=21, [806]=22, [813]=23, [816]=24, [817]=25 }

--- Peso primario de los ASCII en el orden de ICU (la puntuación pesa menos que
--- los dígitos y éstos menos que las letras; el espacio, lo primero).
local PESO_ASCII = {
  [32]=1, [95]=2, [45]=3, [44]=4, [59]=5, [58]=6, [33]=7, [63]=8,
  [46]=9, [39]=10, [34]=11, [40]=12, [41]=13, [91]=14, [93]=15, [123]=16,
  [125]=17, [64]=18, [42]=19, [47]=20, [92]=21, [38]=22, [35]=23, [37]=24,
  [96]=25, [94]=26, [43]=27, [60]=28, [61]=29, [62]=30, [124]=31, [126]=32,
  [36]=33, [48]=40, [49]=41, [50]=42, [51]=43, [52]=44, [53]=45, [54]=46,
  [55]=47, [56]=48, [57]=49, [97]=200, [65]=200, [98]=202, [66]=202, [99]=204,
  [67]=204, [100]=206, [68]=206, [101]=208, [69]=208, [102]=210, [70]=210, [103]=212,
  [71]=212, [104]=214, [72]=214, [105]=216, [73]=216, [106]=218, [74]=218, [107]=220,
  [75]=220, [108]=222, [76]=222, [109]=224, [77]=224, [110]=226, [78]=226, [111]=228,
  [79]=228, [112]=230, [80]=230, [113]=232, [81]=232, [114]=234, [82]=234, [115]=236,
  [83]=236, [116]=238, [84]=238, [117]=240, [85]=240, [118]=242, [86]=242, [119]=244,
  [87]=244, [120]=246, [88]=246, [121]=248, [89]=248, [122]=250, [90]=250,
}

--- NFD de Latin-1 y Latin Extended A/B, generado desde Unicode:
--- `base*1024 + acento1*32 + acento2`. Fuera de estos rangos no se descompone.
local DECOMP = {
  [192]=66624, [193]=66592, [194]=66688, [195]=66848, [196]=66784, [197]=66752, [199]=68960,
  [200]=70720, [201]=70688, [202]=70784, [203]=70880, [204]=74816, [205]=74784, [206]=74880,
  [207]=74976, [209]=80160, [210]=80960, [211]=80928, [212]=81024, [213]=81184, [214]=81120,
  [217]=87104, [218]=87072, [219]=87168, [220]=87264, [221]=91168, [224]=99392, [225]=99360,
  [226]=99456, [227]=99616, [228]=99552, [229]=99520, [231]=101728, [232]=103488, [233]=103456,
  [234]=103552, [235]=103648, [236]=107584, [237]=107552, [238]=107648, [239]=107744, [241]=112928,
  [242]=113728, [243]=113696, [244]=113792, [245]=113952, [246]=113888, [249]=119872, [250]=119840,
  [251]=119936, [252]=120032, [253]=123936, [255]=124128, [256]=66976, [257]=99744, [258]=66656,
  [259]=99424, [260]=66944, [261]=99712, [262]=68640, [263]=101408, [264]=68736, [265]=101504,
  [266]=68928, [267]=101696, [268]=68768, [269]=101536, [270]=69792, [271]=102560, [274]=71072,
  [275]=103840, [276]=70752, [277]=103520, [278]=70976, [279]=103744, [280]=71040, [281]=103808,
  [282]=70816, [283]=103584, [284]=72832, [285]=105600, [286]=72800, [287]=105568, [288]=73024,
  [289]=105792, [290]=73056, [291]=105824, [292]=73856, [293]=106624, [296]=75040, [297]=107808,
  [298]=75168, [299]=107936, [300]=74848, [301]=107616, [302]=75136, [303]=107904, [304]=75072,
  [308]=75904, [309]=108672, [310]=77152, [311]=109920, [313]=77856, [314]=110624, [315]=78176,
  [316]=110944, [317]=77984, [318]=110752, [323]=79904, [324]=112672, [325]=80224, [326]=112992,
  [327]=80032, [328]=112800, [332]=81312, [333]=114080, [334]=80992, [335]=113760, [336]=81152,
  [337]=113920, [340]=84000, [341]=116768, [342]=84320, [343]=117088, [344]=84128, [345]=116896,
  [346]=85024, [347]=117792, [348]=85120, [349]=117888, [350]=85344, [351]=118112, [352]=85152,
  [353]=117920, [354]=86368, [355]=119136, [356]=86176, [357]=118944, [360]=87328, [361]=120096,
  [362]=87456, [363]=120224, [364]=87136, [365]=119904, [366]=87232, [367]=120000, [368]=87296,
  [369]=120064, [370]=87424, [371]=120192, [372]=89216, [373]=121984, [374]=91264, [375]=124032,
  [376]=91360, [377]=92192, [378]=124960, [379]=92480, [380]=125248, [381]=92320, [382]=125088,
  [416]=81440, [417]=114208, [431]=87584, [432]=120352, [461]=66720, [462]=99488, [463]=74912,
  [464]=107680, [465]=81056, [466]=113824, [467]=87200, [468]=119968, [469]=87277, [470]=120045,
  [471]=87265, [472]=120033, [473]=87269, [474]=120037, [475]=87266, [476]=120034, [478]=66797,
  [479]=99565, [480]=66893, [481]=99661, [486]=72864, [487]=105632, [488]=76960, [489]=109728,
  [490]=81280, [491]=114048, [492]=81293, [493]=114061, [496]=108704, [500]=72736, [501]=105504,
  [504]=79936, [505]=112704, [506]=66753, [507]=99521, [512]=67040, [513]=99808, [514]=67072,
  [515]=99840, [516]=71136, [517]=103904, [518]=71168, [519]=103936, [520]=75232, [521]=108000,
  [522]=75264, [523]=108032, [524]=81376, [525]=114144, [526]=81408, [527]=114176, [528]=84448,
  [529]=117216, [530]=84480, [531]=117248, [532]=87520, [533]=120288, [534]=87552, [535]=120320,
  [536]=85696, [537]=118464, [538]=86720, [539]=119488, [542]=73888, [543]=106656, [550]=66880,
  [551]=99648, [552]=71008, [553]=103776, [554]=81133, [555]=113901, [556]=81197, [557]=113965,
  [558]=81216, [559]=113984, [560]=81229, [561]=113997, [562]=91552, [563]=124320, [7680]=67168,
  [7681]=99936, [7682]=67904, [7683]=100672, [7684]=68160, [7685]=100928, [7686]=68384, [7687]=101152,
  [7688]=68961, [7689]=101729, [7690]=69952, [7691]=102720, [7692]=70208, [7693]=102976, [7694]=70432,
  [7695]=103200, [7696]=69984, [7697]=102752, [7698]=70368, [7699]=103136, [7700]=71074, [7701]=103842,
  [7702]=71073, [7703]=103841, [7704]=71392, [7705]=104160, [7706]=71424, [7707]=104192, [7708]=71011,
  [7709]=103779, [7710]=72000, [7711]=104768, [7712]=73120, [7713]=105888, [7714]=74048, [7715]=106816,
  [7716]=74304, [7717]=107072, [7718]=73952, [7719]=106720, [7720]=74080, [7721]=106848, [7722]=74400,
  [7723]=107168, [7724]=75520, [7725]=108288, [7726]=74977, [7727]=107745, [7728]=76832, [7729]=109600,
  [7730]=77376, [7731]=110144, [7732]=77600, [7733]=110368, [7734]=78400, [7735]=111168, [7736]=78413,
  [7737]=111181, [7738]=78624, [7739]=111392, [7740]=78560, [7741]=111328, [7742]=78880, [7743]=111648,
  [7744]=79168, [7745]=111936, [7746]=79424, [7747]=112192, [7748]=80192, [7749]=112960, [7750]=80448,
  [7751]=113216, [7752]=80672, [7753]=113440, [7754]=80608, [7755]=113376, [7756]=81185, [7757]=113953,
  [7758]=81191, [7759]=113959, [7760]=81314, [7761]=114082, [7762]=81313, [7763]=114081, [7764]=81952,
  [7765]=114720, [7766]=82240, [7767]=115008, [7768]=84288, [7769]=117056, [7770]=84544, [7771]=117312,
  [7772]=84557, [7773]=117325, [7774]=84768, [7775]=117536, [7776]=85312, [7777]=118080, [7778]=85568,
  [7779]=118336, [7780]=85034, [7781]=117802, [7782]=85162, [7783]=117930, [7784]=85578, [7785]=118346,
  [7786]=86336, [7787]=119104, [7788]=86592, [7789]=119360, [7790]=86816, [7791]=119584, [7792]=86752,
  [7793]=119520, [7794]=87680, [7795]=120448, [7796]=87808, [7797]=120576, [7798]=87776, [7799]=120544,
  [7800]=87329, [7801]=120097, [7802]=87463, [7803]=120231, [7804]=88352, [7805]=121120, [7806]=88640,
  [7807]=121408, [7808]=89152, [7809]=121920, [7810]=89120, [7811]=121888, [7812]=89312, [7813]=122080,
  [7814]=89408, [7815]=122176, [7816]=89664, [7817]=122432, [7818]=90432, [7819]=123200, [7820]=90336,
  [7821]=123104, [7822]=91456, [7823]=124224, [7824]=92288, [7825]=125056, [7826]=92736, [7827]=125504,
  [7828]=92960, [7829]=125728, [7830]=107296, [7831]=119008, [7832]=122048, [7833]=124096, [7840]=67136,
  [7841]=99904, [7842]=67008, [7843]=99776, [7844]=66689, [7845]=99457, [7846]=66690, [7847]=99458,
  [7848]=66702, [7849]=99470, [7850]=66697, [7851]=99465, [7852]=67140, [7853]=99908, [7854]=66657,
  [7855]=99425, [7856]=66658, [7857]=99426, [7858]=66670, [7859]=99438, [7860]=66665, [7861]=99433,
  [7862]=67139, [7863]=99907, [7864]=71232, [7865]=104000, [7866]=71104, [7867]=103872, [7868]=70944,
  [7869]=103712, [7870]=70785, [7871]=103553, [7872]=70786, [7873]=103554, [7874]=70798, [7875]=103566,
  [7876]=70793, [7877]=103561, [7878]=71236, [7879]=104004, [7880]=75200, [7881]=107968, [7882]=75328,
  [7883]=108096, [7884]=81472, [7885]=114240, [7886]=81344, [7887]=114112, [7888]=81025, [7889]=113793,
  [7890]=81026, [7891]=113794, [7892]=81038, [7893]=113806, [7894]=81033, [7895]=113801, [7896]=81476,
  [7897]=114244, [7898]=81441, [7899]=114209, [7900]=81442, [7901]=114210, [7902]=81454, [7903]=114222,
  [7904]=81449, [7905]=114217, [7906]=81458, [7907]=114226, [7908]=87616, [7909]=120384, [7910]=87488,
  [7911]=120256, [7912]=87585, [7913]=120353, [7914]=87586, [7915]=120354, [7916]=87598, [7917]=120366,
  [7918]=87593, [7919]=120361, [7920]=87602, [7921]=120370, [7922]=91200, [7923]=123968, [7924]=91712,
  [7925]=124480, [7926]=91584, [7927]=124352, [7928]=91424, [7929]=124192,
}

--- Ligaduras: ICU las ordena como el par que representan, con su propio peso
--- secundario (`æ` va justo tras `ae`).
local EXPANSION = {
  [230]="ae", [198]="ae", [339]="oe", [338]="oe", [307]="ij", [306]="ij",
  [223]="ss", [7838]="ss",
}

--- Letras con primaria propia pegada a otra (`ø` tras `o`, `þ` tras `z`).
local PEGADA = {
  [248]="o", [216]="o", [322]="l", [321]="l", [273]="d", [272]="d",
  [383]="s", [254]="z", [222]="z", [331]="n", [330]="n", [305]="i",
  [304]="i",
}

--- Mayúsculas que no son ASCII (las acentuadas salen de `DECOMP`).
local MAYUSCULA = {
  [198]=true, [208]=true, [216]=true, [222]=true, [272]=true, [306]=true, [321]=true, [330]=true,
  [338]=true, [452]=true, [497]=true, [498]=true, [376]=true,
}

local function esMayuscula(cp)
  return (cp >= 65 and cp <= 90) or MAYUSCULA[cp] == true
end

local function pesoPrimario(cp)
  local p = PESO_ASCII[cp]
  if p then return p end
  return 10000 + cp
end

--- Claves de las tres pasadas. La primaria es una lista de pesos; la
--- secundaria, de acentos (0 = sin acento); la terciaria, de mayúsculas.
local function clavesColl(s)
  local prim, sec, ter = {}, {}, {}
  local o = trozos(s)
  for i = 1, #o - 1 do
    local ch = string.sub(s, o[i], o[i + 1] - 1)
    local cp = utf8.codepoint(ch)
    local mayus = esMayuscula(cp)
    local d = DECOMP[cp]
    if d then
      local base = d // 1024
      if base >= 65 and base <= 90 then base = base + 32; mayus = true end
      prim[#prim + 1] = pesoPrimario(base)
      sec[#sec + 1] = (d // 32) % 32
      local a2 = d % 32
      if a2 ~= 0 then sec[#sec + 1] = a2 end
      ter[#ter + 1] = mayus and 1 or 0
    else
      local exp = EXPANSION[cp]
      if exp then
        prim[#prim + 1] = pesoPrimario(string.byte(exp, 1))
        for j = 2, #exp do prim[#prim + 1] = pesoPrimario(string.byte(exp, j)) end
        sec[#sec + 1] = mayus and 200 + cp or 100 + cp
        for _ = 2, #exp do sec[#sec + 1] = 0 end
        for _ = 1, #exp do ter[#ter + 1] = mayus and 1 or 0 end
      else
        local peg = PEGADA[cp]
        if peg then
          prim[#prim + 1] = pesoPrimario(string.byte(peg)) + 1
        else
          prim[#prim + 1] = pesoPrimario(mayus and cp + 32 or cp)
        end
        sec[#sec + 1] = 0
        ter[#ter + 1] = mayus and 1 or 0
      end
    end
  end
  return prim, sec, ter
end

local function comparaListas(a, b)
  local n = math.min(#a, #b)
  for i = 1, n do
    if a[i] ~= b[i] then return a[i] < b[i] and -1 or 1 end
  end
  if #a == #b then return 0 end
  return #a < #b and -1 or 1
end

function MET_STR.localeCompare(s, otro)
  local b = J.str(otro)
  local pa, sa, ta = clavesColl(s)
  local pb, sb, tb = clavesColl(b)
  local d = comparaListas(pa, pb)
  if d ~= 0 then return d end
  d = comparaListas(sa, sb)
  if d ~= 0 then return d end
  return comparaListas(ta, tb)
end

function MET_STR.concat(s, ...)
  local out = { s }
  local cnt = select("#", ...)
  for i = 1, cnt do out[#out + 1] = J.str(select(i, ...)) end
  return table.concat(out)
end

-- `repeat` es palabra reservada de Lua: no se puede escribir `MET_STR.repeat`.
-- El mensaje lleva el valor, como el de V8 (`Invalid count value: -1`).
MET_STR["repeat"] = function(s, k)
  local n = enteroInf(k)
  if n ~= n or n < 0 then
    return J._lanzaRange("Invalid count value: " .. J.str(k))
  end
  if n == INF then
    return J._lanzaRange("Invalid count value: Infinity")
  end
  n = math.floor(n)
  if n == 0 or s == "" then return "" end
  return string.rep(s, n)
end

--- Rellena hasta `objetivo` puntos de código (nil si no cabe el relleno).
local function rellena(s, objetivo, pad, porIzquierda)
  local n = cpLen(s)
  local meta = enteroInf(objetivo)
  if meta == -INF then meta = 0 end
  if meta ~= meta or meta == INF then return s end
  meta = math.floor(meta)
  if meta <= n then return s end
  if pad == nil then pad = " " end
  pad = J.str(pad)
  if pad == "" then return s end
  local falta = meta - n
  local lp = cpLen(pad)
  local cuerpo = string.rep(pad, math.floor(falta / lp))
  local resto = falta - cpLen(cuerpo)
  if resto > 0 then cuerpo = cuerpo .. cpSub(pad, 0, resto) end
  if porIzquierda then return cuerpo .. s end
  return s .. cuerpo
end

function MET_STR.padStart(s, objetivo, pad)
  return rellena(s, objetivo, pad, true)
end

function MET_STR.padEnd(s, objetivo, pad)
  return rellena(s, objetivo, pad, false)
end

--- Sustitución con búsqueda de cadena (sin regex). `$&`, `` $` ``, `$'` y `$$`
--- funcionan; `$1` queda literal porque no hay grupos. Un patrón que no es
--- cadena se convierte con `ToString`, como en JavaScript: un arreglo se une
--- (`["b"]` → `"b"`), un objeto da `«[object Object]»` y nil `"undefined"`.
local function reemplaza(s, pat, repl, todos)
  if esPatronCrudo(pat) then
    return J._lanzaTypeError("patrón sin traducir: replace(RegExp)")
  end
  if type(repl) ~= "function" then repl = J.str(repl) end
  local p
  if type(pat) ~= "string" then p = J.str(pat) else p = pat end
  local function trozoTexto(ini, fin, offset)
    if type(repl) == "function" then
      return J.str(repl(s:sub(ini, fin), offset, s))
    end
    local out = {}
    local i = 1
    local lr = #repl
    while i <= lr do
      local c = string.sub(repl, i, i)
      if c == "$" and i < lr then
        local nx = string.sub(repl, i + 1, i + 1)
        if nx == "$" then
          out[#out + 1] = "$"
          i = i + 2
        elseif nx == "&" then
          out[#out + 1] = s:sub(ini, fin)
          i = i + 2
        elseif nx == "`" then
          out[#out + 1] = s:sub(1, ini - 1)
          i = i + 2
        elseif nx == "'" then
          out[#out + 1] = s:sub(fin + 1)
          i = i + 2
        else
          out[#out + 1] = c
          i = i + 1
        end
      else
        out[#out + 1] = c
        i = i + 1
      end
    end
    return table.concat(out)
  end
  if p == "" then
    -- patrón vacío: JS interpone antes de cada carácter (y al final)
    local out = {}
    local o = trozos(s)
    out[#out + 1] = trozoTexto(o[1], o[1] - 1, 0)
    if todos then
      for i = 1, #o - 1 do
        out[#out + 1] = string.sub(s, o[i], o[i + 1] - 1)
        out[#out + 1] = trozoTexto(o[i + 1], o[i], i)
      end
    else
      out[#out + 1] = s
    end
    return table.concat(out)
  end
  local desde = 1
  local trozosOut = {}
  local primera = true
  while true do
    local a, b = string.find(s, p, desde, true)
    if a == nil then
      trozosOut[#trozosOut + 1] = s:sub(desde)
      break
    end
    if not primera or todos then
      trozosOut[#trozosOut + 1] = s:sub(desde, a - 1)
      trozosOut[#trozosOut + 1] = trozoTexto(a, b, idxByte(s, a) or 0)
    else
      trozosOut[#trozosOut + 1] = s:sub(desde, a - 1)
      trozosOut[#trozosOut + 1] = trozoTexto(a, b, idxByte(s, a) or 0)
      primera = false
    end
    desde = b + 1
    if not todos then
      trozosOut[#trozosOut + 1] = s:sub(desde)
      break
    end
  end
  return table.concat(trozosOut)
end

MET_STR["replace"] = function(s, pat, repl)
  return reemplaza(s, pat, repl, false)
end

MET_STR["replaceAll"] = function(s, pat, repl)
  if esPatronCrudo(pat) then
    return J._lanzaTypeError("patrón sin traducir: replaceAll(RegExp)")
  end
  return reemplaza(s, pat, repl, true)
end

--- LÍMITE: sólo es fiel para ASCII (NFC/NFD/NFKC/NFKD coinciden). Para texto no
--- ASCII lanza en vez de devolver la cadena sin tocar.
MET_STR["normalize"] = function(s, forma)
  if forma ~= nil and forma ~= "NFC" and forma ~= "NFD" and forma ~= "NFKC" and forma ~= "NFKD" then
    return J._lanzaTypeError("Normalization form must be one of 'NFC', 'NFD', 'NFKC', or 'NFKD'")
  end
  for i = 1, #s do
    if string.byte(s, i) > 127 then
      return J._lanzaTypeError("normalize sin tablas Unicode: cadena no ASCII")
    end
  end
  return s
end

-- ================================================================================
-- console
-- ================================================================================

local function esIdentificador(k)
  if type(k) ~= "string" then return false end
  if k == "" then return false end
  return string.match(k, "^[%a_][%w_]*$") ~= nil
end

--- Comillas de `util.inspect` de Node. No es `JSON.stringify`: elige entre
--- comilla simple, doble y plantilla la que MENOS escapes necesita, y sólo
--- escapa lo que en esa comilla no se puede escribir. Un texto que lleva los
--- tres signos va con comilla simple; `a'"b` cabe en una plantilla sin escapar
--- nada, y por eso Node lo imprime con acentos graves.
local function citaCadena(s)
  local tiene = { ["'"] = false, ['"'] = false, ["`"] = false }
  local i = 1
  local n = #s
  while i <= n do
    local c = string.sub(s, i, i)
    if tiene[c] ~= nil then tiene[c] = true end
    i = i + 1
  end
  local comilla = "'"
  if tiene["'"] then
    if not tiene['"'] then
      comilla = '"'
    elseif not tiene["`"] then
      comilla = "`"
    end
  end
  local out = { comilla }
  i = 1
  while i <= n do
    local c = string.sub(s, i, i)
    local b = string.byte(s, i)
    if c == "\\" then
      out[#out + 1] = "\\\\"
    elseif c == "\n" then
      out[#out + 1] = "\\n"
    elseif c == "\r" then
      out[#out + 1] = "\\r"
    elseif c == "\t" then
      out[#out + 1] = "\\t"
    elseif b == 8 then
      out[#out + 1] = "\\b"
    elseif b == 12 then
      out[#out + 1] = "\\f"
    elseif b < 32 or b == 127 then
      out[#out + 1] = string.format("\\x%02X", b)
    elseif c == comilla then
      out[#out + 1] = "\\" .. c
    elseif comilla == "`" and c == "$" and string.sub(s, i + 1, i + 1) == "{" then
      out[#out + 1] = "\\$"
    else
      out[#out + 1] = c
    end
    i = i + 1
  end
  out[#out + 1] = comilla
  return table.concat(out)
end

local function citaClave(k)
  if esIdentificador(k) then return k end
  return citaCadena(J.str(k))
end

--- ToString de un número para `inspect`: el -0 se imprime como «-0».
local function numIns(v)
  if v ~= v then return "NaN" end
  if v == INF then return "Infinity" end
  if v == -INF then return "-Infinity" end
  if v == 0 and (1 / v) < 0 then return "-0" end
  return numAstr(v)
end

local PROFUNDIDAD = 2
-- Node corta `console.log` a multilínea con `breakLength` 80 (columnas de la
-- terminal − 2; 80 cuando la salida no es un TTY) y `compact: 3`: un arreglo de
-- más de seis elementos se agrupa en columnas (`groupArrayElements`), no una
-- línea por elemento. Las dos cosas se portan aquí; antes se cortaba a 71
-- caracteres por la cuenta de la forma de una línea y salían bloques de un
-- elemento por línea donde Node pone una rejilla.
local ANCHO = 80
local COMPACTO = 3
--- Ancho de un texto como lo mide Node (`getStringWidth`): cuenta puntos de
--- código, no bytes. Aquí las cadenas son bytes UTF-8, así que se usa `utf8.len`.
local function anchoTexto(s)
  return utf8.len(s) or #s
end

--- `groupArrayElements` de Node: cuántas columnas caben. Devuelve 0 si no hay
--- que agrupar. Sólo se llama con más de seis entradas.
local function columnasDeRejilla(partes, nivel)
  local n = #partes
  local maxLen, total = 0, 0
  for i = 1, n do
    local len = anchoTexto(partes[i])
    total = total + len + 2
    if len > maxLen then maxLen = len end
  end
  local actualMax = maxLen + 2
  local indent = nivel * 2
  if not (actualMax * 3 + indent < ANCHO and (total / actualMax > 5 or maxLen <= 6)) then
    return 0
  end
  local sesgo = math.sqrt(actualMax - total / n)
  local biasedMax = math.max(actualMax - 3 - sesgo, 1)
  local columnas = math.min(
    math.floor(math.sqrt(2.5 * biasedMax * n) / biasedMax + 0.5),
    math.floor((ANCHO - indent) / actualMax),
    COMPACTO * 4,
    15
  )
  if columnas <= 1 then return 0 end
  return columnas
end

--- Reparte las entradas en filas de `columnas`, rellenando como Node: el
--- último elemento de cada fila va pegado a la derecha si son todos números, y
--- sin relleno si hay alguno que no lo es.
local function rejilla(partes, columnas, numerico)
  local n = #partes
  local anchos = {}
  local dataLen = {}
  for i = 1, columnas do
    local m = 0
    local j = i
    while j <= n do
      local len = anchoTexto(partes[j])
      dataLen[j] = len
      if len > m then m = len end
      j = j + columnas
    end
    anchos[i] = m + 2
  end
  local filas = {}
  local i = 1
  while i <= n do
    local ultimo = math.min(i + columnas - 1, n)
    local trozos = {}
    for j = i, ultimo - 1 do
      local objetivo = anchos[j - i + 1]
      local t = partes[j] .. ", "
      local falta = objetivo - anchoTexto(t)
      if falta > 0 then
        -- Node usa el MISMO relleno en todas las entradas de la fila: por la
        -- izquierda si el arreglo es todo números, por la derecha si no.
        t = numerico and (string.rep(" ", falta) .. t) or (t .. string.rep(" ", falta))
      end
      trozos[#trozos + 1] = t
    end
    local t = partes[ultimo]
    if numerico then
      local objetivo = anchos[ultimo - i + 1] - 2
      local len = anchoTexto(t)
      if len < objetivo then t = string.rep(" ", objetivo - len) .. t end
    end
    trozos[#trozos + 1] = t
    filas[#filas + 1] = table.concat(trozos)
    i = ultimo + 1
  end
  return filas
end

local function insp(v, nivel, vistos)
  if v == nil then return "undefined" end
  if v == JNULO then return "null" end
  local tk = type(v)
  if tk == "boolean" then return v and "true" or "false" end
  if tk == "number" then return numIns(v) end
  if tk == "string" then
    if nivel == 0 then return v end
    return citaCadena(v)
  end
  if tk == "function" then
    -- Node nombra la función en `console.log`: `[Function: do7]`. El nombre lo
    -- pone `J.obj` al registrar un método y `escribeFunc` al crear la clase.
    local nm = J.prop(v, "name")
    if nm ~= nil and nm ~= "" then return "[Function: " .. nm .. "]" end
    return "[Function (anonymous)]"
  end
  if tk ~= "table" then return tostring(v) end
  -- Un Error se muestra como en Node («TypeError: texto»), no como un objeto.
  if J.esError ~= nil and J.esError(v) then
    local nm = v.name
    local ms = v.message
    if ms == nil or ms == "" then return J.str(nm) end
    return J.str(nm) .. ": " .. J.str(ms)
  end
  -- Una CLASE se imprime como `[class K]`: en JavaScript una clase es una
  -- función, y `util.inspect` la trata como tal (sin `new`, claro). Va antes del
  -- registro de circulares porque una clase se contiene a sí misma por el
  -- nombre y Node no la marca `[Circular]`.
  -- Una CLASE con CAMPOS ESTÁTICOS lleva sus valores entre llaves después,
  -- como Node: `[class K] { st: 5 }`. Los métodos estáticos NO se listan (no
  -- son enumerables), así que `class Q { static ver(){} }` sale `[class Q]`.
  local fuenteClase = FUENTE_CLASE[v]
  if fuenteClase ~= nil then
    local nombre = NOMBRE_CLASE[v]
    local cabeza = (nombre == nil or nombre == "") and "[class (anonymous)]" or ("[class " .. nombre .. "]")
    -- Los campos estáticos viven en la PROPIA tabla de la clase
    -- (`J.campoEstatico` hace `rawset(C, nombre, valor)`), con su orden en ORD.
    local campos = {}
    local ord = rawget(v, ORD)
    if ord ~= nil then
      for _, k in ipairs(ord) do
        if type(k) == "string" and not esInterno(k) then
          campos[#campos + 1] = citaClave(k) .. ": " .. insp(rawget(v, k), nivel + 1, vistos)
        end
      end
    end
    if #campos == 0 then return cabeza end
    return cabeza .. " { " .. table.concat(campos, ", ") .. " }"
  end
  if vistos[v] then
    -- Node numera los valores circulares (`[Circular *1]`); el número se
    -- asigna la primera vez que el valor aparece como referencia de vuelta.
    if vistos.ids == nil then vistos.ids = {} end
    local id = vistos.ids[v]
    if id == nil then
      id = #vistos.ids + 1
      vistos.ids[v] = id
      vistos.ids[id] = v
    end
    return "[Circular *" .. id .. "]"
  end
  local m = getmetatable(v)
  if nivel > PROFUNDIDAD then
    -- Node comprueba la profundidad DESPUÉS de resolver los valores vacíos: un
    -- arreglo vacío (`[]`), un `Map(0) {}`, un `Set(0) {}` o un `{}` se
    -- imprimen enteros a cualquier profundidad, y sólo lo que tiene contenido
    -- sale como `[Array]`, `[Map]`, `[Set]`, `[Object]` o `[Q]`. El corte iba
    -- antes, así que `{a:{b:{c:{}}}}` daba `[Object]` donde Node da `{}`.
    local ord = rawget(v, ORD)
    local propios = 0
    local clavesArr = nil
    if m == ARRA then
      clavesArr = J.claves(v)
      propios = largo(clavesArr)
    elseif m == MAPA or m == SETA then
      clavesArr = J.claves(v)
      propios = largo(clavesArr)
    end
    if m == ARRA and largo(v) == 0 and propios == 0 then return "[]" end
    if m == MAPA and J._tamano(v) == 0 and propios == 0 then return "Map(0) {}" end
    if m == SETA and J._tamano(v) == 0 and propios == 0 then return "Set(0) {}" end
    -- Una instancia de clase se nombra con su constructor; una llana no.
    local proto = m
    if proto ~= nil and CLASE[proto] == nil then
      local f = rawget(proto, "constructor")
      if type(f) == "function" and MARCA[f] ~= nil then proto = MARCA[f] end
    end
    local nombre = nil
    if proto ~= nil and CLASE[proto] ~= nil then
      local nm = NOMBRE_CLASE[proto]
      if nm ~= nil and nm ~= "" then nombre = nm end
    end
    if m ~= ARRA and m ~= MAPA and m ~= SETA and #J.claves(v) == 0 then
      return (nombre ~= nil and (nombre .. " {}")) or "{}"
    end
    if m == ARRA then return "[Array]" end
    if m == MAPA then return "[Map]" end
    if m == SETA then return "[Set]" end
    if nombre ~= nil then return "[" .. nombre .. "]" end
    return "[Object]"
  end
  vistos[v] = true
  local partes, prefijo, numerico
  if m == MAPA then
    prefijo = "Map(" .. tostring(J._tamano(v)) .. ") "
    partes = {}
    local items = J.iterador(v)
    for i = 0, largo(items) - 1 do
      local e = rawget(items, i)
      partes[#partes + 1] = insp(J.prop(e, 0), nivel + 1, vistos) .. " => " ..
        insp(J.prop(e, 1), nivel + 1, vistos)
    end
  elseif m == SETA then
    prefijo = "Set(" .. tostring(J._tamano(v)) .. ") "
    partes = {}
    local items = J.iterador(v)
    for i = 0, largo(items) - 1 do
      partes[#partes + 1] = insp(rawget(items, i), nivel + 1, vistos)
    end
  end
  if m == MAPA or m == SETA then
    -- Un Map/Set puede llevar propiedades propias (`st.if = "null"`); Node las
    -- imprime DESPUÉS de las entradas, con las claves numéricas primero. Antes
    -- sólo se veían las entradas y `console.log(st)` perdía `if: 'null'`.
    local ks = J.claves(v)
    for i = 0, largo(ks) - 1 do
      local k = rawget(ks, i)
      partes[#partes + 1] = citaClave(k) .. ": " .. insp(J.prop(v, k), nivel + 1, vistos)
    end
  elseif m == ARRA then
    prefijo = ""
    partes = {}
    -- Un hueco no es `undefined`: Node lo cuenta y escribe `<N empty item(s)>`.
    local huecos = 0
    local function cerrarHuecos()
      if huecos > 0 then
        partes[#partes + 1] = "<" .. huecos .. (huecos == 1 and " empty item" or " empty items") .. ">"
        huecos = 0
      end
    end
    for i = 0, largo(v) - 1 do
      if esHueco(v, i) then
        huecos = huecos + 1
      else
        cerrarHuecos()
        -- `rawget` da `nil` tanto en un hueco como en un `undefined` presente,
        -- pero aquí ya se descartó el hueco: el `nil` es un `undefined` de
        -- verdad y va impreso como tal.
        partes[#partes + 1] = insp(rawget(v, i), nivel + 1, vistos)
      end
    end
    cerrarHuecos()
    numerico = true
    for i = 0, largo(v) - 1 do
      if not esHueco(v, i) then
        local it = rawget(v, i)
        if type(it) ~= "number" then numerico = false break end
      end
    end
    -- Un arreglo también puede tener propiedades propias (`a.extra = 1`), y
    -- Node las imprime dentro de los corchetes, después de los elementos.
    local ord = rawget(v, ORD)
    if ord ~= nil then
      for _, k in ipairs(ord) do
        if type(k) == "string" and not esIndiceNum(k) and not esInterno(k) then
          partes[#partes + 1] = citaClave(k) .. ": " .. insp(rawget(v, k), nivel + 1, vistos)
        end
      end
    end
  else
    -- Una INSTANCIA de clase se imprime con el nombre delante y sin comillas:
    -- `p { cf8: 1 }` (Node usa `[constructor.name]`), y también cuando aparece
    -- dentro de un arreglo o de otro objeto. Se reconoce por la metatabla de la
    -- instancia, que es la tabla-prototype que creó `J.clase`.
    prefijo = ""
    local proto = m
    if proto ~= nil and CLASE[proto] == nil then
      local f = rawget(proto, "constructor")
      if type(f) == "function" and MARCA[f] ~= nil then proto = MARCA[f] end
    end
    if proto ~= nil and CLASE[proto] ~= nil then
      local nm = NOMBRE_CLASE[proto]
      if nm ~= nil and nm ~= "" then prefijo = nm .. " " end
    end
    partes = {}
    numerico = false
    local ks = J.claves(v)
    for i = 0, largo(ks) - 1 do
      local k = rawget(ks, i)
      partes[#partes + 1] = citaClave(k) .. ": " .. insp(J.prop(v, k), nivel + 1, vistos)
    end
  end
  vistos[v] = nil
  local abre, cierra = "[", "]"
  if prefijo ~= "" or m == MAPA or m == SETA then
    abre, cierra = "{", "}"
  elseif m ~= ARRA then
    abre, cierra = "{", "}"
  end
  if #partes == 0 then
    if m == ARRA then return "[]" end
    return prefijo .. "{}"
  end
  local uno = table.concat(partes, ", ")
  if m == ARRA then
    uno = "[" .. " " .. uno .. " " .. "]"
  else
    uno = prefijo .. "{" .. " " .. uno .. " " .. "}"
  end
  -- si un descendiente apuntó otra vez a este valor, Node lo marca al
  -- principio de SU propia impresión: `<ref *1> { … }`. Ese texto es el `base`
  -- de `reduceToSingleString`: va delante de la llave también en la forma de
  -- varias líneas, y su longitud ÉL MISMO CUENTA en `isBelowBreakLength` (por
  -- eso un objeto circular se parte antes que el mismo objeto sin marca).
  local refBase = ""
  if vistos.ids ~= nil and vistos.ids[v] ~= nil then
    refBase = "<ref *" .. vistos.ids[v] .. ">"
    uno = refBase .. " " .. uno
  end
  -- `reduceToSingleString` de Node, en su orden: PRIMERO se agrupa un arreglo
  -- de más de seis entradas (`groupArrayElements`), y sólo si no hay rejilla se
  -- prueba la forma de una línea. Al revés, `[1, 22, 333, 4444, 55555, 666666, 7]`
  -- cabía en 80 y salía en una línea donde Node pone la rejilla.
  if m == ARRA and #partes > 6 then
    local columnas = columnasDeRejilla(partes, nivel)
    if columnas > 1 then
      local filas = rejilla(partes, columnas, numerico)
      local sangra = string.rep(" ", nivel * 2 + 2)
      local abreRejilla = refBase ~= "" and (refBase .. " [") or "["
      return abreRejilla .. "\n" .. sangra .. table.concat(filas, ",\n" .. sangra) .. "\n" ..
        string.rep(" ", nivel * 2) .. "]"
    end
  end
  -- `isBelowBreakLength`: cabe si el total (cada entrada más su coma y las
  -- comas de separación) no pasa del ancho, y `base` no lleva salto de línea.
  local start = #partes + (nivel * 2) + #abre + #prefijo + #refBase + 10
  local total = #partes + start
  local cabe = total + #partes <= ANCHO
  if cabe then
    for i = 1, #partes do
      total = total + anchoTexto(partes[i])
      if total > ANCHO then cabe = false break end
    end
    -- Node comprueba además que el texto unido no traiga saltos de línea: un
    -- hijo que ya salió en bloque obliga al padre a partirse también.
    if cabe and uno:find("\n", 1, true) then cabe = false end
  end
  if cabe then return uno end
  local sangra = string.rep(" ", (nivel + 1) * 2)
  local cuerpo = sangra .. table.concat(partes, ",\n" .. sangra)
  local cabeza = refBase ~= "" and (refBase .. " " .. prefijo .. abre) or (prefijo .. abre)
  return cabeza .. "\n" .. cuerpo .. "\n" .. string.rep(" ", nivel * 2) .. cierra
end

-- ================================================================================
-- console (formato de `util.inspect` en una línea, con salto a multilinea a 128)
-- ================================================================================

local NILS = setmetatable({}, { __name = "undefined" })

--- `J.formatea(v)` — lo que imprime `console.log` de un valor.
function J.formatea(v)
  return insp(v, 0, {})
end

local function fmtS(v)
  if v == nil then return "undefined" end
  if type(v) == "string" then return v end
  return insp(v, 1, {})
end

local function fmtNum(v, entero)
  local n = J.num(v)
  if n ~= n then return "NaN" end
  if n == INF then return "Infinity" end
  if n == -INF then return "-Infinity" end
  if entero then
    if n == 0 then return "0" end
    local t = n > 0 and math.floor(n) or math.ceil(n)
    if (1 / (t * 1.0)) < 0 and t == 0 then return "-0" end
    return numAstr(canon(t))
  end
  if n == 0 and (1 / n) < 0 then return "-0" end
  return numAstr(n)
end

--- `util.format` de Node: `%s %d %i %f %j %o %O %c %%`.
local function formato(vals, cnt)
  if cnt == 0 then return "" end
  local function get(i)
    local v = vals[i]
    if v == nil or v == NILS then return nil end
    return v
  end
  local primero = get(1)
  if type(primero) ~= "string" or not string.find(primero, "%%[sdifoOjc%%]") then
    local partes = {}
    for i = 1, cnt do partes[#partes + 1] = insp(get(i), 0, {}) end
    return table.concat(partes, " ")
  end
  local out = {}
  local arg = 2
  local i = 1
  local lp = #primero
  while i <= lp do
    local c = string.sub(primero, i, i)
    if c == "%" and i < lp then
      local e = string.sub(primero, i + 1, i + 1)
      if e == "%" then
        out[#out + 1] = "%"
        i = i + 2
      elseif e == "s" then
        out[#out + 1] = fmtS(get(arg))
        arg = arg + 1
        i = i + 2
      elseif e == "d" or e == "f" then
        out[#out + 1] = fmtNum(get(arg), false)
        arg = arg + 1
        i = i + 2
      elseif e == "i" then
        out[#out + 1] = fmtNum(get(arg), true)
        arg = arg + 1
        i = i + 2
      elseif e == "j" then
        local okx, r = pcall(J.JSON.stringify, get(arg))
        out[#out + 1] = okx and tostring(r) or "[Circular]"
        arg = arg + 1
        i = i + 2
      elseif e == "o" or e == "O" then
        out[#out + 1] = insp(get(arg), 1, {})
        arg = arg + 1
        i = i + 2
      elseif e == "c" then
        arg = arg + 1
        i = i + 2
      else
        out[#out + 1] = c
        i = i + 1
      end
    else
      out[#out + 1] = c
      i = i + 1
    end
  end
  for k = arg, cnt do
    out[#out + 1] = " "
    out[#out + 1] = insp(get(k), 0, {})
  end
  return table.concat(out)
end

local cons = {}

--- `console.log(...)` — una llamada a `print` con el texto de Node.
local function empaqueta(...)
  local cnt = select("#", ...)
  local vals = {}
  for i = 1, cnt do
    local v = select(i, ...)
    vals[i] = (v == nil) and NILS or v
  end
  return vals, cnt
end

function cons.log(...)
  local vals, cnt = empaqueta(...)
  print(formato(vals, cnt))
  return nil
end

cons.info = cons.log

function cons.warn(...)
  local vals, cnt = empaqueta(...)
  print(formato(vals, cnt))
  return nil
end

cons.error = cons.warn

function cons.debug(...)
  return cons.log(...)
end

function cons.dir(v)
  return cons.log(v)
end

function cons.assert_(v, ...)
  if J.t(v) then return nil end
  return cons.error(...)
end

J.console = cons

-- ================================================================================
-- Math
-- ================================================================================

local mat = {}

local function fl(v)
  return aFloat(J.num(v))
end

function mat.floor(v)
  local x = fl(v)
  if x ~= x or not finito(x) then return x end
  local f = math.floor(x)
  if f == 0 then return (1 / (x * 1.0)) < 0 and -0.0 or 0 end
  return canon(f)
end

function mat.ceil(v)
  local x = fl(v)
  if x ~= x or not finito(x) then return x end
  local f = math.ceil(x)
  if f == 0 then return (x < 0 or (x == 0 and (1 / x) < 0)) and -0.0 or 0 end
  return canon(f)
end

--- `Math.round`: media hacia arriba, con `-0` para el rango (-0.5, -0].
function mat.round(v)
  local x = fl(v)
  if x ~= x or x == INF or x == -INF then return x end
  if x == 0 then return x end
  if x < 0 and x >= -0.5 then return -0.0 end   -- (-0.5, -0] da -0
  return canon(math.floor(x + 0.5))
end

function mat.abs(v)
  local x = fl(v)
  if x ~= x then return x end
  if x == INF or x == -INF then return INF end
  if x == 0 then return 0 end
  return canon(x < 0 and -x or x)
end

function mat.sqrt(v)
  return math.sqrt(fl(v))
end

function mat.cbrt(v)
  local x = fl(v)
  if x ~= x or x == INF or x == -INF or x == 0 then return x end
  if x < 0 then return -(math.pow(-x, 1 / 3)) end
  return math.pow(x, 1 / 3)
end

function mat.pow(a, b)
  return J.pow(a, b)
end

function mat.exp(v)
  local x = fl(v)
  if x ~= x then return x end
  return math.exp(x)
end

function mat.log(v)
  local x = fl(v)
  if x ~= x then return x end
  if x == INF then return INF end
  if x == -INF then return NAN end
  return math.log(x)
end

function mat.log2(v)
  local x = fl(v)
  if x ~= x or x == INF or x == -INF then return x end
  if x == 0 then return -INF end
  if x < 0 then return NAN end
  -- LÍMITE: sin log2 en Lua; exacto para potencias de dos, resto 1/ln(2).
  local r = math.log(x) / 0.6931471805599453
  if x >= 1 and x <= LIM_CANAL then
    local n = math.floor(r + 0.5)
    if n >= 0 and n < 1024 and math.pow(2, n) == x then return canon(n) end
  end
  return r
end

function mat.log10(v)
  local x = fl(v)
  if x ~= x or x == INF then return x end
  if x == -INF or x < 0 then return NAN end
  if x == 0 then return -INF end
  local r = math.log(x) / 2.302585092994046
  if x >= 1 and x <= LIM_CANAL then
    local n = math.floor(r + 0.5)
    if n >= 0 and n < 309 and math.pow(10, n) == x then return canon(n) end
  end
  return r
end

function mat.sin(v) return math.sin(fl(v)) end
function mat.cos(v) return math.cos(fl(v)) end
function mat.tan(v) return math.tan(fl(v)) end
function mat.asin(v) return math.asin(fl(v)) end
function mat.acos(v) return math.acos(fl(v)) end

function mat.atan(v)
  return math.atan(fl(v))
end

function mat.atan2(y, x)
  local a = fl(y)
  local b = fl(x)
  if a ~= a or b ~= b then return NAN end
  -- math.atan(y, x) de Lua sigue C99: coincide con el cuadro de JavaScript.
  return math.atan(a, b)
end

function mat.trunc(v)
  local x = fl(v)
  if x ~= x or not finito(x) then return x end
  local t = x > 0 and math.floor(x) or math.ceil(x)
  if t == 0 then return (1 / x) < 0 and -0.0 or 0 end
  return canon(t)
end

function mat.sign(v)
  local x = fl(v)
  if x ~= x then return x end
  if x > 0 then return 1 end
  if x < 0 then return -1 end
  if (1 / x) < 0 then return -0.0 end
  return 0
end

function mat.hypot(...)
  local vs, cnt = J._varargs(...)
  local mayor = 0
  local v = {}
  for i = 1, cnt do
    local x = fl(vs[i])
    if x ~= x then return NAN end
    x = x < 0 and -x or x
    if x == INF then return INF end
    v[i] = x
    if x > mayor then mayor = x end
  end
  if mayor == 0 then return 0 end
  local s = 0
  for i = 1, cnt do
    local r = v[i] / mayor
    s = s + r * r
  end
  return canon(mayor * math.sqrt(s))
end

--- Comparación de `Math.max`/`Math.min`: `-0` va por debajo de `+0`.
local function menorParaExtremos(a, b)
  if menosNum(a, b) then return true end
  if a == 0 and (1 / a) < 0 and b == 0 and (1 / b) > 0 then return true end
  return false
end

function mat.max(...)
  local vs, cnt = J._varargs(...)
  if cnt == 0 then return -INF end
  local res = J.num(vs[1])
  if res ~= res then return NAN end
  for i = 2, cnt do
    local x = J.num(vs[i])
    if x ~= x then return NAN end
    if menorParaExtremos(res, x) then res = x end
  end
  return canon(res)
end

function mat.min(...)
  local vs, cnt = J._varargs(...)
  if cnt == 0 then return INF end
  local res = J.num(vs[1])
  if res ~= res then return NAN end
  for i = 2, cnt do
    local x = J.num(vs[i])
    if x ~= x then return NAN end
    if menorParaExtremos(x, res) then res = x end
  end
  return canon(res)
end

function mat.random()
  return math.random()
end

mat.PI = math.pi
mat.E = math.exp(1)
mat.INFINITY = INF
mat.NEGATIVE_INFINITY = -INF
mat.NaN = NAN
mat.MAX_VALUE = 1.7976931348623157e+308
--- Valor absoluto de un número. No se usa `math.abs`: el intérprete del
--- proyecto sólo lo acepta con enteros («number expected, got number» con float).
function J._absNum(x)
  if x ~= x then return x end
  if x < 0 then return -x end
  if x == 0 then return 0 end          -- -0 pasa a 0, como Math.abs
  return x
end

--- `Math.clz32`: ceros a la izquierda del entero de 32 bits sin signo.
function mat.clz32(v)
  local n = touint32(v)
  if n == 0 then return 32 end
  local c = 0
  local mask = 1 << 31
  while mask > 0 and (n & mask) == 0 do
    c = c + 1
    mask = mask >> 1
  end
  return c
end

--- `Math.imul`: producto entero de 32 bits con signo.
function mat.imul(a, b)
  return toint32(toint32(a) * toint32(b))
end

--- `Math.fround`: el float32 más cercano.
function mat.fround(v)
  local x = fl(v)
  if x ~= x or x == INF or x == -INF or x == 0 then return x end
  local neg = x < 0
  local a = neg and -x or x
  local e = math.floor(math.log(a) / math.log(2))
  if e > 127 then return neg and -INF or INF end
  if e < -126 then
    -- subnormal: el quantum fijo es 2^-149
    local q = a / 2 ^ -149
    local ent = math.floor(q)
    local frac = q - ent
    if frac > 0.5 or (frac == 0.5 and ent % 2 ~= 0) then ent = ent + 1 end
    local r = ent * 2 ^ -149
    return neg and -r or r
  end
  local esc = 2 ^ (e - 23)
  -- redondeo al par (IEEE 754 round-to-nearest-even), no medio-arriba
  local q = a / esc
  local ent = math.floor(q)
  local frac = q - ent
  if frac > 0.5 or (frac == 0.5 and ent % 2 ~= 0) then ent = ent + 1 end
  local r = ent * esc
  if r > 3.4028235677973366e+38 then return neg and -INF or INF end
  return neg and -r or r
end

mat.SQRT2 = 1.4142135623730951
mat.SQRT1_2 = 0.7071067811865476
mat.LOG2E = 1.4426950408889634
mat.LOG10E = 0.4342944819032518
mat.LN2 = 0.6931471805599453
mat.LN10 = 2.302585092994046

mat.MIN_VALUE = 5e-324
mat.EPSILON = 2.220446049250313e-16

J.Math = mat

-- ================================================================================
-- Number / String / Boolean / parseInt / parseFloat
-- ================================================================================

local numero = setmetatable({}, {
  -- `Number()` sin argumento es 0 y `Number(...[])` también (la llamada no
  -- recibe nada). Con un solo parámetro fijo, `Number()` daba NaN porque
  -- llegaba `nil`. Los demás argumentos se ignoran, como en el estándar.
  __call = function(_, ...)
    if select("#", ...) == 0 then return 0 end
    return J.num((...))
  end,
})

function numero.isInteger(v)
  if type(v) ~= "number" then return false end
  if v ~= v or not finito(v) then return false end
  return math.floor(v) == v
end

function numero.isSafeInteger(v)
  if type(v) ~= "number" then return false end
  if v ~= v or not finito(v) then return false end
  if math.floor(v) ~= v then return false end
  return v > -LIM_CANAL and v < LIM_CANAL
end

function numero.isNaN(v)
  return type(v) == "number" and v ~= v
end

function numero.isFinite(v)
  if type(v) ~= "number" then return false end
  return finito(v) and v == v
end

numero.parseFloat = function(v) return J._parseFloat(v) end
numero.parseInt = function(v, r) return J._parseInt(v, r) end

numero.MAX_SAFE_INTEGER = MAX_SEGURO
numero.MIN_SAFE_INTEGER = -MAX_SEGURO
numero.MAX_VALUE = 1.7976931348623157e+308
numero.MIN_VALUE = 5e-324
numero.EPSILON = 2.220446049250313e-16
numero.POSITIVE_INFINITY = INF
numero.NEGATIVE_INFINITY = -INF
numero.NaN = NAN

J.Number = numero

local DIGITOS36 = "0123456789abcdefghijklmnopqrstuvwxyz"

--- Entero no negativo escrito en otra base.
--- El entero de un doble en otra base, como `DoubleToRadixStringView` de V8.
---
--- NO es la expansión exacta del doble. V8 trabaja en doble y, cuando la cifra
--- que queda no cabe con precisión (`integer / radix` está en el rango de 2^53
--- o más), divide a ciegas y escribe un CERO: por eso `(1e21).toString(36)` es
--- `5v1j4f4ds7c000` y no `5v1j4f4ds79m9s`, que es lo que da la expansión exacta
--- en bigint. Antes se calculaba con `n % r`, que en dobles grandes arrastra
--- error del `fmod` y daba …`jugwg` en vez de …`jug00`. Portado tal cual del
--- código citado; validado contra Node en 14 371 pares (base × valor) sin un
--- solo desacuerdo.
local function enteroBase(n, r)
  if n == 0 then return "0" end
  local out = {}
  local integer = math.floor(n)
  while integer / r >= 9007199254740992.0 do
    integer = integer / r
    out[#out + 1] = "0"
  end
  repeat
    local d = integer % r
    out[#out + 1] = DIGITOS36:sub(d + 1, d + 1)
    integer = (integer - d) / r
  until integer <= 0
  local rev = {}
  for i = #out, 1, -1 do rev[#rev + 1] = out[i] end
  return table.concat(rev)
end

--- Parte fraccionaria MÁS CORTA que, leída en la base, vuelve a dar el mismo
--- doble (es el paso 16-20 de `Number::toString`, no la truncación de la
--- expansión exacta: `(2/3).toString(3)` da «0.2», no 0.1211211…). Devuelve los
--- dígitos y si hubo que redondear hacia arriba (acarreo a la parte entera).
local function fraccionBase(x, ent, r)
  local f = x - ent
  if f == 0 then return "", false end
  local dig, n = {}, 0
  local peso = 1.0           -- r^-n
  local function redondeaArriba(n)
    local i = n
    while i >= 1 do
      dig[i] = dig[i] + 1
      if dig[i] < r then break end
      dig[i] = 0
      i = i - 1
    end
    return i == 0
  end
  while n < 300 do
    f = f * r
    local d = math.floor(f)
    if d >= r then d = r - 1 end
    if d < 0 then d = 0 end
    f = f - d
    n = n + 1
    peso = peso / r
    dig[n] = d
    -- El valor exacto de los n dígitos es `x - f*peso`; el de redondeo hacia
    -- arriba es `x + (1-f)*peso`. Se comprueba el round-trip sumando la
    -- diferencia a `x` (una sola operación: sin el error acumulado de sumar
    -- los dígitos uno a uno, que es lo que impedía converger con 0.5 en base 3).
    if f == 0 or x - f * peso == x then
      local s = {}
      for i = 1, n do s[i] = DIGITOS36:sub(dig[i] + 1, dig[i] + 1) end
      return table.concat(s), false
    end
    if x + (1 - f) * peso == x then
      local arriba = redondeaArriba(n)
      local s = {}
      for i = 1, n do s[i] = DIGITOS36:sub(dig[i] + 1, dig[i] + 1) end
      return table.concat(s), arriba
    end
  end
  -- sin convergencia (pasa con fracciones no diádicas en bases raras): se
  -- devuelve lo que hay, redondeando el último dígito.
  local i = n
  while i >= 1 do
    dig[i] = dig[i] + 1
    if dig[i] < r then break end
    dig[i] = 0
    i = i - 1
  end
  local s = {}
  for j = 1, n do s[j] = DIGITOS36:sub(dig[j] + 1, dig[j] + 1) end
  return table.concat(s), i == 0
end

NUMERO.toString = function(v, radix)
  if radix == nil or radix == 10 then return numAstr(J.num(v)) end
  local r = math.floor(enteroInf(radix))
  if r < 2 or r > 36 then
    return J._lanzaRange("toString() radix must be between 2 and 36")
  end
  local x = J.num(v)
  if x ~= x then return "NaN" end
  if not finito(x) then return x > 0 and "Infinity" or "-Infinity" end
  if x == 0 then return "0" end
  local neg = x < 0
  local a = neg and -x or x
  local ent = math.floor(a)
  if ent ~= a then
    local frac, arriba = fraccionBase(a, ent, r)
    if frac == nil then
      return J._lanzaRange("Number.toString(radix): sin forma finita")
    end
    local cabecera = enteroBase(ent, r)
    if arriba then cabecera = enteroBase(ent + 1, r) end
    return (neg and "-" or "") .. cabecera .. "." .. frac
  end
  return (neg and "-" or "") .. enteroBase(a, r)
end

-- `(123).toFixed` está más abajo; faltan las dos formas de exponente.
local function expAjustado(a)
  local e = math.floor(math.log(a) / math.log(10))
  while a / (10 ^ e) >= 10 do e = e + 1 end
  while e > -320 and a / (10 ^ e) < 1 do e = e - 1 end
  return e
end

--- `Number.prototype.toExponential([digitos])` -> "1.23e-4".
NUMERO.toExponential = function(v, digits)
  local x = J.num(v)
  if x ~= x then return "NaN" end
  if x == INF then return "Infinity" end
  if x == -INF then return "-Infinity" end
  local neg = x < 0 or (x == 0 and 1 / x < 0)
  local a = J._absNum(x)
  if a == 0 then
    local d = (digits == nil) and 0 or math.max(0, math.floor(enteroInf(digits)))
    return (neg and "-0" or "0") .. (d > 0 and "." .. string.rep("0", d) or "") .. "e+0"
  end
  local e = expAjustado(a)
  local m = a / (10 ^ e)
  local d
  if digits == nil then
    d = 0
    while d < 17 do
      if tonumber(string.format("%." .. d .. "e", m)) == m then break end
      d = d + 1
    end
  else
    d = math.min(100, math.max(0, math.floor(enteroInf(digits))))
  end
  local mant, sign, ex = string.match(string.format("%." .. d .. "e", m), "^([%d%.]+)[eE]([%+%-])(%d+)$")
  if mant == nil then return mant end
  ex = tonumber(ex)
  if tonumber(mant) >= 10 then
    mant = string.format("%.0f", tonumber(mant) / 10)
    ex = ex + 1
  end
  return (neg and "-" or "") .. mant .. "e" .. (e < 0 and "-" or "+") .. J._absNum(e)
end

--- `Number.prototype.toPrecision(n)`: n cifras significativas. Se formatea el
-- valor absoluto con `%.n-1e` (la coma flotante de C ya redondea al doble más
-- cercano, que es lo que hace V8) y luego se cambia de notación.
NUMERO.toPrecision = function(v, n)
  local x = J.num(v)
  if x ~= x then return "NaN" end
  if x == INF then return "Infinity" end
  if x == -INF then return "-Infinity" end
  if n == nil then return numAstr(canon(x)) end
  local p = math.floor(enteroInf(n))
  if p < 1 or p > 100 then
    return J._lanzaRange("toPrecision() argument must be between 1 and 100")
  end
  if x == 0 then return "0." .. string.rep("0", p - 1) end
  local negativos = x < 0 and "-" or ""
  local txt = string.format("%." .. (p - 1) .. "e", J._absNum(x))
  local mant, sg, ex = string.match(txt, "^([%d%.]+)[eE]([%+%-])(%d+)$")
  if mant == nil then return txt end
  local e = tonumber(sg == "-" and -tonumber(ex) or tonumber(ex))
  local digitos = string.gsub(mant, "%.", "")
  if e >= -6 and e < p then
    if e >= 0 then
      if #digitos <= e + 1 then
        return negativos .. digitos .. string.rep("0", e + 1 - #digitos) ..
          (p - 1 > e and "." .. string.rep("0", p - 1 - e) or "")
      end
      return negativos .. string.sub(digitos, 1, e + 1) .. "." .. string.sub(digitos, e + 2)
    end
    return negativos .. "0." .. string.rep("0", -e - 1) .. digitos
  end
  return negativos .. mant .. "e" .. (e < 0 and "-" or "+") .. J._absNum(e)
end

NUMERO.valueOf = function(v) return J.num(v) end
--- `toFixed`: redondeo «media hacia arriba» sobre el valor exacto del doble,
--- que es lo que hace el estándar. `%.0f` de C redondea a par, así que se piden
--- 24 decimales de más y se corta a mano.
NUMERO.toFixed = function(v, d)
  local n = (d == nil) and 0 or math.floor(enteroInf(d))
  if n < 0 or n > 100 then
    return J._lanzaRange("toFixed() digits argument must be between 0 and 100")
  end
  local x = J.num(v)
  if x ~= x then return "NaN" end
  if not finito(x) then return numAstr(x) end
  if x >= 1e21 or x <= -1e21 then return numAstr(x) end
  local neg = x < 0 or (x == 0 and (1 / x) < 0)
  local a = neg and -x or x
  local s = string.format("%." .. (n + 24) .. "f", a)
  local ent, frac = s:match("^(%d+)%.?(%d*)$")
  if ent == nil then return s end
  frac = frac:sub(1, n + 1)
  while #frac < n + 1 do frac = frac .. "0" end
  local keep = frac:sub(1, n)
  local siguiente = tonumber(frac:sub(n + 1, n + 1)) or 0
  if siguiente >= 5 then
    local le = #ent
    local total = ent .. keep
    local i = #total
    while i >= 1 do
      local dg = tonumber(total:sub(i, i)) + 1
      if dg < 10 then
        total = total:sub(1, i - 1) .. tostring(dg) .. total:sub(i + 1)
        break
      end
      total = total:sub(1, i - 1) .. "0" .. total:sub(i + 1)
      i = i - 1
    end
    if i < 1 then
      total = "1" .. total
      le = le + 1
    end
    ent = total:sub(1, le)
    keep = total:sub(le + 1)
  end
  local cuerpo
  if n == 0 then
    cuerpo = ent
  else
    cuerpo = ent .. "." .. keep
  end
  if neg then cuerpo = "-" .. cuerpo end
  return cuerpo
end

local cadena = setmetatable({}, {
  -- `String()` sin argumentos es la cadena vacía, NO `String(undefined)`: son
  -- cosas distintas (`String(...[])` con un arreglo vacío no pasa argumentos).
  -- Se cuenta con `select("#", ...)` sobre TODOS los argumentos: con
  -- `function (_, v, ...)` el `nil` de `String(undefined)` y el no-argumento
  -- eran indistinguibles, porque `v` se come el primero.
  __call = function(_, ...)
    if select("#", ...) == 0 then return "" end
    return J.str((...))
  end,
})

function cadena.fromCharCode(...)
  local cnt = select("#", ...)
  local out = {}
  for i = 1, cnt do
    local c = J.touint16(select(i, ...))
    out[#out + 1] = utf8.char(c)
  end
  return table.concat(out)
end

function cadena.fromCodePoint(...)
  local cnt = select("#", ...)
  local out = {}
  for i = 1, cnt do
    local c = enteroInf(select(i, ...))
    if c < 0 or c > 0x10FFFF then
      return J._lanzaRange("Invalid code point")
    end
    out[#out + 1] = utf8.char(math.floor(c))
  end
  return table.concat(out)
end

J.String = cadena

local booleano = setmetatable({}, {
  __call = function(_, v) return J.t(v) end,
})
J.Boolean = booleano

--- `parseInt` de JavaScript, con base y prefijos `0x`/`0b`/`0o`.
function J._parseInt(v, base)
  local s = recortaJS(J.str(v))
  local sign = 1
  if s:sub(1, 1) == "-" then
    sign = -1
    s = s:sub(2)
  elseif s:sub(1, 1) == "+" then
    s = s:sub(2)
  end
  local r
  if base == nil then
    r = 10
  else
    r = enteroInf(base)
    if r == INF or r == -INF then return NAN end
    r = math.floor(r)
    if r == 0 then r = 10 end
  end
  if r < 2 or r > 36 then return NAN end
  local pre = s:sub(1, 2):lower()
  if base == nil or (type(base) == "number" and math.floor(base or 0) == 0) then
    -- sin base explícita (o base 0) mandan los prefijos 0x, 0b y 0o
    if pre == "0x" then
      r = 16
      s = s:sub(3)
    elseif pre == "0b" then
      r = 2
      s = s:sub(3)
    elseif pre == "0o" then
      r = 8
      s = s:sub(3)
    end
  elseif r == 16 and pre == "0x" then
    s = s:sub(3)
  end
  if r == 2 then
    if s:sub(1, 2):lower() == "0b" then s = s:sub(3) end
  end
  if r == 8 then
    if s:sub(1, 2):lower() == "0o" then s = s:sub(3) end
  end
  local DIG = "0123456789abcdefghijklmnopqrstuvwxyz"
  local val = {}
  for i = 1, r do val[DIG:sub(i, i)] = i - 1 end
  local sl = s:lower()
  local i = 1
  -- ACUMULADOR FLOTANTE: `parseInt` devuelve un Number de JavaScript, que es un
  -- doble. Con enteros de Lua la cuenta daba la vuelta en int64
  -- (`parseInt("12345678901234567000")` salía -6101065172474984000).
  local acc = 0.0
  local vistos = 0
  while i <= #sl do
    local d = val[sl:sub(i, i)]
    if d == nil then break end
    acc = acc * r + d
    vistos = vistos + 1
    i = i + 1
  end
  if vistos == 0 then return NAN end
  return canon(sign * acc)
end

--- `parseFloat`: toma el prefijo numérico más largo, como JavaScript (los
--- caracteres que sobran se ignoran; si no hay prefijo, NaN).
function J._parseFloat(v)
  local s = recortaJS(J.str(v), "izq")
  local i = 1
  local sign = ""
  if s:sub(1, 1) == "+" or s:sub(1, 1) == "-" then
    sign = s:sub(1, 1)
    i = 2
  end
  if s:sub(i, i + 7) == "Infinity" then
    return (sign == "-") and -INF or INF
  end
  local ini = i
  while i <= #s and s:byte(i) >= 48 and s:byte(i) <= 57 do i = i + 1 end
  local hayEnt = i > ini
  local hayFrac = false
  if s:sub(i, i) == "." then
    hayFrac = true
    i = i + 1
    local f = i
    while i <= #s and s:byte(i) >= 48 and s:byte(i) <= 57 do i = i + 1 end
    if i > f then hayEnt = true end
  end
  if not hayEnt then return NAN end
  if s:sub(i, i) == "e" or s:sub(i, i) == "E" then
    local j = i + 1
    if s:sub(j, j) == "+" or s:sub(j, j) == "-" then j = j + 1 end
    local d = j
    while j <= #s and s:byte(j) >= 48 and s:byte(j) <= 57 do j = j + 1 end
    if j > d then i = j end
  end
  return J.num(sign .. s:sub(ini, i - 1))
end

J.parseInt = J._parseInt
J.parseFloat = J._parseFloat

function J.isNaN(v)
  return J.num(v) ~= J.num(v)
end

function J.isFinite(v)
  local x = J.num(v)
  return x == x and finito(x)
end

--- `J.touint16` para `String.fromCharCode`.
function J.touint16(v)
  local x = enteroInf(v)
  if x == INF or x == -INF or x ~= x then return 0 end
  local n = math.floor(x) % 65536
  if n < 0 then n = n + 65536 end
  return n
end


-- ================================================================================
-- Object
-- ================================================================================

local objet = {}

--- `Object.keys(undefined)` y `Object.keys(null)` lanzan; con cualquier otro
--- valor devuelven lo que tenga. V8 dice `Cannot convert undefined or null to
--- object` para los tres (`keys`, `values`, `entries`), medido.
local function exigeObjeto(o)
  if o == nil or o == NULO then
    return J._lanzaTypeError("Cannot convert undefined or null to object")
  end
  return o
end

function objet.keys(o)
  return J.claves(exigeObjeto(o))
end

function objet.values(o)
  exigeObjeto(o)
  local r = J.arr()
  local ks = J.claves(o)
  for i = 0, largo(ks) - 1 do
    local k = rawget(ks, i)
    empuja(r, J.prop(o, k))
  end
  return r
end

function objet.entries(o)
  exigeObjeto(o)
  local r = J.arr()
  local ks = J.claves(o)
  for i = 0, largo(ks) - 1 do
    local k = rawget(ks, i)
    empuja(r, J.arr(k, J.prop(o, k)))
  end
  return r
end

function objet.fromEntries(it)
  local r = J.obj()
  local items = J.iterador(it)
  for i = 0, largo(items) - 1 do
    local e = rawget(items, i)
    local k = J.prop(e, 0)
    local v = J.prop(e, 1)
    if type(k) == "number" then k = numAstr(k) end
    if rawget(r, k) == nil then ordenAade(r, k) end
    rawset(r, k, v)
  end
  return r
end

function objet.assign(dest, ...)
  local cnt = select("#", ...)
  for i = 1, cnt do
    local src = select(i, ...)
    if src ~= nil and src ~= NULO then
      local ks = J.claves(src)
      for k = 0, largo(ks) - 1 do
        local key = rawget(ks, k)
        J.escribe(dest, key, J.prop(src, key))
      end
    end
  end
  return dest
end

--- Congelación: `Object.freeze` sí bloquea. Las escrituras se ignoran en
--- silencio, que es lo que hace Node en un script no estricto (en modo
--- estricto Node lanza `TypeError`; el Lua generado no tiene modo de decirlo,
--- y el modo sloppy es lo que traduce un `.js` de página normal).
function objet.freeze(o)
  if type(o) == "table" then CONGELADO[o] = true end
  return o
end

function objet.isFrozen(o)
  if type(o) ~= "table" then return true end
  return CONGELADO[o] == true
end

--- `Object.preventExtensions` / `Object.seal`: aquí sí se puede bloquear la
--- *creación* de claves, pero no es lo que prueba este prelude; se dejan
--- como `freeze` a efectos de lectura y se anota en el contrato.
function objet.preventExtensions(o)
  if type(o) == "table" then CONGELADO[o] = true end
  return o
end

function objet.isExtensible(o)
  if type(o) ~= "table" then return false end
  return CONGELADO[o] ~= true
end

function objet.seal(o)
  if type(o) == "table" then CONGELADO[o] = true end
  return o
end

function objet.isSealed(o)
  if type(o) ~= "table" then return true end
  return CONGELADO[o] == true
end

function objet.hasOwn(o, k)
  if type(o) ~= "table" then return false end
  if rawget(o, k) ~= nil then return true end
  if esIndiceNum(k) then return rawget(o, indiceNum(k)) ~= nil end
  if type(k) == "number" then return rawget(o, numAstr(k)) ~= nil end
  return false
end

--- `Object.is(a, b)`: igualdad de SameValue. Distinta de `===` sólo en dos
--- casos: `NaN` consigo mismo es `true` y `0` con `-0` es `false`.
function objet.is(a, b)
  local ta, tb = type(a), type(b)
  if ta ~= tb then return false end
  if ta == "number" then
    if a ~= a then return b ~= b end
    if a == 0 and b == 0 then return (1 / a) == (1 / b) end
    return a == b
  end
  return a == b
end

J.Object = objet

-- ================================================================================
-- JSON
-- ================================================================================

local json = {}

local function escJson(s)
  local out = { '"' }
  for i = 1, #s do
    local c = string.sub(s, i, i)
    local b = string.byte(s, i)
    if c == '"' then
      out[#out + 1] = '\\"'
    elseif c == "\\" then
      out[#out + 1] = "\\\\"
    elseif b == 8 then
      out[#out + 1] = "\\b"
    elseif b == 9 then
      out[#out + 1] = "\\t"
    elseif b == 10 then
      out[#out + 1] = "\\n"
    elseif b == 12 then
      out[#out + 1] = "\\f"
    elseif b == 13 then
      out[#out + 1] = "\\r"
    elseif b < 32 then
      out[#out + 1] = string.format("\\u%04x", b)
    else
      out[#out + 1] = c
    end
  end
  out[#out + 1] = '"'
  return table.concat(out)
end

--- `serializa` — el motor de `JSON.stringify`. `lista` es el `replacer` de
--- arreglo (una tabla de claves permitidas, aplicada a TODOS los objetos, no
--- sólo al primero) y `fn` el de función, que se llama con `(clave, valor)` en
--- cada nodo, empezando por la raíz con clave `""`.
local function serializa(v, vistos, sangria, nuevaLinea, tab, tabulada, lista, fn, clave)
  if v == NULO then return "null" end   -- JSON.stringify(null) es "null"
  if v == nil then return nil end       -- undefined (y las funciones) desaparecen
  local tk = type(v)
  if tk == "boolean" then return v and "true" or "false" end
  if tk == "number" then
    if v ~= v or not finito(v) then return "null" end
    return numAstr(v)
  end
  if tk == "function" then return nil end
  if tk == "string" then return escJson(v) end
  if vistos[v] then
    return J._lanzaTypeError("Converting circular structure to JSON")
  end
  vistos[v] = true
  local r
  local sangra2 = sangria .. tab
  local sepSangria = (nuevaLinea == "") and "" or " "   -- «"a":1» sin sangría, «"a": 1» con ella
  if getmetatable(v) == ARRA then
    local partes = {}
    for i = 0, largo(v) - 1 do
      local el = rawget(v, i)
      if fn ~= nil then el = fn(numAstr(canon(i)), el) end
      local s = serializa(el, vistos, sangra2, nuevaLinea, tab, tabulada, lista, fn, numAstr(canon(i)))
      partes[#partes + 1] = s or "null"
    end
    if #partes == 0 then
      r = "[]"
    elseif nuevaLinea == "" then
      r = "[" .. table.concat(partes, ",") .. "]"
    else
      r = "[\n" .. sangra2 .. table.concat(partes, ",\n" .. sangra2) .. "\n" .. sangria .. "]"
    end
  else
    local partes = {}
    local ks = J.claves(v)
    for i = 0, largo(ks) - 1 do
      local k = rawget(ks, i)
      -- el `replacer` de arreglo es una LISTA BLANCA de claves, y se aplica
      -- también a los objetos anidados (Node: `{"a":{"b":1}}` con ["a","b"]).
      if lista == nil or lista[k] then
        local el = J.prop(v, k)
        if fn ~= nil then el = fn(k, el) end
        local s = serializa(el, vistos, sangra2, nuevaLinea, tab, tabulada, lista, fn, k)
        if s ~= nil then
          partes[#partes + 1] = escJson(J.str(k)) .. ":" .. sepSangria .. s
        end
      end
    end
    if #partes == 0 then
      r = "{}"
    elseif nuevaLinea == "" then
      r = "{" .. table.concat(partes, ",") .. "}"
    else
      r = "{" .. nuevaLinea .. sangra2 .. table.concat(partes, "," .. nuevaLinea .. sangra2) ..
        nuevaLinea .. sangria .. "}"
    end
  end
  vistos[v] = nil
  return r
end

--- `JSON.stringify(v)` — sin `toJSON` ni `replacer`; `space` sí (número o cadena).
function json.stringify(v, replacer, space)
  -- Sólo el `replacer` función o arreglo cambia la salida; un número, cadena o
  -- booleano se ignora (`JSON.stringify(false, 0.5, 5)` es `"false"`). Antes
  -- cualquier valor no nulo lanzaba, y un `replacer` numérico es común al
  -- expandir `...` en la llamada.
  local lista, fn = nil, nil
  if replacer ~= nil and replacer ~= NULO then
    local tm = type(replacer) == "table" and getmetatable(replacer) or nil
    if type(replacer) == "function" then
      fn = replacer
    elseif tm == ARRA then
      lista = {}
      for i = 0, largo(replacer) - 1 do
        local k = rawget(replacer, i)
        -- Las claves del `replacer` se convierten con `ToString`: `[3]` filtra
        -- la propiedad "3" (y no la 3 numérica, que en un objeto no existe).
        if type(k) == "string" then lista[k] = true
        elseif type(k) == "number" then lista[numAstr(canon(k))] = true end
      end
    end
  end
  local tab = ""
  -- `space` SÓLO cuenta si es número o cadena; un booleano se ignora, como el
  -- `replacer` (`JSON.stringify([1,2], null, true)` es `[1,2]`). Antes se
  -- pasaba por `J.str` y `true` daba cuatro espacios de sangría.
  if space ~= nil and space ~= NULO then
    if type(space) == "number" then
      local n = math.floor(space)
      if n < 0 then n = 0 end
      if n > 10 then n = 10 end
      tab = string.rep(" ", n)
    elseif type(space) == "string" then
      tab = space
      if cpLen(tab) > 10 then tab = cpSub(tab, 0, 10) end
    end
  end
  local nuevaLinea = (tab ~= "") and "\n" or ""
  if fn ~= nil then v = fn("", v) end
  return serializa(v, {}, "", nuevaLinea, tab, tab ~= "", lista, fn, "")
end

-- ------------------------------------------------------------ JSON.parse propio

-- Errores de sintaxis de JSON, con los textos de V8 (posición 0-based y
-- «line/columna», que para una línea sin saltos es posición + 1).
local function errorSyntax(msg)
  return error(errorJS("SyntaxError", msg))
end

local function conPos(msg, pos)
  return msg .. " in JSON at position " .. tostring(pos - 1) ..
    " (line 1 column " .. tostring(pos) .. ")"
end

local function errorFin()
  return errorSyntax("Unexpected end of JSON input")
end

local function errorJSfallo(texto, pos)
  local c = string.sub(texto, pos, pos)
  if c == "" then return errorFin() end
  local muestra = ""
  if #texto <= 27 then muestra = ", \"" .. texto .. "\" is not valid JSON" end
  return errorSyntax("Unexpected token '" .. c .. "'" .. muestra)
end

local function errorUnterminated(texto, pos)
  return errorSyntax(conPos("Unterminated string", pos))
end

local function errorEscape(texto, pos)
  return errorSyntax(conPos("Bad escaped character", pos))
end

local function errorEmpotrado(texto, pos)
  return errorSyntax(conPos("Bad embedded character", pos))
end

local function errorPropiedad(texto, pos)
  return errorSyntax(conPos("Expected property name or '}'", pos))
end

local function errorNumero(texto, pos)
  return errorSyntax(conPos("Unexpected number", pos))
end

local function errorComa(texto, pos, cierra)
  local msg
  if cierra == "}" then
    msg = "Expected ',' or '}' after property value"
  else
    msg = "Expected ',' or ']' after array element"
  end
  return errorSyntax(conPos(msg, pos))
end

function json.parse(texto)
  local s = J.str(texto)
  local i = 1
  local n = #s

  local function saltos()
    while i <= n do
      local c = string.byte(s, i)
      if c == 32 or c == 9 or c == 10 or c == 13 then
        i = i + 1
      else
        break
      end
    end
  end

  local valor

  local function palabra(esperada, valorDevuelto)
    if i + #esperada - 1 > n then return errorFin() end
    if string.sub(s, i, i + #esperada - 1) == esperada then
      i = i + #esperada
      return valorDevuelto
    end
    return errorJSfallo(texto, i)
  end

  local function numeroA()
    local ini = i
    if string.sub(s, i, i) == "-" then i = i + 1 end
    local c = string.byte(s, i)
    if c == 48 then
      i = i + 1
      local d = string.byte(s, i)
      if d and d >= 48 and d <= 57 then return errorNumero(texto, i) end
    elseif c and c >= 49 and c <= 57 then
      while i <= n do
        local d = string.byte(s, i)
        if d and d >= 48 and d <= 57 then i = i + 1 else break end
      end
    else
      return errorJSfallo(texto, i)
    end
    if string.byte(s, i) == 46 then
      i = i + 1
      local antes = i
      while i <= n do
        local d = string.byte(s, i)
        if d and d >= 48 and d <= 57 then i = i + 1 else break end
      end
      if i == antes then return errorJSfallo(texto, i) end
    end
    local e = string.byte(s, i)
    if e == 101 or e == 69 then
      i = i + 1
      local f = string.byte(s, i)
      if f == 43 or f == 45 then i = i + 1 end
      local antes2 = i
      while i <= n do
        local d = string.byte(s, i)
        if d and d >= 48 and d <= 57 then i = i + 1 else break end
      end
      if i == antes2 then return errorJSfallo(texto, i) end
    end
    local txt = string.sub(s, ini, i - 1)
    local num = tonumber(txt)
    if num == nil then return errorJSfallo(texto, ini) end
    return canon(num)
  end

  local function cadenaA()
    i = i + 1
    local out = {}
    while true do
      if i > n then return errorUnterminated(texto, i) end
      local c = string.byte(s, i)
      if c == 34 then
        i = i + 1
        return table.concat(out)
      elseif c == 92 then
        local p = i
        i = i + 1
        local e = string.sub(s, i, i)
        if e == "n" then
          out[#out + 1] = "\n"
          i = p + 2
        elseif e == "t" then
          out[#out + 1] = "\t"
          i = p + 2
        elseif e == "r" then
          out[#out + 1] = "\r"
          i = p + 2
        elseif e == "b" then
          out[#out + 1] = "\b"
          i = p + 2
        elseif e == "f" then
          out[#out + 1] = "\f"
          i = p + 2
        elseif e == '"' then
          out[#out + 1] = '"'
          i = p + 2
        elseif e == "\\" then
          out[#out + 1] = "\\"
          i = p + 2
        elseif e == "/" then
          out[#out + 1] = "/"
          i = p + 2
        elseif e == "u" then
          local hex = string.sub(s, p + 2, p + 5)
          local cp = tonumber(hex, 16)
          if cp == nil or #hex < 4 then return errorEscape(texto, p + 2) end
          if cp >= 0xD800 and cp <= 0xDBFF then
            -- sustituto alto: hace falta el bajo (UTF-16, como en JavaScript)
            if string.sub(s, p + 6, p + 7) ~= "\\u" then
              return errorEmpotrado(texto, p + 6)
            end
            local hb = string.sub(s, p + 8, p + 11)
            local bajo = tonumber(hb, 16)
            if bajo == nil or bajo < 0xDC00 or bajo > 0xDFFF then
              return errorEmpotrado(texto, p + 8)
            end
            cp = 0x10000 + (cp - 0xD800) * 0x400 + (bajo - 0xDC00)
            out[#out + 1] = utf8.char(cp)
            i = p + 12
          elseif cp >= 0xDC00 and cp <= 0xDFFF then
            return errorEmpotrado(texto, p + 2)
          else
            out[#out + 1] = utf8.char(cp)
            i = p + 6
          end
        else
          return errorEscape(texto, i)
        end
      elseif c < 32 then
        return errorJSfallo(texto, i)
      else
        out[#out + 1] = string.sub(s, i, i)
        i = i + 1
      end
    end
  end

  valor = function()
    saltos()
    if i > n then return errorFin(texto) end
    local c = string.byte(s, i)
    if c == 123 then           -- {
      i = i + 1
      local o = J.obj()
      saltos()
      if string.byte(s, i) == 125 then
        i = i + 1
        return o
      end
      while true do
        saltos()
        if string.byte(s, i) ~= 34 then return errorPropiedad(texto, i) end
        local k = cadenaA()
        saltos()
        if string.byte(s, i) ~= 58 then return errorJSfallo(texto, i) end
        i = i + 1
        local v = valor()
        if rawget(o, k) == nil then ordenAade(o, k) end
        rawset(o, k, v)
        saltos()
        local d = string.byte(s, i)
        if d == 44 then
          i = i + 1
        elseif d == 125 then
          i = i + 1
          return o
        else
          return errorComa(texto, i, "}")
        end
      end
    elseif c == 91 then        -- [
      i = i + 1
      local r = J.arr()
      saltos()
      if string.byte(s, i) == 93 then
        i = i + 1
        return r
      end
      while true do
        local v = valor()
        empuja(r, v)
        saltos()
        local d = string.byte(s, i)
        if d == 44 then
          i = i + 1
        elseif d == 93 then
          i = i + 1
          return r
        else
          return errorComa(texto, i, "]")
        end
      end
    elseif c == 34 then
      return cadenaA()
    elseif c == 116 then
      return palabra("true", true)
    elseif c == 102 then
      return palabra("false", false)
    elseif c == 110 then
      return palabra("null", NULO)
    elseif c == 45 or (c and c >= 48 and c <= 57) then
      return numeroA()
    end
    return errorJSfallo(texto, i)
  end

  local r = valor()
  saltos()
  if i <= n then return errorJSfallo(texto, i) end
  return r
end

J.JSON = json

-- ================================================================================
-- SALIDA
-- ================================================================================

_G.J = J

-- Los mismos nombres sin prefijo, por si el Lua generado escribe `console.log`,
-- `Math.max` o `JSON.stringify` directamente.
_G.console = J.console
_G.Math = J.Math
_G.Object = J.Object
_G.JSON = J.JSON
_G.String = J.String
_G.Number = J.Number
_G.Boolean = J.Boolean
_G.parseInt = J.parseInt
_G.parseFloat = J.parseFloat
_G.isNaN = J.isNaN
_G.isFinite = J.isFinite
_G.undefined = nil
_G.Infinity = math.huge
_G.NaN = 0.0 / 0.0
_G.null = NULO

-- Sin `return`: este archivo se **concatena** antes del Lua generado (o se
-- carga con `dofile`), y un `return` tendría que ser la última sentencia del
-- bloque. El prelude se usa a través del global `J`.


-- ================================================================================
-- ALIADOS DE CONVENIENCIA
-- ================================================================================
-- El traductor puede escribir cualquiera de los dos nombres; los que no están en
-- el contrato explícito existen por si `emit.ts` los prefiere en inglés.
J.typeof = J.tipoDe
J.throw = J.lanza
J.new = J.nuevo
J.newArray = J.arr
J.newObject = J.obj
J.get = J.prop
J.put = J.escribe
J.delete = J.borra
J.inOp = J.pertenece
J.keys = J.claves
J.instanceof = J.instanceOf
J.eqeq = J.eq
J.eqeqeq = J.strictEq
J.ne = function(a, b) return not J.eq(a, b) end
J.neq = function(a, b) return not J.strictEq(a, b) end

--- `i++` y `--i` sobre una ranura de contenedor: devuelven el valor de la
--- expresión y dejan el contenedor actualizado. Para un local de Lua el
--- traductor necesita dos sentencias (`v = J.preInc(v)` basta para `++v`;
--- `i++` sobre un local se escribe `local _ = i; i = J.inc(i)`).
function J.postInc(o, k)
  local v = J.prop(o, k)
  J.escribe(o, k, J.add(v, 1))
  return v
end

function J.preInc(o, k)
  local v = J.add(J.prop(o, k), 1)
  J.escribe(o, k, v)
  return v
end

function J.postDec(o, k)
  local v = J.prop(o, k)
  J.escribe(o, k, J.sub(v, 1))
  return v
end

function J.preDec(o, k)
  local v = J.sub(J.prop(o, k), 1)
  J.escribe(o, k, v)
  return v
end

-- ================================================================================
-- `Function.length`
-- ================================================================================
-- La aridad de JavaScript de las funciones del prelude. En Lua no se puede
-- deducir (el traductor pone el receptor delante, `debug.getinfo` no ve
-- parámetros opcionales y las funciones con `…` dan 0), así que va declarada.
-- Los números son los de Node: `Array.prototype.push.length` etc.
do
  local function ponTabla(t, longitudes)
    for nombre, n in pairs(longitudes) do
      local f = rawget(t, nombre)
      if type(f) == "function" then ARIDAD[f] = n end
    end
  end
  ponTabla(MET_ARR, {
    at = 1, concat = 1, copyWithin = 2, fill = 1, find = 1, findIndex = 1,
    findLast = 1, findLastIndex = 1, lastIndexOf = 1, pop = 0, push = 1,
    reverse = 0, shift = 0, unshift = 1, slice = 2, sort = 1, splice = 2,
    includes = 1, indexOf = 1, join = 1, keys = 0, entries = 0, values = 0,
    forEach = 1, filter = 1, flat = 0, flatMap = 1, map = 1, every = 1,
    some = 1, reduce = 1, reduceRight = 1, toString = 0, toLocaleString = 0,
  })
  ponTabla(MET_STR, {
    at = 1, charAt = 1, charCodeAt = 1, codePointAt = 1, concat = 1,
    endsWith = 1, includes = 1, indexOf = 1, lastIndexOf = 1, localeCompare = 1,
    match = 1, matchAll = 1, normalize = 0, padEnd = 1, padStart = 1, ["repeat"] = 1,
    replace = 2, replaceAll = 2, search = 1, slice = 2, split = 2, substr = 2,
    substring = 2, startsWith = 1, toString = 0, toLowerCase = 0, toUpperCase = 0,
    toLocaleLowerCase = 0, toLocaleUpperCase = 0, trim = 0, trimStart = 0,
    trimLeft = 0, trimEnd = 0, trimRight = 0, valueOf = 0,
  })
  ponTabla(NUMERO, {
    toExponential = 1, toFixed = 1, toPrecision = 1, toString = 1, valueOf = 0,
    toLocaleString = 0,
  })
  ponTabla(MET_MAPA, {
    get = 1, set = 2, has = 1, delete = 1, clear = 0, entries = 0,
    forEach = 1, keys = 0, values = 0,
  })
  ponTabla(MET_SETA, {
    has = 1, add = 1, delete = 1, clear = 0, entries = 0, forEach = 1,
    keys = 0, values = 0, union = 1, intersection = 1, difference = 1,
    symmetricDifference = 1, isSubsetOf = 1, isSupersetOf = 1, isDisjointFrom = 1,
  })
  -- `typeof` de estas cinco es "function" en JavaScript.
  FN_NATIVA[objet] = true
  FN_NATIVA[matriz] = true
  FN_NATIVA[cadena] = true
  FN_NATIVA[numero] = true
  FN_NATIVA[booleano] = true
  ponTabla(objet, {
    keys = 1, values = 1, entries = 1, fromEntries = 1, assign = 2, hasOwn = 2,
    freeze = 1, seal = 1, preventExtensions = 1, isFrozen = 1, isSealed = 1,
    isExtensible = 1, is = 2,
  })
  ponTabla(matriz, { isArray = 1, from = 1, of = 0 })
  ponTabla(cadena, { fromCharCode = 1, fromCodePoint = 1 })
  ponTabla(numero, { isFinite = 1, isInteger = 1, isNaN = 1, isSafeInteger = 1,
    parseFloat = 1, parseInt = 2 })
  ponTabla(json, { parse = 2, stringify = 3 })
  ponTabla(mat, { max = 2, min = 2, hypot = 2, pow = 2, atan2 = 2, imul = 2,
    clz32 = 1, fround = 1, random = 0 })
  ponTabla(cons, { log = 0, warn = 0, error = 0, info = 0, debug = 0, dir = 1 })
end

-- El traductor escribe `J.argsRest(...)` para `const ns = [...args]`.
J.argsRest = J.args

end
