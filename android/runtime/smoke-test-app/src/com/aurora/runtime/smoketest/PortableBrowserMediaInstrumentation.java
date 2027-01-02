package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicReference;

public final class PortableBrowserMediaInstrumentation extends Instrumentation {
    private static final String TAG="AuroraBrowserMedia";
    private Activity activity;
    private byte[] asset(String file)throws Exception{
        try(InputStream in=getContext().getAssets().open("native-media/"+file);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"test fixture bound");}return out.toByteArray();
        }
    }
    private static View find(View v,String desc){if(desc.contentEquals(v.getContentDescription()==null?"":v.getContentDescription())&&v.isShown())return v;if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){View hit=find(g.getChildAt(i),desc);if(hit!=null)return hit;}}return null;}
    private View lookup(String desc){AtomicReference<View> hit=new AtomicReference<>();runOnMainSync(()->hit.set(find(activity.getWindow().getDecorView(),desc)));return hit.get();}
    private void touch(View view){require(view!=null,"physical control missing");int[] xy=new int[2];int[] dims=new int[2];runOnMainSync(()->{view.getLocationOnScreen(xy);dims[0]=view.getWidth();dims[1]=view.getHeight();});require(dims[0]>0&&dims[1]>0,"physical control geometry");float x=xy[0]+dims[0]/2f,y=xy[1]+dims[1]/2f;long t=SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(t,t,MotionEvent.ACTION_DOWN,x,y,0),up=MotionEvent.obtain(t,t+50,MotionEvent.ACTION_UP,x,y,0);try{sendPointerSync(down);sendPointerSync(up);}finally{down.recycle();up.recycle();}waitForIdleSync();}
    private void touch(String desc){touch(lookup(desc));}
    interface Check{boolean ok()throws Exception;}
    private void await(Check check,String reason,long ms)throws Exception{long until=SystemClock.elapsedRealtime()+ms;while(SystemClock.elapsedRealtime()<until){if(check.ok())return;SystemClock.sleep(30);}throw new AssertionError("timeout "+reason);}
    private void controls(){if(lookup("Web address")==null)touch("Open browser controls");require(lookup("Web address")!=null,"actual browser controls visible");}
    private void navigate(String url)throws Exception{
        controls();EditText address=(EditText)lookup("Web address");runOnMainSync(()->address.setText(url));touch("Load the HTTP or HTTPS address with Aurora");
        await(()->{AtomicReference<String> observed=new AtomicReference<>("");runOnMainSync(()->{try{Object tab=NativeBrowserMediaHost.field(activity,"activeTab");observed.set(String.valueOf(NativeBrowserMediaHost.field(tab,"status")));}catch(Exception e){observed.set(e.toString());}});return observed.get().equals("Aurora rendered "+url);},"actual Aurora navigation "+url,15000);
    }
    private NativeBrowserMediaHost attach(String bridge,NativeBrowserMediaHost.OracleFactory oracles)throws Exception{
        AtomicReference<NativeBrowserMediaHost> host=new AtomicReference<>();AtomicReference<Throwable> error=new AtomicReference<>();runOnMainSync(()->{try{host.set(new NativeBrowserMediaHost(activity,bridge,oracles));}catch(Throwable e){error.set(e);}});
        if(error.get() instanceof Error)throw (Error)error.get();if(error.get()!=null)throw (Exception)error.get();return host.get();
    }
    private static boolean order(List<String> events,String... expected){int at=0;for(String e:events)if(at<expected.length&&e.equals(expected[at]))at++;return at==expected.length;}
    private void healthy(NativeBrowserMediaHost h){require(h.failure.isEmpty(),"host failure "+h.failure);}
    private JSONObject snapshot(NativeBrowserMediaHost h)throws Exception{return new JSONObject().put("events",new JSONArray(h.events())).put("positionUs",h.positionUs).put("peakFrames",h.peakFrames).put("peakPcmTicks",h.peakPcmTicks).put("decoderGenerations",h.decoderGenerations).put("visibleDraws",h.screenshotsDrawn).put("canceledTransfers",h.canceledTransfers).put("staleRejected",h.staleRejected).put("released",h.released);}
    private String screenshot()throws Exception{Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"actual browser screenshot");try{Bitmap tiny=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream enc=new ByteArrayOutputStream()){require(tiny.compress(Bitmap.CompressFormat.PNG,100,enc),"screenshot encode");return Base64.encodeToString(enc.toByteArray(),Base64.NO_WRAP);}finally{if(tiny!=shot)tiny.recycle();}}finally{shot.recycle();}}
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){Bundle result=new Bundle();NativeBrowserMediaHost one=null,two=null;
        try{
            String bridge=new String(asset("demux.js"),StandardCharsets.UTF_8);byte[] yuv=asset("rolling-reference.yuv"),pcm=asset("rolling-reference.pcm");JSONArray times=new JSONObject(new String(asset("rolling-reference.json"),StandardCharsets.UTF_8)).getJSONArray("frames");
            List<PortableRollingMediaInstrumentation.Oracle> oracles=new ArrayList<>();
            NativeBrowserMediaHost.OracleFactory factory=tick->{PortableRollingMediaInstrumentation.Oracle o=new PortableRollingMediaInstrumentation.Oracle(yuv,pcm,times,tick);synchronized(oracles){oracles.add(o);}return o;};
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(intent);waitForIdleSync();
            navigate(NativeBrowserMediaHost.PAGE);one=attach(bridge,factory);final NativeBrowserMediaHost h=one;
            runOnMainSync(()->h.play.performClick());SystemClock.sleep(150);require(h.state.equals("idle")&&h.decoderGenerations==0&&!h.physicalGestureSeen&&h.events().contains("gesture-required"),"synthetic performClick must not start playback");
            touch(h.play);await(()->h.positionUs>=250000&&h.screenshotsDrawn>0,"physical gesture actual native audio and visible Canvas",12000);healthy(h);
            touch(h.pause);await(()->h.state.equals("paused"),"physical pause",3000);long held=h.positionUs;SystemClock.sleep(140);require(h.positionUs==held,"paused media clock");
            touch(h.play);await(()->h.partialPending,"actual partial segment",5000);
            touch(h.forward);await(()->h.events().contains("seeked")&&h.positionUs>=4580000&&h.decoderGenerations==2,"physical forward seek",10000);healthy(h);require(h.staleRejected,"old partial media request rejected");
            touch(h.pause);await(()->h.state.equals("paused"),"pause after forward seek",3000);
            touch(h.backward);await(()->h.decoderGenerations==3&&h.state.equals("paused")&&h.positionUs==2400000,"physical paused backward seek",10000);healthy(h);
            touch(h.play);await(()->h.positionUs>=2580000,"resume from backward seek",5000);healthy(h);result.putString("browserMediaScreenshot",screenshot());
            navigate("http://127.0.0.1:4187/media/navigation.html");await(()->h.released,"actual navigation disposes media",5000);healthy(h);
            List<String> ev=h.events();require(order(ev,"gesture-required","loadstart","loadedmetadata","canplay","play","playing","pause","play","seeking","seeked","playing","pause","seeking","seeked","play","emptied"),"host event ordering "+ev);
            int count=ev.size();SystemClock.sleep(150);require(h.events().size()==count,"no stale post-navigation host events");
            boolean denied=false;try{attach(bridge,factory);}catch(AssertionError e){denied=true;}require(denied,"unauthorized actual document refused host attachment");
            navigate(NativeBrowserMediaHost.PAGE);two=attach(bridge,factory);final NativeBrowserMediaHost t=two;
            touch(t.play);await(()->t.positionUs>=250000&&t.partialPending,"new tab playback partial segment",12000);healthy(t);
            long tabId=((Number)NativeBrowserMediaHost.field(t.tab,"id")).longValue();
            controls();touch("Open browser tabs");touch("Close browser tab "+tabId);
            await(()->t.released,"actual browser tab-close disposes session",6000);healthy(t);require(Boolean.TRUE.equals(NativeBrowserMediaHost.field(t.tab,"closed"))&&t.canceledTransfers>=1,"actual tab closed and partial HTTP canceled");
            JSONArray results=new JSONArray();synchronized(oracles){for(PortableRollingMediaInstrumentation.Oracle o:oracles)results.put(o.report());}
            require(results.length()==4,"four actual decoder generations");
            JSONObject evidence=new JSONObject().put("navigation",snapshot(h)).put("tabClose",snapshot(t)).put("unauthorizedDocumentRefused",denied).put("syntheticGestureBlocked",true).put("physicalPlayVerified",h.physicalGestureSeen&&t.physicalGestureSeen).put("oracles",results);
            result.putString("nativeBrowserMedia",evidence.toString());Log.i(TAG,"AURORA_NATIVE_BROWSER_MEDIA_HOST_OK "+evidence);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"browser-visible native host failure",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{if(one!=null)one.close();if(two!=null)two.close();if(activity!=null)runOnMainSync(()->activity.finish());}}
}
