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
public final class PortablePageLoaderMediaInstrumentation extends Instrumentation {
    private static final String TAG="AuroraPageLoaderMedia",PAGE=NativeBrowserMediaHost.PAGE,AWAY="http://127.0.0.1:4187/media/navigation.html";
    private Activity activity;
    private boolean workerMode;
    private static final class PingProbe {
        final JSONArray uiMs=new JSONArray(),ownerMs=new JSONArray();volatile Throwable failure;Thread thread;
    }
    private PingProbe startPings(Object loader)throws Exception{
        PingProbe probe=new PingProbe();java.lang.reflect.Method ping=loader.getClass().getMethod("diagnosticOwnerPing",Runnable.class);ping.setAccessible(true);
        probe.thread=new Thread(()->{try{
            android.os.Handler main=new android.os.Handler(android.os.Looper.getMainLooper());
            for(int i=0;i<16;i++){
                long start=SystemClock.elapsedRealtimeNanos();java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
                main.post(()->{try{probe.uiMs.put((SystemClock.elapsedRealtimeNanos()-start)/1e6);ping.invoke(loader,(Runnable)()->{try{probe.ownerMs.put((SystemClock.elapsedRealtimeNanos()-start)/1e6);}catch(Throwable e){probe.failure=e;}finally{done.countDown();}});}catch(Throwable e){probe.failure=e;done.countDown();}});
                if(!done.await(8,java.util.concurrent.TimeUnit.SECONDS))throw new AssertionError("owner ping deadline");
                if(probe.failure!=null)throw new IllegalStateException(probe.failure);
                SystemClock.sleep(25);
            }
        }catch(Throwable e){probe.failure=e;}},"AuroraMediaMeasurement");
        probe.thread.start();return probe;
    }
    private JSONObject finishPings(PingProbe p)throws Exception{p.thread.join(15000);require(!p.thread.isAlive()&&p.failure==null&&p.ownerMs.length()==16,"matched owner ping samples "+p.failure);return new JSONObject().put("uiMs",p.uiMs).put("ownerMs",p.ownerMs);}
    private static int pss(){android.os.Debug.MemoryInfo info=new android.os.Debug.MemoryInfo();android.os.Debug.getMemoryInfo(info);return info.getTotalPss();}
    private static int mediaWorkers(){int n=0;for(Thread t:Thread.getAllStackTraces().keySet())if(t.isAlive()&&t.getName().equals("AuroraMediaDocumentWorker"))n++;return n;}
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
    private Object owner(Object tab)throws Exception{return ui(()->field(field(tab,"pageLoader"),"diagnosticMedia"));}
    private View surface(Object tab)throws Exception{return (View)ui(()->field(tab,"surfaceView"));}
    private JSONObject status(Object owner)throws Exception{JSONObject value=(JSONObject)ui(()->owner.getClass().getMethod("diagnostics").invoke(owner));require(value.getString("error").isEmpty(),"PageLoader media failure "+value);return value;}
    private void navigate(String url)throws Exception{controls();EditText e=(EditText)lookup("Web address");require(e!=null,"actual address control");runOnMainSync(()->e.setText(url));touch("Load the HTTP or HTTPS address with Aurora");await(()->("Aurora rendered "+url).equals(ui(()->field(field(activity,"activeTab"),"status"))),"actual PageLoader rendered "+url,15000);}
    private void videoTap(View surface,float x,float y)throws Exception{float d=activity.getResources().getDisplayMetrics().density;pointer(surface,x*d,y*d);}
    private Object display(View v)throws Exception{return ui(()->field(v,"displayList"));}
    private Object mediaCommand(Object display)throws Exception{for(Object c:(List<?>)display.getClass().getMethod("commands").invoke(display)){String id=(String)c.getClass().getField("imageId").get(c);if(id!=null&&id.startsWith("f00d"))return c;}return null;}
    private String token(Object c)throws Exception{return c==null?"":(String)c.getClass().getField("imageId").get(c);}
    private int pixel(View surface,Object cmd)throws Exception{
        Class<?> cls=cmd.getClass();float d=activity.getResources().getDisplayMetrics().density;int x=Math.round((cls.getField("x").getFloat(cmd)+30.5f/160*cls.getField("width").getFloat(cmd))*d),y=Math.round((cls.getField("y").getFloat(cmd)+30.5f/96*cls.getField("height").getFloat(cmd))*d);
        return ((Number)ui(()->{Bitmap b=Bitmap.createBitmap(surface.getWidth(),surface.getHeight(),Bitmap.Config.ARGB_8888);try{surface.draw(new Canvas(b));return b.getPixel(x,y);}finally{b.recycle();}})).intValue();
    }
    private void setDisplay(View v,Object display)throws Exception{ui(()->{v.getClass().getMethod("setDisplayList",display.getClass()).invoke(v,display);return null;});}
    private static int colorDiff(int a,int b){return Math.max(Math.abs((a&255)-(b&255)),Math.max(Math.abs((a>>8&255)-(b>>8&255)),Math.abs((a>>16&255)-(b>>16&255))));}
    private String screenshot()throws Exception{Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"actual browser screenshot");try{Bitmap tiny=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream out=new ByteArrayOutputStream()){require(tiny.compress(Bitmap.CompressFormat.PNG,100,out),"screenshot PNG");return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);}finally{if(tiny!=shot)tiny.recycle();}}finally{shot.recycle();}}
    private static boolean order(JSONArray a,String... names)throws Exception{int i=0;for(int n=0;n<a.length();n++)if(i<names.length&&a.getString(n).equals(names[i]))i++;return i==names.length;}
    @Override public void onCreate(Bundle args){super.onCreate(args);workerMode="true".equals(args.getString("worker"));start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            Class<?> cls=getTargetContext().getClassLoader().loadClass("dev.aurora.browser.DiagnosticPageMediaOwner");cls.getField("ENABLED").setBoolean(null,true);cls.getField("WORKER").setBoolean(null,workerMode);
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(intent);
            navigate(PAGE);Object firstTab=tab(),first=owner(firstTab);View firstSurface=surface(firstTab);
            await(()->first!=null&&status(first).getBoolean("activatedReady"),"initial visible document media activation",5000);Log.i(TAG,"INITIAL_PAGELOADER enabled="+cls.getField("ENABLED").getBoolean(null)+" owner="+(first==null?"null":status(first))+" visible="+ui(()->field(field(firstTab,"pageLoader"),"pageVisible"))+" activeTab="+ui(()->field(firstTab,"address")));require(first!=null&&status(first).getBoolean("guestPrivate")&&status(first).getInt("decoderGenerations")==0,"normal PageLoader private bridge and no preload activation");
            int pssBefore=pss();Object loader=ui(()->field(firstTab,"pageLoader"));PingProbe startupPings=startPings(loader);long startup=SystemClock.elapsedRealtime();
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=250000&&status(first).getInt("nativeResolved")>0,"actual BrowserTab video playback",12000);
            long startupMs=SystemClock.elapsedRealtime()-startup;int pssPlaying=pss(),workersPlaying=mediaWorkers();require(workersPlaying==(workerMode?1:0),"exact active worker ownership");JSONObject startupLatency=finishPings(startupPings);
            videoTap(firstSurface,16,148);await(()->status(first).getString("state").equals("paused"),"actual BrowserTab pause",5000);long held=status(first).getLong("positionUs");SystemClock.sleep(180);require(status(first).getLong("positionUs")==held,"paused native source clock");
            await(()->token(mediaCommand(display(firstSurface))).equals(status(first).getString("frameId")),"actual native display list capability",3000);
            Object oldDisplay=display(firstSurface),oldCmd=mediaCommand(oldDisplay);int actualPixel=pixel(firstSurface,oldCmd),expected=status(first).getInt("frameColor");require(colorDiff(actualPixel,expected)<=16,"normal PageLoader actual native pixel");
            result.putString("pageLoaderScreenshot",screenshot());
            // Exact controlled 4.4s scrub through actual HTML controls.
            PingProbe seekPings=startPings(loader);long seekStart=SystemClock.elapsedRealtime();videoTap(firstSurface,140.193f,148);await(()->status(first).getInt("decoderGenerations")==2&&status(first).getString("state").equals("paused")&&status(first).getLong("positionUs")>4300000&&status(first).getLong("positionUs")<4500000,"actual BrowserTab seek",10000);
            long seekMs=SystemClock.elapsedRealtime()-seekStart;JSONObject seekLatency=finishPings(seekPings);
            await(()->!token(mediaCommand(display(firstSurface))).isEmpty()&&!token(mediaCommand(display(firstSurface))).equals(token(oldCmd)),"new seek token",3000);
            Object newDisplay=display(firstSurface);int refused=status(first).getInt("nativeRejected");setDisplay(firstSurface,oldDisplay);pixel(firstSurface,oldCmd);require(status(first).getInt("nativeRejected")>refused,"stale seek display capability refused");setDisplay(firstSurface,newDisplay);
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=4580000,"actual BrowserTab resumed seek",5000);
            JSONObject beforeNav=status(first);require(order(beforeNav.getJSONArray("domEvents"),"loadstart","loadedmetadata","canplay","play","playing","pause","seeking","seeked","play","playing"),"real HTML DOM event order "+beforeNav);
            Object staleDoc=display(firstSurface);Object staleCmd=mediaCommand(staleDoc);int staleExpected=pixel(firstSurface,staleCmd);
            navigate(AWAY);await(()->status(first).getBoolean("released")&&status(first).getInt("held")==0&&mediaWorkers()==0,"normal PageLoader navigation releases",5000);
            int oldFrames=status(first).getInt("framesPublished");SystemClock.sleep(180);require(status(first).getInt("framesPublished")==oldFrames,"no old-generation callbacks");
            Object away=display(firstSurface);setDisplay(firstSurface,staleDoc);int stalePixel=pixel(firstSurface,staleCmd);require(colorDiff(stalePixel,staleExpected)>16,"closed document capability cannot draw");setDisplay(firstSurface,away);
            JSONObject navReleased=status(first);
            // Real new load in same browser tab; a partial transfer is pending
            // when a physical New Tab action deactivates this owner.
            navigate(PAGE);await(()->status(first).getBoolean("activatedReady")&&status(first).getString("state").equals("idle")&&!status(first).getBoolean("released"),"new PageLoader media owner",5000);
            videoTap(firstSurface,16,148);await(()->status(first).getLong("positionUs")>=250000&&status(first).getBoolean("partialPending"),"actual pending partial segment",12000);
            Object foreignDisplay=display(firstSurface),foreignCmd=mediaCommand(foreignDisplay);require(foreignCmd!=null,"old tab actual native frame");int foreignExpected=pixel(firstSurface,foreignCmd);long firstId=((Number)field(firstTab,"id")).longValue();
            controls();touch("Open browser tabs");touch("New browser tab");Object secondTab=tab();require(secondTab!=firstTab,"actual tab switch");
            await(()->status(first).getBoolean("released")&&status(first).getInt("held")==0&&status(first).getInt("canceled")>=1&&mediaWorkers()==0,"tab-hidden cancellation and decoder release",6000);
            View foreignSurface=surface(secondTab);Object foreignOriginal=display(foreignSurface);setDisplay(foreignSurface,foreignDisplay);int foreignPixel=pixel(foreignSurface,foreignCmd);require(colorDiff(foreignPixel,foreignExpected)>16,"foreign actual tab cannot draw old native handle");setDisplay(foreignSurface,foreignOriginal);
            JSONObject hidden=status(first);int hFrames=hidden.getInt("framesPublished");controls();touch("Open browser tabs");touch("Select browser tab "+firstId);SystemClock.sleep(250);require(status(first).getBoolean("released")&&status(first).getInt("framesPublished")==hFrames,"returning hidden tab does not autoplay/restart");
            controls();touch("Open browser tabs");touch("Close browser tab "+firstId);await(()->Boolean.TRUE.equals(ui(()->field(firstTab,"closed"))),"actual browser tab close",5000);require(status(first).getBoolean("released"),"tab closed native resources");
            Object secondOwner=owner(secondTab);navigate(AWAY);require(!status(secondOwner).getBoolean("everActivated"),"non-owned document cannot activate native media factory");
            require(mediaWorkers()==0,"no worker leak");if(workerMode){require(hidden.getInt("workerStarts")==2&&hidden.getInt("workerStops")==2&&hidden.getInt("workerQueuePeak")<=1&&hidden.getInt("workerReplyPeak")<=17&&hidden.getInt("workerBatches")>0&&hidden.getBoolean("staleReplayVerified"),"worker lifecycle bounds "+hidden);}
            JSONObject evidence=new JSONObject().put("workerMode",workerMode).put("startupMs",startupMs).put("seekMs",seekMs).put("startupLatency",startupLatency).put("seekLatency",seekLatency).put("pssBeforeKiB",pssBefore).put("pssPlayingKiB",pssPlaying).put("pssAfterKiB",pss()).put("workersPlaying",workersPlaying).put("workersAfter",mediaWorkers()).put("beforeNavigation",beforeNav).put("navigationRelease",navReleased).put("tabHidden",hidden).put("tabClosed",true).put("nativePixel",Integer.toHexString(actualPixel)).put("oraclePixel",Integer.toHexString(expected)).put("staleDocumentDrawRefused",true).put("foreignTabDrawRefused",true).put("staleSeekDrawRefused",true).put("guestPrivate",true).put("nonOwnedDocumentRefused",true).put("normalPageLoaderPath",true);
            result.putString("pageLoaderMedia",evidence.toString());Log.i(TAG,"AURORA_NORMAL_PAGELOADER_MEDIA_OK "+evidence);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"normal PageLoader diagnostic media failure",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{if(activity!=null)runOnMainSync(()->activity.finish());}
    }
}
