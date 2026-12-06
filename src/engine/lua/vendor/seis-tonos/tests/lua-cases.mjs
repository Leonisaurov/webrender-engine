/**
 * Casos de prueba. Cada uno es un chunk de Lua cuyo `print` debe coincidir con
 * el del Lua 5.4 oficial. Si se indica `expect`, se compara con esa salida
 * aunque no haya binario de referencia (útil en CI sin Lua instalado).
 */

const t = (name, source, extra = {}) => ({ name, source, ...extra });

export const cases = [
  // ---------------------------------------------------------------- básicos
  t("print simple", `print("hola", 1, true, nil)`),
  t("enteros y flotantes", `print(1, 1.0, -0.0, 1e10, 2^53, 3 // 2, 3 / 2)`),
  t("tostring de números", `print(tostring(7), tostring(7.0), tostring(0.1), tostring(1e300))`),
  t("aritmética entera", `print(7 + 3, 7 - 3, 7 * 3, 7 // 3, 7 % 3, -7 // 3, -7 % 3)`),
  t("división por cero entera", `print(pcall(function() return 1 // 0 end))`),
  t("división por cero flotante", `print(1/0, -1/0, 0/0 ~= 0/0)`),
  t("desbordamiento de 64 bits", `print(math.maxinteger + 1, math.mininteger - 1, math.maxinteger * 2)`),
  t("operadores bit a bit", `print(5 & 3, 5 | 3, 5 ~ 3, ~0, 1 << 3, 256 >> 4, 1 << 64, 1 << -1)`),
  t("hexadecimales", `print(0xff, 0x10, 0x1p4, 0x.8p1, 0xffffffffffffffff)`),
  t("precedencia", `print(2 + 3 * 4, 2 ^ 3 ^ 2, -2 ^ 2, not true == false)`),
  t("concatenación", `print(1 .. 2, "a" .. "b", 1.5 .. "x")`),
  t("concatenación derecha", `print("a" .. "b" .. "c" .. 1 .. 2)`),
  t("cadenas largas", `print([[línea 1
línea 2]], [==[con ]] dentro]==])`),
  t("escapes", `print("a\\tb", "\\65\\66\\67", "\\x41", "\\u{48}\\u{49}")`),
  t("escape z", `print("a\\z
      b")`),

  // ------------------------------------------------------------ control
  t("if/elseif", `local x=5 if x>10 then print("alto") elseif x>3 then print("medio") else print("bajo") end`),
  t("while con break", `local i=0 while true do i=i+1 if i>4 then break end end print(i)`),
  t("repeat", `local i=0 repeat i=i+1 until i>=3 print(i)`),
  t("for numérico", `for i=1,3 do print(i) end for i=3,1,-1 do print(i) end`),
  t("for con paso flotante", `for i=0,1,0.5 do print(i) end`),
  t("for con límite flotante", `for i=1,2.5 do print(i) end`),
  t("goto", `for i=1,3 do if i==2 then goto continue end print(i) ::continue:: end`),
  t("goto hacia atrás", `local n=0 ::top:: n=n+1 if n<3 then goto top end print(n)`),
  t("goto fuera de dos bucles", `local n = 0 for i = 1, 3 do for j = 1, 3 do n = n + 1 if n > 4 then goto fin end end end ::fin:: print(n, "fuera")`),
  t("goto a mitad de bloque", `for i = 1, 4 do local x = i * 2 if i == 3 then goto sal end x = x + 1 ::sal:: print(x) end`),
  t("goto con locales vivos", `local s = "" for i = 1, 4 do if i == 2 then goto skip end s = s .. i ::skip:: end print(s)`),
  t("goto dentro de while", `local i = 0 while i < 5 do i = i + 1 if i == 2 then goto sigue end if i == 4 then goto sigue end print(i) ::sigue:: end`),
  t("anidamiento de bucles", `for i=1,2 do for j=1,2 do if j==2 then break end print(i,j) end end`),

  // ------------------------------------------------------------ funciones
  t("funciones y valores múltiples", `local function f() return 1,2,3 end print(f()) print((f()))`),
  t("varargs", `local function f(...) return select("#", ...), ... end print(f(1,nil,3))`),
  t("select negativo", `print(select(-1, "a","b","c"))`),
  t("recursión", `local function fib(n) if n<2 then return n end return fib(n-1)+fib(n-2) end print(fib(20))`),
  t("clausuras", `local function mk(n) return function(x) return x+n end end print(mk(10)(5))`),
  t("método con dos puntos", `local t={n=2} function t:mul(x) return self.n*x end print(t:mul(21))`),
  t("método de cadena", `print(("hola"):upper(), ("HOLA"):lower(), ("x"):rep(3))`),
  t("tail-ish recursion depth", `local function down(n) if n==0 then return "fin" end return down(n-1) end print(down(50))`),

  // -------------------------------------------------------------- tablas
  t("constructores", `local t={1,2,3,x=4,["y"]=5} print(#t, t.x, t.y)`),
  t("constructor con multi", `local function f() return 1,2,3 end local t={f()} print(#t, t[3])`),
  t("tabla anidada", `local t={a={b={c=42}}} print(t.a.b.c)`),
  t("next y pairs", `local t={a=1} for k,v in pairs(t) do print(k,v) end`),
  t("ipairs", `for i,v in ipairs({"x","y"}) do print(i,v) end`),
  t("longitud con huecos", `local t={1,2,3} t[5]=5 print(#t)`),
  t("table.concat", `print(table.concat({"a","b","c"}, "-"))`),
  t("table.insert/remove", `local t={1,2,3} table.insert(t,2,9) print(table.concat(t,",")) print(table.remove(t,2)) print(table.concat(t,","))`),
  t("table.sort", `local t={3,1,2} table.sort(t) print(table.concat(t,","))`),
  t("table.sort con comparador", `local t={3,1,2} table.sort(t,function(a,b) return a>b end) print(table.concat(t,","))`),
  t("table.unpack", `print(table.unpack({1,2,3}))`),
  t("table.pack", `local p=table.pack(1,nil,3) print(p.n, p[1], p[3])`),
  t("table.move", `local a={1,2,3,4,5} table.move(a,1,3,3) print(table.concat(a,","))`),

  // ------------------------------------------------------------ metatablas
  t("__index tabla", `local base={saludo="hola"} local t=setmetatable({}, {__index=base}) print(t.saludo)`),
  t("__index función", `local t=setmetatable({}, {__index=function(_,k) return k.."!" end}) print(t.abc)`),
  t("__newindex", `local log={} local t=setmetatable({}, {__newindex=function(_,k,v) log[k]=v end}) t.x=1 print(t.x, log.x)`),
  t("__add y __eq", `local mt={__add=function(a,b) return a.v+b.v end, __eq=function(a,b) return a.v==b.v end} local a=setmetatable({v=2},mt) local b=setmetatable({v=3},mt) print(a+b, a==b)`),
  t("__lt y __le", `local mt={__lt=function(a,b) return a.v<b.v end} local a=setmetatable({v=1},mt) local b=setmetatable({v=2},mt) print(a<b, a<=b, b<a)`),
  t("__tostring", `local t=setmetatable({}, {__tostring=function() return "objeto" end}) print(tostring(t), t)`),
  t("__call", `local t=setmetatable({}, {__call=function(self,x) return x*2 end}) print(t(21))`),
  t("__concat", `local t=setmetatable({}, {__concat=function(a,b) return "unido" end}) print(t.."x")`),
  t("__len", `local t=setmetatable({}, {__len=function() return 99 end}) print(#t)`),
  t("__unm", `local t=setmetatable({}, {__unm=function() return "negado" end}) print(-t)`),
  t("rawget/rawset", `local t=setmetatable({}, {__index=function() return "mm" end}) print(t.x, rawget(t,"x"))`),

  // -------------------------------------------------------------- errores
  t("pcall captura", `print(pcall(function() error("fallo") end))`),
  t("pcall con valor", `print(pcall(function() error({code=1}) end))`, {
    // La dirección de la tabla cambia en cada ejecución: se compara la forma.
    compareError: false,
    expect: (out) => /^false\ttable: 0x[0-9a-f]+\n$/.test(out),
  }),
  t("error nivel 0", `print(pcall(function() error("x",0) end))`),
  t("xpcall", `print(xpcall(function() error("e") end, function(m) return "manejado: "..m end))`),
  t("assert", `print(pcall(function() assert(false, "no") end))`),
  t("assert con valor", `print(pcall(function() assert(nil) end))`),
  t("error en metamétodo", `print(pcall(function() return {} + 1 end))`),
  t("llamar a nil", `print(pcall(function() local x; x() end))`),
  t("índice en nil", `print(pcall(function() local t; return t.x end))`),
  t("error no capturable fuera", `error("boom")`, { expectError: true, expect: /boom/ }),

  // --------------------------------------------------------------- cadenas
  t("string.format enteros", `print(string.format("%d|%5d|%-5d|%05d|%+d|%x|%X|%o", 42, 42, 42, 42, 42, 255, 255, 8))`),
  t("string.format flotantes", `print(string.format("%.2f|%8.3f|%-8.1f|%e|%g|%G", 3.14159, 2.5, 1.25, 1234.5, 0.0001, 1e20))`),
  t("string.format %s y %q", `print(string.format("[%10s][%-10s][%.2s]", "ab", "ab", "abcdef"))`),
  t("string.format %c", `print(string.format("%c%c%c", 76, 117, 97))`),
  t("string.format %%", `print(string.format("100%%"))`),
  t("string.format %i", `print(string.format("%i", 3.0))`),
  t("string.rep con separador", `print(string.rep("ab", 3, "-"))`),
  t("string.sub", `print(string.sub("hola mundo", 1, 4), string.sub("hola", -4), string.sub("hola", 2, -2), string.sub("hola", 10))`),
  t("string.byte/char", `print(string.byte("ABC"), string.byte("ABC", 1, -1)) print(string.char(72, 105))`),
  t("string.find simple", `print(string.find("hola mundo", "mundo"))`),
  t("string.find patrón", `print(string.find("hola mundo", "(%a+)%s+(%a+)"))`),
  t("string.find plain", `print(string.find("a.b", ".", 1, true))`),
  t("string.match", `print(string.match("clave=valor", "(%w+)=(%w+)"))`),
  t("string.match ancla", `print(string.match("2023-05-01", "^(%d+)-(%d+)-(%d+)$"))`),
  t("string.gmatch", `for w in string.gmatch("uno dos tres", "%a+") do print(w) end`),
  t("string.gsub básico", `print(string.gsub("hola hola", "hola", "adios"))`),
  t("string.gsub con límite", `print(string.gsub("aaa", "a", "b", 2))`),
  t("string.gsub con función", `print(string.gsub("1 2 3", "%d", function(d) return d*2 end))`),
  t("string.gsub con tabla", `print(string.gsub("$nombre", "%$(%w+)", {nombre="Lua"}))`),
  t("string.gsub con %1", `print(string.gsub("hola mundo", "(%w+) (%w+)", "%2 %1"))`),
  t("string.gsub %0", `print(string.gsub("abc", "b", "[%0]"))`),
  t("patrón clases", `print(string.match("a1 B2", "%a"), string.match("a1", "%d"), string.match("  x", "%s"))`),
  t("patrón conjunto", `print(string.match("abc123", "[%d]+"), string.match("abc", "[^%d]+"))`),
  t("patrón cuantificadores", `print(string.match("aaa", "a-"), string.match("aaa", "a+"), string.match("color", "colou?r"))`),
  t("patrón %b", `print(string.match("(a(b)c)d", "%b()"))`),
  t("patrón %f", `print(string.gsub("hello world", "%f[%a]%a+", "X"))`),
  t("patrón retroceso", `print(string.match("abcabc", "(abc)%1"))`),
  t("patrón captura de posición", `print(string.find("hola", "()la"))`),
  t("string.len", `print(string.len("hola"), #"hola")`),
  t("string.reverse", `print(string.reverse("hola"))`),
  t("string.format %s con tabla", `local t=setmetatable({}, {__tostring=function() return "T" end}) print(string.format("%s", t))`),

  // ------------------------------------------------------------------ math
  t("math básicas", `print(math.floor(3.7), math.ceil(3.2), math.abs(-5), math.max(1,9,3), math.min(1,9,3))`),
  t("math.floor de entero", `print(math.floor(5), math.type(math.floor(5.0)))`),
  t("math fmod y modf", `print(math.fmod(7,3), math.modf(3.7))`),
  t("math tipo", `print(math.type(1), math.type(1.0), math.type("x"))`),
  t("math tointeger", `print(math.tointeger(3.0), math.tointeger(3.5), math.tointeger("8"))`),
  t("math sqrt/log/exp", `print(math.sqrt(16), math.log(1), math.log(8,2), math.exp(0))`),
  t("math trigonometría", `print(string.format("%.6f", math.pi), string.format("%.4f", math.sin(0)), string.format("%.4f", math.cos(0)))`),
  t("math ult", `print(math.ult(1,2), math.ult(-1,1))`),
  t("math maxinteger", `print(math.maxinteger, math.mininteger, math.type(math.maxinteger))`),

  // -------------------------------------------------------------- corrutinas
  t("corrutina básica", `local co=coroutine.create(function(a) local b=coroutine.yield(a+1) return b*2 end) print(coroutine.resume(co,1)) print(coroutine.resume(co,10)) print(coroutine.status(co))`),
  t("corrutina yield múltiple", `local co=coroutine.create(function() coroutine.yield(1,2) return 3 end) print(coroutine.resume(co)) print(coroutine.resume(co))`),
  t("coroutine.wrap", `local f=coroutine.wrap(function() for i=1,3 do coroutine.yield(i) end end) print(f(), f(), f())`),
  t("coroutine.wrap error", `local f=coroutine.wrap(function() error("dentro") end) print(pcall(f))`),
  t("resume de muerta", `local co=coroutine.create(function() end) coroutine.resume(co) print(coroutine.resume(co))`),
  t("status", `local co=coroutine.create(function() end) print(coroutine.status(co)) coroutine.resume(co) print(coroutine.status(co))`),
  t("yield dentro de pcall", `local co=coroutine.create(function() pcall(function() coroutine.yield("desde pcall") end) return "fin" end) print(coroutine.resume(co)) print(coroutine.resume(co))`),
  // El yield alcanza la llamada a traves de un parámetro: el analisis no sabe
  // que hay en `fn`, asi que marca `manejar` y su llamador como generadores.
  t("corrutina a traves de un parámetro", `local function manejar(fn) return fn() end local co = coroutine.create(function() return manejar(function() coroutine.yield("de dentro") return 7 end) end) print(coroutine.resume(co)) print(coroutine.resume(co, "x"))`),
  t("cadena de llamadas hasta el yield", `local function c() coroutine.yield("desde c") return "retorno c" end local function b() return c() end local function a() local x = b() return x end local co = coroutine.create(a) print(coroutine.resume(co)) print(coroutine.resume(co, "enviado")) print(coroutine.resume(co))`),
  t("corrutina recursiva con yield", `local function camina(n) if n == 0 then return 0 end coroutine.yield("nivel " .. n) return 1 + camina(n - 1) end local co = coroutine.create(camina) for k = 1, 5 do print(coroutine.resume(co, 3)) end`),
  t("iterador de cierre que cede", `local function it() local i = 0 return function() i = i + 1 if i >= 4 then return nil end coroutine.yield(i * 10) return i end end local co = coroutine.create(function() for v in it() do print("v", v) end return "ok" end) for k = 1, 8 do print(k, coroutine.resume(co)) end`),
  t("wrap en bucle genérico", `local function gen() for i = 1, 3 do coroutine.yield(i * 2) end return "fin" end local w = coroutine.wrap(gen) for k = 1, 4 do print("w", w()) end`),
  t("corrutinas hijas", `local a = coroutine.create(function() local n = 0 while n < 3 do n = n + 1 local ok, v = coroutine.resume(coroutine.create(function() coroutine.yield("hijo " .. n) end)) print(ok, v) end return "fin" end) print(coroutine.resume(a))`),
  t("estatus normal entre hermanas", `local a, b a = coroutine.create(function() print("a", coroutine.status(a), coroutine.status(b)) coroutine.yield("de a") print("a reanudada", coroutine.status(b)) end) b = coroutine.create(function() print("b", coroutine.status(a)) coroutine.resume(a) print("b ve a", coroutine.status(a)) end) print(coroutine.resume(b)) print(coroutine.status(a), coroutine.status(b))`),
  t("running dentro de la corrutina", `print(coroutine.running() ~= nil, select(2, coroutine.running())) local co = coroutine.create(function() local r, esMain = coroutine.running() print(esMain, type(r), coroutine.status(r)) end) coroutine.resume(co)`),
  t("isyieldable en cada hilo", `print(coroutine.isyieldable()) local co = coroutine.create(function() return coroutine.isyieldable() end) print(coroutine.resume(co)) print(coroutine.isyieldable(co), coroutine.isyieldable(coroutine.create(function() end)))`),
  t("xpcall y error con valor dentro", `local co = coroutine.create(function() local ok, e = xpcall(function() error({code = 42}) end, function(m) return m end) print("capturado", ok, type(e)) coroutine.yield() return 1 end) print(coroutine.resume(co)) print(coroutine.resume(co))`),
  t("error dentro de la corrutina", `local co = coroutine.create(function() local t = nil return t.x end) print(coroutine.resume(co)) print(coroutine.status(co)) print(coroutine.resume(co))`),
  t("tabla compartida productor consumidor", `local t = {} local function prod() for i = 1, 3 do t[#t + 1] = i coroutine.yield() end end local function cons() for k = 1, 3 do coroutine.yield(t[k]) end end local p = coroutine.create(prod) local c = coroutine.create(cons) for k = 1, 4 do coroutine.resume(p) print(coroutine.resume(c)) end print(#t)`),
  t("cierre desde dentro de la corutina", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("cierra", n, e) end}) end local co = coroutine.create(function() local a <close> = cl("a") coroutine.yield("pausa") print("no llega") end) print(coroutine.resume(co)) print(coroutine.status(co)) print(coroutine.close(co)) print(coroutine.resume(co))`),
  t("close y __close que falla en la corutina", `local co = coroutine.create(function() local a <close> = setmetatable({}, {__close=function() error("adios") end}) return coroutine.yield(1) end) print(coroutine.resume(co)) print(coroutine.resume(co, "x")) print(coroutine.status(co))`),
  // Fronteras C: en Lua 5.4 `table.sort` y `string.gsub` no son cedentes, y el
  // host las llama igual, así que el mensaje coincide.
  t("yield en comparador de table.sort", `local co = coroutine.create(function() local t = {3,1,2} table.sort(t, function(x,y) coroutine.yield() return x < y end) return t[1] end) print(coroutine.resume(co)) print(pcall(table.sort, {2,1}, function(x,y) coroutine.yield() return true end))`),
  t("yield en funcion de string.gsub", `local co = coroutine.create(function() return string.gsub("abc", "%a", function(c) coroutine.yield() return c:upper() end) end) print(coroutine.resume(co)) print(pcall(string.gsub, "ab", "%a", function(c) coroutine.yield() return c end))`),
  t("yield desde el hilo principal", `print(pcall(coroutine.yield)) local function f() coroutine.yield() end print(pcall(f)) print(pcall(function() for i=1,3 do coroutine.yield(i) end end))`),
  // Nombres de argumento: el binario califica las funciones de la biblioteca.
  t("argumentos malos de coroutine", `print(pcall(coroutine.status, nil)) print(pcall(coroutine.close, nil)) print(pcall(coroutine.resume, nil)) print(pcall(coroutine.create, nil)) print(pcall(coroutine.wrap, nil)) print(pcall(coroutine.isyieldable, 3)) print(pcall(coroutine.resume, coroutine.create(function() end), 1))`),
  t("close de hilos imposibles", `print(pcall(coroutine.close, "hola")) print(pcall(coroutine.close)) local co co = coroutine.create(function() print(pcall(coroutine.close, co)) end) print(coroutine.resume(co)) print(coroutine.close(co)) print(coroutine.close(co))`),
  // Los dos rechazos que produce el analisis de cesiones: una funcion que cede
  // no puede acabar en un metametodo, porque el host llama los metametodos en
  // frontera C y ahi una suspension no existe. El interpretador si lo sostiene.
  t("rechazo: yield dentro de __index", `local function prod() coroutine.yield(1) return 2 end local mt = {__index = prod} local co = coroutine.create(function() return mt.x end) print(coroutine.resume(co))`, {
    skip: true,
    refuse: /'__index'.*puede quedar con algo que cede: 'prod'/,
  }),
  t("rechazo: __index con procedencia incierta", `local function hace(m, f) m.__index = f end local co = coroutine.create(function() coroutine.yield(1) end) print(type(co))`, {
    skip: true,
    refuse: /'__index'.*puede quedar con algo que cede: el parámetro 'f'/,
  }),
  // Una metatabla sin nada cedente sigue saliendo synchronic: el analisis no la
  // marca solo por ver un metametodo.
  t("metatabla sin yield se traduce", `local base = {x = 1} local mt = {__index = base, __tostring = function() return "tabla" end} local t = setmetatable({}, mt) print(t.x, tostring(t)) local function gen() coroutine.yield("g") end local co = coroutine.create(gen) print(coroutine.resume(co))`),

  // ------------------------------------------------------------ <close>
  t("<close> en orden inverso", `local function cl(n) return setmetatable({}, {__close=function() print("cierra", n) end}) end do local a <close> = cl("a") local b <close> = cl("b") end print("despues")`),
  // El error en vuelo llega a `__close` ya con su posicion (`luaG_runerror` la
  // pone al lanzar). Sin el pcall de por medio el binario ademas vuelca el
  // traceback a stdout cuando el error escapa de un bloque con cierre, y eso no
  // es salida del programa: se compara capturado.
  t("<close> recibe el error en vuelo", `local function f() local co <close> = setmetatable({}, {__close=function(s,e) print("cerrando con:", e) end}) error("boom") end print(pcall(f))`),
  t("<close> cuyo __close falla", `local ok, e = pcall(function() local c <close> = setmetatable({}, {__close=function() error("adios") end}) error("hola") end) print(ok, e)`),
  t("<close> dos que fallan gana el primero", `local function h() local a <close> = setmetatable({}, {__close=function() error("errA") end}) local b <close> = setmetatable({}, {__close=function() error("errB") end}) end print(pcall(h))`),
  t("<close> sale con return", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("x", n, e) end}) end local function f() local c <close> = cl("f") local v = 42 return v end print(f()) local function g() local c <close> = cl("g") return 1, 2, 3 end print(g())`),
  t("<close> sale con break", `local function cl(n) return setmetatable({}, {__close=function() print("x", n) end}) end for i = 1, 5 do local c <close> = cl("for" .. i) if i == 3 then break end end local k = 0 while k < 3 do local c <close> = cl("w" .. k) k = k + 1 end repeat local c <close> = cl("rep") until true`),
  t("<close> con goto hacia atras", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("cierra", n, e) end}) end local n = 0 do ::top:: local t <close> = cl("t" .. n) n = n + 1 if n < 3 then goto top end end print("n=", n)`),
  t("<close> con goto hacia delante", `local function cl(n) return setmetatable({}, {__close=function() print("x", n) end}) end do local g <close> = cl("g") goto fuera ::fuera:: end print("despues del goto")`),
  t("<close> de nil y false", `do local n <close> = nil local b <close> = false end print("nil/false ok")`),
  t("<close> de un valor no cerrable", `print(pcall(function() local z <close> = 3 end)) print(pcall(function() local z <close> = {} end)) print(pcall(function() local z <close> = "s" end)) print(pcall(function() local z <close> = print end))`),
  // `checkclosemth` mira el metatable en crudo: `__close` alcanzable sòlo por
  // `__index` de la metatabla no cuenta, y el valor se rechaza al declarar.
  t("<close> no vale por __index", `local base = {__close = function(s, e) print("por __index", e) end} local mt = setmetatable({}, {__index = base}) do local x = setmetatable({}, mt) local v <close> = x end print("fin")`, {expectError: true, expect: /non-closable/}),
  t("<close> en bucles y varios returns", `local function cl(n) return setmetatable({n=n}, {__close=function(s) print("x", s.n) end}) end local function multi(k) local a <close> = cl("a" .. k) if k == 1 then return 1 end do local b <close> = cl("b" .. k) for i = 1, 2 do local c <close> = cl("c" .. k .. i) if i == k then return 2, 3 end end end return 4 end print(multi(1)) print(multi(2)) print(multi(5))`),
  t("<close> anidados con pcall", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("cierra", n, type(e)) end}) end local function f() local a <close> = cl("a") local ok = pcall(function() local b <close> = cl("b") error("dentro") end) print("ok", ok) local c <close> = cl("c") end print(f())`),
  t("<close> en el chunk principal", `local visto = 0 local x <close> = setmetatable({}, {__close=function() visto = visto + 1 print("cierra chunk", visto) end}) print("cuerpo")`),
  t("<close> con error de indice", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("x", n, e) end}) end local function i() local c <close> = cl("i") local t = nil return t.x end print(pcall(i))`),
  t("<close> dentro de una corutina", `local function cl(n) return setmetatable({}, {__close=function(s,e) print("cierra", n, type(e)) end}) end local co = coroutine.create(function() local a <close> = cl("a") for i = 1, 2 do local b <close> = cl("b" .. i) coroutine.yield(i) end return "fin" end) for k = 1, 4 do print(coroutine.resume(co)) end print(coroutine.status(co))`),

  // -------------------------------------------------------------- miscelánea
  t("tonumber", `print(tonumber("42"), tonumber("3.14"), tonumber("0x10"), tonumber(" 12 "), tonumber("x"), tonumber(""))`),
  t("enteros fuera de rango", `print(18446744073709551615, -9223372036854775808, 0xffffffffffffffff, math.tointeger("18446744073709551615"), math.tointeger(-9223372036854775808))`),
  t("los bordes de math.tointeger", `print(math.tointeger(-2^63), math.tointeger(2^63), math.tointeger(2^63-1), math.tointeger(2.5), math.tointeger("0x8000000000000000"))`),
  t("tonumber con base", `print(tonumber("ff", 16), tonumber("101", 2), tonumber("z", 36))`),
  t("tipo", `print(type(nil), type(true), type(1), type("s"), type({}), type(print))`),
  t("rawequal", `local t={} print(rawequal(t,t), rawequal({},{}), rawequal(1,1.0))`),
  t("rawlen", `print(rawlen("abc"), rawlen({1,2}))`),
  t("os.time y os.date", `local t=os.time({year=2020,month=1,day=1,hour=0}) print(t, os.date("!%Y-%m-%d", t))`),
  t("os.clock y difftime", `print(type(os.clock()), os.difftime(10,4))`),
  t("utf8.len", `print(utf8.len("hola"), utf8.len("ñandú"))`),
  t("utf8.char/codepoint", `print(utf8.char(241), utf8.codepoint("ñ"))`),
  t("utf8.codes", `for p,c in utf8.codes("añb") do print(p,c) end`),
  t("load", `local f=load("return 6*7") print(f())`, { refuse: /'load' no existe en una página traducida/ }),
  t("load error de sintaxis", `local f,e=load("return +") print(f, type(e))`, { refuse: /'load' no existe en una página traducida/ }),
  t("setmetatable/getmetatable", `local m={} local t=setmetatable({},m) print(getmetatable(t)==m)`),
  t("metatabla protegida", `local t=setmetatable({}, {__metatable="protegida"}) print(getmetatable(t)) print(pcall(setmetatable, t, {}))`),
  t("constante <const>", `local x <const> = 5 print(x)`),
  t("close atributo", `do local x <close> = setmetatable({}, {__close=function() print("cerrado") end}) end`),
  t("next sobre tabla vacía", `print(next({}))`),
  // Regresión: al rellenar el hueco de la parte array (t[1] después de t[3])
  // la clave 3 quedaba duplicada en el hash y `pairs` no terminaba nunca. Con
  // la tabla ya contigua el borde de # está definido y el recuento de pairs
  // no depende del orden de iteración.
  t("pairs tras rellenar hueco", `local t={} t[3]="c" t[1]="a" t[2]="b" local n=0 for k in pairs(t) do n=n+1 end print(n, #t)`),
  t("string con ceros", `local s="a\\0b" print(#s, string.byte(s,2))`),

  // ------------------------------------------------------------ el propio sitio
  t("sitio: render sin script", `local I = nil`, { skip: true }),

  // ------------------------------------------- tonumber no se equivoca
  /*
    `tonumber` era de las que protestan: con `nil` daba un error de argumento
    cuando Lua devuelve nil sin más. Se descubrió usando `store` de verdad en
    `client/teclas.lua`, que lee una clave que a veces no existe.
  */
  t("tonumber flojo", `print(tonumber(nil), tonumber(true), tonumber({}), tonumber(print), tonumber("abc"), tonumber("  "))`, { compareError: false }),
  t("enteros fuera de rango", `print(18446744073709551615, -9223372036854775808, 0xffffffffffffffff, math.tointeger("18446744073709551615"), math.tointeger(-9223372036854775808))`),
  t("los bordes de math.tointeger", `print(math.tointeger(-2^63), math.tointeger(2^63), math.tointeger(2^63-1), math.tointeger(2.5), math.tointeger("0x8000000000000000"))`),
  t("tonumber con base", `print(tonumber("FF",16), tonumber("-1010",2), tonumber("  1010 ",2), tonumber("zz",36), tonumber("1.5",10), tonumber("007"))`),
  t("tonumber numérico", `print(tonumber(4), tonumber(" 12 "), tonumber("1e3"), tonumber("0x10"), tonumber("-8"), tonumber("+8"), tonumber("18446744073709551615"), tonumber("-9223372036854775808"))`),
  t("tonumber con base fuera de rango", `print(pcall(tonumber, "1", 1), pcall(tonumber, "1", 37))`, { compareError: false }),
  t("tonumber con base y sin cadena", `print(pcall(tonumber, 4, 10))`, { compareError: false }),

  // El salto que entra en el ámbito de un local no lo acepta ni Lua: lo que
  // hace el traductor es negarse con la línea, no emitir un bloque JS que
  // escondería el local. Va marcado `skip` porque la referencia ni compila.
  t("goto que cruza un local (rechazo esperado)", `for i=1,3 do if i==2 then goto sal end local y = i ::sal:: print(y) end`, {
    skip: true,
    refuse: /el salto a 'sal' cruza un local de la región/,
  }),

  // ------------------------------------------- sólo el traductor a JavaScript
  /*
    Estos casos van marcados con `skip`, así que `test-lua.mjs` los ignora: el
    walk-AST no llega a esas profundidades porque la pila de generadores de JS
    se agota sobre ~340 niveles. El código traducido usa la pila nativa del
    motor y sí llega, que es una de las razones para traducer.
  */
  t("recursión honda (compilado)", `local function f(k) if k==0 then return 0 end return 1+f(k-1) end print(f(1200))`, { skip: true }),
  t("bucle de tres millones (compilado)", `local s = 0 for i = 1, 3000000 do s = s + i end print(s)`, { skip: true }),
  t("<const> se lee (compilado)", `local x <const> = 1 print(x + 1, x * 2)`, { skip: true }),
  // Escribir un <const> es error de *compilación* en Lua 5.4, así que la
  // referencia ni llega a correr: se compara con lo que debe decir el código
  // traducido, que lo comprueba al ejecutar la sentencia.
  t("<const> no se escribe (compilado)", `local x <const> = 1 print(pcall(function() x = 2 end))`, {
    skip: true,
    expectJs: /false\s+\S*:1: attempt to modify a const variable 'x'/,
  }),
  t("repeat desugurado (compilado)", `local i = 0 repeat local j = i i = i + 1 until j >= 3 print(i, j)`, { skip: true }),
  t("cadenas como tabla (compilado)", `local t = {} for i = 1, 200 do t[i] = string.rep("a", 3) end print(#t, #t[200])`, { skip: true }),
  t("mutuos (compilado)", `local par, impar function par(n) if n == 0 then return true end return impar(n-1) end function impar(n) if n == 0 then return false end return par(n-1) end print(par(501), impar(501))`, { skip: true }),
  t("tabla con metamétodo __index (compilado)", `local base = {x=1} local t = setmetatable({}, {__index=base}) print(t.x, t.y)`, { skip: true }),
  t("pila propia de Lua (compilado)", `local t = {} for i = 1, 4000 do t[i] = i end local s = 0 for _, v in ipairs(t) do s = s + v end print(s)`, { skip: true }),

  // ------------------------------------------------- <close> sobre corrutinas
  /*
    La regla, medida contra el binario (`/tmp/close-plow/exp1..7.lua`):

      1. `pcall` dentro del cuerpo: el cierre corre en ese instante, con el
         mensaje como error en vuelo;
      2. error que sale del cuerpo sin frontera protegida: NO corre ninguno.
         `lua_resume` va por `luaD_rawrunprotected`, no por `luaD_pcall`, y su
         ruta de error no llama a `lua_closethread`; los valores quedan
         pendientes sobre el hilo, del interior al exterior, con ese mensaje;
      3. `coroutine.close` sobre ese hilo muerto los corre con el mensaje de
         muerte y devuelve `(false, mensaje)` — aridad 2; la segunda vez ya está
         reiniciado y devuelve `(true)` — aridad 1.

    Los casos `posicion:` van aparte porque son el otro defecto anotado en el
    brief: `cannot resume dead coroutine` sin posición cuando lo lanza un
    iterador `for`.
  */
  t("aplazado: huir del cuerpo no cierra, close sí", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, type(e), tostring(e)) end}) end
