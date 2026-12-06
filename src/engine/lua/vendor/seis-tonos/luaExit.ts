/** Señal de `os.exit`: no es un error de Lua y `pcall` no la atrapa. */
export class LuaExit extends Error {
  code: number;
  close: boolean;
  constructor(code = 0, close = false) {
    super(`exit(${code})`);
    this.code = code;
    this.close = close;
  }
}
