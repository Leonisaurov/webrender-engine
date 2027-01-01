package dev.aurora.browser;
import static dev.aurora.browser.NativePortableMediaAdapter.*;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Indexed/bundled paths retain strict exact index. HTTP manifests lazily
 * verify actual clocks and ranges; declared duration is provisional until EOS. */
final class NativeMediaLabIndex {
    private static JSONObject eval(NativeQuickJsRuntime rt,String s)throws Exception{return new JSONObject(rt.evaluate(s,"native-media-lab-index.js",3000));}
    final NativeQuickJsRuntime rt;final NativeMediaLabTransport transport;final JSONObject index;final JSONArray segments;final String raw;
    final long endTick,durationUs;final byte[] init;final boolean remote;
    final String format,manifestRaw;int manifestReads,preflightFragments,preflightBytes;
    final Map<Integer,String> verifiedHashes=new HashMap<>();
    final Map<Integer,JSONObject> known=new HashMap<>();
    final long[] declaredEnds;
    boolean exactEnd;
    private final NativeMediaLabAdaptive adaptive;
    boolean adaptive(){return adaptive!=null;}
    JSONArray adaptiveDecisions(){return adaptive==null?new JSONArray():adaptive.decisions;}
    NativeMediaLabIndex(NativeQuickJsRuntime rt,NativeMediaLabTransport transport,String format)throws Exception{
        this(rt,transport,format,null);
    }
    NativeMediaLabIndex(NativeQuickJsRuntime rt,NativeMediaLabTransport transport,String format,String identity)throws Exception{
        this.rt=rt;this.transport=transport;this.format=format;remote=format.startsWith("http-");
        if(format.startsWith("http-adaptive-")){
            adaptive=new NativeMediaLabAdaptive(rt,transport,format,identity);
            manifestReads=adaptive.manifestReads;raw=null;index=null;manifestRaw=null;init=null;
            segments=adaptive.renditions.getJSONObject(0).getJSONArray("segments");durationUs=adaptive.durationUs;
            endTick=(long)Math.floor(durationUs*RATE/1e6);declaredEnds=new long[segments.length()];
            long sum=0;for(int i=0;i<declaredEnds.length;i++){sum+=segments.getJSONObject(i).getLong("durationUs");declaredEnds[i]=sum;}
            require(sum==durationUs,"adaptive manifest duration");return;
        }
        adaptive=null;
        byte[] firstInit=null;String actualRaw=null,parsedManifest=null;JSONArray declared=null;
        if("indexed".equals(format))actualRaw=new String(transport.get("/media/index.json",null,256*1024),StandardCharsets.UTF_8);
        else{
            String dir=remote?NativeMediaLabHttpTransport.ROOT:"https://aurora.local/media-lab/";
            String rootUri=dir+(format.endsWith("hls")?"master.m3u8":"manifest.mpd");
            String root=new String(transport.get(rootUri,null,256*1024),StandardCharsets.UTF_8);manifestReads++;
            JSONObject rendition=eval(rt,"nativeManifestRoot("+JSONObject.quote(format)+","+JSONObject.quote(root)+")");
            if(format.endsWith("hls")){String playlist=new String(transport.get(rendition.getString("playlist"),null,256*1024),StandardCharsets.UTF_8);manifestReads++;rendition=eval(rt,"nativeManifestMedia("+JSONObject.quote(playlist)+","+JSONObject.quote(rendition.toString())+")");}
            parsedManifest=rendition.toString();firstInit=transport.get(rendition.getString("init"),rendition.getJSONObject("initRange"),MAX_BYTES/2);
            declared=rendition.getJSONArray("segments");require(declared.length()==6,"bounded manifest segment count");
            if(!remote){
                preflightBytes=firstInit.length;JSONArray observed=new JSONArray();
                for(int i=0;i<declared.length();i++){JSONObject s=declared.getJSONObject(i);byte[] b=transport.get(s.getString("uri"),s.getJSONObject("range"),MAX_BYTES/2);preflightBytes+=b.length;require(preflightBytes<=1024*1024,"bounded encoded manifest preflight");
                    JSONObject info=observe(parsedManifest,i,firstInit,b);observed.put(info);verifiedHashes.put(i,sha(b));preflightFragments++;}
                actualRaw=new JSONObject().put("sampleRate",RATE).put("segments",observed).toString();
            }
        }
        manifestRaw=parsedManifest;
        if(remote){
            raw=null;index=null;segments=declared;declaredEnds=new long[segments.length()];long sum=0;
            for(int i=0;i<declaredEnds.length;i++){sum+=segments.getJSONObject(i).getLong("durationUs");declaredEnds[i]=sum;}
            require(sum>0&&sum<=12_000_000,"finite provisional lab duration cap");
            durationUs=sum;endTick=(long)Math.floor(durationUs*RATE/1e6);init=firstInit;exactEnd=false;
        }else{
            raw=actualRaw;JSONObject parsed=eval(rt,"nativeIndexValidate("+JSONObject.quote(raw)+")");index=parsed.getJSONObject("index");segments=index.getJSONArray("segments");endTick=parsed.getLong("endTick");JSONObject last=segments.getJSONObject(segments.length()-1);durationUs=Math.min(last.getLong("videoEndUs"),NativePortableMediaSession.us(last.getLong("audioEndTick")));
            require(index.getInt("sampleRate")==RATE&&segments.length()==6,"exact native index shape");
            JSONObject s=segments.getJSONObject(0);init=firstInit!=null?firstInit:transport.get(s.getString("init"),s.getJSONObject("initRange"),MAX_BYTES/2);
            declaredEnds=null;exactEnd=true;
        }
    }
    private static String sha(byte[] b)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(b));}
    private JSONObject observe(String manifest,int i,byte[] initialization,byte[] b)throws Exception{return eval(rt,"nativeManifestObserve("+JSONObject.quote(manifest)+","+i+","+JSONObject.quote(hex(initialization))+","+JSONObject.quote(hex(b))+")");}
    NativeMediaLabTransport.Ticket start(int i)throws Exception{if(adaptive!=null)return adaptive.start(i);JSONObject s=segments.getJSONObject(i);return transport.begin(s.getString("uri"),s.getJSONObject("range"),MAX_BYTES/2);}
    private JSONObject verifyRemote(int i,byte[] b)throws Exception{
        JSONObject s=observe(manifestRaw,i,init,b),old=known.get(i),prev=known.get(i-1),next=known.get(i+1);
        if(i==0)require(s.getLong("videoStartUs")==0&&s.getLong("audioStartTick")==0,"nonzero remote origin");
        if(old!=null)for(String k:new String[]{"videoStartUs","videoEndUs","audioStartTick","audioEndTick"})require(old.getLong(k)==s.getLong(k),"changed observed remote timestamp");
        if(prev!=null)require(prev.getLong("videoEndUs")==s.getLong("videoStartUs")&&prev.getLong("audioEndTick")==s.getLong("audioStartTick"),"remote previous continuity");
        if(next!=null)require(next.getLong("videoStartUs")==s.getLong("videoEndUs")&&next.getLong("audioStartTick")==s.getLong("audioEndTick"),"remote following continuity");
        if(i==segments.length()-1){long actual=Math.min(s.getLong("videoEndUs"),NativePortableMediaSession.us(s.getLong("audioEndTick")));require(actual==durationUs,"provisional duration "+durationUs+" disagrees with actual final sample clock "+actual);exactEnd=true;}
        known.put(i,s);
        if(known.size()==segments.length()){JSONArray all=new JSONArray();for(int n=0;n<segments.length();n++)all.put(known.get(n));eval(rt,"nativeIndexValidate("+JSONObject.quote(new JSONObject().put("sampleRate",RATE).put("segments",all).toString())+")");}
        return s;
    }
    JSONObject plan(int i,NativeMediaLabTransport.Ticket ticket)throws Exception{
        if(adaptive!=null){JSONObject p=adaptive.plan(i,ticket);JSONObject observed=adaptive.low.getJSONArray("fragments").getJSONObject(i);known.put(i,observed);if(i==segments.length()-1)exactEnd=true;return p;}
        byte[] b=transport.finish(ticket);String hash=sha(b);String prev=verifiedHashes.get(i);require(prev==null||prev.equals(hash),"changed immutable segment bytes");
        JSONObject s=remote?verifyRemote(i,b):segments.getJSONObject(i);
        rt.evaluate("nativeMediaInit("+JSONObject.quote(hex(init))+")","media-init.js",3000);
        JSONObject admission=eval(rt,"nativeMediaAppend("+JSONObject.quote(hex(b))+")");require(admission.getInt("added")>0&&admission.getInt("discarded")==0,"actual fragment demux");
        JSONObject p=eval(rt,"nativeMediaPlan()");JSONArray v=p.getJSONObject("video").getJSONArray("packets"),a=p.getJSONObject("audio").getJSONArray("packets");
        JSONObject firstV=v.getJSONObject(0),lastV=v.getJSONObject(v.length()-1),firstA=a.getJSONObject(0),lastA=a.getJSONObject(a.length()-1);
        require(firstV.getBoolean("key")&&firstV.getLong("timestamp")==s.getLong("videoStartUs")&&lastV.getLong("timestamp")+lastV.getLong("duration")==s.getLong("videoEndUs"),"actual video/index mismatch");
        require(Math.round(firstA.getLong("timestamp")*RATE/1e6)==s.getLong("audioStartTick")&&Math.round((lastA.getLong("timestamp")+lastA.getLong("duration"))*RATE/1e6)==s.getLong("audioEndTick"),"actual audio/index mismatch");
        verifiedHashes.put(i,hash);return p;
    }
    JSONObject get(int i)throws Exception{return plan(i,start(i));}
    JSONObject locate(long us)throws Exception{
        if(!remote)return eval(rt,"nativeIndexSeek("+JSONObject.quote(raw)+","+us+")");
        require(us>=0&&us<durationUs,"remote seek range");long tick=(long)Math.floor(us*RATE/1e6);require(tick<endTick,"remote target clock");
        int i=0;while(i<declaredEnds.length&&declaredEnds[i]<=us)i++;require(i<declaredEnds.length,"remote target outside manifest");
        long begin=i==0?0:declaredEnds[i-1];require((i==0||us-begin>100000)&&declaredEnds[i]-us>100000,"ambiguous declared boundary requires actual index");
        return new JSONObject().put("first",Math.max(0,i-1)).put("last",i).put("targetTick",tick);
    }
    void verifySeek(int first,int last,long tick)throws Exception{
        if(!remote)return;JSONObject a=known.get(first),b=known.get(last);require(a!=null&&b!=null,"actual seek fragments not observed");
        long us=NativePortableMediaSession.us(tick);require(a.getLong("videoStartUs")<=us&&a.getLong("audioStartTick")<=tick&&b.getLong("videoEndUs")>us&&b.getLong("audioEndTick")>tick&&(first==0||tick-a.getLong("audioStartTick")>=2048),"actual remote target/preroll coverage");
    }
}
