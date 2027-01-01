from io import BytesIO
from base64 import b64encode
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
import json
def font(name,width):
 f=FontBuilder(1000,isTTF=True)
 f.setupGlyphOrder([".notdef","space","M"])
 f.setupCharacterMap({32:"space",77:"M"})
 glyphs={}
 for g in [".notdef","space","M"]:
  p=TTGlyphPen(None)
  if g=="M":
   # Original simple four-stem geometric M. Stroke widths scale with advance.
   w=width; x=40; t=max(35,int(w*.12))
   pts=[(x,0),(x,700),(x+t,700),(w//2,350),(w-x-t,700),(w-x,700),(w-x,0),(w-x-t,0),(w-x-t,500),(w//2,195),(x+t,500),(x+t,0)]
   p.moveTo(pts[0])
   for pt in pts[1:]: p.lineTo(pt)
   p.closePath()
  glyphs[g]=p.glyph()
 f.setupGlyf(glyphs)
 f.setupHorizontalMetrics({".notdef":(width,0),"space":(width//2,0),"M":(width,40)})
 f.setupHorizontalHeader(ascent=800,descent=-200)
 f.setupNameTable({"familyName":name,"styleName":"Regular","uniqueFontIdentifier":name+" 1.0","fullName":name,"psName":name,"version":"Version 1.0","copyright":"Original Aurora CSS laboratory fixture; CC0"})
 f.setupOS2(sTypoAscender=800,sTypoDescender=-200,usWinAscent=800,usWinDescent=200)
 f.setupPost()
 f.font["head"].created=f.font["head"].modified=2082844800
 f.font.recalcTimestamp=False
 b=BytesIO(); f.save(b); return b64encode(b.getvalue()).decode()
print(json.dumps({"narrow":font("AuroraProbeNarrow",400),"wide":font("AuroraProbeWide",800)}))
