package dev.aurora.browser;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.Proxy;
import java.net.CookieHandler;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Experimental fixed loopback-only HTTP GET/range transport. One bounded
 * connection, no global proxy/cookie handler, no cross-origin redirect,
 * only exact manifest/program paths. No guest access or arbitrary URLs. */
final class NativeMediaLabHttpTransport extends NativeMediaLabTransport {
    private static final int MAX_RESOURCE=1024*1024;
    static final String ROOT="http://127.0.0.1:4187/media/";
    private final boolean qualification,adaptive;
    private final ExecutorService executor=Executors.newSingleThreadExecutor(r->new Thread(r,"AuroraMediaLabHttpReader"));
    private final java.util.Map<String,Long> rangeTotals=new java.util.HashMap<>();
    private long generation=1;private boolean closed;private Ticket active;
    NativeMediaLabHttpTransport(boolean qualification){this(qualification,false);}
    NativeMediaLabHttpTransport(boolean qualification,boolean adaptive){this.qualification=qualification;this.adaptive=adaptive;}
    private URI admitted(String raw){
        URI uri=URI.create(raw);
        if(!"http".equals(uri.getScheme())||!"127.0.0.1".equals(uri.getHost())||uri.getPort()!=4187||uri.getUserInfo()!=null||uri.getRawQuery()!=null||uri.getRawFragment()!=null)throw new IllegalArgumentException("unadmitted fixed loopback origin");
        String path=uri.getRawPath();
        if(adaptive&&java.util.Arrays.asList("/media/adaptive-master.m3u8","/media/adaptive-low.m3u8","/media/adaptive-high.m3u8","/media/adaptive.mpd","/media/adaptive-low.mp4","/media/adaptive-high.mp4").contains(path))return uri;
        if(java.util.Arrays.asList("/media/master.m3u8","/media/master-alt.m3u8","/media/media.m3u8","/media/manifest.mpd","/media/manifest-alt.mpd","/media/program.mp4","/media/program-alt.mp4").contains(path))return uri;
        if(qualification&&java.util.Arrays.asList("/media/probe-404","/media/probe-truncated","/media/probe-foreign","/media/probe-loop","/media/probe-loop-alt","/media/probe-partial").contains(path))return uri;
        throw new IllegalArgumentException("unadmitted fixed loopback media path");
    }
    private static boolean redirectAllowed(String from,String to){
        return (from.equals("/media/master.m3u8")&&to.equals("/media/master-alt.m3u8"))
            ||(from.equals("/media/manifest.mpd")&&to.equals("/media/manifest-alt.mpd"))
            ||(from.equals("/media/program.mp4")&&to.equals("/media/program-alt.mp4"))
            ||(from.equals("/media/probe-loop")&&to.equals("/media/probe-loop-alt"))
            ||(from.equals("/media/probe-loop-alt")&&to.equals("/media/probe-loop"));
    }
    private synchronized void verify(Ticket t){if(closed||t.generation!=generation||Thread.currentThread().isInterrupted())throw new CancellationException("stale loopback media request");}
    @Override synchronized Ticket begin(String value,JSONObject range,int cap)throws Exception{
        if(closed||active!=null)throw new IllegalStateException("closed or pending loopback media request");
        URI uri=admitted(value);if(cap<=0||cap>MAX_RESOURCE)throw new IllegalArgumentException("resource cap");
        long start=range==null?-1:range.getLong("start"),end=range==null?-1:range.getLong("end");
        if(range!=null&&(start<0||end<start||end>=MAX_RESOURCE||end-start+1>cap))throw new IllegalArgumentException("range cap");
        boolean program=uri.getRawPath().endsWith(".mp4");if(program!=(range!=null))throw new IllegalArgumentException("fixed resource type");
        Ticket t=new Ticket(generation);active=t;t.future=executor.submit(()->transfer(t,uri,start,end,cap));return t;
    }
    private byte[] transfer(Ticket t,URI initial,long start,long end,int cap)throws Exception{
        URI uri=initial;long deadline=android.os.SystemClock.elapsedRealtime()+8000;
        for(int hop=0;hop<=1;hop++){
            HttpURLConnection c=null;
            try{
                verify(t);if(CookieHandler.getDefault()!=null)throw new IllegalStateException("ambient cookie handler refused");
                c=(HttpURLConnection)uri.toURL().openConnection(Proxy.NO_PROXY);
                synchronized(this){verify(t);t.connection=c;}
                c.setInstanceFollowRedirects(false);c.setUseCaches(false);c.setConnectTimeout(3000);c.setReadTimeout(4000);c.setRequestMethod("GET");
                c.setRequestProperty("Accept-Encoding","identity");c.setRequestProperty("Cache-Control","no-store");
                if(start>=0)c.setRequestProperty("Range","bytes="+start+"-"+end);
                int status=c.getResponseCode();verify(t);
                if(status==301||status==302||status==307||status==308){
                    if(hop!=0)throw new IllegalArgumentException("redirect budget");
                    String location=c.getHeaderField("Location");if(location==null)throw new IllegalArgumentException("missing redirect");
                    URI target=admitted(uri.resolve(location).toString());if(!redirectAllowed(uri.getRawPath(),target.getRawPath()))throw new IllegalArgumentException("unadmitted same-origin redirect");
                    uri=target;redirects++;continue;
                }
                if(status!=(start>=0?206:200))throw new IllegalArgumentException("unexpected HTTP status "+status);
                String encoding=c.getHeaderField("Content-Encoding");if(encoding!=null&&!encoding.equalsIgnoreCase("identity"))throw new IllegalArgumentException("encoded media response");
                long expected=start<0?-1:end-start+1;
                if(start>=0){
                    Matcher m=Pattern.compile("^bytes ([0-9]+)-([0-9]+)/([0-9]+)$").matcher(java.util.Objects.toString(c.getHeaderField("Content-Range"),""));
                    if(!m.matches()||Long.parseLong(m.group(1))!=start||Long.parseLong(m.group(2))!=end)throw new IllegalArgumentException("invalid Content-Range");
                    long total=Long.parseLong(m.group(3));if(total<=end||total>MAX_RESOURCE)throw new IllegalArgumentException("invalid resource total");
                    synchronized(this){verify(t);Long previous=rangeTotals.putIfAbsent(initial.getRawPath(),total);if(previous!=null&&previous!=total)throw new IllegalArgumentException("changed resource total");}
                }
                String length=c.getHeaderField("Content-Length");if(length==null||!length.matches("[0-9]+"))throw new IllegalArgumentException("required Content-Length");
                long n=Long.parseLong(length);if(n>cap||expected>=0&&n!=expected)throw new IllegalArgumentException("media length mismatch or cap");if(expected<0)expected=n;
                try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] buf=new byte[8192];for(int count;(count=in.read(buf))!=-1;){verify(t);if(android.os.SystemClock.elapsedRealtime()>deadline)throw new IllegalStateException("resource deadline");if(count>cap-out.size()||count>expected-out.size())throw new IllegalArgumentException("media resource cap/length");out.write(buf,0,count);t.firstByte.countDown();}
                    verify(t);if(expected!=out.size())throw new IllegalArgumentException("truncated media resource");return out.toByteArray();
                }
            }finally{if(c!=null)c.disconnect();t.connection=null;}
        }
        throw new IllegalArgumentException("redirect budget");
    }
    @Override boolean ready(Ticket t){return t.future.isDone();}
    @Override byte[] finish(Ticket t)throws Exception{
        try{verify(t);byte[] result=t.future.get(10,TimeUnit.SECONDS);synchronized(this){verify(t);completed++;}return result;}
        catch(ExecutionException e){Throwable cause=e.getCause();if(cause instanceof Exception)throw (Exception)cause;throw new IllegalStateException(cause);}
        finally{synchronized(this){if(active==t)active=null;}}
    }
    @Override void cancelGeneration(){Ticket old;synchronized(this){generation++;old=active;active=null;if(old!=null)canceled++;}if(old!=null){old.future.cancel(true);HttpURLConnection c=old.connection;if(c!=null)c.disconnect();}}
    @Override public void close(){synchronized(this){if(closed)return;closed=true;}cancelGeneration();executor.shutdownNow();}
    @Override boolean awaitTermination()throws InterruptedException{return executor.awaitTermination(2,TimeUnit.SECONDS);}
}
