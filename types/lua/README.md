# Aurora Lua Language Server stubs

`aurora.d.lua` is generated from the verified interface descriptors in
`src/engine/scripting/web-idl.ts`:

```sh
node scripts/generate-lua-ls.mjs
node scripts/generate-lua-ls.mjs --check
```

Add this directory to Lua Language Server's workspace library for a project
that uses Aurora, for example:

```json
{
  "Lua.workspace.library": ["./types/lua"]
}
```

The stubs cover the currently implemented sixteen Lua binding interfaces and the
globals installed by Aurora (`document`, `window`, `console`, `task`, `fetch`,
`URL`, `URLSearchParams`, `FormData`, timers, and `print`), including the limited one-shot fetch response. They do not
claim full browser API compatibility. The descriptor
does not express all Lua-specific details, so callback options and task
coroutines use small hand-written type aliases in the generator. LuaLS cannot
enforce read-only fields from the emitted field annotations; Aurora enforces
that at runtime.
