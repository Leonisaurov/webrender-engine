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
import android.widget.FrameLayout;
import android.widget.TextView;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Actual HTML video element through diagnostic Android entry + MediaBackend,
 * real recorder/display-list and private native frame lookup. Not normal tab
 * engine; the diagnostic surface is owned by this test's real browser tab. */
public final class PortableMediaCapabilityInstrumentation extends Instrumentation {
    private static final String TAG="AuroraMediaCapability",PAGE=NativeBrowserMediaHost.PAGE,AWAY="http://127.0.0.1:4187/media/navigation.html";
    private static final String HTML="<!doctype html><html><head><title>Native capability video</title><style>html,body{margin:0;background:#04080c}video{display:block;width:280px;height:168px}</style></head><body><video id='video' controls preload='none' src='http://127.0.0.1:4187/media/index.json'></video><p style='color:white'>Private native media test</p></body></html>";
    private Activity activity;private View surface;private FrameLayout viewport;private Object registry;private Class<?> registryClass,surfaceClass;
    private final ArrayBlockingQueue<float[]> taps=new ArrayBlockingQueue<>(4);
    private final ArrayList<PortableRollingMediaInstrumentation.Oracle> oracles=new ArrayList<>();
    private NativeQuickJsRuntime render,demux;private NativeIndexedMediaHttp http;private PortableHttpMediaInstrumentation.Indexed index;private NativePortableMediaSession player;
    private NativeIndexedMediaHttp.Ticket ticket;private byte[] oracleVideo,oracleAudio;private JSONArray times;
    private long doc=1,seek=1;private int next,framesPublished,draws,generations;private boolean wanted,waiting;
    private String frameHandle,lastList;private long framePts;private int frameColor;
    private byte[] asset(String file)throws Exception{try(InputStream in=getContext().getAssets().open("native-media/"+file);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"fixture budget");}return out.toByteArray();}}
    private static Object field(Object o,String n)throws Exception{return NativeBrowserMediaHost.field(o,n);}
    private interface UiCall {Object run()throws Exception;}
    private Object ui(UiCall call)throws Exception{AtomicReference<Object> value=new AtomicReference<>();AtomicReference<Throwable> error=new AtomicReference<>();runOnMainSync(()->{try{value.set(call.run());}catch(Throwable e){error.set(e);}});if(error.get() instanceof Error)throw (Error)error.get();if(error.get()!=null)throw new Exception(error.get());return value.get();}
    private static View find(View v,String desc){if(desc.contentEquals(v.getContentDescription()==null?"":v.getContentDescription())&&v.isShown())return v;if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){View hit=find(g.getChildAt(i),desc);if(hit!=null)return hit;}}return null;}
    private View lookup(String d)throws Exception{return (View)ui(()->find(activity.getWindow().getDecorView(),d));}
    private void pointer(View v,float x,float y)throws Exception{require(v!=null,"visible physical control");int[] at=(int[])ui(()->{int[] a=new int[2];v.getLocationOnScreen(a);return a;});long now=SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(now,now,MotionEvent.ACTION_DOWN,at[0]+x,at[1]+y,0),up=MotionEvent.obtain(now,now+50,MotionEvent.ACTION_UP,at[0]+x,at[1]+y,0);try{sendPointerSync(down);sendPointerSync(up);}finally{down.recycle();up.recycle();}waitForIdleSync();}
    private void touch(String d)throws Exception{View v=lookup(d);require(v!=null,"physical browser control "+d);pointer(v,v.getWidth()/2f,v.getHeight()/2f);}
    private interface Check{boolean ok()throws Exception;}
    private void await(Check check,String reason,long ms)throws Exception{long until=SystemClock.elapsedRealtime()+ms;while(SystemClock.elapsedRealtime()<until){if(check.ok())return;SystemClock.sleep(20);}throw new AssertionError("timeout "+reason);}
    private void controls()throws Exception{if(lookup("Web address")==null)touch("Open browser controls");}
    private void navigate(String url)throws Exception{controls();EditText edit=(EditText)lookup("Web address");runOnMainSync(()->edit.setText(url));touch("Load the HTTP or HTTPS address with Aurora");await(()->("Aurora rendered "+url).equals(ui(()->field(field(activity,"activeTab"),"status"))),"actual browser navigation",15000);}
    private String eval(String s)throws Exception{return render.evaluateAwaitingPromise(s,"native-capability-probe.js",3000);}
    private JSONObject state()throws Exception{return new JSONObject(eval("__auroraMediaProbe.state()"));}
    private int metric(String method)throws Exception{return ((Number)ui(()->registryClass.getMethod(method).invoke(registry))).intValue();}
    private void attach()throws Exception{
        ClassLoader loader=activity.getClassLoader();surfaceClass=loader.loadClass("dev.aurora.browser.AuroraSurfaceView");registryClass=loader.loadClass("dev.aurora.browser.DiagnosticMediaFrameRegistry");
        Class<?> listener=loader.loadClass("dev.aurora.browser.AuroraSurfaceView$InputListener");Object hook=Proxy.newProxyInstance(loader,new Class<?>[]{listener},(proxy,method,args)->{if(method.getName().equals("onTap")){taps.offer(new float[]{((Number)args[0]).floatValue(),((Number)args[1]).floatValue()});}return null;});
        ui(()->{Object tab=field(activity,"activeTab");viewport=(FrameLayout)field(tab,"viewportFrame");surface=(View)surfaceClass.getConstructor(android.content.Context.class).newInstance(activity);registry=registryClass.getConstructor(surfaceClass).newInstance(surface);registryClass.getMethod("epoch",long.class,long.class).invoke(registry,doc,seek);surfaceClass.getMethod("setDiagnosticMediaRegistry",registryClass).invoke(surface,registry);surfaceClass.getMethod("setInputListener",listener).invoke(surface,hook);viewport.addView(surface,new FrameLayout.LayoutParams(-1,-1));surface.setElevation(20);return null;});waitForIdleSync();
        await(()->surface.getWidth()>0&&surface.getHeight()>0,"diagnostic native surface layout",3000);
    }
    private float density(){return activity.getResources().getDisplayMetrics().density;}
    private void tapVideo(float x,float y)throws Exception{pointer(surface,x*density(),y*density());float[] at=taps.poll(3,TimeUnit.SECONDS);require(at!=null&&Math.abs(at[0]-x)<=3&&Math.abs(at[1]-y)<=3,"physical AuroraSurfaceView tap callback");eval("__auroraMediaProbe.gesture(()=>AuroraAndroid.tapAt("+at[0]+","+at[1]+"))");Log.i(TAG,"TAP actual="+at[0]+","+at[1]+" input="+eval("AuroraAndroid.textInputState()")+" probe="+state()+" dom="+eval("__auroraMediaProbeDomEvents()"));}
    private void show(String json)throws Exception{lastList=json;ui(()->{surfaceClass.getMethod("setDisplayListJson",String.class).invoke(surface,json);return null;});}
    private void paint()throws Exception{show(eval("__auroraMediaProbePaint()"));}
    private void open(long target)throws Exception{
        JSONObject pos=index.locate(target);int first=pos.getInt("first"),last=pos.getInt("last");long tick=pos.getLong("targetTick");
        PortableRollingMediaInstrumentation.Oracle oracle=new PortableRollingMediaInstrumentation.Oracle(oracleVideo,oracleAudio,times,tick);oracles.add(oracle);
        JSONObject p=index.get(first);player=new NativePortableMediaSession(demux,p,tick,index.durationUs,oracle);generations++;
        player.admit(p,first==index.segments.length()-1);for(int i=first+1;i<=last;i++)player.admit(index.get(i),i==index.segments.length()-1);
        next=last+1;waiting=false;frameHandle=null;
    }
    private void closePlayer(){if(player!=null){player.close();require(player.released(),"old decoder/audio owner released");player=null;}}
    private boolean apply(JSONObject snapshot)throws Exception{return "true".equals(eval("__auroraMediaProbe.apply("+JSONObject.quote(snapshot.toString())+")"));}
    private JSONObject snapshot(long id,String... events)throws Exception{
        JSONObject s=new JSONObject().put("document",doc).put("seek",seek).put("position",player.positionUs()/1e6).put("duration",index.durationUs/1e6).put("paused",!wanted).put("ended",player.ended()).put("ready",true);
        if(id>0)s.put("id",id);if(events.length>0)s.put("events",new JSONArray(java.util.Arrays.asList(events)));
        Bitmap frame=player.frame();if(frame!=null){try{framePts=player.displayedUs();frameColor=frame.getPixel(30,30);frameHandle=(String)ui(()->registryClass.getMethod("publish",Bitmap.class,long.class,long.class).invoke(registry,frame,doc,seek));framesPublished++;}finally{frame.recycle();}}
        if(frameHandle!=null)s.put("frame",new JSONObject().put("handle",frameHandle).put("width",160).put("height",96).put("document",doc).put("seek",seek).put("ptsUs",framePts));
        return s;
    }
    private void process()throws Exception{
        JSONArray commands=new JSONArray(eval("__auroraMediaProbe.pull()"));
        for(int i=0;i<commands.length();i++){
            JSONObject c=commands.getJSONObject(i);String op=c.getString("op");long id=c.getLong("id");require(c.getLong("document")==doc,"foreign media command document");
            if(op.equals("load")){require(c.getLong("seek")==seek&&index==null&&c.getString("url").equals("http://127.0.0.1:4187/media/index.json"),"exact controlled media URL");http=new NativeIndexedMediaHttp(4187);index=new PortableHttpMediaInstrumentation.Indexed(demux,http);open(0);require(apply(snapshot(id,"loadedmetadata","canplay")),"load snapshot");}
            else if(op.equals("play")){require(c.getLong("seek")==seek&&player!=null,"play owner");wanted=true;player.play();require(apply(snapshot(id,"play","playing")),"play snapshot");}
            else if(op.equals("pause")){require(c.getLong("seek")==seek&&player!=null,"pause owner");wanted=false;player.pause();require(apply(snapshot(id,"pause")),"pause snapshot");}
            else if(op.equals("seek")){require(c.getLong("seek")==seek+1,"seek epoch");http.cancelGeneration();ticket=null;closePlayer();seek++;ui(()->{registryClass.getMethod("epoch",long.class,long.class).invoke(registry,doc,seek);return null;});open(c.getLong("target"));if(wanted)player.play();require(apply(snapshot(id,wanted?new String[]{"seeked","playing"}:new String[]{"seeked"})),"seek snapshot");}
            else if(op.equals("dispose")){closePlayer();if(http!=null){http.close();http=null;}ui(()->{registryClass.getMethod("close").invoke(registry);return null;});}
            else throw new AssertionError("unknown media command");
        }
    }
    private void pump()throws Exception{
        process();if(player==null)return;player.pump();
        if(ticket!=null&&http.ready(ticket)){NativeIndexedMediaHttp.Ticket t=ticket;ticket=null;player.admit(index.plan(next,t),next==index.segments.length()-1);next++;}
        if(wanted&&ticket==null&&next<index.segments.length()&&player.canAdmit())ticket=index.start(next);
        boolean w=player.waiting();String[] ev=w!=waiting?new String[]{w?"waiting":"playing"}:new String[0];waiting=w;
        require(apply(snapshot(0,ev)),"live snapshot owner");paint();draws++;
    }
    private void until(Check c,String label,long ms)throws Exception{await(()->{pump();return c.ok();},label,ms);}
    private JSONObject imageCommand(String list)throws Exception{JSONArray commands=new JSONArray(list);for(int i=0;i<commands.length();i++){JSONObject c=commands.getJSONObject(i);if(c.optString("imageId").startsWith("f00d"))return c;}throw new AssertionError("actual HTML video frame image command missing");}
    private int renderedPixel(JSONObject image)throws Exception{
        final int px=Math.round((float)(image.getDouble("x")+30.5/160*image.getDouble("width"))*density()),py=Math.round((float)(image.getDouble("y")+30.5/96*image.getDouble("height"))*density());
        return ((Number)ui(()->{Bitmap b=Bitmap.createBitmap(surface.getWidth(),surface.getHeight(),Bitmap.Config.ARGB_8888);try{surface.draw(new Canvas(b));return b.getPixel(px,py);}finally{b.recycle();}})).intValue();
    }
    private static int colorDiff(int a,int b){return Math.max(Math.abs((a&255)-(b&255)),Math.max(Math.abs((a>>8&255)-(b>>8&255)),Math.abs((a>>16&255)-(b>>16&255))));}
    private String screenshot()throws Exception{Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"visible diagnostic surface screenshot");try{Bitmap tiny=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream out=new ByteArrayOutputStream()){require(tiny.compress(Bitmap.CompressFormat.PNG,100,out),"PNG");return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);}finally{if(tiny!=shot)tiny.recycle();}}finally{shot.recycle();}}
    private static boolean order(JSONArray e,String... names)throws Exception{int n=0;for(int i=0;i<e.length();i++)if(n<names.length&&e.getString(i).equals(names[n]))n++;return n==names.length;}
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){Bundle result=new Bundle();Object tab=null;
        try{
            oracleVideo=asset("rolling-reference.yuv");oracleAudio=asset("rolling-reference.pcm");times=new JSONObject(new String(asset("rolling-reference.json"),StandardCharsets.UTF_8)).getJSONArray("frames");
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(intent);navigate(PAGE);tab=ui(()->field(activity,"activeTab"));attach();
            render=new NativeQuickJsRuntime();demux=new NativeQuickJsRuntime();demux.evaluate(new String(asset("demux.js"),StandardCharsets.UTF_8),"probe-demux.js",3000);
            render.evaluate(new String(asset("media-diagnostic-engine.js"),StandardCharsets.UTF_8),"android-private-media-diagnostic.js",5000);
            int width=Math.round(surface.getWidth()/density()),height=Math.round(surface.getHeight()/density());require(width>=280&&height>=200,"diagnostic viewport CSS");
            show(eval("AuroraAndroid.load("+JSONObject.quote(HTML)+","+width+","+height+","+JSONObject.quote(PAGE)+",true)"));
            JSONObject real=new JSONObject(eval("__auroraMediaProbeEnsure()"));require(real.getString("tag").equals("video")&&real.getBoolean("controls")&&real.getInt("sessions")==1,"actual HTML MediaSession");
            Log.i(TAG,"URL_PROBE "+eval("JSON.stringify({locationBefore:__auroraMediaProbeLocationBefore,location:typeof location,URL:typeof URL,origin:(()=>{try{return new URL(\'http://127.0.0.1:4187/media/index.json\').origin}catch(e){return String(e)}})(),state:JSON.parse(__auroraMediaProbe.state())})"));require("blocked".equals(eval("__auroraMediaProbe.syntheticPlay()"))&&new JSONArray(eval("__auroraMediaProbe.pull()")).length()==0,"non-gesture backend play blocked before HTTP");
            tapVideo(16,148);until(()->player!=null&&player.positionUs()>=250000&&framesPublished>0,"actual HTML controls play/audio/frame",10000);
            JSONObject image=imageCommand(lastList);int color=renderedPixel(image),expectedColor=frameColor;require(colorDiff(color,expectedColor)<=16,"actual native image command pixels "+Integer.toHexString(color)+" expected "+Integer.toHexString(frameColor));require(metric("resolved")>0&&metric("peak")<=3,"capability native resolution");
            result.putString("mediaCapabilityScreenshot",screenshot());
            tapVideo(16,148);until(()->state().getBoolean("paused"),"actual HTML controls pause",3000);long held=player.positionUs();SystemClock.sleep(150);pump();require(player.positionUs()==held,"actual media pause holds audio clock");
            String oldList=lastList,oldToken=imageCommand(oldList).getString("imageId");JSONObject oldSnapshot=snapshot(0);
            // Scrub the actual HTML video control track (x35..179 for width280).
            float targetX=(float)(35+144*4.4/index.durationUs*1e6);tapVideo(targetX,148);until(()->seek==2&&player.positionUs()>4300000&&player.positionUs()<4500000&&state().getBoolean("paused"),"actual HTML scrub seek",12000);
            int rejectedBefore=metric("rejected");show(oldList);renderedPixel(imageCommand(oldList));require(metric("rejected")>rejectedBefore,"stale prior seek native handle refused before draw");require(!apply(oldSnapshot),"stale JS seek snapshot refused");
            paint();JSONObject current=imageCommand(lastList);String newToken=current.getString("imageId");require(!oldToken.equals(newToken),"new epoch opaque identity");
            JSONArray forged=new JSONArray(lastList);for(int i=0;i<forged.length();i++){JSONObject c=forged.getJSONObject(i);if(newToken.equals(c.optString("imageId")))c.put("sourceWidth",161);}
            int before=metric("rejected");show(forged.toString());renderedPixel(current);require(metric("rejected")>before,"out-of-range native command refused");paint();
            // Foreign view cannot use this view-owned registry, even with a valid token.
            boolean foreign=false;try{ui(()->{View other=(View)surfaceClass.getConstructor(android.content.Context.class).newInstance(activity);surfaceClass.getMethod("setDiagnosticMediaRegistry",registryClass).invoke(other,registry);surfaceClass.getMethod("setDisplayListJson",String.class).invoke(other,lastList);other.layout(0,0,320,240);Bitmap b=Bitmap.createBitmap(320,240,Bitmap.Config.ARGB_8888);try{other.draw(new Canvas(b));}finally{b.recycle();}return null;});}catch(Exception e){foreign=e.toString().contains("foreign surface owner");}require(foreign,"foreign view capability rejected");
            tapVideo(16,148);until(()->player.positionUs()>=4580000,"actual HTML resumed after scrub",5000);JSONArray dom=new JSONArray(eval("__auroraMediaProbeDomEvents()"));require(order(dom,"loadstart","loadedmetadata","canplay","play","playing","pause","seeking","seeked","play","playing"),"actual HTML media DOM event order "+dom);
            JSONObject late=snapshot(0);String lastValid=lastList;int heldBefore=metric("held");require(heldBefore>0&&heldBefore<=3,"native frame ring");
            navigate(AWAY);show(eval("AuroraAndroid.load('<p>new document</p>',"+width+","+height+","+JSONObject.quote(AWAY)+",true)"));process();require(player==null&&metric("held")==0&&!apply(late),"actual document replacement closes media and rejects stale snapshot");
            show(lastValid);int prior=metric("rejected");renderedPixel(imageCommand(lastValid));require(metric("rejected")>prior,"closed native handle refused before draw");
            long tabId=((Number)field(tab,"id")).longValue();controls();touch("Open browser tabs");touch("Close browser tab "+tabId);final Object closedTab=tab;await(()->Boolean.TRUE.equals(ui(()->field(closedTab,"closed"))),"actual browser tab closed",5000);
            JSONArray reports=new JSONArray();for(PortableRollingMediaInstrumentation.Oracle o:oracles)reports.put(o.report());
            JSONObject evidence=new JSONObject().put("htmlTag",real.getString("tag")).put("domEvents",dom).put("nativePixel",Integer.toHexString(color)).put("frameOracleColor",Integer.toHexString(expectedColor)).put("framesPublished",framesPublished).put("draws",draws).put("registryPeak",metric("peak")).put("nativeResolved",metric("resolved")).put("nativeRejected",metric("rejected")).put("registryHeldAfterClose",metric("held")).put("decoderGenerations",generations).put("staleSeekRejected",true).put("staleDocumentRejected",true).put("foreignViewRejected",foreign).put("physicalGesture",true).put("syntheticGestureBlocked",true).put("tabClosed",true).put("oracles",reports);
            result.putString("mediaCapability",evidence.toString());Log.i(TAG,"AURORA_NATIVE_MEDIA_CAPABILITY_OK "+evidence);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"native media capability diagnostic failure",e);try{Log.i(TAG,"FINAL_STATE "+state()+" DOM "+eval("__auroraMediaProbeDomEvents()")+" PAGE_ERRORS "+eval("JSON.stringify(AuroraAndroid.getPageErrors())")+" CONSOLE "+eval("JSON.stringify(AuroraAndroid.getPageConsole())"));}catch(Exception ignored){}result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{try{closePlayer();if(http!=null)http.close();if(render!=null)render.close();if(demux!=null)demux.close();if(registry!=null)ui(()->{registryClass.getMethod("close").invoke(registry);if(viewport!=null&&surface!=null)viewport.removeView(surface);return null;});if(activity!=null)runOnMainSync(()->activity.finish());}catch(Exception ignored){}}
    }
}
