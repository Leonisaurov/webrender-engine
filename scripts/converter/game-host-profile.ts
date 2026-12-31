// Bounded Lua fidelity adapter profile. The same allow-lists are consumed by
// lexical preflight and by the native guest adapter. No dynamic host lookup.
export const GAME_EVENTS = new Set(['click','mousedown','mouseup','mousemove','mouseleave','touchstart','touchend','touchcancel','keydown','keyup','blur','DOMContentLoaded']);
export const GAME_EVENT_FIELDS = new Set(['key','code','repeat','button','buttons','clientX','clientY','pageX','pageY','altKey','ctrlKey','shiftKey','metaKey','type','defaultPrevented']);
export const GAME_ATTR = /^(?:id|class|title|style|width|height|data-[\w-]+|aria-[\w-]+)$/i;
export const GAME_TIMERS = new Set(['setTimeout','setInterval','clearTimeout','clearInterval']);
export const MAX_GAME_LISTENERS = 512;
export const MAX_GAME_TIMERS = 128;
export const LUA_FIDELITY_RESULT_LIMIT = 160000;