local co = coroutine.create(function() local a <close> = cl("a") error("boom") end)
print("R", coroutine.resume(co))
print("entre resume y close no hay nada")
local r = {coroutine.close(co)}
print("close#1:", #r, table.unpack(r))
local r2 = {coroutine.close(co)}
print("close#2:", #r2, table.unpack(r2), coroutine.status(co))
`),
  t("aplazado: anidado, del interior al exterior", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local function g() local c <close> = cl("c") error("boom desde g") end
local co = coroutine.create(function() local a <close> = cl("a") g() end)
print("R", coroutine.resume(co))
local r317 = {coroutine.close(co)}
print("close:", #r317, r317[2], coroutine.status(co))
`),
  t("aplazado: dos closers por bloque y dos hilos", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("x", n, tostring(e)) end}) end
local uno = coroutine.create(function()
  local a <close> = cl("a")
  local b <close> = cl("b")
  local t = {1}
  for _, v in ipairs(t) do local h <close> = cl("h") error("salgo del for") end
end)
print(coroutine.resume(uno))
print(coroutine.close(uno))
local otro = coroutine.create(function()
  local k <close> = cl("k")
  while true do local m <close> = cl("m") error("desde while") end
end)
print(coroutine.resume(otro))
print(coroutine.close(otro))
print(coroutine.close(otro))
`),
  t("aplazado: __close que falla sobre hilo muerto", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local function mala(n) return setmetatable({}, {__close=function() print("  cierra", n, "y falla") error("fallo-" .. n) end}) end
local co = coroutine.create(function()
  local a <close> = cl("a")
  local b <close> = mala("b")
  local c <close> = cl("c")
  error("muere")
end)
print("R", coroutine.resume(co))
local r = {coroutine.close(co)}
print("close:", #r, table.unpack(r))
local r2 = {coroutine.close(co)}
print("close de nuevo:", #r2, table.unpack(r2))
`),
  t("aplazado: __close que cede sobre hilo muerto", `
local co = coroutine.create(function()
  local a <close> = setmetatable({}, {__close=function() coroutine.yield("no puedo ceder") end})
  error("muere")
end)
print("R", coroutine.resume(co))
print("close:", pcall(coroutine.close, co))
print("status:", coroutine.status(co))
`),
  t("aplazado: el valor de muerte es una tabla", `
local co = coroutine.create(function()
  local t <close> = setmetatable({}, {__close=function(_, e) print("  cierra:", type(e), e and e.code) end})
  error({code = 42}, 0)
end)
do local ok, e = coroutine.resume(co) print("R", ok, type(e), e and e.code) end
local r = {coroutine.close(co)}
print("close:", #r, type(r[2]), r[2] and r[2].code)
local r3 = {coroutine.close(co)}
print("close de nuevo:", #r3, r3[2], coroutine.status(co))
`),
  t("aplazado: error(nil, 0) deja nil pendiente", `
local co = coroutine.create(function()
  local a <close> = setmetatable({}, {__close=function(_, e) print("  cierra:", type(e), tostring(e)) end})
  error(nil, 0)
end)
print("R", coroutine.resume(co))
local r = {coroutine.close(co)}
print("close:", #r, table.unpack(r))
`),
  t("aplazado: pcall dentro del cuerpo cierra, fuera no", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, type(e), tostring(e)) end}) end
