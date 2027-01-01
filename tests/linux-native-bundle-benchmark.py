#!/usr/bin/env python3
"""Matched native source-eval versus trusted in-process bytecode qualification."""
import http.server, json, os, pathlib, re, subprocess, sys, threading, time
from PIL import Image, ImageChops

binary, bundle, output = map(pathlib.Path, sys.argv[1:4])
output.mkdir(parents=True, exist_ok=True)
pages = {
    "/flex": ("Flex workload", "<main style='display:flex;gap:4px'>" + "".join(f"<section style='flex:1;background:#{(i*19)%256:02x}6a8f;padding:4px'>item {i}</section>" for i in range(48)) + "</main>"),
    "/grid": ("Grid workload", "<main style='display:grid;grid-template-columns:repeat(8,1fr);gap:3px'>" + "".join(f"<section style='background:#{(i*17)%256:02x}5a8f;padding:3px'>item {i}</section>" for i in range(96)) + "</main>"),
    "/text": ("Text workload", "<main style='width:560px'>" + "".join(f"<p>Row {i}: Aurora native trusted packaged source is compiled once per process and evaluated in isolated page contexts.</p>" for i in range(42)) + "</main>"),
}
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        title, body = pages[self.path]
        payload = f"<!doctype html><title>{title}</title><style>body{{font:13px sans-serif;margin:8px}} section{{color:#fff}}</style>{body}".encode()
        self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(payload))); self.end_headers(); self.wfile.write(payload)
    def log_message(self, *_): pass
results = {"runs": [], "binary_bytes": binary.stat().st_size, "bundle_bytes": bundle.stat().st_size}

def run(mode, path):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    tag = f"{mode}-{path[1:]}"; ev = output/tag; ev.mkdir(parents=True, exist_ok=True)
    log = (ev/"browser.log").open("w")
    env = dict(os.environ, AURORA_NATIVE_BUNDLE_MODE=mode, GDK_BACKEND="x11")
    p = subprocess.Popen([str(binary), str(bundle), base+path, str(ev), "--no-update-check"], env=env, stdout=log, stderr=subprocess.STDOUT)
    samples=[]; stages=[]; pss=[]; frame_count=0; focused=False; deadline=time.monotonic()+90
    try:
        while time.monotonic()<deadline and len(samples)<6:
            text=(ev/"browser.log").read_text(errors="replace")
            found=re.findall(r"^FRAME (\d+) action=\w+ url=\S+ size=\d+x\d+ commands=\d+ requests=\d+ images=\d+ history=\d+/\d+ ms=(\d+)", text, re.M)
            stage=re.findall(r"^BUNDLE_EVAL mode=(\S+) stage_us=(\d+) cache_compile_us=(\d+) source_bytes=(\d+) bytecode_bytes=(\d+)",text,re.M)
            stages=stage
            while len(found)>frame_count:
                no,ms=found[frame_count]; samples.append(int(ms)); frame_count+=1
                (ev/f"frame-{int(no):03}.png").touch(exist_ok=True)
                if not focused:
                    wid=subprocess.check_output(["xdotool","search","--onlyvisible","--name","^Aurora"],text=True).splitlines()[-1]
                    subprocess.run(["xdotool","windowfocus","--sync",wid],check=True); focused=True
                if len(samples)<6:
                    subprocess.run(["xdotool","key","ctrl+r"],check=True,stdout=subprocess.DEVNULL)
            try:
                status=pathlib.Path(f"/proc/{p.pid}/status").read_text()
                smaps=pathlib.Path(f"/proc/{p.pid}/smaps_rollup").read_text()
                match=re.search(r"^Pss:\s+(\d+)",smaps,re.M)
                if match: pss.append(int(match.group(1)))
            except FileNotFoundError: break
            if p.poll() is not None: raise RuntimeError(f"browser exited ({p.returncode}): {text[-3000:]}")
            time.sleep(.03)
        if len(samples)!=6: raise RuntimeError(f"timed out waiting for frames: {samples}\n{(ev/'browser.log').read_text(errors='replace')[-3000:]}")
        text=(ev/"browser.log").read_text(errors="replace")
        if text.count("PAGE_TITLE ")<6: raise RuntimeError("page title semantics were not observed six times")
        created=text.count("BUNDLE_PAGE_CONTEXT create=fresh")
        destroyed=text.count("BUNDLE_PAGE_CONTEXT destroy=fresh")
        teardown_bytes=[int(n) for n in re.findall(r"BUNDLE_PAGE_CONTEXT destroy=fresh runtime_bytes=(\d+)",text)]
        if created<6 or destroyed<5: raise RuntimeError(f"fresh-context lifecycle/teardown not observed: create={created} destroy={destroyed}")
        images=sorted(ev.glob("frame-*.png"))
        if len(images)!=6: raise RuntimeError(f"missing page pixels: {len(images)}")
        return {"mode":mode,"workload":path[1:],"cold_navigation_ms":samples[0],"warm_navigation_ms":samples[1:],
                "warm_p50_ms":sorted(samples[1:])[2],"warm_p95_ms":sorted(samples[1:])[-1],"navigation_samples_ms":samples,
                "stage_samples_us":[int(row[1]) for row in stages],"compile_us":int(stages[0][2]) if stages else None,
                "source_bytes":int(stages[0][3]) if stages else None,"bytecode_bytes":int(stages[0][4]) if stages else None,
                "pss_peak_kib":max(pss) if pss else None,"fresh_contexts":created,"destroyed_contexts_before_close":destroyed,
                "destroyed_runtime_bytes":teardown_bytes,
                "frames":len(images),"titles_ok":True}
    finally:
        p.terminate()
        try: p.wait(timeout=3)
        except subprocess.TimeoutExpired: p.kill(); p.wait()
        log.close(); server.shutdown()

# One process per workload/mode avoids cross-workload cache or layout state.
for path in pages:
    for mode in ("source", "bytecode"):
        results["runs"].append(run(mode,path))
for path in pages:
    source=output/f"source-{path[1:]}/frame-001.png"
    cached=output/f"bytecode-{path[1:]}/frame-001.png"
    # GTK's native frame raster must be identical when only bundle loading differs.
    a,b=Image.open(source).convert("RGBA"),Image.open(cached).convert("RGBA")
    if ImageChops.difference(a,b).getbbox(): raise RuntimeError(f"pixel mismatch for {path}")
    for mode in ("source","bytecode"):
        runrow=next(r for r in results["runs"] if r["workload"]==path[1:] and r["mode"]==mode)
        runrow["pixels_match_source"] = True
(output/"bundle-benchmark.json").write_text(json.dumps(results,indent=2)+"\n")
print(json.dumps(results,indent=2))
