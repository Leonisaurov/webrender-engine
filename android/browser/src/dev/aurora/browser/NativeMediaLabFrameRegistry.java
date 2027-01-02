package dev.aurora.browser;
import android.graphics.Bitmap;
import android.os.Looper;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;
/** Private bundled native media capability registry: exactly one surface owner,
 * active document and seek epoch, bounded immutable bitmaps. Reserved IDs are
 * never looked up in the ordinary image cache. */
public final class NativeMediaLabFrameRegistry implements AutoCloseable{
    private static final ThreadLocal<NativeMediaLabFrameRegistry> SCOPE=new ThreadLocal<>();
    private static final SecureRandom RANDOM=new SecureRandom();
    private final AuroraSurfaceView owner;
    private final LinkedHashMap<String,Bitmap> frames=new LinkedHashMap<>();
    private long document,seek;private boolean closed;private int peak,resolved,rejected;
    public NativeMediaLabFrameRegistry(AuroraSurfaceView owner){main();if(owner==null)throw new IllegalArgumentException("view");this.owner=owner;}
    private static void main(){if(Looper.myLooper()!=Looper.getMainLooper())throw new IllegalStateException("UI frame owner");}
    public static boolean reserved(String id){return id!=null&&id.startsWith("aurora-media-lab:");}
    public void epoch(long doc,long generation){main();if(closed||doc<document||doc==document&&generation<=seek||doc<1||generation<1)throw new IllegalArgumentException("stale frame epoch");clear();document=doc;seek=generation;}
    public String publish(Bitmap bitmap,long doc,long generation){
        main();if(closed||doc!=document||generation!=seek||bitmap==null||bitmap.isRecycled()||bitmap.getWidth()!=160||bitmap.getHeight()!=96)throw new IllegalArgumentException("unadmitted native media frame");
        Bitmap copy=bitmap.copy(Bitmap.Config.ARGB_8888,false);if(copy==null||copy.getByteCount()>160*96*4){if(copy!=null)copy.recycle();throw new IllegalArgumentException("media frame byte cap");}
        byte[] bytes=new byte[30];RANDOM.nextBytes(bytes);StringBuilder id=new StringBuilder("aurora-media-lab:");for(byte b:bytes)id.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        while(frames.size()>=3){Map.Entry<String,Bitmap> oldest=frames.entrySet().iterator().next();frames.remove(oldest.getKey());oldest.getValue().recycle();}
        frames.put(id.toString(),copy);peak=Math.max(peak,frames.size());return id.toString();
    }
    static void drawScope(AuroraSurfaceView view,NativeMediaLabFrameRegistry registry,Runnable draw){
        main();if(registry!=null&&registry.owner!=view)throw new IllegalArgumentException("foreign surface owner");
        if(SCOPE.get()!=null)throw new IllegalStateException("nested media scope");
        if(registry!=null)SCOPE.set(registry);try{draw.run();}finally{SCOPE.remove();}
    }
    static Bitmap lookup(DisplayList.Command command){
        NativeMediaLabFrameRegistry r=SCOPE.get();if(r==null)return null;return r.resolve(command);
    }
    private Bitmap resolve(DisplayList.Command c){
        main();Bitmap b=frames.get(c.imageId);
        if(closed||b==null||b.isRecycled()||c.canvasWidth!=b.getWidth()||c.canvasHeight!=b.getHeight()||!Float.isFinite(c.sourceX)||!Float.isFinite(c.sourceY)||!Float.isFinite(c.sourceWidth)||!Float.isFinite(c.sourceHeight)||c.sourceX<0||c.sourceY<0||c.sourceWidth<=0||c.sourceHeight<=0||c.sourceX+c.sourceWidth>b.getWidth()||c.sourceY+c.sourceHeight>b.getHeight()){rejected++;return null;}
        resolved++;return b;
    }
    public int resolved(){return resolved;}public int rejected(){return rejected;}public int peak(){return peak;}
    public int held(){main();return frames.size();}
    private void clear(){for(Bitmap b:frames.values())b.recycle();frames.clear();}
    @Override public void close(){main();if(!closed){closed=true;clear();}}
}
