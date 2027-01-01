package com.aurora.runtime.smoketest;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Native controlled HTTP GET/range transport. Strict immutable origin,
 * one active bounded resource, generation-owned cancellation. No guest export,
 * no automatic redirect, cookies, credentials or general browsing privilege. */
final class NativeIndexedMediaHttp implements AutoCloseable {
    static final int MAX_RESOURCE=1024*1024;
    private final URI origin;
    private final ExecutorService executor=Executors.newSingleThreadExecutor(r->new Thread(r,"AuroraNativeTestHttpReader"));
    private long generation=1;private boolean closed;
    private Ticket active;
    int completed,canceled;
    static final class Ticket {
        final long generation;final CountDownLatch firstByte=new CountDownLatch(1);
        volatile HttpURLConnection connection;volatile Future<byte[]> future;
        Ticket(long generation){this.generation=generation;}
    }
    NativeIndexedMediaHttp(int port){if(port<1||port>65535)throw new IllegalArgumentException("port");origin=URI.create("http://127.0.0.1:"+port+"/");}
    private URI admitted(String value){
        if(value==null||!value.matches("/media/[A-Za-z0-9_.-]+")||value.contains(".."))throw new IllegalArgumentException("unadmitted media URI");
        URI uri=origin.resolve(value);
        if(!"http".equals(uri.getScheme())||!"127.0.0.1".equals(uri.getHost())||uri.getPort()!=origin.getPort()||uri.getUserInfo()!=null||uri.getFragment()!=null||uri.getQuery()!=null||uri.getRawPath()==null||!uri.getRawPath().matches("/media/[A-Za-z0-9_.-]+")||uri.getRawPath().contains(".."))throw new IllegalArgumentException("unadmitted media URI");
        return uri;
    }
    private synchronized void verify(Ticket t){if(closed||t.generation!=generation||Thread.currentThread().isInterrupted())throw new CancellationException("stale native media request");}
    synchronized Ticket begin(String value,JSONObject range,int cap)throws Exception{
        if(closed||active!=null)throw new IllegalStateException("closed or pending native media transport");
        URI uri=admitted(value);if(cap<=0||cap>MAX_RESOURCE)throw new IllegalArgumentException("resource cap");
        long start=range==null?-1:range.getLong("start"),end=range==null?-1:range.getLong("end");
        if(range!=null&&(start<0||end<start||end>9007199254740991L||end-start+1>cap))throw new IllegalArgumentException("invalid byte range");
        Ticket t=new Ticket(generation);active=t;
        t.future=executor.submit(()->transfer(t,uri,start,end,cap));return t;
    }
    private byte[] transfer(Ticket t,URI uri,long start,long end,int cap)throws Exception{
        HttpURLConnection c=null;long deadline=android.os.SystemClock.elapsedRealtime()+8000;
        try{
            verify(t);c=(HttpURLConnection)uri.toURL().openConnection();
            synchronized(this){verify(t);t.connection=c;}
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);c.setConnectTimeout(3000);c.setReadTimeout(4000);
            c.setRequestMethod("GET");c.setRequestProperty("Accept-Encoding","identity");c.setRequestProperty("Cache-Control","no-store");
            if(start>=0)c.setRequestProperty("Range","bytes="+start+"-"+end);
            int status=c.getResponseCode();verify(t);
            if(status!=(start>=0?206:200))throw new IllegalArgumentException("unexpected HTTP status "+status);
            String encoding=c.getHeaderField("Content-Encoding");if(encoding!=null&&!encoding.equalsIgnoreCase("identity"))throw new IllegalArgumentException("encoded media response");
            long expected=start<0?-1:end-start+1;
            if(start>=0){
                String value=c.getHeaderField("Content-Range");Matcher m=Pattern.compile("^bytes ([0-9]+)-([0-9]+)/([0-9]+)$").matcher(value==null?"":value);
                if(!m.matches()||Long.parseLong(m.group(1))!=start||Long.parseLong(m.group(2))!=end||Long.parseLong(m.group(3))<=end)throw new IllegalArgumentException("invalid Content-Range");
            }
            String length=c.getHeaderField("Content-Length");if(length!=null){if(!length.matches("[0-9]+"))throw new IllegalArgumentException("invalid Content-Length");long n=Long.parseLong(length);if(n>cap||expected>=0&&n!=expected)throw new IllegalArgumentException("media length mismatch or cap");if(expected<0)expected=n;}
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];
                for(int n;(n=in.read(buf))!=-1;){
                    verify(t);if(android.os.SystemClock.elapsedRealtime()>deadline)throw new IllegalStateException("resource deadline");
                    if(n>cap-out.size()||expected>=0&&n>expected-out.size())throw new IllegalArgumentException("media resource cap/length");
                    out.write(buf,0,n);t.firstByte.countDown();
                }
                verify(t);if(expected>=0&&out.size()!=expected)throw new IllegalArgumentException("truncated media resource");
                return out.toByteArray();
            }
        }finally{if(c!=null)c.disconnect();t.connection=null;}
    }
    boolean ready(Ticket t){return t.future.isDone();}
    byte[] finish(Ticket t)throws Exception{
        try{verify(t);byte[] b=t.future.get(10,TimeUnit.SECONDS);synchronized(this){verify(t);completed++;}return b;}
        catch(ExecutionException e){Throwable cause=e.getCause();if(cause instanceof Exception)throw (Exception)cause;throw new IllegalStateException(cause);}
        finally{synchronized(this){if(active==t)active=null;}}
    }
    byte[] get(String uri,JSONObject range,int cap)throws Exception{return finish(begin(uri,range,cap));}
    void cancelGeneration(){
        Ticket old;
        synchronized(this){generation++;old=active;active=null;if(old!=null)canceled++;}
        if(old!=null){old.future.cancel(true);HttpURLConnection c=old.connection;if(c!=null)c.disconnect();}
    }
    @Override public void close(){synchronized(this){if(closed)return;closed=true;}cancelGeneration();executor.shutdownNow();}
    boolean awaitTermination()throws InterruptedException{return executor.awaitTermination(2,TimeUnit.SECONDS);}
}
