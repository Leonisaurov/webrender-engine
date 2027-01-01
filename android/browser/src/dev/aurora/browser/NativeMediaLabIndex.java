package dev.aurora.browser;
import static dev.aurora.browser.NativePortableMediaAdapter.*;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
final class NativeMediaLabIndex {
        private static JSONObject eval(NativeQuickJsRuntime rt,String s)throws Exception{return new JSONObject(rt.evaluate(s,"native-media-lab-index.js",3000));}
    final NativeQuickJsRuntime rt;final NativeMediaLabAssetTransport transport;final JSONObject index;final JSONArray segments;final String raw;
        final long endTick,durationUs;final byte[] init;
        final String format;int manifestReads,preflightFragments,preflightBytes;
        final Map<Integer,String> verifiedHashes=new HashMap<>();
        NativeMediaLabIndex(NativeQuickJsRuntime rt,NativeMediaLabAssetTransport transport,String format)throws Exception{
            this.rt=rt;this.transport=transport;this.format=format;
            byte[] firstInit=null;String actualRaw;
            if("indexed".equals(format)){actualRaw=new String(transport.get("/media/index.json",null,256*1024),StandardCharsets.UTF_8);}
            else{
                String rootUri="https://aurora.local/media-lab/"+("hls".equals(format)?"master.m3u8":"manifest.mpd");
                String root=new String(transport.get(rootUri,null,256*1024),StandardCharsets.UTF_8);manifestReads++;
                JSONObject rendition=eval(rt,"nativeManifestRoot("+JSONObject.quote(format)+","+JSONObject.quote(root)+")");
                if("hls".equals(format)){String playlist=new String(transport.get(rendition.getString("playlist"),null,256*1024),StandardCharsets.UTF_8);manifestReads++;rendition=eval(rt,"nativeManifestMedia("+JSONObject.quote(playlist)+","+JSONObject.quote(rendition.toString())+")");}
                firstInit=transport.get(rendition.getString("init"),rendition.getJSONObject("initRange"),MAX_BYTES/2);preflightBytes=firstInit.length;
                JSONArray declared=rendition.getJSONArray("segments"),observed=new JSONArray();require(declared.length()==6,"bounded manifest segment count");
                for(int i=0;i<declared.length();i++){
                    JSONObject s=declared.getJSONObject(i);byte[] b=transport.get(s.getString("uri"),s.getJSONObject("range"),MAX_BYTES/2);preflightBytes+=b.length;require(preflightBytes<=1024*1024,"bounded encoded manifest preflight");
                    JSONObject info=eval(rt,"nativeManifestObserve("+JSONObject.quote(rendition.toString())+","+i+","+JSONObject.quote(hex(firstInit))+","+JSONObject.quote(hex(b))+")");observed.put(info);verifiedHashes.put(i,hex(MessageDigest.getInstance("SHA-256").digest(b)));preflightFragments++;
                }
                actualRaw=new JSONObject().put("sampleRate",RATE).put("segments",observed).toString();
            }
            raw=actualRaw;
            JSONObject parsed=eval(rt,"nativeIndexValidate("+JSONObject.quote(raw)+")");index=parsed.getJSONObject("index");segments=index.getJSONArray("segments");endTick=parsed.getLong("endTick");JSONObject last=segments.getJSONObject(segments.length()-1);durationUs=Math.min(last.getLong("videoEndUs"),NativePortableMediaSession.us(last.getLong("audioEndTick")));
            require(index.getInt("sampleRate")==RATE&&segments.length()==6,"exact native index shape");
            JSONObject s=segments.getJSONObject(0);init=firstInit!=null?firstInit:transport.get(s.getString("init"),s.getJSONObject("initRange"),MAX_BYTES/2);
        }
        NativeMediaLabAssetTransport.Ticket start(int i)throws Exception{
            JSONObject s=segments.getJSONObject(i);return transport.begin(s.getString("uri"),s.getJSONObject("range"),MAX_BYTES/2);
        }
        JSONObject plan(int i,NativeMediaLabAssetTransport.Ticket ticket)throws Exception{
            byte[] b=transport.finish(ticket);String sha=hex(MessageDigest.getInstance("SHA-256").digest(b));
            String prev=verifiedHashes.get(i);require(prev==null||prev.equals(sha),"changed immutable segment bytes");
            rt.evaluate("nativeMediaInit("+JSONObject.quote(hex(init))+")","asset-init.js",3000);
            JSONObject admission=eval(rt,"nativeMediaAppend("+JSONObject.quote(hex(b))+")");require(admission.getInt("added")>0&&admission.getInt("discarded")==0,"actual asset fragment demux");
            JSONObject p=eval(rt,"nativeMediaPlan()"),s=segments.getJSONObject(i);
            JSONArray v=p.getJSONObject("video").getJSONArray("packets"),a=p.getJSONObject("audio").getJSONArray("packets");
            JSONObject firstV=v.getJSONObject(0),lastV=v.getJSONObject(v.length()-1),firstA=a.getJSONObject(0),lastA=a.getJSONObject(a.length()-1);
            require(firstV.getBoolean("key")&&firstV.getLong("timestamp")==s.getLong("videoStartUs")&&lastV.getLong("timestamp")+lastV.getLong("duration")==s.getLong("videoEndUs"),"asset actual video/index mismatch");
            require(Math.round(firstA.getLong("timestamp")*RATE/1e6)==s.getLong("audioStartTick")&&Math.round((lastA.getLong("timestamp")+lastA.getLong("duration"))*RATE/1e6)==s.getLong("audioEndTick"),"asset actual audio/index mismatch");
            verifiedHashes.put(i,sha);return p;
        }
        JSONObject get(int i)throws Exception{return plan(i,start(i));}
        JSONObject locate(long us)throws Exception{return eval(rt,"nativeIndexSeek("+JSONObject.quote(raw)+","+us+")");}
    }
