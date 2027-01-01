package dev.aurora.browser;

import android.content.Context;
import android.content.res.AssetManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Fixed APK asset range reader. No URL, HTTP, URI resolver, filesystem path,
 * permission or guest entry; exactly two admitted package assets. */
final class NativeMediaLabAssetTransport implements AutoCloseable {
    private static final int MAX_RESOURCE=1024*1024;
    private final AssetManager assets;
    private final ExecutorService executor=Executors.newSingleThreadExecutor(r->new Thread(r,"AuroraMediaLabAssetReader"));
    private boolean closed;private long generation=1;private Ticket active;
    volatile int canceled,completed;
    static final class Ticket{
        final long generation;final CountDownLatch firstByte=new CountDownLatch(1);
        volatile Future<byte[]> future;volatile InputStream input;
        Ticket(long g){generation=g;}
    }
    NativeMediaLabAssetTransport(Context context){assets=context.getAssets();}
    private static String asset(String path){
        if("/media/index.json".equals(path))return "fixtures/media-lab/index.json";
        if("/media/program.mp4".equals(path)||"https://aurora.local/media-lab/program.mp4".equals(path))return "fixtures/media-lab/program.mp4";
        if("https://aurora.local/media-lab/master.m3u8".equals(path))return "fixtures/media-lab/master.m3u8";
        if("https://aurora.local/media-lab/media.m3u8".equals(path))return "fixtures/media-lab/media.m3u8";
        if("https://aurora.local/media-lab/manifest.mpd".equals(path))return "fixtures/media-lab/manifest.mpd";
        throw new IllegalArgumentException("unadmitted bundled media resource");
    }
    private synchronized void verify(Ticket t){if(closed||t.generation!=generation||Thread.currentThread().isInterrupted())throw new CancellationException("stale bundled media read");}
    synchronized Ticket begin(String path,JSONObject range,int cap)throws Exception{
        if(closed||active!=null)throw new IllegalStateException("closed or pending asset reader");
        String name=asset(path);if(cap<=0||cap>MAX_RESOURCE)throw new IllegalArgumentException("asset cap");
        long start=range==null?0:range.getLong("start"),end=range==null?-1:range.getLong("end");
        if(range!=null&&(start<0||end<start||end>=MAX_RESOURCE||end-start+1>cap))throw new IllegalArgumentException("asset range");
        if(path.endsWith(".mp4")&&range==null||!path.endsWith(".mp4")&&range!=null)throw new IllegalArgumentException("asset read type");
        Ticket t=new Ticket(generation);active=t;t.future=executor.submit(()->read(t,name,start,end,cap));return t;
    }
    private byte[] read(Ticket t,String name,long start,long end,int cap)throws Exception{
        verify(t);
        try(InputStream in=assets.open(name,AssetManager.ACCESS_STREAMING);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            synchronized(this){verify(t);t.input=in;}
            long skipped=0;while(skipped<start){verify(t);long n=in.skip(start-skipped);if(n==0){if(in.read()==-1)throw new IllegalArgumentException("truncated asset range");n=1;}skipped+=n;}
            byte[] buffer=new byte[8192];long remaining=end<0?-1:end-start+1;
            while(remaining!=0){verify(t);int wanted=remaining<0?buffer.length:(int)Math.min(buffer.length,remaining);int n=in.read(buffer,0,wanted);if(n<0){if(remaining>0)throw new IllegalArgumentException("truncated asset");break;}if(n==0)throw new IllegalStateException("zero asset progress");if(n>cap-out.size())throw new IllegalArgumentException("asset byte cap");out.write(buffer,0,n);if(remaining>=0)remaining-=n;t.firstByte.countDown();}
            verify(t);return out.toByteArray();
        }finally{t.input=null;}
    }
    boolean ready(Ticket t){return t.future.isDone();}
    byte[] finish(Ticket t)throws Exception{
        try{verify(t);byte[] result=t.future.get(5,TimeUnit.SECONDS);synchronized(this){verify(t);completed++;}return result;}
        catch(ExecutionException e){Throwable cause=e.getCause();if(cause instanceof Exception)throw (Exception)cause;throw new IllegalStateException(cause);}
        finally{synchronized(this){if(active==t)active=null;}}
    }
    byte[] get(String path,JSONObject range,int cap)throws Exception{return finish(begin(path,range,cap));}
    void cancelGeneration(){Ticket old;synchronized(this){generation++;old=active;active=null;if(old!=null)canceled++;}if(old!=null){old.future.cancel(true);InputStream in=old.input;if(in!=null)try{in.close();}catch(java.io.IOException ignored){}}}
    @Override public void close(){synchronized(this){if(closed)return;closed=true;}cancelGeneration();executor.shutdownNow();}
    boolean awaitTermination()throws InterruptedException{return executor.awaitTermination(2,TimeUnit.SECONDS);}
}
