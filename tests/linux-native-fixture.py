import json, sys
from PIL import Image
from pathlib import Path
p=Path(sys.argv[1])
im=Image.open(p).convert("RGBA")
assert im.size==(420,300),im.size
pixels={(10,10):(35,57,91),(25,95):(11,132,109),(200,95):(188,75,81),(390,290):(20,33,61),(30,230):(242,193,78)}
for xy, rgb in pixels.items():
    actual=im.getpixel(xy)
    assert all(abs(actual[i]-rgb[i])<=1 for i in range(3)) and actual[3]==255,(xy,actual,rgb)
commands=json.loads(Path(str(p)+".json").read_text())
text=[c.get("text","") for c in commands if c.get("op")=="text"]
assert "Aurora" in " ".join(text) and "QuickJS" in " ".join(text),text
# Require actual antialiased light ink within the header, not just text commands.
assert sum(1 for y in range(20,65) for x in range(20,350) if min(im.getpixel((x,y))[:3])>170)>50
print("NATIVE_PIXELS_OK",len(pixels),"text commands",len(text),"commands",len(commands))
