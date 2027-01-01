package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/** Actual MainActivity/BrowserTab/PageLoader path in CI-only overlay. The
 * normal BrowserTab's own surface paints actual HTML video media frame. */
public final class BundledMediaLabInstrumentation extends Instrumentation {
    private static final String TAG="AuroraBundledMediaLab",PAGE="https://aurora.local/media-lab.html",AWAY="http://127.0.0.1:4187/media/navigation.html";
    private Activity activity;private boolean disabled;private String format="indexed";
    private final java.util.List<PortableRollingMediaInstrumentation.Oracle> oracles=java.util.Collections.synchronizedList(new java.util.ArrayList<>());
    private interface UiCall{Object run()throws Exception;}
    private Object ui(UiCall c)throws Exception{AtomicReference<Object> value=new AtomicReference<>();AtomicReference<Throwable> failure=new AtomicReference<>();runOnMainSync(()->{try{value.set(c.run());}catch(Throwable e){failure.set(e);}});if(failure.get() instanceof Error)throw (Error)failure.get();if(failure.get()!=null)throw new Exception(failure.get());return value.get();}
    private static Object field(Object o,String n)throws Exception{return NativeBrowserMediaHost.field(o,n);}
    private static View find(View v,String d){if(d.contentEquals(v.getContentDescription()==null?"":v.getContentDescription())&&v.isShown())return v;if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){View s=find(g.getChildAt(i),d);if(s!=null)return s;}}return null;}
    private View lookup(String d)throws Exception{return (View)ui(()->find(activity.getWindow().getDecorView(),d));}
    private void pointer(View v,float x,float y)throws Exception{require(v!=null,"actual native control");int[] at=(int[])ui(()->{int[] p=new int[2];v.getLocationOnScreen(p);return p;});long t=SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(t,t,MotionEvent.ACTION_DOWN,at[0]+x,at[1]+y,0),up=MotionEvent.obtain(t,t+50,MotionEvent.ACTION_UP,at[0]+x,at[1]+y,0);try{sendPointerSync(down);sendPointerSync(up);}finally{down.recycle();up.recycle();}waitForIdleSync();}
    private void touch(String d)throws Exception{View v=lookup(d);require(v!=null,"missing physical control "+d);pointer(v,v.getWidth()/2f,v.getHeight()/2f);}
    private void controls()throws Exception{if(lookup("Browser tabs panel")!=null)touch("Close browser tabs");if(lookup("Web address")==null)touch("Open browser controls");await(()->lookup("Web address")!=null,"actual browser address control visible",3000);}
    private interface Check{boolean ok()throws Exception;}
    private void await(Check c,String reason,long ms)throws Exception{long until=SystemClock.elapsedRealtime()+ms;while(SystemClock.elapsedRealtime()<until){if(c.ok())return;SystemClock.sleep(25);}throw new AssertionError("timeout "+reason);}
    private Object tab()throws Exception{return ui(()->field(activity,"activeTab"));}
    private Object owner(Object tab)throws Exception{return ui(()->field(field(tab,"pageLoader"),"nativeMediaLab"));}
    private View surface(Object tab)throws Exception{return (View)ui(()->field(tab,"surfaceView"));}
    private JSONObject status(Object owner)throws Exception{JSONObject value=(JSONObject)ui(()->owner.getClass().getMethod("diagnostics").invoke(owner));require(value.getString("error").isEmpty(),"PageLoader media failure "+value);return value;}
    private void navigate(String url)throws Exception{controls();EditText e=(EditText)lookup("Web address");require(e!=null,"actual address control");runOnMainSync(()->e.setText(url));touch("Load the HTTP or HTTPS address with Aurora");await(()->("Aurora rendered "+url).equals(ui(()->field(field(activity,"activeTab"),"status"))),"actual PageLoader rendered "+url,15000);}
    private boolean adaptive(){return format.startsWith("http-adaptive-");}
    private boolean remote(){return format.startsWith("http-");}
    private void openLab()throws Exception{
        controls();touch("Aurora screens");
        android.widget.ListView list=(android.widget.ListView)ui(()->((android.widget.ListPopupWindow)field(activity,"screenMenu")).getListView());
        require(list!=null&&(list.getAdapter().getCount()==8||list.getAdapter().getCount()==10||list.getAdapter().getCount()==12),"actual native screens popup");
        int target="http-adaptive-hls".equals(format)?10:"http-adaptive-dash".equals(format)?11:"http-hls".equals(format)?8:"http-dash".equals(format)?9:"hls".equals(format)?6:"dash".equals(format)?7:5;require(target<list.getAdapter().getCount(),"selected native loopback format present");
        // Scroll the real popup if its last entry is clipped; only a physical
        // pointer on the actual menu row executes the native selection.
        ui(()->{list.setSelectionFromTop(target,0);return null;});waitForIdleSync();
        await(()->target>=list.getFirstVisiblePosition()&&target<=list.getLastVisiblePosition(),"actual media menu row visible",3000);
        View row=(View)ui(()->list.getChildAt(target-list.getFirstVisiblePosition()));String label=adaptive()?"Media Lab adaptive "+(format.endsWith("hls")?"HLS":"DASH")+" (CI experiment)":remote()?"Media Lab "+format.substring(5).toUpperCase(java.util.Locale.ROOT)+" (loopback experiment)":"indexed".equals(format)?"Media Lab (experimental)":"Media Lab "+format.toUpperCase(java.util.Locale.ROOT)+" (experimental)";
        require(row instanceof android.widget.TextView&&((android.widget.TextView)row).getText().toString().equals(label),"explicit native experimental format menu");
        android.graphics.Rect clipped=(android.graphics.Rect)ui(()->{android.graphics.Rect r=new android.graphics.Rect();require(row.getLocalVisibleRect(r)&&r.width()>0&&r.height()>0,"actual menu row visible bounds");return r;});
        Log.i(TAG,"PHYSICAL_MEDIA_MENU format="+format+" target="+target+" local="+clipped+" first="+list.getFirstVisiblePosition()+" last="+list.getLastVisiblePosition());
        pointer(row,clipped.exactCenterX(),clipped.exactCenterY());
        try{await(()->"Aurora experimental Media Lab".equals(ui(()->field(field(activity,"activeTab"),"status"))),"actual bundled lab rendered",12000);}
        catch(AssertionError timeout){Object t=tab(),own=owner(t);Object raw=own==null?"null":ui(()->own.getClass().getMethod("diagnostics").invoke(own));throw new AssertionError("native media menu result format="+format+" status="+ui(()->field(t,"status"))+" popup="+ui(()->field(activity,"screenMenu"))+" owner="+raw,timeout);}
    }
    private byte[] readAsset(boolean target,String name)throws Exception{
        try(java.io.InputStream in=(target?getTargetContext():getContext()).getAssets().open(name);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"bounded independent oracle asset");}return out.toByteArray();
        }
    }
    private void attachOracle(Object owner)throws Exception{
        if("indexed".equals(format))return;
        ClassLoader loader=getTargetContext().getClassLoader();
        Class<?> factory=loader.loadClass("dev.aurora.browser.NativeMediaLabOwner$QualificationObserver"),observer=loader.loadClass("dev.aurora.browser.NativePortableMediaSession$Observer");
        byte[] yuv=readAsset(false,"native-media/rolling-reference.yuv"),pcm=readAsset(false,"native-media/rolling-reference.pcm");
        JSONArray times=new JSONObject(new String(readAsset(false,"native-media/rolling-reference.json"),java.nio.charset.StandardCharsets.UTF_8)).getJSONArray("frames");
        Object f=java.lang.reflect.Proxy.newProxyInstance(loader,new Class<?>[]{factory},(proxy,method,args)->{
            require("session".equals(method.getName()),"qualification factory method");long tick=((Number)args[0]).longValue();
            PortableRollingMediaInstrumentation.Oracle oracle=new PortableRollingMediaInstrumentation.Oracle(yuv,pcm,times,tick);oracles.add(oracle);
            return java.lang.reflect.Proxy.newProxyInstance(loader,new Class<?>[]{observer},(p,m,a)->{
                if("video".equals(m.getName()))oracle.video(((Number)a[0]).longValue(),(byte[])a[1]);else if("audio".equals(m.getName()))oracle.audio(((Number)a[0]).longValue(),(byte[])a[1]);else throw new AssertionError("unexpected qualification observer");return null;
            });
        });
        java.lang.reflect.Method setter=owner.getClass().getDeclaredMethod("setQualificationObserver",factory);setter.setAccessible(true);setter.invoke(owner,f);
    }
    private static void rejectNative(com.aurora.runtime.NativeQuickJsRuntime rt,String expression)throws Exception{
        boolean rejected=false;try{rt.evaluate(expression,"manifest-negative.js",3000);}catch(Exception e){rejected=true;}require(rejected,"malformed/foreign manifest must be refused");
    }
    private int manifestRefusals()throws Exception{
        if("indexed".equals(format))return 0;
        String root="fixtures/media-lab/";int refused=0;
        try(com.aurora.runtime.NativeQuickJsRuntime rt=new com.aurora.runtime.NativeQuickJsRuntime()){
            rt.evaluate(new String(readAsset(true,root+"demux.js"),java.nio.charset.StandardCharsets.UTF_8),"manifest-negative-init.js",3000);
            String master=new String(readAsset(true,root+"master.m3u8"),java.nio.charset.StandardCharsets.UTF_8),media=new String(readAsset(true,root+"media.m3u8"),java.nio.charset.StandardCharsets.UTF_8),dash=new String(readAsset(true,root+"manifest.mpd"),java.nio.charset.StandardCharsets.UTF_8);
            String m=rt.evaluate("nativeManifestRoot(\"hls\","+JSONObject.quote(master)+")","manifest-good.js",3000);
            String good=rt.evaluate("nativeManifestMedia("+JSONObject.quote(media)+","+JSONObject.quote(m)+")","manifest-good.js",3000);
            require(new JSONObject(good).getJSONArray("segments").length()==6&&new JSONObject(rt.evaluate("nativeManifestRoot(\"dash\","+JSONObject.quote(dash)+")","manifest-good.js",3000)).getJSONArray("segments").length()==6,"both actual standalone manifests parse");
            for(String bad:new String[]{master.replace("media.m3u8","https://example.invalid/media.m3u8"),master.replace("media.m3u8","../media.m3u8"),master.replace("media.m3u8","foreign.m3u8")}){rejectNative(rt,"nativeManifestRoot(\"hls\","+JSONObject.quote(bad)+")");refused++;}
            for(String bad:new String[]{media.replace("#EXT-X-ENDLIST","#EXT-X-KEY:METHOD=AES-128,URI=program.mp4\n#EXT-X-ENDLIST"),media.replaceFirst("#EXT-X-BYTERANGE:[0-9]+@[0-9]+","#EXT-X-BYTERANGE:1@0"),media.replace("program.mp4","other.mp4")}){rejectNative(rt,"nativeManifestMedia("+JSONObject.quote(bad)+","+JSONObject.quote(m)+")");refused++;}
            for(String bad:new String[]{"<!DOCTYPE MPD>"+dash,dash.replace("<Representation","<ContentProtection/><Representation"),dash.replace("program.mp4","https://example.invalid/program.mp4")}){rejectNative(rt,"nativeManifestRoot(\"dash\","+JSONObject.quote(bad)+")");refused++;}
            JSONObject rendition=new JSONObject(good),initRange=rendition.getJSONObject("initRange"),range=rendition.getJSONArray("segments").getJSONObject(0).getJSONObject("range");byte[] program=readAsset(true,root+"program.mp4");
            String init=hex(java.util.Arrays.copyOfRange(program,initRange.getInt("start"),initRange.getInt("end")+1)),seg=hex(java.util.Arrays.copyOfRange(program,range.getInt("start"),range.getInt("end")+1));
            String goodObserve="nativeManifestObserve("+JSONObject.quote(good)+",0,"+JSONObject.quote(init)+","+JSONObject.quote(seg)+")";require(new JSONObject(rt.evaluate(goodObserve,"manifest-good.js",3000)).getLong("videoEndUs")>0,"actual observed clocks");
            JSONObject badCodec=new JSONObject(good).put("codec","avc1.abcdef");rejectNative(rt,"nativeManifestObserve("+JSONObject.quote(badCodec.toString())+",0,"+JSONObject.quote(init)+","+JSONObject.quote(seg)+")");refused++;
            JSONObject badTime=new JSONObject(good);JSONObject first=badTime.getJSONArray("segments").getJSONObject(0);first.put("durationUs",first.getLong("durationUs")+200000);rejectNative(rt,"nativeManifestObserve("+JSONObject.quote(badTime.toString())+",0,"+JSONObject.quote(init)+","+JSONObject.quote(seg)+")");refused++;
        }
        Class<?> cls=getTargetContext().getClassLoader().loadClass("dev.aurora.browser.NativeMediaLabAssetTransport");java.lang.reflect.Method map=cls.getDeclaredMethod("asset",String.class);map.setAccessible(true);
        for(String path:new String[]{"https://example.invalid/program.mp4","/media/other.mp4","https://aurora.local/media-lab/program.mp4?x=1","https://aurora.local/media-lab/../program.mp4"}){boolean bad=false;try{map.invoke(null,path);}catch(java.lang.reflect.InvocationTargetException e){bad=e.getCause() instanceof IllegalArgumentException;}require(bad,"foreign asset mapping refused");refused++;}
        return refused;
    }
    private int httpTransportRefusals()throws Exception{
        if(!remote())return 0;
        Class<?> cls=getTargetContext().getClassLoader().loadClass("dev.aurora.browser.NativeMediaLabHttpTransport"),base=cls.getSuperclass(),ticketClass=getTargetContext().getClassLoader().loadClass("dev.aurora.browser.NativeMediaLabTransport$Ticket");
        java.lang.reflect.Constructor<?> ctor=cls.getDeclaredConstructor(boolean.class);ctor.setAccessible(true);Object t=ctor.newInstance(true);
        java.lang.reflect.Method get=base.getDeclaredMethod("get",String.class,JSONObject.class,int.class),begin=cls.getDeclaredMethod("begin",String.class,JSONObject.class,int.class),finish=cls.getDeclaredMethod("finish",ticketClass),cancel=cls.getDeclaredMethod("cancelGeneration"),close=cls.getMethod("close"),await=cls.getDeclaredMethod("awaitTermination");
        for(java.lang.reflect.Method m:new java.lang.reflect.Method[]{get,begin,finish,cancel,close,await})m.setAccessible(true);
        int refused=0;String origin="http://127.0.0.1:4187/media/";
        try{
            for(String path:new String[]{"probe-404","probe-truncated","probe-foreign","probe-loop"}){boolean failed=false;try{get.invoke(t,origin+path,null,1024);}catch(java.lang.reflect.InvocationTargetException e){failed=e.getCause() instanceof Exception;}require(failed,"actual controlled HTTP failure "+path);refused++;}
            for(String path:new String[]{"http://192.0.2.1/foreign","http://127.0.0.1:4187/media/foreign","http://127.0.0.1:4187/media/program.mp4?query=1"}){boolean failed=false;try{get.invoke(t,path,null,1024);}catch(java.lang.reflect.InvocationTargetException e){failed=e.getCause() instanceof IllegalArgumentException;}require(failed,"unadmitted HTTP path");refused++;}
            Object ticket=begin.invoke(t,origin+"probe-partial",null,1024);java.lang.reflect.Field byteField=ticketClass.getDeclaredField("firstByte");byteField.setAccessible(true);
            require(((java.util.concurrent.CountDownLatch)byteField.get(ticket)).await(3,java.util.concurrent.TimeUnit.SECONDS),"actual partial response received");cancel.invoke(t);
            boolean failed=false;try{finish.invoke(t,ticket);}catch(java.lang.reflect.InvocationTargetException e){failed=e.getCause() instanceof java.util.concurrent.CancellationException;}require(failed,"canceled real read cannot complete");refused++;
        }finally{close.invoke(t);require(Boolean.TRUE.equals(await.invoke(t)),"qualification HTTP reader termination");}
        return refused;
    }
    private static int threadCount(String name){int n=0;for(Thread t:Thread.getAllStackTraces().keySet())if(t.isAlive()&&name.equals(t.getName()))n++;return n;}
    private static boolean noMediaThreads(){return threadCount("AuroraMediaDocumentWorker")==0&&threadCount("AuroraMediaLabAssetReader")==0&&threadCount("AuroraMediaLabHttpReader")==0;}
    private void assertOrdinaryImage(View v)throws Exception{
        Object list=display(v);Object command=null;
        for(Object c:(List<?>)list.getClass().getMethod("commands").invoke(list)){String id=(String)c.getClass().getField("imageId").get(c);if(id!=null&&id.startsWith("f00d"))command=c;}
        require(command!=null,"actual ordinary SHA256 f00d-prefix image command");
        String id=token(command);require(id.matches("[0-9a-f]{64}"),"ordinary hash unmodified");
        Class<?> rt=getTargetContext().getClassLoader().loadClass("com.aurora.runtime.NativeQuickJsRuntime");Bitmap bitmap=(Bitmap)rt.getMethod("imageBitmap",String.class).invoke(null,id);
        require(bitmap!=null&&bitmap.getPixel(30,30)==0xff1a7e34,"ordinary hash resolved actual bitmap");
        require(colorDiff(pixel(v,command),0xff1a7e34)<=4,"ordinary hash rendered actual pixel");
    }
    private void assertTagParser(View v)throws Exception{
        Class<?> displayClass=display(v).getClass();java.lang.reflect.Method parse=displayClass.getMethod("parse",String.class);
        JSONObject command=new JSONObject().put("op","image").put("x",0).put("y",0).put("width",160).put("height",96).put("sourceX",0).put("sourceY",0).put("sourceWidth",160).put("sourceHeight",96).put("canvasWidth",160).put("canvasHeight",96);
        String ordinary="f00d"+"0".repeat(60),valid="aurora-media-lab:"+"0".repeat(60);
        for(String id:new String[]{ordinary,valid})require(parse.invoke(null,new JSONArray().put(command.put("imageId",id)).toString())!=null,"valid image namespace "+id);
        JSONObject pattern=new JSONObject().put("imageId",ordinary).put("width",160).put("height",96).put("transform",new JSONArray(java.util.Arrays.asList(1,0,0,1,0,0)));require(parse.invoke(null,new JSONArray().put(command.put("imageId",ordinary).put("pattern",pattern)).toString())!=null,"ordinary pattern retained");boolean blocked=false;try{parse.invoke(null,new JSONArray().put(command.put("pattern",pattern.put("imageId",valid))).toString());}catch(java.lang.reflect.InvocationTargetException e){blocked=e.getCause() instanceof org.json.JSONException;}require(blocked,"tagged pattern denied");command.remove("pattern");
        JSONObject nested=new JSONObject(command.toString());nested.put("imageId",valid);
        JSONObject wrapper=new JSONObject(command.toString());wrapper.remove("imageId");wrapper.put("commands",new JSONArray().put(nested));
        boolean nestedBlocked=false;try{parse.invoke(null,new JSONArray().put(wrapper).toString());}catch(java.lang.reflect.InvocationTargetException e){nestedBlocked=e.getCause() instanceof org.json.JSONException;}require(nestedBlocked,"nested tagged image denied");
        for(String id:new String[]{"aurora-media-lab:","aurora-media-lab:"+"a".repeat(61),"aurora-media-lab:"+"g".repeat(60),"other:"+ "0".repeat(60)}){boolean refused=false;try{parse.invoke(null,new JSONArray().put(command.put("imageId",id)).toString());}catch(java.lang.reflect.InvocationTargetException e){refused=e.getCause() instanceof org.json.JSONException;}require(refused,"malformed tagged image refused");}
    }
    private void videoTap(View surface,float x,float y)throws Exception{float d=activity.getResources().getDisplayMetrics().density;pointer(surface,x*d,y*d);}
    private Object display(View v)throws Exception{return ui(()->field(v,"displayList"));}
    private Object mediaCommand(Object display)throws Exception{for(Object c:(List<?>)display.getClass().getMethod("commands").invoke(display)){String id=(String)c.getClass().getField("imageId").get(c);if(id!=null&&id.startsWith("aurora-media-lab:"))return c;}return null;}
    private String token(Object c)throws Exception{return c==null?"":(String)c.getClass().getField("imageId").get(c);}
    private int pixel(View surface,Object cmd)throws Exception{
        Class<?> cls=cmd.getClass();float d=activity.getResources().getDisplayMetrics().density;int x=Math.round((cls.getField("x").getFloat(cmd)+30.5f/160*cls.getField("width").getFloat(cmd))*d),y=Math.round((cls.getField("y").getFloat(cmd)+30.5f/96*cls.getField("height").getFloat(cmd))*d);
        return ((Number)ui(()->{Bitmap b=Bitmap.createBitmap(surface.getWidth(),surface.getHeight(),Bitmap.Config.ARGB_8888);try{surface.draw(new Canvas(b));return b.getPixel(x,y);}finally{b.recycle();}})).intValue();
    }
    private void setDisplay(View v,Object display)throws Exception{ui(()->{v.getClass().getMethod("setDisplayList",display.getClass()).invoke(v,display);return null;});}
    private static int colorDiff(int a,int b){return Math.max(Math.abs((a&255)-(b&255)),Math.max(Math.abs((a>>8&255)-(b>>8&255)),Math.abs((a>>16&255)-(b>>16&255))));}
    private String screenshot()throws Exception{Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"actual browser screenshot");try{Bitmap tiny=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream out=new ByteArrayOutputStream()){require(tiny.compress(Bitmap.CompressFormat.PNG,100,out),"screenshot PNG");return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);}finally{if(tiny!=shot)tiny.recycle();}}finally{shot.recycle();}}
    private static boolean order(JSONArray a,String... names)throws Exception{int i=0;for(int n=0;n<a.length();n++)if(i<names.length&&a.getString(n).equals(names[i]))i++;return i==names.length;}
    private static final class Oracle implements NativePortableMediaSession.Observer {
        final byte[][] yuv;final byte[] pcm;final java.util.Map<Long,Integer>[] index;final java.util.Set<Long> seen=new java.util.HashSet<>();
        int[] byRendition={0,0};int frames,pcmCount,maxPixel;long yuvBytes,audioEnd;double squared,maxAudio,dot,aa,bb;
        @SuppressWarnings("unchecked") Oracle(byte[][] yuv,byte[] pcm,JSONArray[] times)throws Exception{this.yuv=yuv;this.pcm=pcm;index=new java.util.Map[]{new java.util.HashMap<Long,Integer>(),new java.util.HashMap<Long,Integer>()};for(int r=0;r<2;r++)for(int n=0;n<times[r].length();n++)index[r].put(Math.round(Double.parseDouble(times[r].getJSONObject(n).getString("best_effort_timestamp_time"))*1e6),n);}
        public void video(long pts,byte[] data){Integer lowIndex=index[0].get(pts);if(lowIndex==null)lowIndex=index[0].get(pts-1);if(lowIndex==null)lowIndex=index[0].get(pts+1);require(lowIndex!=null,"exact low timestamps");Integer r=lowIndex>=15&&lowIndex<30?1:0;require(r!=null&&seen.add(pts),"unexpected/duplicate adaptive video timestamp "+pts);Integer n=index[r].get(pts);if(n==null)n=index[r].get(pts-1);if(n==null)n=index[r].get(pts+1);require(n!=null,"FFprobe frame timestamp "+pts);for(int j=0;j<data.length;j++)maxPixel=Math.max(maxPixel,Math.abs((data[j]&255)-(yuv[r][n*data.length+j]&255)));frames++;byRendition[r]++;yuvBytes+=data.length;}
        public void audio(long start,byte[] data){require(start==audioEnd,"AAC sample cursor reset or gap");java.nio.ByteBuffer a=java.nio.ByteBuffer.wrap(data).order(java.nio.ByteOrder.LITTLE_ENDIAN),b=java.nio.ByteBuffer.wrap(pcm).order(java.nio.ByteOrder.LITTLE_ENDIAN);for(int j=0;j<data.length/2;j++){long n=start+j;require(n<pcm.length/2,"adaptive PCM overflow");double v=a.getShort()/32768.0,w=b.getShort((int)n*2)/32768.0,e=v-w;squared+=e*e;dot+=v*w;aa+=v*v;bb+=w*w;maxAudio=Math.max(maxAudio,Math.abs(e));pcmCount++;}audioEnd=start+data.length/2;}
        JSONObject report()throws Exception{double rms=Math.sqrt(squared/pcmCount),corr=dot/Math.sqrt(aa*bb);require(frames==90&&seen.size()==90&&maxPixel==0&&byRendition[0]>0&&byRendition[1]>0&&pcmCount==pcm.length/2&&rms<.002&&maxAudio<.03&&corr>.995,"adaptive independent oracle");return new JSONObject().put("frames",frames).put("lowFrames",byRendition[0]).put("highFrames",byRendition[1]).put("yuvBytes",yuvBytes).put("maxPixelDifference",maxPixel).put("pcmSamples",pcmCount).put("pcmRmsError",rms).put("pcmMaxError",maxAudio).put("pcmCorrelation",corr).put("audioCursor",audioEnd);}
    }

    private void runAdaptiveBrowser(Bundle result)throws Exception{
        navigate(PAGE);Object firstTab=tab(),first=owner(firstTab);View firstSurface=surface(firstTab);
        require(first!=null&&!status(first).getBoolean("everActivated")&&noMediaThreads(),"typed URL cannot opt in");
        openLab();await(()->status(first).getBoolean("activatedReady"),"adaptive native menu",5000);
        require(status(first).getBoolean("guestPrivate")&&status(first).getInt("decoderGenerations")==0&&noMediaThreads(),"no autoplay");
        ClassLoader loader=getTargetContext().getClassLoader();
        Class<?> factory=loader.loadClass("dev.aurora.browser.NativeMediaLabOwner$QualificationObserver"),observer=loader.loadClass("dev.aurora.browser.NativePortableMediaSession$Observer");
        JSONArray[] times={new JSONObject(new String(readAsset(false,"native-media/adaptive/low.json"),java.nio.charset.StandardCharsets.UTF_8)).getJSONArray("frames"),new JSONObject(new String(readAsset(false,"native-media/adaptive/high.json"),java.nio.charset.StandardCharsets.UTF_8)).getJSONArray("frames")};
        Oracle oracle=new Oracle(new byte[][]{readAsset(false,"native-media/adaptive/low.yuv"),readAsset(false,"native-media/adaptive/high.yuv")},readAsset(false,"native-media/adaptive/audio.pcm"),times);
        Object f=java.lang.reflect.Proxy.newProxyInstance(loader,new Class<?>[]{factory},(proxy,method,args)->{
            if(((Number)args[0]).longValue()!=0) return null;
            return java.lang.reflect.Proxy.newProxyInstance(loader,new Class<?>[]{observer},(p,m,a)->{if("video".equals(m.getName()))oracle.video(((Number)a[0]).longValue(),(byte[])a[1]);else oracle.audio(((Number)a[0]).longValue(),(byte[])a[1]);return null;});
        });
        java.lang.reflect.Method setter=first.getClass().getDeclaredMethod("setQualificationObserver",factory);setter.setAccessible(true);setter.invoke(first,f);
        videoTap(firstSurface,16,148);
        await(()->status(first).getLong("positionUs")>=250000&&status(first).getInt("nativeResolved")>0,"actual adaptive browser playback",14000);
        JSONObject opened=status(first);require(opened.getInt("knownAtFirstPlay")==1&&opened.getInt("preflightFragments")==0,"startup before preflight");
        result.putString("pageLoaderScreenshot",screenshot());
        await(()->status(first).getString("state").equals("ended")&&order(status(first).getJSONArray("domEvents"),"ended"),"adaptive exact end",25000);
        JSONObject ended=status(first);JSONArray choices=ended.getJSONArray("adaptiveDecisions");
        require(ended.getLong("positionUs")==6023220&&ended.getBoolean("exactEnd")&&ended.getInt("videoRollovers")==2&&ended.getInt("videoEpochs")==3&&ended.getInt("decoderGenerations")==1,"real decoder epochs");
        require(choices.length()==6,"one decision per segment");for(int i=0;i<6;i++)require(choices.getJSONObject(i).getString("rendition").equals(i==1?"high":"low"),"measured low high low");
        JSONObject exact=oracle.report();
        navigate(PAGE);await(()->status(first).getBoolean("released")&&noMediaThreads(),"navigation adaptive release",6000);
        // Fresh document, real seek within the same original program; old
        // decoder and in-flight read cannot continue into the new seek epoch.
        setter.invoke(first,new Object[]{null});openLab();await(()->status(first).getBoolean("activatedReady"),"fresh adaptive owner",5000);
        videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=250000,"adaptive second playback",14000);
        videoTap(firstSurface,16,148);await(()->status(first).getString("state").equals("paused")&&order(status(first).getJSONArray("domEvents"),"pause"),"adaptive pause",5000);
        videoTap(firstSurface,140.193f,148);await(()->status(first).getInt("decoderGenerations")==2&&status(first).getLong("positionUs")>4300000&&status(first).getLong("positionUs")<4500000,"adaptive seek",14000);
        videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=4580000,"adaptive resume",10000);
        controls();touch("Open browser tabs");touch("New browser tab");await(()->status(first).getBoolean("released")&&noMediaThreads(),"adaptive tab hide cleanup",6000);
        Object second=owner(tab());openLab();await(()->status(second).getBoolean("activatedReady"),"adaptive second tab",5000);View surface=surface(tab());videoTap(surface,16,148);await(()->status(second).getBoolean("partialPending")&&status(second).getLong("positionUs")>0,"adaptive partial read",14000);
        long id=((Number)field(tab(),"id")).longValue();controls();touch("Open browser tabs");touch("Close browser tab "+id);await(()->status(second).getBoolean("released")&&noMediaThreads(),"adaptive active tab close cleanup",6000);
        require(status(second).getInt("canceled")>=1,"adaptive close cancels partial read");
        result.putString("adaptiveBrowser",new JSONObject().put("format",format).put("opened",opened).put("ended",ended).put("oracle",exact).put("hidden",status(first)).put("closed",status(second)).toString());
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);disabled="true".equals(args.getString("disabled"));format=args.getString("format","indexed");start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(intent);
            if(disabled){navigate(PAGE);require(owner(tab())==null&&noMediaThreads(),"default build has no media capability");controls();touch("Aurora screens");android.widget.ListView list=(android.widget.ListView)ui(()->((android.widget.ListPopupWindow)field(activity,"screenMenu")).getListView());require(list.getAdapter().getCount()==5,"default build has no media menu");result.putString("defaultMediaLabDisabled","true");finish(Activity.RESULT_OK,result);return;}
            if(adaptive()){runAdaptiveBrowser(result);finish(Activity.RESULT_OK,result);return;}
            int manifestRefusals=manifestRefusals(),httpRefusals=httpTransportRefusals();
            navigate(PAGE);Object firstTab=tab(),first=owner(firstTab);View firstSurface=surface(firstTab);
            require(first!=null&&!status(first).getBoolean("everActivated")&&noMediaThreads(),"typed reserved URL cannot enable lab");
            assertTagParser(firstSurface);
            navigate("http://127.0.0.1:4187/media/ordinary-image.html");
            await(()->{try{assertOrdinaryImage(firstSurface);return true;}catch(AssertionError e){return false;}},"ordinary f00d hash raster paint",5000);
            require(!status(first).getBoolean("everActivated"),"ordinary image document factory disabled");
            openLab();await(()->status(first).getBoolean("activatedReady"),"owned native menu activates bundled document",5000);
            require(status(first).getBoolean("guestPrivate")&&status(first).getInt("decoderGenerations")==0&&noMediaThreads(),"no autoplay / guest private");
            attachOracle(first);long startupStart=SystemClock.elapsedRealtime();
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=250000&&status(first).getInt("nativeResolved")>0,"actual BrowserTab video playback",12000);
            long startupMs=SystemClock.elapsedRealtime()-startupStart;require(threadCount("AuroraMediaDocumentWorker")==1&&threadCount(remote()?"AuroraMediaLabHttpReader":"AuroraMediaLabAssetReader")==1,"actual two isolated media owners");
            JSONObject firstPlayback=status(first);
            if(remote()){
                require(firstPlayback.getInt("firstPlaybackReads")==("http-hls".equals(format)?4:3)&&firstPlayback.getInt("knownAtFirstPlay")==1&&firstPlayback.getInt("preflightFragments")==0&&firstPlayback.getInt("transportRedirects")>=2,"incremental manifest admission before remaining downloads "+firstPlayback);
                for(int n=1;n<=2;n++){final int target=n;
                    await(()->status(first).getInt("waits")>=target&&status(first).getString("state").equals("waiting")&&order(status(first).getJSONArray("domEvents"),"waiting"),"real remote underrun "+n,10000);
                    long heldWaiting=status(first).getLong("positionUs");SystemClock.sleep(180);require(status(first).getLong("positionUs")==heldWaiting,"remote waiting clock must stop");
                    await(()->status(first).getInt("resumes")>=target&&status(first).getString("state").equals("playing"),"real remote resume "+n,10000);
                }
            }
            videoTap(firstSurface,16,148);await(()->status(first).getString("state").equals("paused"),"actual BrowserTab pause",5000);long held=status(first).getLong("positionUs");SystemClock.sleep(180);require(status(first).getLong("positionUs")==held,"paused native source clock");
            await(()->token(mediaCommand(display(firstSurface))).equals(status(first).getString("frameId")),"actual native display list capability",3000);
            Object oldDisplay=display(firstSurface),oldCmd=mediaCommand(oldDisplay);int actualPixel=pixel(firstSurface,oldCmd),expected=status(first).getInt("frameColor");require(colorDiff(actualPixel,expected)<=16,"normal PageLoader actual native pixel");
            result.putString("pageLoaderScreenshot",screenshot());
            // Exact controlled 4.4s scrub through actual HTML controls.
            long seekStart=SystemClock.elapsedRealtime();videoTap(firstSurface,140.193f,148);await(()->status(first).getInt("decoderGenerations")==2&&status(first).getString("state").equals("paused")&&status(first).getLong("positionUs")>4300000&&status(first).getLong("positionUs")<4500000,"actual BrowserTab seek",10000);
            long seekMs=SystemClock.elapsedRealtime()-seekStart;
            await(()->!token(mediaCommand(display(firstSurface))).isEmpty()&&!token(mediaCommand(display(firstSurface))).equals(token(oldCmd)),"new seek token",3000);
            Object newDisplay=display(firstSurface);int refused=status(first).getInt("nativeRejected");setDisplay(firstSurface,oldDisplay);pixel(firstSurface,oldCmd);require(status(first).getInt("nativeRejected")>refused,"stale seek display capability refused");setDisplay(firstSurface,newDisplay);
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=4580000,"actual BrowserTab resumed seek",5000);
            JSONObject beforeNav=status(first);require(order(beforeNav.getJSONArray("domEvents"),"loadstart","loadedmetadata","canplay","play","playing","pause","seeking","seeked","play","playing"),"real HTML DOM event order "+beforeNav);
            JSONObject remoteEnd=new JSONObject();if(remote()){await(()->status(first).getString("state").equals("ended")&&order(status(first).getJSONArray("domEvents"),"ended"),"actual final remote audio clock",12000);remoteEnd=status(first);require(remoteEnd.getBoolean("exactEnd")&&remoteEnd.getLong("positionUs")==6023220,"actual common final sample clock "+remoteEnd);}
            Object staleDoc=display(firstSurface);Object staleCmd=mediaCommand(staleDoc);int staleExpected=pixel(firstSurface,staleCmd);
            navigate(PAGE);await(()->status(first).getBoolean("released")&&status(first).getBoolean("assetReaderTerminated")&&status(first).getInt("held")==0&&noMediaThreads(),"typed reserved URL disposes owned lab",5000);
            int oldFrames=status(first).getInt("framesPublished");SystemClock.sleep(180);require(status(first).getInt("framesPublished")==oldFrames,"no old-generation callbacks");
            Object away=display(firstSurface);setDisplay(firstSurface,staleDoc);int stalePixel=pixel(firstSurface,staleCmd);require(colorDiff(stalePixel,staleExpected)>16,"closed document capability cannot draw");setDisplay(firstSurface,away);
            JSONObject navReleased=status(first);
            // Real new load in same browser tab; a partial transfer is pending
            // when a physical New Tab action deactivates this owner.
            openLab();await(()->status(first).getBoolean("activatedReady")&&status(first).getString("state").equals("idle")&&!status(first).getBoolean("released"),"new PageLoader media owner",5000);
            JSONObject fresh=status(first);require(fresh.getLong("positionUs")==0&&fresh.getString("frameId").isEmpty()&&fresh.getInt("decodedVideoFrames")==0&&fresh.getLong("decodedAudioSamples")==0&&fresh.getInt("nativeResolved")==0&&fresh.getInt("held")==0&&fresh.getInt("decoderGenerations")==0,"fresh document must not inherit old media metrics");
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=250000&&status(first).getInt("decodedAudioSamples")>0&&!token(mediaCommand(display(firstSurface))).isEmpty()&&(!remote()||status(first).getBoolean("partialPending")),"actual decoder playback and current visible tagged frame",12000);
            Object foreignDisplay=display(firstSurface),foreignCmd=mediaCommand(foreignDisplay);require(foreignCmd!=null,"old tab actual native frame");int foreignExpected=pixel(firstSurface,foreignCmd);long firstId=((Number)field(firstTab,"id")).longValue();
            controls();touch("Open browser tabs");touch("New browser tab");Object secondTab=tab();require(secondTab!=firstTab,"actual tab switch");
            await(()->status(first).getBoolean("released")&&status(first).getBoolean("assetReaderTerminated")&&status(first).getInt("held")==0&&noMediaThreads(),"tab-hidden asset reader and decoder release",6000);
            View foreignSurface=surface(secondTab);Object foreignOriginal=display(foreignSurface);setDisplay(foreignSurface,foreignDisplay);int foreignPixel=pixel(foreignSurface,foreignCmd);require(colorDiff(foreignPixel,foreignExpected)>16,"foreign actual tab cannot draw old native handle");setDisplay(foreignSurface,foreignOriginal);
            JSONObject hidden=status(first);if(remote())require(hidden.getInt("canceled")>=1,"tab hide canceled actual partial remote transfer");int hFrames=hidden.getInt("framesPublished");controls();touch("Open browser tabs");touch("Select browser tab "+firstId);SystemClock.sleep(250);require(status(first).getBoolean("released")&&status(first).getInt("framesPublished")==hFrames,"returning hidden tab does not autoplay/restart");
            controls();touch("Open browser tabs");touch("Close browser tab "+firstId);await(()->Boolean.TRUE.equals(ui(()->field(firstTab,"closed"))),"actual browser tab close",5000);require(status(first).getBoolean("released"),"tab closed native resources");
            Object secondOwner=owner(secondTab);navigate(AWAY);require(!status(secondOwner).getBoolean("everActivated"),"non-owned document cannot activate native media factory");
            openLab();await(()->status(secondOwner).getBoolean("activatedReady"),"third owned lab",5000);
            attachOracle(secondOwner);View secondSurface=surface(secondTab);videoTap(secondSurface,16,148);await(()->status(secondOwner).getLong("positionUs")>=250000&&status(secondOwner).getInt("nativeResolved")>0&&!token(mediaCommand(display(secondSurface))).isEmpty()&&(!remote()||status(secondOwner).getBoolean("partialPending")),"third active lab",12000);
            long secondId=((Number)field(secondTab,"id")).longValue();controls();touch("Open browser tabs");touch("Close browser tab "+secondId);
            await(()->Boolean.TRUE.equals(ui(()->field(secondTab,"closed")))&&status(secondOwner).getBoolean("released")&&status(secondOwner).getBoolean("assetReaderTerminated")&&noMediaThreads(),"active tab close releases both media owners",6000);
            JSONObject closed=status(secondOwner);if(remote())require(closed.getInt("canceled")>=1,"active close canceled actual partial remote transfer");
            require(hidden.getInt("workerStarts")==2&&hidden.getInt("workerStops")==2&&hidden.getInt("workerQueuePeak")<=1&&hidden.getInt("workerReplyPeak")<=17&&hidden.getInt("registryPeak")<=3&&beforeNav.getInt("decodedVideoFrames")>0&&beforeNav.getLong("decodedAudioSamples")>0,"actual bounded media owners");
            JSONArray exactOracles=new JSONArray();if(!"indexed".equals(format)){
                require(oracles.size()==4,"actual manifest native decoder epoch count "+oracles.size());for(PortableRollingMediaInstrumentation.Oracle oracle:oracles)exactOracles.put(oracle.report());
                require(beforeNav.getString("manifestFormat").equals(format)&&beforeNav.getInt("manifestReads")== (format.endsWith("hls")?2:1)&&beforeNav.getInt("preflightFragments")== (remote()?0:6)&&(remote()?beforeNav.getInt("preflightBytes")==0:beforeNav.getInt("preflightBytes")>0)&&manifestRefusals==15,"manifest mapping/preflight and refusals");
            }
            JSONObject evidence=new JSONObject().put("format",format).put("manifestRefusals",manifestRefusals).put("httpRefusals",httpRefusals).put("firstPlayback",firstPlayback).put("remoteEnd",remoteEnd).put("exactOracles",exactOracles).put("beforeNavigation",beforeNav).put("navigationRelease",navReleased).put("tabHidden",hidden).put("activeTabClosed",closed).put("startupMs",startupMs).put("seekMs",seekMs).put("nativePixel",Integer.toHexString(actualPixel)).put("oraclePixel",Integer.toHexString(expected)).put("staleDocumentDrawRefused",true).put("foreignTabDrawRefused",true).put("staleSeekDrawRefused",true).put("guestPrivate",true).put("typedUrlRefused",true).put("ordinaryF00dImagePreserved",true).put("malformedTaggedIdsRefused",true).put("nonOwnedDocumentRefused",true).put("normalPageLoaderPath",true).put("assetAndWorkerThreadsAfter",noMediaThreads()?0:1);
            result.putString("mediaLab",evidence.toString());Log.i(TAG,"AURORA_BUNDLED_MEDIA_LAB_OK "+evidence);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"bundled media lab failure",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{if(activity!=null)runOnMainSync(()->activity.finish());}
    }
}
