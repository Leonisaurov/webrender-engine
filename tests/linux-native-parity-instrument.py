import pathlib
p=pathlib.Path('linux/native/browser.c')
s=p.read_text()
old="    *stage=\"Engine document layout and paint\";net_free(r);g_clear_pointer(&html,g_free);JSValue v=await_value(p,invoke(p,\"load\",4,args),error);if(JS_IsException(v))goto fail;"
new="    *stage=\"Engine document layout and paint\";net_free(r);g_clear_pointer(&html,g_free);JSValue v=await_value(p,invoke(p,\"load\",4,args),error);if(JS_IsException(v)){if(a->evidence){JSMemoryUsage usage;JS_ComputeMemoryUsage(h->rt,&usage);g_print(\"ENGINE_FAILURE_LIMITS memory_used=%\"G_GINT64_FORMAT\" malloc=%\"G_GINT64_FORMAT\" malloc_limit=%\"G_GINT64_FORMAT\" deadline_remaining_us=%\"G_GINT64_FORMAT\"\\n\",(gint64)usage.memory_used_size,(gint64)usage.malloc_size,(gint64)usage.malloc_limit,h->deadline-g_get_monotonic_time());fflush(stdout);}goto fail;}\n    if(a->evidence){JSMemoryUsage usage;JS_ComputeMemoryUsage(h->rt,&usage);g_print(\"ENGINE_SUCCESS_MEMORY memory_used=%\"G_GINT64_FORMAT\" malloc=%\"G_GINT64_FORMAT\" malloc_limit=%\"G_GINT64_FORMAT\"\\n\",(gint64)usage.memory_used_size,(gint64)usage.malloc_size,(gint64)usage.malloc_limit);fflush(stdout);}"
assert s.count(old)==1
p.write_text(s.replace(old,new))