local co = coroutine.create(function()
  local fuera <close> = cl("fuera")
  local ok = pcall(function() local dentro <close> = cl("dentro") error("dentro5") end)
  print("  capturado", ok)
  error("boom")
end)
print("R", coroutine.resume(co))
local r389 = {coroutine.close(co)}
print("close:", #r389, r389[2], coroutine.status(co))
`),
  t("aplazado: pcalls anidados, el cierre espera al mas externo", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function()
  pcall(function()
    pcall(function()
      local a <close> = cl("a")
      error("x")
    end)
    print("  intermedio")
  end)
  print("  exterior")
end)
print(coroutine.resume(co))
print(coroutine.status(co))
`),
  t("aplazado: hilo muerto que nadie cierra no cierra nada", `
local function cl(n) return setmetatable({}, {__close=function() print("  cierra", n) end}) end
local co = coroutine.create(function() local a <close> = cl("a") error("boom") end)
print(coroutine.resume(co))
co = nil
collectgarbage("collect")
collectgarbage("collect")
print("  ni uno: la GC no corre __close")
`),
  t("aplazado: coroutine.wrap sí cierra al instante", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local w = coroutine.wrap(function() local a <close> = cl("a") error("boom") end)
print("pcall:", pcall(w))
local virgen = coroutine.create(function() end)
local r420 = {coroutine.close(virgen)}
print("close de uno nuevo:", #r420, r420[2], coroutine.status(virgen), coroutine.status(virgen))
`),
  t("aplazado: resume de hilo muerto no corre los pendientes", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function() local a <close> = cl("a") error("boom") end)
print("R1", coroutine.resume(co))
print("R2", coroutine.resume(co))
print("status", coroutine.status(co))
local r428 = {coroutine.close(co)}
print(#r428, r428[2], coroutine.status(co))
`),
  t("aplazado: goto hacia atras con cierre, luego huye", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function()
  local fuera <close> = cl("fuera")
  local i = 0
  do
    ::top::
    local t <close> = cl("t" .. i)
    i = i + 1
    coroutine.yield(i)
    if i < 3 then goto top end
  end
  error("fin")
end)
for k = 1, 3 do print(coroutine.resume(co)) end
print(coroutine.status(co))
local r = {coroutine.close(co)}
print("close:", #r, table.unpack(r))
`),
  t("aplazado: valores nil y false no cuentan", `
local co = coroutine.create(function()
  local n <close> = nil
  local b <close> = false
  error("nada que cerrar")
end)
print(coroutine.resume(co))
local r456 = {coroutine.close(co)}
print(#r456, r456[2], coroutine.status(co))
`),
  t("aplazado: hijo muerto dentro de otro hilo vivo", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local hijo = coroutine.create(function() local h <close> = cl("h") error("muere hijo") end)
local madre = coroutine.create(function()
  print("  resume hijo:", coroutine.resume(hijo))
  local m <close> = cl("m")
  coroutine.yield("sigue madre")
  print("  no llega")
end)
print("R madre:", coroutine.resume(madre))
print("status hijo:", coroutine.status(hijo), "madre:", coroutine.status(madre))
local r469 = {coroutine.close(madre)}
print("close madre:", #r469, r469[2], coroutine.status(madre))
local r470 = {coroutine.close(hijo)}
print("close hijo:", #r470, r470[2], coroutine.status(hijo))
`),
  t("aplazado: cierre dentro de un for generico del cuerpo", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function()
  for i = 1, 3 do
    local a <close> = cl("a" .. i)
    if i == 2 then error("corte") end
  end
end)
print(coroutine.resume(co))
local r481 = {coroutine.close(co)}
print(#r481, r481[2], coroutine.status(co))
`),
  t("aplazado: __close que falla sobre suspendido y segunda vez", `
local co = coroutine.create(function()
  local a <close> = setmetatable({}, {__close=function() error("adios") end})
  coroutine.yield(1)
end)
print(coroutine.resume(co))
local r = {coroutine.close(co)}
print("close:", #r, table.unpack(r))
local r491 = {coroutine.close(co)}
print("otro close:", #r491, r491[2], coroutine.status(co))
print(coroutine.status(co))
`),
  t("aplazado: error desde metametodo en frontera C", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function()
  local a <close> = cl("a")
  table.sort({3, 1, 2}, function(x, y) error("orden") return x < y end)
end)
print("R", coroutine.resume(co))
local r501 = {coroutine.close(co)}
print("close:", #r501, r501[2], coroutine.status(co))
`),
  t("aplazado: error en __index con cierre pendiente", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local obj = setmetatable({}, {__index=function() error("lea") end})
local co = coroutine.create(function()
  local a <close> = cl("a")
  local x = obj.noExiste
  return x
end)
print(coroutine.resume(co))
local r512 = {coroutine.close(co)}
print(#r512, r512[2], coroutine.status(co))
`),
  t("aplazado: hilo normal (desde su propio cierre) no puede cerrarse", `
local co
co = coroutine.create(function()
  local o = coroutine.create(function()
    local x <close> = setmetatable({}, {__close=function() print("  cierra x") end})
    coroutine.yield("dentro")
  end)
  local ok, e = pcall(coroutine.close, o)
  print("  desde dentro:", ok, tostring(e))
  coroutine.yield("sigue")
end)
print(coroutine.resume(co))
print("status:", coroutine.status(co))
local r527 = {coroutine.close(co)}
print("close:", #r527, r527[2], coroutine.status(co))
`),
  t("aplazado: yield dentro de __close al cerrar suspendido", `
local function clY()
  return setmetatable({}, {__close=function() return coroutine.yield("no") end})
end
local co = coroutine.create(function()
  local a <close> = clY()
  coroutine.yield(1)
end)
print(coroutine.resume(co))
print("close:", pcall(coroutine.close, co))
print(coroutine.status(co))
`),
  t("aplazado: cerrar dos veces un suspendido con cierre que falla", `
local co = coroutine.create(function()
  local a <close> = setmetatable({}, {__close=function(_, e) error("mal") end})
  for i = 1, 4 do coroutine.yield(i) end
end)
for k = 1, 2 do print(coroutine.resume(co)) end
local r547 = {coroutine.close(co)}
print("close:", #r547, r547[2], coroutine.status(co))
local r548 = {coroutine.close(co)}
print("de nuevo:", #r548, r548[2], coroutine.status(co))
print(coroutine.status(co))
print("resume:", coroutine.resume(co))
`),
  t("aplazado: string.gsub cuyo patron hace cerrar", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, type(e), tostring(e)) end}) end
local co = coroutine.create(function()
  local a <close> = cl("a")
  local s = string.gsub("hola", "o", function(m) error("en gsub") return m end)
  return s
end)
print(coroutine.resume(co))
local r560 = {coroutine.close(co)}
print(#r560, r560[2], coroutine.status(co))
`),
  t("aplazado: pcalls dentro del hilo y pendientes fuera", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, tostring(e)) end}) end
local co = coroutine.create(function()
  local a <close> = cl("a")
  for i = 1, 2 do
    local b <close> = cl("b" .. i)
    pcall(function() error("x" .. i) end)
    if i == 2 then error("ultima") end
  end
end)
print("R", coroutine.resume(co))
local r573 = {coroutine.close(co)}
print("close:", #r573, r573[2], coroutine.status(co))
`),
  t("aplazado: bucle con cierre y yield, cierre por close con nil", `
local function cl(n) return setmetatable({}, {__close=function(_, e) print("  cierra", n, type(e), tostring(e)) end}) end
local co = coroutine.create(function()
  local a <close> = cl("a")
  for i = 1, 3 do
    local b <close> = cl("b" .. i)
    coroutine.yield(i)
  end
  return "fin"
end)
for k = 1, 4 do print(coroutine.resume(co)) end
print(coroutine.status(co))
`),
  t("close de suspendido: el cierre ve su propio hilo", `
local co
co = coroutine.create(function()
  local s <close> = setmetatable({}, {__close=function()
    print("  cierre dentro de", coroutine.running() == co, coroutine.status(co))
  end})
  coroutine.yield("pausa")
end)
print(coroutine.resume(co))
local r597 = {coroutine.close(co)}
print("close:", #r597, r597[2], coroutine.status(co), coroutine.status(co))
`),
  // El camino traducido no puede suspender la corrutina desde un `__close` que
  // cede en la frontera de un `pcall`: el análisis de procedencia no sabe que el
  // cierre de `clY()` puede ceder (la función cesante llega por el valor
  // devuelto por `clY`, no por un `yield` visible), así que llama en frontera C
  // y ahí un `yield` no puede suspender: saca `attempt to yield across a C-call
  // boundary`. Es el mismo límite de los rechazos `__index` de arriba, sólo que
  // aquí no se puede rechazar: el chunk compila. `test-lua` va verde (el
  // walk-AST sí suspende como el binario) y `expectJs` documenta la salida del
  // otro camino.
  t("aplazado: ceder dentro de un cierre en p-call", `
local function clY() return setmetatable({}, {__close=function() return coroutine.yield("cedo") end}) end
local co = coroutine.create(function()
  local ok, e = pcall(function()
    local y <close> = clY()
    error("boom")
  end)
  print("  capturado", ok, tostring(e))
  return "luego"
end)
print(coroutine.resume(co))
print(coroutine.status(co))
print(coroutine.resume(co))
print(coroutine.resume(co))
print(coroutine.status(co))
`, {
    expectJs: /  capturado\s+false\s+attempt to yield across a C-call boundary/,
  }),

  t("posicion: wrap muerto desde un for", `
local w = coroutine.wrap(function() return 1 end)
local function it()
  local n = 0
  for v in w do n = n + 1 end
  return n
end
print(pcall(it))
`),
  t("posicion: wrap desde pcall no lleva la del llamador", `
local w = coroutine.wrap(function() return 1 end)
w()
print(pcall(w))
print(coroutine.resume(coroutine.create(function() end)))
`),
  t("posicion: wrap llamado por codigo Lua lleva la del llamador", `
local function lvl()
  local w = coroutine.wrap(function() error("cruda") end)
  return w()
end
print(pcall(lvl))
`),
  t("posicion: error(nil) propagado por wrap", `
local function lvl()
  local w = coroutine.wrap(function() error(nil, 0) end)
  return w()
end
print(pcall(lvl))
`),
  t("posicion: wrap dentro de pcall llamado por Lua", `
local function dentro()
  local w = coroutine.wrap(function() error("x") end)
  return pcall(w)
end
print(dentro())
`),
  t("posicion: funcion Lua llamada por pcall, wrap directo", `
local function lvl()
  local w = coroutine.wrap(function() error("y") end)
  return w()
end
local ok, e = pcall(lvl)
print(ok, e)
`),
  t("posicion: wrap agotado en for dentro de funcion", `
local function conta()
  local w = coroutine.wrap(function() coroutine.yield(1) coroutine.yield(2) end)
  local n = 0
  for v in w do n = n + v end
  return n
end
print(conta())
`),
];

export default cases;
