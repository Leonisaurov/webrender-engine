package dev.aurora.browser;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.concurrent.*;
import org.json.JSONObject;

/** One bounded generation-owned read; no guest or arbitrary resource API. */
abstract class NativeMediaLabTransport implements AutoCloseable {
    static final class Ticket{
        final long generation;final CountDownLatch firstByte=new CountDownLatch(1);
        volatile Future<byte[]> future;volatile InputStream input;volatile HttpURLConnection connection;
        Ticket(long g){generation=g;}
    }
    volatile int canceled,completed,redirects;
    abstract Ticket begin(String uri,JSONObject range,int cap)throws Exception;
    abstract byte[] finish(Ticket ticket)throws Exception;
    abstract boolean ready(Ticket ticket);
    final byte[] get(String uri,JSONObject range,int cap)throws Exception{return finish(begin(uri,range,cap));}
    abstract void cancelGeneration();
    abstract boolean awaitTermination()throws InterruptedException;
    @Override public abstract void close();
}
