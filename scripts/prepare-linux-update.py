#!/usr/bin/env python3
"""Prepare an immutable native Linux archive + its strict Pages feed.
No deployment, signature, or installation. Use only the qualified CI output.
"""
import argparse
import gzip
import hashlib
import io
import json
import re
import struct
import tarfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
HEADER=(ROOT/'linux/native/version.h').read_text()
def define(name):
    match=re.search(r'^#define '+name+r'\s+(.+)$',HEADER,re.M)
    if not match:raise SystemExit('Missing version header field '+name)
    return match.group(1).strip().strip('"')
CODE=int(define('AURORA_LINUX_VERSION_CODE'))
NAME=define('AURORA_LINUX_VERSION_NAME')
ORIGIN=define('AURORA_LINUX_UPDATE_ORIGIN')
PREFIX=define('AURORA_LINUX_ARCHIVE_PREFIX')
def sha(data):return hashlib.sha256(data).hexdigest()
def main():
    p=argparse.ArgumentParser()
    p.add_argument('artifact_dir',type=Path)
    p.add_argument('output_dir',type=Path)
    p.add_argument('--notes',default='Inspector DOM expandible con navegación y detalles de red. Selección de texto con teclado y ratón, activación de controles y etiquetas HTML. Mejoras compartidas de memoria CSS, consultas de medios y límites de Grid. Conserva Zen, bytecode local y ejecución remota desactivada.')
    p.add_argument('--previous-manifest',type=Path)
    a=p.parse_args()
    if not (1<=CODE<=2147483647 and re.fullmatch(r'\d+\.\d+\.\d+',NAME)):raise SystemExit('Invalid version header')
    if len(a.notes.encode())>768 or any(ord(c)<32 and c not in '\n\t' or 0x7f<=ord(c)<=0x9f or 0x202a<=ord(c)<=0x202e or 0x2066<=ord(c)<=0x2069 for c in a.notes):
        raise SystemExit('Release notes outside manifest bounds')
    source=(a.artifact_dir/'SOURCE_SHA').read_text().strip()
    if not re.fullmatch('[a-f0-9]{40}',source) or source=='0'*40:raise SystemExit('Missing exact source SHA')
    version=(a.artifact_dir/'browser-version.txt').read_text().strip()
    expected=f'Aurora Linux {NAME} versionCode={CODE} arch=x86_64 source={source}'
    if version!=expected:raise SystemExit('Executable version identity does not match the archive')
    actual={}
    for line in (a.artifact_dir/'SHA256SUMS').read_text().splitlines():
        m=re.fullmatch(r'([0-9a-f]{64})  ([a-zA-Z0-9_.-]+)',line)
        if not m or m.group(2) in actual:raise SystemExit('Invalid or duplicate CI checksum')
        actual[m.group(2)]=m.group(1)
    if set(actual)!={'aurora-linux','aurora-browser','aurora-engine.js'}:raise SystemExit('Unexpected CI files')
    verified={}
    for filename,digest in actual.items():
        source_file=a.artifact_dir/filename
        if not source_file.is_file() or source_file.is_symlink():raise SystemExit('Missing/unsafe CI file '+filename)
        data=source_file.read_bytes()
        if sha(data)!=digest:raise SystemExit('CI checksum mismatch '+filename)
        verified[filename]=data
    browser=verified['aurora-browser']
    if len(browser)<64 or browser[:6]!=b'\x7fELF\x02\x01' or struct.unpack_from('<H',browser,18)[0]!=62:
        raise SystemExit('Browser is not little-endian ELF64 x86_64')
    identity=f'AURORA-LINUX-ID-V1|{CODE}|{NAME}|x86_64|{source}|END'.encode()+b'\x00'
    if identity not in browser:raise SystemExit('Missing embedded release identity')
    bundle_identity=None
    if CODE in (14, 16, 17, 18, 19, 20, 21, 22):
        matches=re.findall(rb'AURORA-LINUX-BUNDLE-V1\|quickjs-ng-6ec23107805f2bec02cd06d70eceee037c6095b9\|bytecode\+strip-source\|([0-9a-f]{64})\|([0-9a-f]{64})\|END\x00',browser)
        if len(matches)!=1 or matches[0][0].decode()!=sha(verified['aurora-engine.js']):raise SystemExit('Release embedded bundle does not identify the exact packaged source')
        bundle_identity=f'QuickJS pinned source SHA-256: {matches[0][0].decode()}\nEmbedded bytecode SHA-256: {matches[0][1].decode()}\nFlags: JS_WRITE_OBJ_BYTECODE | JS_WRITE_OBJ_STRIP_SOURCE (debug retained).\n'
    root=f'aurora-linux-x86_64-{CODE}'
    launcher=b'#!/bin/sh\nset -eu\nhere=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nif [ "$#" -eq 1 ] && [ "$1" = --version ]; then exec "$here/aurora-browser" --version; fi\nexec "$here/aurora-browser" "$here/aurora-engine.js" "$@"\n'
    readme=(f'Aurora Linux {NAME} (versionCode={CODE})\nSource: {source}\nArchitecture: x86_64, glibc Linux\n'
        'Extract this archive, verify sha256sum -c SHA256SUMS inside the directory, then run ./run.sh.\n'
        'Requires system GTK4, Cairo/Pango, JSON-GLib, libcurl, libarchive, util-linux and glibc; static WebP requires libwebp when built with the codec. No Chromium/WebView/JVM.\n'
        'Use ./run.sh --no-update-check to disable the automatic version check for this launch.\n'
        'Open Versiones and explicitly activate the managed installation once, then restart. Use ~/.local/share/aurora-linux/run.sh (or XDG_DATA_HOME) for subsequent launches. Updates require explicit Download/install and Restart. Use managed run.sh --rollback to restore the previous verified version. Optional desktop menu and terminal integration are offered after starting the managed version.\n'
        'The public feed includes the archive SHA-256. No separate release signature is claimed.\n').encode()
    if bundle_identity:readme+=(bundle_identity+'Bundled engine bytecode is default. Use AURORA_NATIVE_BUNDLE_MODE=source ./run.sh for diagnostic source evaluation. Source mismatch or deserialization refusal uses source; page scripting remains disabled by default.\n').encode()
    if CODE in (21,22):
        readme+=('Experimental JS/Lua is off by default. For an ordinary page served by your own literal 127.0.0.1 HTTP(S) service on a port above 1023 (except reserved qualification ports 4189 and 4191), open the page normally, then use Settings > Ejecutar scripts locales una vez (experimental). No helper is required. Consent belongs to this displayed document only; navigation/reload revokes it. The scoped shared runtime supports bounded ordinary classic/Lua scripts and pre-declared same-origin resources. For ordinary trusted HTTPS DNS sites, Settings > Permitir scripts HTTPS (experimental) is OFF at startup; you can deliberately enable it for subsequent navigations and new tabs throughout this session. Disable revokes current HTTPS owners. Each eligible document receives an independent script-disabled preflight and exact document/source-byte checks. Redirected documents and changed bytes remain static. The current shared JS/Lua subset only: no unbounded network, storage, modules or complete Web API parity. This is experimental browser functionality; it is not complete JavaScript compatibility.\n').encode()
    media_capability=b'AURORA-NATIVE-MEDIA-V1|contained-local-beta|END\x00' in browser
    if CODE==22 and not media_capability:raise SystemExit('Missing contained native media beta capability')
    if media_capability:
        readme+=('Experimental native media is disabled by default. For a page on your own literal 127.0.0.1 HTTP service, with one explicit supported audio/video and declared same-origin fragment manifest plus SHA-256, use Settings > Activar multimedia local (experimental). No helper or approval file required. Only the bounded fragmented AVC/AAC or AAC-only subset is supported (96x64 video, mono 44.1 kHz audio, <=4s), not arbitrary MP4, remote websites or DRM. Requires system libavcodec, libavutil, libswscale and ALSA; system default PCM is used. The contained decoder process is cancelled on navigation/reload or tab close. Hardware audio has not been independently validated.\n').encode()
    files={'aurora-browser':(browser,0o755),'aurora-engine.js':(verified['aurora-engine.js'],0o644),
           'SOURCE_SHA':((source+'\n').encode(),0o644),'run.sh':(launcher,0o755),'README.txt':(readme,0o644)}
    sums=''.join(f'{sha(files[n][0])}  {n}\n' for n in sorted(files)).encode()
    files['SHA256SUMS']=(sums,0o644)
    buffer=io.BytesIO()
    with gzip.GzipFile(filename='',mode='wb',fileobj=buffer,mtime=0) as gz:
        with tarfile.open(fileobj=gz,mode='w',format=tarfile.USTAR_FORMAT) as tf:
            directory=tarfile.TarInfo(root+'/');directory.type=tarfile.DIRTYPE;directory.mode=0o755;tf.addfile(directory)
            for n,(data,mode) in sorted(files.items()):
                info=tarfile.TarInfo(root+'/'+n);info.size=len(data);info.mode=mode;tf.addfile(info,io.BytesIO(data))
    archive=buffer.getvalue()
    if not 0<len(archive)<=50*1024*1024:raise SystemExit('Archive size exceeds feed bound')
    manifest={'schema':1,'platform':'linux','arch':'x86_64','versionCode':CODE,'versionName':NAME,
              'sourceRevision':source,'size':len(archive),'sha256':sha(archive),
              'url':ORIGIN+PREFIX+str(CODE)+'.tar.gz','notes':a.notes}
    if a.previous_manifest:
        old=json.loads(a.previous_manifest.read_text())
        if old.get('schema')!=1 or old.get('platform')!='linux' or old.get('arch')!='x86_64' or type(old.get('versionCode')) is not int:
            raise SystemExit('Previous manifest is not a valid Linux release reference')
        if old['versionCode']>CODE or old['versionCode']==CODE and (old.get('sourceRevision'),old.get('sha256'),old.get('url'))!=(source,manifest['sha256'],manifest['url']):
            raise SystemExit('Refusing version downgrade or mutation of an immutable version')
    a.output_dir.mkdir(parents=True,exist_ok=True)
    archive_path=a.output_dir/(root+'.tar.gz')
    manifest_path=a.output_dir/'update.json'
    encoded=(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode()
    for target,data in [(archive_path,archive),(manifest_path,encoded)]:
        if target.exists() and target.read_bytes()!=data:raise SystemExit('Refusing overwrite of existing output '+str(target))
        if not target.exists():
            with target.open('xb') as fp:fp.write(data)
    print('LINUX_UPDATE_ARCHIVE',archive_path,manifest['size'],manifest['sha256'])
    print('LINUX_UPDATE_MANIFEST',json.dumps(manifest,ensure_ascii=False))
if __name__=='__main__':main()
