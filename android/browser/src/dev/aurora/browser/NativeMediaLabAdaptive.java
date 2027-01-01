package dev.aurora.browser;
import static dev.aurora.browser.NativePortableMediaAdapter.*;
import com.aurora.runtime.NativeQuickJsRuntime;
import android.os.SystemClock;
import org.json.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Qualification-only, digest-bound original fixture. Never accepts arbitrary
 * media URLs or audio switches; same-size AVC-only rollover. */
final class NativeMediaLabAdaptive {
    private final NativeQuickJsRuntime rt; private final NativeMediaLabTransport transport;
    final JSONArray renditions, decisions=new JSONArray();
    final JSONObject low,high;final long durationUs;final int manifestReads;
    private final byte[][] init=new byte[2][];
    private long started;private int chosen,pendingIndex=-1;private double throughput;
    private final double threshold;
    private static final String ROOT=NativeMediaLabHttpTransport.ROOT;
    NativeMediaLabAdaptive(NativeQuickJsRuntime rt,NativeMediaLabTransport transport,String format,String identity)throws Exception{
        this.rt=rt;this.transport=transport;JSONObject ledger=new JSONObject(identity),reps=ledger.getJSONObject("reps");
        low=reps.getJSONObject("low");high=reps.getJSONObject("high");durationUs=ledger.getLong("commonEndUs");
        require(durationUs>0&&durationUs<=12_000_000,"adaptive finite fixture duration");
        String kind=format.substring("http-adaptive-".length());
        String root=text(ROOT+(kind.equals("hls")?"adaptive-master.m3u8":"adaptive.mpd"));
        JSONArray r=new JSONArray(eval("nativeAdaptiveRoot("+JSONObject.quote(kind)+","+JSONObject.quote(root)+")"));
        if(kind.equals("hls")){require(r.length()==2,"adaptive two playlists");JSONArray list=new JSONArray();for(int i=0;i<r.length();i++){JSONObject m=r.getJSONObject(i);list.put(new JSONObject(eval("nativeAdaptiveMedia("+JSONObject.quote(text(m.getString("playlist")))+","+JSONObject.quote(m.toString())+")")));}r=new JSONArray(eval("nativeAdaptiveAlign("+JSONObject.quote(list.toString())+")"));}
        renditions=r;manifestReads=kind.equals("hls")?3:1;
        for(int k=0;k<2;k++){JSONObject m=r.getJSONObject(k),expected=k==0?low:high;
            require(m.getString("codec").equals(expected.getString("codec"))&&m.getLong("bandwidth")==expected.getLong("bandwidth"),"trusted manifest codec/bandwidth");
            JSONObject ri=m.getJSONObject("initRange"),ei=expected.getJSONObject("initRange");require(ri.getLong("start")==ei.getLong("start")&&ri.getLong("end")==ei.getLong("end"),"trusted init range");
            init[k]=transport.get(m.getString("init"),ri,MAX_BYTES/2);require(hash(init[k]).equals(expected.getString("initHash")),"trusted initialization bytes");
            for(int i=0;i<6;i++){JSONObject range=m.getJSONArray("segments").getJSONObject(i).getJSONObject("range"),f=expected.getJSONArray("fragments").getJSONObject(i);require(range.getLong("start")==f.getLong("start")&&range.getLong("end")==f.getLong("end"),"trusted fragment range");}
        }
        require(low.getString("audioConfig").equals(high.getString("audioConfig"))&&low.getString("codec").equals(high.getString("codec"))&&low.getLong("bandwidth")<high.getLong("bandwidth"),"trusted aligned fixture");
        threshold=r.getJSONObject(1).getLong("bandwidth")*1.25;
    }
    private static String hash(byte[] bytes)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(bytes));}
    private String eval(String expression)throws Exception{return rt.evaluate(expression,"adaptive-native-lab.js",3000);}
    private String text(String uri)throws Exception{return new String(transport.get(uri,null,256*1024),StandardCharsets.UTF_8);}
    NativeMediaLabTransport.Ticket start(int i)throws Exception{
        // A cancelled seek can replace the retained ticket; start from low at
        // the first segment, otherwise use the last completed measured range.
        chosen=i==0?0:throughput>=threshold?1:0;pendingIndex=i;
        JSONObject seg=renditions.getJSONObject(chosen).getJSONArray("segments").getJSONObject(i);
        started=SystemClock.elapsedRealtimeNanos();return transport.begin(seg.getString("uri"),seg.getJSONObject("range"),MAX_BYTES/2);
    }
    JSONObject plan(int i,NativeMediaLabTransport.Ticket t)throws Exception{
        require(i==pendingIndex,"adaptive ticket index");byte[] bytes=transport.finish(t);
        double prior=throughput;throughput=bytes.length*8/Math.max(.001,(SystemClock.elapsedRealtimeNanos()-started)/1e9);
        JSONObject r=renditions.getJSONObject(chosen),expected=low.getJSONArray("fragments").getJSONObject(i);
        require(hash(bytes).equals((chosen==0?low:high).getJSONArray("fragments").getJSONObject(i).getString("encodedHash")),"trusted adaptive fragment bytes");
        JSONObject actual=new JSONObject(eval("nativeAdaptiveObserve("+JSONObject.quote(r.toString())+","+i+","+JSONObject.quote(hex(init[chosen]))+","+JSONObject.quote(hex(bytes))+")"));
        for(String k:new String[]{"videoStartUs","videoEndUs","audioStartTick","audioEndTick"})require(actual.getLong(k)==expected.getLong(k),"trusted adaptive clock "+k);
        eval("nativeMediaInit("+JSONObject.quote(hex(init[chosen]))+")");JSONObject added=new JSONObject(eval("nativeMediaAppend("+JSONObject.quote(hex(bytes))+")"));require(added.getInt("added")>0&&added.getInt("discarded")==0,"actual adaptive fragment");
        JSONObject p=new JSONObject(eval("nativeMediaPlan()")),a=p.getJSONObject("audio"),v=p.getJSONObject("video");
        require(v.getString("description").equals((chosen==0?low:high).getString("videoConfig"))&&a.getString("description").equals(low.getString("audioConfig")),"trusted decoder configuration");
        JSONArray packets=a.getJSONArray("packets");MessageDigest digest=MessageDigest.getInstance("SHA-256");
        for(int n=0;n<packets.length();n++){byte[] data=unhex(packets.getJSONObject(n).getString("data"));digest.update(ByteBuffer.allocate(4).putInt(data.length).array());digest.update(data);}
        require(packets.length()==expected.getInt("audioPackets")&&hex(digest.digest()).equals(expected.getString("audioHash")),"same audio packet identity");
        require(decisions.length()<128,"adaptive decision budget");
        decisions.put(new JSONObject().put("segment",i).put("rendition",chosen==0?"low":"high").put("previousMeasuredBps",prior).put("measuredBps",throughput).put("thresholdBps",threshold));
        pendingIndex=-1;return p;
    }
}
