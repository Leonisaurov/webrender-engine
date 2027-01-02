package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Rect;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.Handler;
import android.os.Looper;
import android.os.Debug;
import android.view.MotionEvent;
import android.view.InputDevice;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Spinner;
import android.widget.SeekBar;
import android.widget.ListPopupWindow;
import android.widget.ListView;
import android.widget.TextView;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Drives the installed native shell from its overflow menu, not the engine in isolation. */
public final class AuroraLabInstrumentation extends Instrumentation {
    private static final String PACKAGE = "dev.aurora.browser";
    private String suite="regular";
    private final Handler uiHandler=new Handler(Looper.getMainLooper());
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        suite=arguments==null?"regular":arguments.getString("suite","regular");
        phase("create:"+suite);
        start();
    }
    private boolean actualClipboardWindowVisible(android.app.UiAutomation automation)throws Exception{
        boolean clipboard=false,hasSurface=false,viewVisible=false;
        android.os.ParcelFileDescriptor pipe=automation.executeShellCommand("dumpsys window windows");
        try(java.io.BufferedReader reader=new java.io.BufferedReader(new java.io.InputStreamReader(new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipe)))){
            for(String line;(line=reader.readLine())!=null;){
                if(line.trim().startsWith("Window #")){
                    if(clipboard&&hasSurface&&viewVisible)return true;
                    clipboard=line.contains("ClipboardOverlay");hasSurface=false;viewVisible=false;
                }else if(clipboard){
                    if(line.contains("isOnScreen=true")||line.contains("isVisible=true"))return true;
                    if(line.contains("mHasSurface=true"))hasSurface=true;
                    if(line.contains("mViewVisibility=0x0"))viewVisible=true;
                }
            }
        }
        return clipboard&&hasSurface&&viewVisible;
    }
    private void dismissContextClipboardOverlay(Activity owner)throws Exception{
        android.app.UiAutomation automation=getUiAutomation();
        android.accessibilityservice.AccessibilityServiceInfo service=automation.getServiceInfo();
        int flags=service.flags;
        service.flags|=android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS|android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
        automation.setServiceInfo(service);
        boolean seen=false,dismissed=false;
        try{
            SystemClock.sleep(500); // wait for the real SystemUI notification window to surface
            long deadline=SystemClock.uptimeMillis()+16000;
            // Clipboard confirmation belongs to SystemUI, not Aurora. Never
            // route a targeted app input into this separate UID's window.
            while(SystemClock.uptimeMillis()<deadline){
                android.view.accessibility.AccessibilityWindowInfo overlay=null;
                android.view.accessibility.AccessibilityNodeInfo root=null;
                for(android.view.accessibility.AccessibilityWindowInfo window:automation.getWindows()){
                    android.view.accessibility.AccessibilityNodeInfo candidate=window.getRoot();
                    String title=String.valueOf(window.getTitle());
                    if(title.contains("ClipboardOverlay")||
                        candidate!=null&&"com.android.systemui".contentEquals(candidate.getPackageName())
                        &&(candidate.findAccessibilityNodeInfosByViewId("com.android.systemui:id/clipboard_preview").size()>0||
                           candidate.findAccessibilityNodeInfosByViewId("com.android.systemui:id/dismiss_button").size()>0)){
                        overlay=window;root=candidate;break;
                    }
                }
                if(overlay==null){
                    if(actualClipboardWindowVisible(automation)){seen=true;SystemClock.sleep(200);continue;}
                    if(seen)phase("context-system-clipboard-overlay-gone:"+ (dismissed?"physical-dismiss":"expiry"));
                    break;
                }
                seen=true;
                if(root!=null&&!dismissed){
                    java.util.List<android.view.accessibility.AccessibilityNodeInfo> nodes=root.findAccessibilityNodeInfosByViewId("com.android.systemui:id/dismiss_button");
                    for(android.view.accessibility.AccessibilityNodeInfo node:nodes){
                        if(!node.isVisibleToUser()||!node.isClickable())continue;
                        Rect b=new Rect(),windowBounds=new Rect();node.getBoundsInScreen(b);overlay.getBoundsInScreen(windowBounds);
                        if(b.isEmpty()||!windowBounds.contains(b))continue;
                        long time=SystemClock.uptimeMillis();
                        MotionEvent down=MotionEvent.obtain(time,time,MotionEvent.ACTION_DOWN,b.centerX(),b.centerY(),0);
                        MotionEvent up=MotionEvent.obtain(time,time+50,MotionEvent.ACTION_UP,b.centerX(),b.centerY(),0);
                        try{down.setSource(InputDevice.SOURCE_TOUCHSCREEN);up.setSource(InputDevice.SOURCE_TOUCHSCREEN);require(automation.injectInputEvent(down,true),"Physical SystemUI dismiss down");SystemClock.sleep(50);require(automation.injectInputEvent(up,true),"Physical SystemUI dismiss up");dismissed=true;}finally{down.recycle();up.recycle();}
                        break;
                    }
                }
                SystemClock.sleep(150);
            }
            require(SystemClock.uptimeMillis()<deadline,"Clipboard overlay did not disappear");
            waitForUi("Aurora focused after SystemUI clipboard overlay",()->owner.getWindow().getDecorView().hasWindowFocus()&&!owner.isFinishing()&&!owner.isDestroyed());
        }finally{service.flags=flags;automation.setServiceInfo(service);}
    }
    private float[] contextPoint(Activity owner,View surface,float x,float y){
        waitForUi("Context native surface and window focused",()->owner.getWindow().getDecorView().hasWindowFocus()&&surface.isShown()&&surface.getWidth()>100&&surface.getHeight()>200);
        onMainBounded(()->((android.view.inputmethod.InputMethodManager)owner.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(surface.getWindowToken(),0));
        waitForUi("Native IME fully dismissed",()->{android.view.WindowInsets i=surface.getRootWindowInsets();return i!=null&&!i.isVisible(android.view.WindowInsets.Type.ime())&&owner.getWindow().getDecorView().hasWindowFocus();});
        SystemClock.sleep(300);
        final Rect b=new Rect();onMainBounded(()->setScreenBounds(surface,b));
        float d=owner.getResources().getDisplayMetrics().density;
        require(x*d<b.width()&&y*d<b.height(),"Context fixture point inside viewport: "+b);
        return new float[]{b.left+x*d,b.top+y*d};
    }
    private void longPressContext(float x,float y){
        require(Float.isFinite(x)&&Float.isFinite(y),"Finite measured context target");
        long down=SystemClock.uptimeMillis();
        MotionEvent e=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0);
        try{e.setSource(InputDevice.SOURCE_TOUCHSCREEN);sendPointerSync(e);}finally{e.recycle();}
        SystemClock.sleep(android.view.ViewConfiguration.getLongPressTimeout()+150);
        e=MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,x,y,0);
        try{e.setSource(InputDevice.SOURCE_TOUCHSCREEN);sendPointerSync(e);}finally{e.recycle();}
    }
    private void contextRow(String label){
        android.view.accessibility.AccessibilityNodeInfo n=awaitDialogNode(getUiAutomation(),label,true);
        Rect bounds=new Rect();n.getBoundsInScreen(bounds);require(bounds.width()>0&&bounds.height()>0,"Measured context row");
        touchScreen(bounds.centerX(),bounds.centerY());n.recycle();
    }
    private boolean contextHas(String label){
        return findDialogNode(getUiAutomation().getRootInActiveWindow(),label,true)!=null;
    }
    private void contextScreenshot(String name)throws Exception{
        android.graphics.Bitmap image=getUiAutomation().takeScreenshot();require(image!=null,"Actual context screenshot");
        java.io.ByteArrayOutputStream png=new java.io.ByteArrayOutputStream();
        require(image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,png),"Encode context screenshot");
        android.os.ParcelFileDescriptor[] pipes=getUiAutomation().executeShellCommandRw("dd of=/data/local/tmp/aurora-dark-"+name+".png");
        try(java.io.OutputStream out=new android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipes[1])){out.write(png.toByteArray());}
        try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipes[0])){while(in.read()!=-1){}}
    }
    private String contextClipboard(Activity owner){
        final String[] value={""};
        onMainBounded(()->{
          android.content.ClipboardManager clipboard=(android.content.ClipboardManager)owner.getSystemService(android.content.Context.CLIPBOARD_SERVICE);
          android.content.ClipData clip=clipboard.getPrimaryClip();
          if(clip!=null&&clip.getItemCount()>0)value[0]=String.valueOf(clip.getItemAt(0).getText());
        });return value[0];
    }
    private void runPageSourceSuite(){
        Bundle result=new Bundle();Activity owner=null;int code=Activity.RESULT_CANCELED;
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        try(java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"))){
            String root="http://127.0.0.1:"+server.getLocalPort();
            java.util.concurrent.atomic.AtomicInteger loads=new java.util.concurrent.atomic.AtomicInteger(),next=new java.util.concurrent.atomic.AtomicInteger();
            StringBuilder padded=new StringBuilder();
            for(int i=0;i<90;i++)padded.append("<!-- ordinary source comment "+i+" -->\n");
            final String page="<!doctype html>\n<html><head><meta charset='utf-8'><style>body{margin:0}p{position:absolute;left:12px;top:230px;width:220px;height:35px;margin:0;background:#123456}p[data-state='changed']{background:#ff0000}</style>\n<script type='text/plain'>literal <tag> & text</script>\n</head><body><h1>Source fixture</h1><p id='context-target' title='long attribute "+new String(new char[320]).replace((char)0,'x')+"'>Context plain</p>\n"+padded+"<!-- FINAL_SOURCE_MARKER -->\n</body></html>";
            final String second="<!doctype html>\n<h1>Second source document</h1>\n";
            Thread host=localFixtureHost(server,stopped,path->{
                if("/page".equals(path)){loads.incrementAndGet();return new LocalReply("text/html",page);}
                if("/next".equals(path)){next.incrementAndGet();return new LocalReply("text/html",second);}
                return null;
            });
            try {
                owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                final Activity activity=owner;
                View surface=view(owner,"Native Android Canvas surface",View.class);
                waitForSurface(surface,"Local HTML fixture",15);
                navigateNative(owner,root+"/page","Source fixture");
                float[] point=contextPoint(activity,surface,55,244);
                longPressContext(point[0],point[1]);contextRow("Inspeccionar elemento");waitElementTree(activity);
                waitForUi("Source fixture actual selected paragraph",()->selectedStyle(activity)!=null&&"p".equals(selectedStyle(activity).optJSONObject("selected").optString("tag")));
                Button edit=view(activity,"Edit selected DOM node",Button.class);
                String before=computedStyle(activity,"background-color");
                openDomMenu(activity,edit);domRow("Añadir atributo");domField("DOM edit name","data-state");domField("DOM edit value","changed");domRow("Aplicar");
                waitForUi("Source fixture actual DOM changed",()->!before.equals(computedStyle(activity,"background-color")));
                tapView(view(activity,"Close Aurora DevTools",Button.class));
                waitForUi("Page owns window after editor",()->activity.getWindow().getDecorView().hasWindowFocus());
                tapOverflow(activity,"Ver código fuente",PACKAGE+".PageSource");
                android.view.accessibility.AccessibilityNodeInfo source=awaitDialogNode(getUiAutomation(),"HTML recibido",false);
                require(page.contentEquals(source.getText()),"Exact original decoded HTML must be unchanged after DOM edit");
                require(loads.get()==1&&next.get()==0,"Viewing original source must not re-fetch a document");
                contextScreenshot("source-original");
                final android.app.AlertDialog dialog=(android.app.AlertDialog)reflectedField(activity,"sourceDialog");
                View decor=dialog.getWindow().getDecorView();
                EditText findText=find(decor,"Buscar en el código fuente",EditText.class);
                Button findButton=find(decor,"Buscar siguiente coincidencia",Button.class);
                TextView sourceText=find(decor,"HTML recibido",TextView.class);
                TextView searchStatus=find(decor,"Estado de búsqueda del código fuente",TextView.class);
                android.widget.ScrollView sourceScroll=find(decor,"Desplazamiento del código fuente",android.widget.ScrollView.class);
                Button copy=find(decor,"Copiar selección o coincidencia del código fuente",Button.class);
                require(findText!=null&&findButton!=null&&sourceText!=null&&sourceScroll!=null&&copy!=null&&searchStatus!=null,"Actual source dialog controls available");
                require(sourceText.isTextSelectable()&&page.contentEquals(sourceText.getText()),"Inert original text is selectable");
                tapView(findText);
                onMainBounded(()->findText.setText("FINAL_SOURCE_MARKER"));
                tapView(findButton);
                int marker=page.indexOf("FINAL_SOURCE_MARKER");
                waitForUi("Actual find marker scrolled and selected",()->sourceScroll.getScrollY()>0&&
                    searchStatus.getText().toString().contains("Coincidencia en "+(marker+1))&&
                    sourceText.getSelectionStart()==marker&&sourceText.getSelectionEnd()==marker+"FINAL_SOURCE_MARKER".length());
                tapView(copy);
                waitForUi("Actual selected source copied",()->"FINAL_SOURCE_MARKER".equals(contextClipboard(activity)));
                contextScreenshot("source-find");
                long overlayDeadline=SystemClock.uptimeMillis()+20000;
                while(actualClipboardWindowVisible(getUiAutomation())&&SystemClock.uptimeMillis()<overlayDeadline)SystemClock.sleep(200);
                require(!actualClipboardWindowVisible(getUiAutomation()),"Clipboard confirmation must clear before source close");
                contextRow("Cerrar");
                navigateNative(activity,root+"/next","Second source document");
                tapOverflow(activity,"Ver código fuente",PACKAGE+".PageSource");
                source=awaitDialogNode(getUiAutomation(),"HTML recibido",false);
                require(second.contentEquals(source.getText())&&loads.get()==1&&next.get()==1,"New navigation replaces original text without extra fetch");
                contextRow("Cerrar");
                waitForUi("Source dialog closed",()->activity.getWindow().getDecorView().hasWindowFocus());
                openTabs(activity);tapMeasuredTabAction(activity,"New browser tab");
                waitForUi("New tab native surface",()->view(activity,"Native Android Canvas surface",View.class)!=surface);
                waitForSurface(view(activity,"Native Android Canvas surface",View.class),"Local HTML fixture",15);
                tapOverflow(activity,"Ver código fuente",PACKAGE+".PageSource");
                source=awaitDialogNode(getUiAutomation(),"HTML recibido",false);
                require(!String.valueOf(source.getText()).contains("Second source document"),"New tab cannot expose old tab source");
                contextRow("Cerrar");
                phase("AURORA_ANDROID_PAGE_SOURCE_OK exact decoded markup, DOM mutation, explicit copy/find, new document/tab and zero source refetch");
                result.putString("result","AURORA_ANDROID_PAGE_SOURCE_OK");code=Activity.RESULT_OK;
            }finally{stopped.set(true);server.close();host.join(1000);}
        }catch(Throwable failure){result.putString("failure",android.util.Log.getStackTraceString(failure));}
        finally{if(owner!=null){Activity activity=owner;onMainBounded(activity::finish);}finish(code,result);}
    }
    private void runContextMenuSuite(boolean domOnly){
        Bundle result=new Bundle();Activity owner=null;int code=Activity.RESULT_CANCELED;
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        try(java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"))){
            String root="http://127.0.0.1:"+server.getLocalPort();
            java.util.concurrent.atomic.AtomicInteger next=new java.util.concurrent.atomic.AtomicInteger();
            String page="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><style>html,body{margin:0;font:16px sans-serif;background:white;color:black}a,input,p{position:absolute;left:12px;box-sizing:border-box;margin:0;height:35px;width:220px}a{top:50px}input{top:100px}input[type=password]{top:155px}p{top:230px;background:#123456}p[data-state='changed']{background:#ff0000}a:last-child{top:280px}</style><h1>Context fixture</h1><a href='/next'>Context link</a><input value='sample text' /><input type='password' value='fixture-private' /><p id='context-target' style='width:220px'>Context plain</p><a href='javascript:void(0)'>Unsafe link</a>";
            final String fixture=domOnly?page+"<div style='position:absolute;left:240px;top:230px;width:24px;height:35px;background:#123456'></div><div style='position:absolute;left:270px;top:230px;width:24px;height:35px;background:#ff0000'></div><img id='fixture-logo-long-segment0-long-segment1-long-segment2-long-segment3-long-segment4-long-segment5-long-segment6-long-segment7-long-segment8-long-segment9' class='fixture image' style='position:absolute;left:20px;top:310px' width='20' height='20' src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=' title='A full final attribute'>":page;
            Thread host=localFixtureHost(server,stopped,path->{
                if("/page".equals(path))return new LocalReply("text/html",fixture);
                if("/next".equals(path)){next.incrementAndGet();return new LocalReply("text/html","<h1>Context destination</h1>");}
                return null;
            });
            try{
                owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
                waitForSurface(surface,"Local HTML fixture",15);
                navigateNative(owner,root+"/page","Context fixture");
                Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(surface.getWindowToken(),0));
                if(domOnly){
                    float[] plain=contextPoint(activity,surface,55,244);
                    longPressContext(plain[0],plain[1]);contextRow("Inspeccionar elemento");
                    waitElementTree(activity);
                    waitForUi("Actual selected DOM fixture paragraph",()->selectedStyle(activity)!=null&&"p".equals(selectedStyle(activity).optJSONObject("selected").optString("tag")));
                    verifyNativeDomEdit(activity,surface,root+"/page");
                    phase("AURORA_ANDROID_NATIVE_DOM_EDIT_OK");
                    result.putString("result","AURORA_ANDROID_NATIVE_DOM_EDIT_OK");code=Activity.RESULT_OK;
                } else {
                float[] link=contextPoint(activity,surface,55,64);
                longPressContext(link[0],link[1]);awaitDialogNode(getUiAutomation(),"Copiar enlace",true);
                require(contextHas("Abrir enlace en nueva pestaña"),"Real link actions");contextScreenshot("context-link");
                contextRow("Cancelar");waitForUi("Context dismissed without click through",()->activity.getWindow().getDecorView().hasWindowFocus());
                require(next.get()==0,"Dismiss must not navigate");
                longPressContext(link[0],link[1]);contextRow("Copiar enlace");
                waitForUi("Actual clipboard link",()->(root+"/next").equals(contextClipboard(activity)));
                require(next.get()==0,"Copy must not navigate");
                phase("context-link-copy-dismiss-ok");
                dismissContextClipboardOverlay(activity);
                longPressContext(link[0],link[1]);contextRow("Abrir enlace en nueva pestaña");
                waitForUi("New native tab",()->view(activity,"Native Android Canvas surface",View.class)!=surface);
                View second=view(activity,"Native Android Canvas surface",View.class);waitForSurface(second,"Context destination",15);
                require(next.get()==1,"Only explicit new-tab action navigates");
                phase("context-new-tab-ok");
                openTabs(activity);tapMeasuredTabAction(activity,"Select browser tab 1");
                waitForUi("Original native tab reattached",()->view(activity,"Native Android Canvas surface",View.class)==surface);
                float[] input=contextPoint(activity,surface,55,115);
                touchScreen(input[0],input[1]);waitForUi("Focused real text field",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(surface.getWindowToken(),0));
                input=contextPoint(activity,surface,55,115);
                longPressContext(input[0],input[1]);contextRow("Seleccionar todo el campo");
                waitForUi("Actual field selection",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"selectionStart\":0")&&String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"selectionEnd\":11"));
                longPressContext(input[0],input[1]);awaitDialogNode(getUiAutomation(),"Copiar selección",true);
                require(contextHas("Buscar texto seleccionado"),"Search should require explicit selected text");
                contextScreenshot("context-selection");
                contextRow("Copiar selección");waitForUi("Actual clipboard selection",()->"sample text".equals(contextClipboard(activity)));
                phase("context-field-selection-copy-ok");
                dismissContextClipboardOverlay(activity);
                float[] password=contextPoint(activity,surface,70,170);
                float px=password[0],py=password[1];
                touchScreen(px,py);
                waitForUi("Password genuinely focused",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"inputType\":\"password\""));
                onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(surface.getWindowToken(),0));
                password=contextPoint(activity,surface,70,170);px=password[0];py=password[1];
                longPressContext(px,py);awaitDialogNode(getUiAutomation(),"Inspeccionar elemento",true);
                require(!contextHas("Copiar selección")&&!contextHas("Buscar texto seleccionado")&&!contextHas("Seleccionar todo el campo"),"Sensitive control never exposes selection actions");
                contextScreenshot("context-password");contextRow("Cancelar");
                require("sample text".equals(contextClipboard(activity)),"No password clipboard mutation");
                float[] blur=contextPoint(activity,surface,55,35);touchScreen(blur[0],blur[1]);
                waitForUi("Actual password field blurred",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":false"));
                phase("context-sensitive-password-no-copy-ok");
                dismissContextClipboardOverlay(activity);
                float[] unsafe=contextPoint(activity,surface,55,294);
                longPressContext(unsafe[0],unsafe[1]);awaitDialogNode(getUiAutomation(),"Inspeccionar elemento",true);
                require(!contextHas("Copiar enlace")&&!contextHas("Abrir enlace en nueva pestaña"),"Non HTTP link refused");
                contextRow("Cancelar");phase("context-non-http-rejected");
                float[] plain=contextPoint(activity,surface,55,244);
                longPressContext(plain[0],plain[1]);awaitDialogNode(getUiAutomation(),"Inspeccionar elemento",true);
                require(!contextHas("Copiar selección")&&!contextHas("Seleccionar todo el campo"),"No fictitious browser-wide selection");
                contextRow("Inspeccionar elemento");
                waitDevTools(activity);waitForUi("Actual selected element",()->{
                    org.json.JSONObject node=selectedStyle(activity);return node!=null&&"p".equals(node.optJSONObject("selected").optString("tag"));});
                waitElementTree(activity);
                phase("AURORA_NATIVE_CONTEXT_MENU_OK link copy/open, dismiss, focused select/copy, explicit search row, inspect");
                result.putString("result","AURORA_NATIVE_CONTEXT_MENU_OK");code=Activity.RESULT_OK;
                }
            }finally{stopped.set(true);server.close();host.join(1000);}
        }catch(Throwable failure){result.putString("failure",android.util.Log.getStackTraceString(failure));}
        finally{if(owner!=null){Activity activity=owner;onMainBounded(activity::finish);}finish(code,result);}
    }
    private void pickPageTheme(Activity owner,boolean main,String label)throws Exception{
        if(main)tapOverflow(owner,"Tema de página",PACKAGE+".PageTheme");
        else tapAnchoredMenu(owner,viewport(owner),"bubbleMenu","Aurora floating menu","Tema de página",PACKAGE+".PageTheme");
        android.view.accessibility.AccessibilityNodeInfo n=awaitDialogNode(getUiAutomation(),label,true);
        Rect bounds=new Rect();n.getBoundsInScreen(bounds);require(bounds.width()>0&&bounds.height()>0,"Measured actual theme choice");
        touchScreen(bounds.centerX(),bounds.centerY());n.recycle();
        waitForUi("Theme chooser dismissed",()->owner.getWindow().getDecorView().hasWindowFocus());
    }
    private void runPageThemeSuite(){
        Bundle result=new Bundle();Activity main=null,comparison=null,lab=null;int code=Activity.RESULT_CANCELED;
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        try(java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"))){
            final java.util.concurrent.atomic.AtomicInteger loads=new java.util.concurrent.atomic.AtomicInteger();
            String root="http://127.0.0.1:"+server.getLocalPort();
            String page="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><style>#probe{position:fixed;left:0;top:0;width:12px;height:12px;background:#123456;z-index:9999}@media(prefers-color-scheme:dark){#probe{background:#abcdef}}body{margin:20px}button{height:40px}</style><div id='probe'></div><h1 id='state'>State 0</h1><button id='inc'>Increment</button><p id='scheme'>Scheme pending</p><script>let count=0;let mq=matchMedia('(prefers-color-scheme:dark)');let report=()=>document.getElementById('scheme').textContent=mq.matches?'Scheme dark':'Scheme light';report();mq.addEventListener('change',report);document.getElementById('inc').addEventListener('click',()=>document.getElementById('state').textContent='State '+(++count));</script>";
            Thread host=localFixtureHost(server,stopped,path->{if("/page".equals(path)){loads.incrementAndGet();return new LocalReply("text/html",page);}return null;});
            try{
                main=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                final Activity owner=main;
                View surface=view(main,"Native Android Canvas surface",View.class);waitForSurface(surface,"Local HTML fixture",15);
                int night=owner.getResources().getConfiguration().uiMode&android.content.res.Configuration.UI_MODE_NIGHT_MASK;
                boolean systemDark=night==android.content.res.Configuration.UI_MODE_NIGHT_YES;
                phase("PAGE_THEME_SYSTEM_MODE="+night);
                navigateNative(main,root+"/page","State 0");
                Button close=view(main,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                assertActualSchemePixel(surface,systemDark?0xabcdef:0x123456);
                waitForSurface(surface,systemDark?"Scheme dark":"Scheme light",10);
                tapRenderedText(surface,"Increment");waitForSurface(surface,"State 1",10);
                int initialLoads=loads.get();
                pickPageTheme(main,true,systemDark?"Claro":"Oscuro");
                assertActualSchemePixel(surface,systemDark?0x123456:0xabcdef);
                waitForSurface(surface,systemDark?"Scheme light":"Scheme dark",10);
                waitForSurface(surface,"State 1",10);require(loads.get()==initialLoads,"Live theme must not reload native document");
                checkDarkAppearance(main,null,"theme-native-override");
                pickPageTheme(main,true,systemDark?"Oscuro":"Claro");
                assertActualSchemePixel(surface,systemDark?0xabcdef:0x123456);
                waitForSurface(surface,systemDark?"Scheme dark":"Scheme light",10);
                waitForSurface(surface,"State 1",10);require(loads.get()==initialLoads,"Native state retained on second switch");
                pickPageTheme(main,true,"Sistema");
                assertActualSchemePixel(surface,systemDark?0xabcdef:0x123456);require(loads.get()==initialLoads,"System preference restores without reload");
                phase("AURORA_NATIVE_PAGE_THEME_LIVE_OK");
                comparison=openMenu(main,"Comparison",PACKAGE+".ComparisonActivity");
                final Activity compare=comparison;
                View canvas=view(compare,"Aurora native renderer",View.class);waitForSurface(canvas,"Aurora vs WebView",25);
                tapView(view(compare,"Comparison mode Side",Button.class));
                waitForUi("Actual reference in side mode",()->view(compare,"Android WebView reference",WebView.class)!=null&&view(compare,"Android WebView reference",WebView.class).isShown()&&canvas.isShown());
                WebView reference=view(compare,"Android WebView reference",WebView.class);
                assertActualSchemePixel(canvas,systemDark?0xabcdef:0x123456);assertActualSchemePixel(reference,systemDark?0xabcdef:0x123456);
                pickPageTheme(compare,false,systemDark?"Claro":"Oscuro");
                waitForUi("Actual reference replaced to match selected context theme",()->view(compare,"Android WebView reference",WebView.class)!=null&&view(compare,"Android WebView reference",WebView.class)!=reference&&view(compare,"Android WebView reference",WebView.class).isShown());
                WebView newReference=view(compare,"Android WebView reference",WebView.class);
                assertActualSchemePixel(canvas,systemDark?0x123456:0xabcdef);assertActualSchemePixel(newReference,systemDark?0x123456:0xabcdef);
                checkDarkAppearance(compare,null,"theme-comparison-override");
                onMainBounded(compare::finish);
                waitForUi("Native browser resumed with original document",()->owner.getWindow().getDecorView().hasWindowFocus()&&surface.isShown());
                assertActualSchemePixel(surface,systemDark?0x123456:0xabcdef);
                waitForSurface(surface,systemDark?"Scheme light":"Scheme dark",10);waitForSurface(surface,"State 1",10);
                require(loads.get()==initialLoads,"Native tab retained after comparison preference");
                phase("AURORA_NATIVE_PAGE_THEME_COMPARISON_AND_RESUME_OK");
                lab=openMenu(main,"Lua Playground",PACKAGE+".LabActivity");
                final Activity labOwner=lab;
                View labSurface=view(lab,"Aurora native renderer",View.class);
                Spinner examples=view(lab,"Lua examples",Spinner.class);choose(examples,"Mi código");
                // The spinner selection is asynchronous and selectExample() hydrates the editors.
                // Wait for the actual custom preview before editing, including a persisted prior
                // host-mode run, so a late selection callback cannot replace the new source.
                waitForUi("Actual custom example selected",()->examples.getSelectedItem()!=null&&examples.getSelectedItem().toString().startsWith("Mi código"));
                long readyDeadline=SystemClock.uptimeMillis()+25000L;
                String readyText="";
                do{readyText=surfaceText(labSurface);if(readyText.contains("Hola, Aurora")||readyText.contains("LUA_THEME_STATE"))break;SystemClock.sleep(75);}while(SystemClock.uptimeMillis()<readyDeadline);
                require(readyText.contains("Hola, Aurora")||readyText.contains("LUA_THEME_STATE"),"Actual custom preview before editing");
                phase("PAGE_THEME_CUSTOM_READY "+readyText.substring(0,Math.min(100,readyText.length())));
                final String luaThemeMarker=systemDark?"LUA_THEME_STATE_DARK":"LUA_THEME_STATE_LIGHT";
                Button show=view(lab,"Show editor",Button.class);if(show!=null&&show.isShown())tapView(show);
                EditText html=view(lab,"HTML editor",EditText.class),css=view(lab,"CSS editor",EditText.class),lua=view(lab,"Lua editor",EditText.class);
                Button execute=view(lab,"Run Lua example",Button.class);
                require(html!=null&&css!=null&&lua!=null&&execute!=null,"Actual custom Lua editors");
                onMainBounded(()->{html.setText("<div id=\"probe\"></div><h1 id=\"state\">Waiting</h1>");css.setText("#probe{position:fixed;left:0;top:0;width:12px;height:12px;background:#123456;z-index:9999}@media(prefers-color-scheme:dark){#probe{background:#abcdef}}body{margin:20px}");lua.setText("document:getElementById(\"state\").textContent=\""+luaThemeMarker+"\"");require(execute.isEnabled(),"Actual Lua execute enabled");execute.performClick();});
                waitForSurface(labSurface,luaThemeMarker,25);
                Button expand=view(lab,"Expand preview",Button.class);if(expand!=null&&expand.isShown())tapView(expand);
                assertActualSchemePixel(labSurface,systemDark?0x123456:0xabcdef);
                pickPageTheme(lab,false,"Sistema");assertActualSchemePixel(labSurface,systemDark?0xabcdef:0x123456);
                waitForSurface(labSurface,luaThemeMarker,10);
                pickPageTheme(lab,false,systemDark?"Claro":"Oscuro");assertActualSchemePixel(labSurface,systemDark?0x123456:0xabcdef);
                waitForSurface(labSurface,luaThemeMarker,10);
                checkDarkAppearance(labOwner,null,"theme-lab-override");
                phase("AURORA_NATIVE_PAGE_THEME_LUA_LAB_OK");
                result.putString("result","AURORA_NATIVE_PAGE_THEME_OK");code=Activity.RESULT_OK;
            }finally{stopped.set(true);server.close();host.join(1000);}
        }catch(Throwable failure){result.putString("failure",android.util.Log.getStackTraceString(failure));}
        finally{if(lab!=null){Activity owner=lab;onMainBounded(owner::finish);}if(comparison!=null){Activity owner=comparison;onMainBounded(owner::finish);}if(main!=null){Activity owner=main;onMainBounded(owner::finish);}finish(code,result);}
    }
    private void verifyChromeText(Activity owner,java.util.function.Supplier<TextView> target,String expected,int color,String phaseName){
        final Rect bounds=new Rect();
        try{waitForUi("Measured visible "+phaseName,()->{TextView text=target.get();return text!=null&&text.isAttachedToWindow()&&text.isShown()&&text.getWidth()>0&&text.getHeight()>0&&text.getLayout()!=null&&expected.contentEquals(text.getText())&&owner.getWindow().getDecorView().hasWindowFocus();});}
        catch(AssertionError failure){onMainBounded(()->{TextView t=target.get();phase("DEVTOOLS_CHROME_TEXT_DIAGNOSTIC "+phaseName+" "+(t==null?"null":("text="+t.getText()+" attached="+t.isAttachedToWindow()+" shown="+t.isShown()+" width="+t.getWidth()+" height="+t.getHeight()+" layout="+(t.getLayout()==null?"null":t.getLayout().getText())+" focus="+owner.getWindow().getDecorView().hasWindowFocus())));});throw failure;}
        onMainBounded(()->{
            TextView text=target.get();
            require(text!=null&&text.isAttachedToWindow()&&text.isShown(),"Actual current text view "+phaseName);
            require(expected.contentEquals(text.getText()),"Actual label "+phaseName);
            require(text.getCurrentTextColor()==color,"Explicit palette "+phaseName);
            android.text.Layout layout=text.getLayout();
            phase("DEVTOOLS_CHROME_LAYOUT "+phaseName+" width="+text.getWidth()+" compoundPadding="+(text.getCompoundPaddingLeft()+text.getCompoundPaddingRight())+" paintWidth="+text.getPaint().measureText(expected)+" lines="+layout.getLineCount()+" ellipsis="+layout.getEllipsisCount(0));
            require(layout.getLineCount()==1&&layout.getEllipsisCount(0)==0,"No wrapped or truncated label "+phaseName);
            require(text.getPaint().measureText(expected)<=text.getWidth()-text.getCompoundPaddingLeft()-text.getCompoundPaddingRight()+1,"Text fits actual measured width "+phaseName);
            setScreenBounds(text,bounds);require(!bounds.isEmpty(),"Actual visible bounds "+phaseName);
        });
        SystemClock.sleep(150);
        android.graphics.Bitmap pixels=getUiAutomation().takeScreenshot();require(pixels!=null,"Native text screenshot "+phaseName);
        int hits=0;
        int expectedRgb=color&0xffffff;
        for(int y=Math.max(0,bounds.top+2);y<Math.min(pixels.getHeight(),bounds.bottom-2);y++)
            for(int x=Math.max(0,bounds.left+2);x<Math.min(pixels.getWidth(),bounds.right-2);x++){
                int rgb=pixels.getPixel(x,y)&0xffffff;
                if(Math.abs((rgb>>16)-(expectedRgb>>16))<=12&&Math.abs((rgb>>8&255)-(expectedRgb>>8&255))<=12&&Math.abs((rgb&255)-(expectedRgb&255))<=12)hits++;
            }
        require(hits>=8,"Actual visible label ink pixels "+phaseName+": "+hits);
        phase("DEVTOOLS_CHROME_TEXT_OK "+phaseName+" bounds="+bounds+" inkPixels="+hits);
    }
    private void physicalConsoleLanguage(Activity owner,Spinner spinner,String label,int position){
        tapView(spinner);
        android.view.accessibility.AccessibilityNodeInfo row=awaitDialogNode(getUiAutomation(),label,true);
        Rect b=new Rect();row.getBoundsInScreen(b);require(b.width()>0&&b.height()>0,"Actual console language option");
        touchScreen(b.centerX(),b.centerY());row.recycle();
        waitForUi("Language physically selected "+label,()->spinner.getSelectedItemPosition()==position&&spinner.getSelectedView() instanceof TextView&&label.contentEquals(((TextView)spinner.getSelectedView()).getText())&&owner.getWindow().getDecorView().hasWindowFocus());
    }
    private void verifyDevToolsChrome(Activity owner,String name)throws Exception{
        View panel=waitDevTools(owner);
        Button pick=view(owner,"Inspect element visually",Button.class);
        verifyChromeText(owner,()->pick,"Elegir",0xffe4e4e7,name+"-picker-inactive");
        tapView(pick);
        waitForUi("Actual picker enabled",pick::isSelected);
        verifyChromeText(owner,()->pick,"✓ Activo",0xff03110e,name+"-picker-active");
        onMainBounded(()->require(android.os.Build.VERSION.SDK_INT<30||"Selector activado".contentEquals(pick.getStateDescription()),"Accessible active picker state"));
        checkDarkAppearance(owner,panel,name+"-pick-active");
        tapView(pick);waitForUi("Actual picker disabled",()->!pick.isSelected());
        verifyChromeText(owner,()->pick,"Elegir",0xffe4e4e7,name+"-picker-disabled");
        Button expand=view(owner,"Expand DevTools details",Button.class);
        if(expand!=null&&expand.isShown())tapView(expand);
        tapView(view(owner,"DevTools Console",Button.class));
        Spinner spinner=view(owner,"Console language",Spinner.class);
        waitForUi("Actual console spinner visible",()->spinner!=null&&spinner.isShown()&&spinner.getSelectedView() instanceof TextView);
        physicalConsoleLanguage(owner,spinner,"JS",0);
        verifyChromeText(owner,()->(TextView)spinner.getSelectedView(),"JS",0xffe4e4e7,name+"-js-selected");
        checkDarkAppearance(owner,panel,name+"-js");
        EditText command=view(owner,"Console command",EditText.class);
        Button run=view(owner,"Execute console command",Button.class);
        View entries=view(owner,"Console entries",View.class);
        String js=name.contains("floating")?"83 + 1":"41 + 1";
        String jsAnswer=name.contains("floating")?"84":"42";
        onMainBounded(()->command.setText(js));tapView(run);
        waitForUi("Actual JS execution",()->uiTextContains(entries,"JS ← "+jsAnswer));
        physicalConsoleLanguage(owner,spinner,"Lua",1);
        verifyChromeText(owner,()->(TextView)spinner.getSelectedView(),"Lua",0xffe4e4e7,name+"-lua-selected");
        checkDarkAppearance(owner,panel,name+"-lua");
        String lua=name.contains("floating")?"print(12*8+1)":"print(6*8+1)";
        String luaAnswer=name.contains("floating")?"97":"49";
        onMainBounded(()->command.setText(lua));tapView(run);
        waitForUi("Actual Lua execution",()->uiTextContains(entries,luaAnswer));
        phase("DEVTOOLS_CHROME_NATIVE_LANGUAGE_OK "+name);
    }
    private void runDevToolsChromeSuite(){
        Bundle result=new Bundle();Activity main=null,lab=null;int code=Activity.RESULT_CANCELED;
        try{
            main=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            lab=openMenu(main,"Lua Playground",PACKAGE+".LabActivity");
            final Activity owner=lab;
            phase("DEVTOOLS_OS_NIGHT_MODE="+(lab.getResources().getConfiguration().uiMode&android.content.res.Configuration.UI_MODE_NIGHT_MASK));
            View nativeSurface=view(lab,"Aurora native renderer",View.class);
            tapView(view(lab,"Expand preview",Button.class));
            Spinner examples=view(lab,"Lua examples",Spinner.class);
            choose(examples,"Grimorio de runas");waitForSurface(nativeSurface,"El grimorio est",25);
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            verifyDevToolsChrome(lab,"chrome-docked");
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            View panel=view(lab,"Aurora native DevTools",View.class);
            waitForUi("Docked tools closed",()->!panel.isShown());
            Button bubble=view(lab,"Floating Aurora DevTools",Button.class);
            if(!bubble.isShown()){toggleBubbleMenu(lab,"Mostrar burbuja DevTools","BubbleChrome");waitForUi("Actual bubble shown",bubble::isShown);}
            bubbleAction(lab,"Abrir DevTools","BubbleChrome");
            View frame=viewport(owner);
            waitForUi("Floating panel actual viewport",()->panel.isShown()&&panel.getParent()==frame);
            verifyDevToolsChrome(lab,"chrome-floating");
            result.putString("result","AURORA_NATIVE_DEVTOOLS_CHROME_OK");code=Activity.RESULT_OK;
        }catch(Throwable failure){result.putString("failure",android.util.Log.getStackTraceString(failure));}
        finally{if(lab!=null){Activity owner=lab;onMainBounded(owner::finish);}if(main!=null){Activity owner=main;onMainBounded(owner::finish);}finish(code,result);}
    }
    private void runNavigationHintUiOnly(){
        Bundle result=new Bundle();Activity comparison=null;int code=Activity.RESULT_CANCELED;
        try{
            comparison=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+"."+"ComparisonActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View canvas=view(comparison,"Aurora native renderer",View.class);
            EditText address=view(comparison,"Comparison web address",EditText.class);
            Button load=view(comparison,"Compare address",Button.class);
            require(canvas!=null&&address!=null&&load!=null,"Missing native comparison controls");
            final Activity profileOwner=comparison;
            waitForSurface(canvas,"Aurora vs WebView",30);
            for(String navMode:new String[]{"candidate-1","candidate-2"}){
                final String index="http://127.0.0.1:4174/nav/index.html?mode="+navMode;
                for(String action:new String[]{"CLICK","HASH","REDIRECT","TIMER","MICROTASK","OVERWRITE","CANCEL"}){
                    onMainBounded(()->address.setText(index));
                    waitForUi("Navigation test Activity focused",()->profileOwner.getWindow().getDecorView().hasWindowFocus()&&load.isShown());
                    tapView(load);waitForSurface(canvas,"NAV_INDEX_READY",30);
                    tapRenderedText(canvas,"NAV_"+action);
                    if("CANCEL".equals(action)){
                        onMainBounded(()->address.setText("http://127.0.0.1:4174/reset.html"));
                        tapView(load);waitForSurface(canvas,"PROFILE_RESET_READY",30);
                        SystemClock.sleep(2500);waitForSurface(canvas,"PROFILE_RESET_READY",5);
                    }else waitForSurface(canvas,"NAV_"+action+"_OK",30);
                    phase("NAVIGATION_HINT_UI_OK:"+navMode+":"+action);
                }
            }

            result.putString("result","AURORA_NATIVE_HINT_UI_OK");code=Activity.RESULT_OK;
        }catch(Throwable failure){result.putString("failure",android.util.Log.getStackTraceString(failure));}
        finally{if(comparison!=null){Activity owner=comparison;onMainBounded(owner::finish);}finish(code,result);}
    }

    private void phase(String name) {
        String marker = "AURORA_ANDROID_LAB_PHASE " + name;
        android.util.Log.i("AuroraLabSmoke", marker);
        Bundle status = new Bundle(); status.putString("phase", marker); sendStatus(0, status);
    }

    @Override public void onStart() {
        if("page-source".equals(suite)){runPageSourceSuite();return;}
        if("paint-recovery-ui".equals(suite)){runPaintRecoveryUiSuite();return;}
        if("ordinary-form-ownership".equals(suite)){runOrdinaryFormOwnershipSuite();return;}
        if("ordinary-preference-hit".equals(suite)){runOrdinaryPreferenceHitSuite();return;}
        if("favicon-root".equals(suite)){runRootFaviconSuite();return;}
        if("nested-scroll-culling".equals(suite)){runNestedScrollCullingSuite();return;}
        if("finish-choice".equals(suite)||"finish-choice-scroll".equals(suite)){runFinishChoiceSuite("finish-choice-scroll".equals(suite));return;}
        if("page-theme".equals(suite)){runPageThemeSuite();return;}
        if("devtools-chrome".equals(suite)){runDevToolsChromeSuite();return;}
        if("context-menu".equals(suite)||"dom-inspector".equals(suite)){runContextMenuSuite("dom-inspector".equals(suite));return;}
        if("navhint-clean".equals(suite)){runNavigationHintUiOnly();return;}
        if("focused-search-live".equals(suite)){runFocusedSearchLive();return;}
        if("focused-search".equals(suite)||"focused-search-baseline".equals(suite)){runFocusedSearchSuite("focused-search-baseline".equals(suite));return;}
        if("magnifier-origin".equals(suite)||"magnifier-origin-baseline".equals(suite)){runMagnifierOriginSuite("magnifier-origin-baseline".equals(suite));return;}
        if("svg-image".equals(suite)||"svg-image-baseline".equals(suite)){runSvgImageSuite("svg-image-baseline".equals(suite));return;}
        if("svg-arcs".equals(suite)){runSvgArcsSuite();return;}
        if("hidden-input-baseline".equals(suite)||"hidden-input".equals(suite)){runHiddenInputSuite("hidden-input-baseline".equals(suite));return;}
        if("clip-boundary-baseline".equals(suite)||"clip-boundary".equals(suite)){runClipBoundarySuite("clip-boundary-baseline".equals(suite));return;}
        if("navigation-baseline".equals(suite)||"navigation".equals(suite)){runNavigationSuite("navigation-baseline".equals(suite));return;}
        if("sunny".equals(suite)||"sunny-software".equals(suite)||"sunny-alt-hardware".equals(suite)){runSunnySuite();return;}
        final boolean comparisonOnly="comparison".equals(suite);
        if(!"regular".equals(suite)&&!comparisonOnly){
            Bundle error=new Bundle();error.putString("failure","Unknown suite "+suite);finish(Activity.RESULT_CANCELED,error);return;
        }
        Bundle result = new Bundle();
        Activity main = null, lab = null, comparison = null;
        int resultCode = Activity.RESULT_OK;
        try {
            phase("start");
            phase("main-launch");
            main = startActivitySync(new Intent().setClassName(PACKAGE, PACKAGE + ".MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            phase("main-started");
            checkDarkAppearance(main,null,"main");
            Class<?> updateFixtures=main.getClassLoader().loadClass(PACKAGE+".AuroraUpdateFixtureTest");
            String updateResult=(String)updateFixtures.getMethod("run",android.content.Context.class,String.class)
                    .invoke(null,main,getContext().getApplicationInfo().sourceDir);
            require("AURORA_ANDROID_UPDATE_FIXTURES_OK".equals(updateResult),"Updater security fixture failed");
            result.putString("updater",updateResult);
            phase("update-fixtures-ok");
            android.graphics.drawable.Drawable launcher=main.getPackageManager().getApplicationIcon(PACKAGE);
            android.graphics.Bitmap icon=android.graphics.Bitmap.createBitmap(192,192,android.graphics.Bitmap.Config.ARGB_8888);
            launcher.setBounds(0,0,192,192);launcher.draw(new android.graphics.Canvas(icon));
            int teal=0,dark=0;
            for(int y=0;y<192;y++)for(int x=0;x<192;x++){int pixel=icon.getPixel(x,y);if((pixel&0xffffff)==0x101527)dark++;if(android.graphics.Color.green(pixel)>180&&android.graphics.Color.red(pixel)<160&&android.graphics.Color.alpha(pixel)>200)teal++;}
            require(dark>2000&&teal>500,"Actual Aurora favicon launcher palette");
            icon.recycle();
            phase("AURORA_ANDROID_ZEN_ICON_OK");
            final Activity zenOwner=main;
            final View zenSurface=view(main,"Native Android Canvas surface",View.class);
            require(zenSurface!=null,"Missing native browser viewport");
            final int zenWidth=zenSurface.getWidth(),zenHeight=zenSurface.getHeight();
            require(zenWidth>0&&zenHeight>0,"Full browser viewport measured");
            tapView(view(main,"Open browser controls",Button.class));
            waitForUi("Browser chrome visible",()->view(zenOwner,"Browser navigation panel",View.class).isShown());
            require(zenSurface.getWidth()==zenWidth&&zenSurface.getHeight()==zenHeight,"Chrome overlay changed browser viewport");
            checkDarkAppearance(main,null,"main-navigation");
            require(view(main, "Web address", EditText.class) != null, "Missing existing address input");
            require(view(main, "Load the HTTP or HTTPS address with Aurora", Button.class) == null, "Redundant address Go button must be removed");
            tapView(view(main,"Close browser controls",Button.class));
            require(zenSurface.getWidth()==zenWidth&&zenSurface.getHeight()==zenHeight,"Closing chrome changed browser viewport");
            phase("devtools-main-open");
            tapOverflow(main,"DevTools",PACKAGE+".DevTools");
            checkDevToolsEntry(main);
            phase("devtools-main-ok");
            verifyNativeTabs(main);
            verifyTabFavicons(main);
            verifyBubbleMain(main);
            phase("bubble-main-ok");
            lab = openMenu(main, "Lua Playground", PACKAGE + ".LabActivity");
            phase("lab-opened");
            checkDarkAppearance(lab,null,"playground");
            require(findType(lab.getWindow().getDecorView(), WebView.class) == null, "Playground must not embed a WebView");
            Spinner examples = view(lab, "Lua examples", Spinner.class);
            View surface = view(lab, "Aurora native renderer", View.class);
            require(surface != null && surface.getClass().getName().equals(PACKAGE + ".AuroraSurfaceView"), "Missing native surface");
            if(comparisonOnly)onMainBounded(()->require(surface.getLayerType()==View.LAYER_TYPE_HARDWARE,"Comparison diagnostic must use hardware Canvas"));
            require(examples != null && examples.getCount() >= 9, "Missing shared examples or custom slot");
            Button initialExpand = view(lab, "Expand preview", Button.class);
            require(initialExpand != null, "Missing full preview toggle");
            onMainBounded(initialExpand::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            phase("catalog-choose:Grimorio de runas");
            choose(examples, "Grimorio de runas");
            waitForSurface(surface, "El grimorio est", 25);
            if(comparisonOnly)waitForUi("Native laboratory uses hardware-accelerated View",surface::isHardwareAccelerated);
            phase("catalog-rendered:Grimorio de runas");
            verifyBubbleEntry(lab,"BubbleLab");
            phase("bubble-lab-ok");
            phase("devtools-playground-inspect");
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            final Activity labActivity=lab;
            View toolsPanel = waitDevTools(labActivity);
            checkDarkAppearance(labActivity,toolsPanel,"LabActivity-docked");
            tapView(view(lab,"Inspect element visually",Button.class));
            // The renderer can either cull offscreen text or preserve its command.
            // Do not require a culled marker before physically revealing it.
            // The display list may include text below the viewport, and a docked
            // panel changes CSS layout asynchronously. Seek a real visible point.
            ensureVisibleRuneForPick(labActivity,surface);
            TextView selection=view(lab,"Inspector selection",TextView.class);
            require(selection!=null,"Inspector selection summary missing");
            boolean selectedRune=false;
            AssertionError pickFailure=null;
            for(int attempt=0;attempt<3&&!selectedRune;attempt++){
                ensureVisibleRuneForPick(labActivity,surface);
                tapRenderedText(surface,"Invocar");
                try {
                    waitForUi("Visual pick selected actual rune button", () ->
                            selectedStyle(labActivity)!=null && selection.getText().toString().contains("summon"));
                    selectedRune=true;
                }catch(AssertionError error){pickFailure=error;phase("devtools-pick-retry:"+attempt);}
            }
            if(!selectedRune)throw pickFailure;
            require(selection.getText().toString().endsWith("Invocar runa</button>"),"Compact text-only button closing markup missing");
            View tree=view(lab,"Element tree",ListView.class);
            try {waitForUi("Selected rune row revealed in element tree",() -> tree!=null&&tree.isShown()&&uiTextContains(tree,"summon"));}
            catch(AssertionError error){ contextScreenshot("devtools-rune-tree-failure");throw error; }
            contextScreenshot("devtools-rune-tree-visible");
            waitForUi("Native inspector highlight box",()->hasInspectorHighlight(surface));
            waitForUi("Native compact heading and mixed closing node rows",
                    ()->nativeTreeHas((ListView)tree,"<h1>Grimorio de runas</h1>")&&nativeTreeHas((ListView)tree,"</main>"));
            phase("devtools-native-markup-ok");
            tapView(view(lab,"DevTools Styles",Button.class));
            View styles=view(lab,"Element styles",View.class);
            waitForUi("Matched and computed rune styles",()->styles!=null&&styles.isShown()
                    &&uiTextContains(styles,"Reglas coincidentes")&&uiTextContains(styles,"background")
                    &&uiTextContains(styles,"Estilos calculados"));
            phase("devtools-native-css-edit");
            verifyNativeStyleEdit(labActivity,surface);
            result.putString("nativeStyleEdit","AURORA_ANDROID_NATIVE_STYLE_EDIT_OK");
            phase("devtools-native-css-edit-ok");
            Button consolePick=view(lab,"Inspect element visually",Button.class);
            if(consolePick.isSelected()){tapView(consolePick);waitForUi("Normal native touch before console",()->!consolePick.isSelected());}
            tapView(view(lab,"DevTools Console",Button.class));
            View console=view(lab,"Console entries",View.class);
            waitForUi("Actual Lua console message",()->console!=null&&console.isShown()&&uiTextContains(console,"Grimorio listo"));
            android.widget.EditText consoleCommand=view(lab,"Console command",android.widget.EditText.class);
            Button executeConsole=view(lab,"Execute console command",Button.class);
            require(consoleCommand!=null&&executeConsole!=null,"Interactive console controls absent");
            onMainBounded(()->{consoleCommand.setText("answer = 41");executeConsole.performClick();});
            waitForUi("Lua statement evaluated without artificial result",()->executeConsole.isEnabled()&&uiTextContains(console,"> Lua answer = 41")&&!uiTextContains(console,"Lua ← nil"));
            onMainBounded(()->{consoleCommand.setText("print(\"line one\\nline two\")");executeConsole.performClick();});
            waitForUi("Actual multiline Lua output and no artificial nil",()->executeConsole.isEnabled()&&uiTextContains(console,"line one\nline two")&&!uiTextContains(console,"Lua ← nil"));
            onMainBounded(()->{consoleCommand.setText("answer+1");executeConsole.performClick();});
            waitForUi("Lua persistent console expression",()->uiTextContains(console,"Lua ← 42"));
            onMainBounded(()->{consoleCommand.setText("nil");executeConsole.performClick();});
            waitForUi("Explicit nil remains an actual result",()->uiTextContains(console,"Lua ← nil"));
            android.widget.Spinner consoleLanguage=view(lab,"Console language",android.widget.Spinner.class);
            onMainBounded(()->{consoleLanguage.setSelection(0);consoleCommand.setText("var answer = 41");executeConsole.performClick();});
            waitForUi("Guest JS statement evaluated",()->uiTextContains(console,"JS ←"));
            onMainBounded(()->{consoleCommand.setText("answer+1");executeConsole.performClick();});
            waitForUi("Guest JS persistent console expression",()->uiTextContains(console,"JS ← 42"));
            onMainBounded(()->{consoleCommand.setText("document.getElementById('summon').textContent = 'DevTools OK'");executeConsole.performClick();});
            waitForUi("JS document edit completed",executeConsole::isEnabled);
            assertConsoleMutation(labActivity,surface,consoleCommand,executeConsole,"DevTools OK");
            onMainBounded(()->{consoleCommand.setText("document.getElementById('summon').textContent = 'Invocar runa'");executeConsole.performClick();});
            waitForUi("JS document edit restored",executeConsole::isEnabled);
            assertConsoleMutation(labActivity,surface,consoleCommand,executeConsole,"Invocar runa");
            tapView(view(lab,"DevTools Elements",Button.class));
            final int dockedRuneHeight=surface.getHeight();
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            waitForUi("DevTools closed and actual preview height restored",()->!toolsPanel.isShown()&&surface.getHeight()>dockedRuneHeight);
            waitForSurface(surface,"Invocaciones: 0",15); // inspection did not activate button
            phase("devtools-playground-ok");
            phase("builtin-rune-physical-tap");
            boolean runeInvoked=false;
            AssertionError lastRuneError=null;
            for(int attempt=0;attempt<3&&!runeInvoked;attempt++){
                // Only retry a physical click if the native rendered invocation count
                // is still zero. Never conceal an extra or unrelated invocation.
                waitForSurface(surface,"Invocaciones: 0",5);
                revealRenderedText(surface,"Invocar");
                tapRenderedText(surface,"Invocar");
                try{waitForSurface(surface,"Invocaciones: 1",5);runeInvoked=true;}
                catch(AssertionError error){lastRuneError=error;phase("native-rune-uninvoked-retry:"+attempt);}
            }
            if(!runeInvoked)throw lastRuneError;
            waitForSurface(surface,"Luz de la luna",15);
            waitForSurface(surface,"Invocaciones: 1",15);
            phase("builtin-rune-click-ok");
            result.putString("builtinTouch", "AURORA_ANDROID_BUILTIN_RUNE_TOUCH_OK");
            if(!comparisonOnly){
                // Fresh native public catalog, including the full game sources.
                for (String[] pair : new String[][] {
                        {"Contador interactivo", "Contador Lua"},
                        {"Tarjetas CSS Grid", "Constelaciones"},

                        {"Clavópolis", "Clavópolis"},
                        {"Pollito al rescate", "Pollito al rescate"},
                        {"Buscaminas", "Buscaminas"},
                }) {
                    memoryPhase("catalog-choose:" + pair[0]);
                    choose(examples, pair[0]);
                    phase("catalog-selection-dispatched:" + pair[0]);
                    waitForSurface(surface, pair[1], 40);
                    memoryPhase("catalog-rendered:" + pair[0]);
                }
                choose(examples,"Horizontes");
                waitForSurface(surface,"Horizontes",40);
                // The original selected catalog source must paint and respond to actual physical input.
                originalCanvasTap(labActivity,surface,0xf2a77d);
                waitForSurface(surface,"Montaña",15);
                assertVisibleCanvasColor(surface,0x8cc7e8);
                phase("AURORA_ANDROID_HORIZONTES_CATALOG_OK");
                result.putString("catalog", "AURORA_ANDROID_CATALOG_RENDER_OK 7 regular native examples including actual Horizons Canvas; Sunny separately required");
            }else{
                // Independent cold hardware qualification of the remaining UI.
                // The full catalog remains required in the regular suite.
                phase("comparison-isolation-catalog-not-run");
            }

            phase("custom-choose");
            choose(examples, "Mi código");
            Button showEditor = view(lab, "Show editor", Button.class);
            require(showEditor != null, "Missing editor toggle");
            onMainBounded(showEditor::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            EditText html = view(lab, "HTML editor", EditText.class);
            EditText css = view(lab, "CSS editor", EditText.class);
            EditText lua = view(lab, "Lua editor", EditText.class);
            Button execute = view(lab, "Run Lua example", Button.class);
            require(html != null && css != null && lua != null && execute != null, "Missing native editors");
            String storageKey = "aurora-lab-native-smoke-" + SystemClock.uptimeMillis();
            onMainBounded(() -> {
                html.setText("<div id='result'>PENDING</div><button id='hit'>Tap</button>"
                        + "<div id='js-probe'>JS_BLOCKED</div>"
                        + "<script>document.getElementById('js-probe').textContent='JAVASCRIPT_LEAK';</script>");
                css.setText("body{margin:0;padding:0}#result{font:16px sans-serif;height:32px}"
                        + "button{position:absolute;top:40px;left:0;width:100px;height:48px}#js-probe{position:absolute;top:100px;left:0}");
                lua.setText("local el=document:getElementById('result')\nlocal storage=window.localStorage\n"
                        + "if storage:getItem('" + storageKey + "')=='saved' then el.textContent='LUA_RESTORED' "
                        + "else el.textContent='LUA_READY'; storage:setItem('" + storageKey + "','saved') end\n"
                        + "document:getElementById('hit'):addEventListener('click',function() "
                        + "el.textContent='LUA_CLICK';setTimeout(function() el.textContent='LUA_TIMER' end,100) end)");
                execute.performClick();
            });
            phase("custom-submitted");
            waitForSurface(surface, "LUA_READY", 25);
            phase("custom-lua-ready");
            waitForSurface(surface, "JS_BLOCKED", 10);
            phase("custom-js-blocked");
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript executed in Lua-only lab");
            Button expand = view(lab, "Expand preview", Button.class);
            require(expand != null, "Missing full preview toggle");
            onMainBounded(expand::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            final float[] hitPoint = {0f, 0f};
            onMainBounded(() -> {
                float density = surface.getResources().getDisplayMetrics().density;
                int[] where = new int[2]; surface.getLocationOnScreen(where);
                hitPoint[0] = where[0] + 40 * density;
                hitPoint[1] = where[1] + 60 * density;
            });
            phase("custom-touch");
            touchScreen(hitPoint[0], hitPoint[1]);
            waitForSurface(surface, "LUA_TIMER", 15);
            phase("custom-timer-ok");
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript ran");
            phase("custom-storage-reload");
            onMainBounded(execute::performClick);
            waitForSurface(surface, "LUA_RESTORED", 20);
            phase("custom-storage-ok");
            result.putString("lua", "AURORA_ANDROID_LAB_LUA_OK native touch, DOM, timer, storage reload, JavaScript disabled");
            if(!comparisonOnly){
                verifyLuaCanvas(labActivity,surface,html,css,lua,execute);
                result.putString("luaCanvas","AURORA_ANDROID_NATIVE_LUA_CANVAS_OK actual pixels, pointer, shared JS readback, resize, reload");
            }
            phase("diagnostic-dialog-test");
            Button editAgain=view(lab,"Show editor",Button.class);
            require(editAgain!=null,"Cannot reopen native editor for diagnostic probe");
            onMainBounded(editAgain::performClick);
            onMainBounded(()->{css.setText("</style>");execute.performClick();});
            TextView labStatus=view(lab,"Playground status",TextView.class);
            waitForUi("Native error status is tappable",()->labStatus!=null&&labStatus.isClickable()
                    &&labStatus.getText().toString().contains("toca para detalles"));
            tapView(labStatus);
            waitForUi("Native diagnostic dialog owns focus",()->!labActivity.getWindow().getDecorView().hasWindowFocus());
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
            waitForUi("Diagnostic dialog closes normally",()->labActivity.getWindow().getDecorView().hasWindowFocus());
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            View failurePanel=waitDevTools(labActivity);
            tapView(view(lab,"DevTools Console",Button.class));
            View errors=view(lab,"Console entries",View.class);
            waitForUi("Native error retained in console",()->errors!=null&&errors.isShown()&&uiTextContains(errors,"etiquetas de cierre"));
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            waitForUi("Diagnostic inspector closes",()->!failurePanel.isShown());
            result.putString("diagnostics","AURORA_ANDROID_DIAGNOSTIC_DETAILS_OK native error dialog and retained console entry");


            phase("lab-close");
            final Activity closeLab = lab;
            onMainBounded(closeLab::finish);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            lab = null;
            comparison = openMenu(main, "Comparison", PACKAGE + ".ComparisonActivity");
            phase("comparison-opened");
            Spinner comparisonExamples = view(comparison, "Comparison examples", Spinner.class);
            require(comparisonExamples != null, "Comparison catalog missing");
            for(String expected : new String[]{"Búsqueda HTML", "CSS · Laboratorio", "HLS adaptativo", "DASH adaptativo", "WebGPU", "Wikipedia"}) {
                boolean found=false; for(int i=0;i<comparisonExamples.getCount();i++) if(comparisonExamples.getItemAtPosition(i).toString().startsWith(expected)) found=true;
                require(found,"Missing comparison catalog entry "+expected);
            }
            checkDarkAppearance(comparison,null,"comparison");
            View canvas = view(comparison, "Aurora native renderer", View.class);
            require(canvas != null, "Missing native comparison surface");
            if(comparisonOnly)onMainBounded(()->require(canvas.getLayerType()==View.LAYER_TYPE_HARDWARE,"Comparison surface must use hardware Canvas"));
            waitForSurface(canvas, "Aurora vs WebView", 25);
            if(comparisonOnly)waitForUi("Comparison uses hardware-accelerated View",canvas::isHardwareAccelerated);
            require(view(comparison, "Android WebView reference", WebView.class) == null,
                    "Aurora-only mode must not instantiate the reference");
            // The actual native visible CSS media swatch follows Android's system preference, not fixed browser chrome.
            int systemNight=comparison.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            final int schemeColor=systemNight==android.content.res.Configuration.UI_MODE_NIGHT_YES?0xabcdef:0x123456;
            assertActualSchemePixel(canvas,schemeColor);
            phase("comparison-aurora-only-ok");

            tapView(view(comparison, "Comparison mode Reference", Button.class));
            final Activity comparisonActivity = comparison;
            waitForUi("Reference-only mode", () -> {
                WebView ref = view(comparisonActivity, "Android WebView reference", WebView.class);
                Button bubble=view(comparisonActivity,"Floating Aurora DevTools",Button.class);
                return ref != null && ref.isShown() && !canvas.isShown() && bubble!=null&&!bubble.isShown();
            });
            WebView web = view(comparison, "Android WebView reference", WebView.class);
            final String[] refText = {null};
            long deadline = SystemClock.uptimeMillis() + 15000;
            while (SystemClock.uptimeMillis() < deadline) {
                CountDownLatch callback = new CountDownLatch(1);
                onMainBounded(() -> web.evaluateJavascript(
                        "document.querySelector('h1')?.textContent ?? ''", value -> { refText[0] = value; callback.countDown(); }));
                callback.await(2, TimeUnit.SECONDS);
                if (refText[0] != null && refText[0].contains("Aurora vs WebView")) break;
                SystemClock.sleep(100);
            }
            require(refText[0] != null && refText[0].contains("Aurora vs WebView"), "WebView reference did not render identical local fixture");
            assertActualSchemePixel(web,schemeColor);
            phase("comparison-reference-only-ok");

            tapView(view(comparison, "Comparison mode Side", Button.class));
            waitForUi("Equal, independent side panes", () ->
                    canvas.isShown() && web.isShown() && canvas.getWidth() == web.getWidth()
                    && canvas.getHeight() == web.getHeight()
                    && canvas.getWidth() > 0 && canvas.getHeight() > 0
                    && ((canvas.getRight() <= web.getLeft()) || (canvas.getBottom() <= web.getTop()))
                    && web.getClipBounds() == null);
            phase("comparison-side-ok");
            waitLinkedScrollReady(comparisonActivity,canvas,web,"side");
            double sideBefore=readRootY(comparisonActivity);
            phase("comparison-side-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(canvas,0.5f,0.78f,0.25f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,sideBefore,"side");
            phase("comparison-side-scroll-sync-ok");
            Button capture=view(comparison,"Capture comparison pixel differences",Button.class);
            require(capture!=null&&capture.isShown(),"Native comparison difference action unavailable");
            final Button bubbleInSide=view(comparison,"Floating Aurora DevTools",Button.class);
            final boolean wasBubbleVisible=bubbleInSide!=null&&bubbleInSide.isShown();
            if(wasBubbleVisible)toggleBubbleMenu(comparison,"Ocultar burbuja DevTools","BubbleDiffBefore");
            waitForUi("Bubble disabled and comparison owns input before pixel capture",()->
                    (bubbleInSide==null||!bubbleInSide.isShown())&&comparisonActivity.getWindow().getDecorView().hasWindowFocus());
            waitLinkedScrollReady(comparisonActivity,canvas,web,"difference");
            tapView(capture);
            final android.widget.ImageView diffView=view(comparison,"Actual red white pixel difference",android.widget.ImageView.class);
            try {
                waitForUi("Actual viewport capture available",()->diffView!=null&&diffView.isShown()&&diffView.getDrawable() instanceof android.graphics.drawable.BitmapDrawable);
            } catch (AssertionError failure) {
                TextView note=view(comparisonActivity,"Comparison mode information",TextView.class);
                phase("pixel-difference-diagnostic:"+String.valueOf(note==null?"no note":note.getText())+"; "+readScrollDiagnostic(comparisonActivity,canvas,web)+"; capture="+describeBounds(capture));
                throw failure;
            }
            onMainBounded(()->{
                android.graphics.Bitmap map=((android.graphics.drawable.BitmapDrawable)diffView.getDrawable()).getBitmap();
                require(map!=null&&map.getWidth()>0&&map.getHeight()>0,"Native rectangle difference dimensions");
                int red=0,white=0;
                for(int y=0;y<map.getHeight();y++)for(int xx=0;xx<map.getWidth();xx++){
                    int pixel=map.getPixel(xx,y);
                    if(pixel==android.graphics.Color.RED)red++;else if(pixel==android.graphics.Color.WHITE)white++;
                    else throw new AssertionError("Non red/white difference pixel "+pixel);
                }
                require(red>0&&white>0&&red+white==map.getWidth()*map.getHeight(),"Actual reference and engine pixels must produce both exact mask values");
                phase("comparison-pixel-difference: red="+red+" white="+white);
            });
            checkDarkAppearance(comparisonActivity,null,"comparison-pixel-diff");
            tapView(capture);
            waitForUi("Return to side views",()->!diffView.isShown());
            if(wasBubbleVisible){
                toggleBubbleMenu(comparison,"Mostrar burbuja DevTools","BubbleDiffAfter");
                waitForUi("Bubble restored and comparison owns input before Slider",()->
                        bubbleInSide.isShown()&&comparisonActivity.getWindow().getDecorView().hasWindowFocus());
            }
            result.putString("comparisonDiff","AURORA_ANDROID_ACTUAL_PIXEL_DIFF_OK equal native/WebView viewports at linked middle scroll");


            tapView(view(comparison, "Comparison mode Slider", Button.class));
            SeekBar split = view(comparison, "Separación Aurora y referencia", SeekBar.class);
            require(split != null, "Missing accessible native split slider");
            waitForUi("Wipe overlay equal viewports", () ->
                    canvas.isShown() && web.isShown() && split.isShown()
                    && canvas.getLeft() == web.getLeft() && canvas.getTop() == web.getTop()
                    && canvas.getWidth() == web.getWidth() && canvas.getHeight() == web.getHeight()
                    && web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() / 2) <= 2);
            final float[] sweep = new float[4];
            onMainBounded(() -> {
                int[] where = new int[2]; web.getLocationOnScreen(where);
                sweep[0] = where[0] + web.getWidth() * 0.5f;
                sweep[1] = where[1] + web.getHeight() * 0.5f;
                sweep[2] = where[0] + web.getWidth() * 0.73f;
                sweep[3] = sweep[1];
            });
            dragScreen(sweep[0], sweep[1], sweep[2], sweep[3]);
            waitForUi("Wipe divider physical drag", () -> split.getProgress() >= 70 && split.getProgress() <= 76
                    && web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() * split.getProgress() / 100f) <= 2);
            onMainBounded(() -> split.setProgress(25));
            waitForUi("Accessible slider changes wipe", () -> web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() * 0.25f) <= 2);
            phase("comparison-divider-ok");
            onMainBounded(()->split.setProgress(50));
            waitForUi("Centered wipe for two-way scroll",()->web.getClipBounds()!=null&&Math.abs(web.getClipBounds().left-web.getWidth()/2)<=2);
            waitLinkedScrollReady(comparisonActivity,canvas,web,"wipe");
            double auroraBefore=readRootY(comparisonActivity);
            phase("comparison-wipe-aurora-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(canvas,0.30f,0.80f,0.28f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,auroraBefore,"wipe-aurora");
            phase("comparison-wipe-aurora-scroll-ok");
            double referenceBefore=readRootY(comparisonActivity);
            phase("comparison-wipe-reference-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(web,0.80f,0.80f,0.30f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,referenceBefore,"wipe-reference");
            phase("comparison-wipe-reference-scroll-ok");
            onMainBounded(()->web.scrollTo(0,0));
            try {waitForUi("Reference resets linked root",()->Math.abs(auroraRootY(comparisonActivity))<2&&Math.abs(webCssRootY(web))<2);}
            catch(AssertionError failure){comparisonScrollFailure(comparisonActivity,canvas,web,"reference-reset",failure);}
            result.putString("scrollSync","AURORA_ANDROID_COMPARISON_SCROLL_SYNC_OK side Aurora→reference and wipe both directions in CSS pixels");

            tapView(view(comparison, "Comparison mode Aurora", Button.class));
            waitForUi("Return to Aurora mode", () ->
                    canvas.isShown() && !split.isShown() && view(comparisonActivity,
                            "Android WebView reference", WebView.class) == null);
            waitForSurface(canvas, "Aurora vs WebView", 25);
            phase("comparison-modes-ok");
            phase("devtools-comparison-open");
            tapView(view(comparison,"Open Aurora DevTools",Button.class));
            checkDevToolsEntry(comparison);
            phase("devtools-comparison-ok");
            verifyBubbleEntry(comparison,"BubbleComparison");
            toggleBubbleMenu(comparison,"Ocultar burbuja DevTools","BubbleComparison");
            final Activity finalComparison=comparison;
            waitForUi("Bubble disabled from comparison menu",()->!view(finalComparison,"Floating Aurora DevTools",Button.class).isShown());
            result.putString("bubble","AURORA_ANDROID_DEVTOOLS_BUBBLE_OK all three menus, drag/dock, minimize, expand, modes, remove and restore");
            result.putString("devtools","AURORA_ANDROID_DEVTOOLS_OK main/playground/comparison, actual visual pick, styles, console, no guest click");
            result.putString("modes", "AURORA_ANDROID_COMPARISON_MODES_OK Aurora/reference/split/wipe and physical divider drag");
            result.putString("comparison", "AURORA_ANDROID_COMPARISON_OK native Canvas and independent WebView fixture");
            result.putString("result", comparisonOnly
                    ? "AURORA_ANDROID_COMPARISON_ISOLATION_OK hardware Canvas; catalog separately required"
                    : "AURORA_ANDROID_LAB_INSTRUMENTATION_OK");
        } catch (Throwable error) {
            phase("failed:" + error.getClass().getSimpleName() + ":" + error.getMessage());
            result.putString("failure", android.util.Log.getStackTraceString(error));
            resultCode = Activity.RESULT_CANCELED;
        } finally {
            phase("cleanup");
            final Activity closeComparison = comparison, closeLab = lab, closeMain = main;
            try {
                onMainBounded(() -> {
                    if (closeComparison != null) closeComparison.finish();
                    if (closeLab != null) closeLab.finish();
                    if (closeMain != null) closeMain.finish();
                });
            } catch(Throwable error) {
                result.putString("cleanupFailure",android.util.Log.getStackTraceString(error));
                resultCode=Activity.RESULT_CANCELED;
            }
        }
        phase("finish:" + resultCode);
        finish(resultCode, result);
    }

    /** A game's continuous animation need not ever reach Looper idle. */
    private void onMainBounded(Runnable operation) {
        if(Looper.myLooper()==Looper.getMainLooper()){operation.run();return;}
        CountDownLatch done=new CountDownLatch(1);
        final Throwable[] failure={null};
        Runnable task=()->{try{operation.run();}catch(Throwable error){failure[0]=error;}finally{done.countDown();}};
        require(uiHandler.post(task),"Could not schedule main thread test action");
        try {
            if(!done.await(10,TimeUnit.SECONDS)){
                uiHandler.removeCallbacks(task);
                throw new AssertionError("Main thread did not complete a test action within 10 seconds");
            }
        }catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw new AssertionError(interrupted);}
        if(failure[0]!=null)throw new AssertionError("Main-thread action failed",failure[0]);
    }
    private void memoryPhase(String name) {
        Runtime java=Runtime.getRuntime();
        phase(name+" javaUsed="+(java.totalMemory()-java.freeMemory())+" nativeAllocated="+Debug.getNativeHeapAllocatedSize()+" pssKiB="+Debug.getPss());
    }

    /** Standalone real native game startup and interaction on a fresh AVD. */

    private void verifyLuaCanvas(Activity lab,View surface,EditText html,EditText css,EditText lua,Button execute)throws Exception {
        Button editor=view(lab,"Show editor",Button.class);
        require(editor!=null,"Canvas fixture native editor");
        onMainBounded(editor::performClick);
        String script="local c=document:getElementById('scene');local ready=document:getElementById('state');assert(c.width==96 and c.height==64);assert(c:getContext('webgl')==nil);local g=c:getContext('2d');assert(g==c:getContext('2d') and g.canvas==c);assert(not pcall(function() c.width=999999 end));assert(c.width==96);assert(not pcall(function()g:fillRect(1,2,3)end));assert(not pcall(function()g.fillStyle=7 end));assert(not pcall(function()g:drawImage(c,0,0)end));g.fillStyle='#ff0000';g:fillRect(0,0,96,64);g:save();g:translate(12,12);g.fillStyle='#00ff00';g:beginPath();g:rect(0,0,12,12);g:fill();g:restore();assert(g.fillStyle=='#ff0000');g:beginPath();g:arc(30,28,4,0,6.283185307179586,false);g.fillStyle='#ff00ff';g:fill();c:addEventListener('click',function()g.fillStyle='#0000ff';g:fillRect(40,10,12,12);ready.textContent='CANVAS_CLICK' end);document:getElementById('resize'):addEventListener('click',function()c.width=96;assert(g==c:getContext('2d') and g.fillStyle=='#000000');ready.textContent='CANVAS_RESIZED' end);ready.textContent='CANVAS_READY'";
        onMainBounded(()->{
            html.setText("<canvas id='scene' width='96' height='64'></canvas><button id='resize'>Resize</button><p id='state'>PENDING</p>");
            css.setText("html,body{margin:0;padding:0;background:#ffffff;color:#111}canvas{position:absolute;left:0;top:0;width:96px;height:64px}button{position:absolute;left:0;top:66px;width:96px;height:36px}#state{position:absolute;top:110px;left:0;margin:0}");
            lua.setText(script);execute.performClick();
        });
        waitForSurface(surface,"CANVAS_READY",25);
        Button full=view(lab,"Expand preview",Button.class);
        onMainBounded(full::performClick);
        waitForUi("Native canvas full viewport ready",()->surface.getWidth()>100&&surface.getHeight()>160);
        awaitCanvasPixel(surface,4,4,0xff0000);awaitCanvasPixel(surface,18,18,0x00ff00);awaitCanvasPixel(surface,30,28,0xff00ff);
        phase("AURORA_ANDROID_LUA_CANVAS_PIXELS_OK");
        tapCanvasPoint(surface,45,15);
        waitForSurface(surface,"CANVAS_CLICK",15);
        awaitCanvasPixel(surface,45,15,0x0000ff);
        phase("AURORA_ANDROID_LUA_CANVAS_POINTER_OK");
        tapView(view(lab,"Open Aurora DevTools",Button.class));
        View panel=waitDevTools(lab);
        tapView(view(lab,"DevTools Console",Button.class));
        waitForUi("Shared Canvas console editor ready",()->{EditText v=view(lab,"Console command",EditText.class);return v!=null&&v.isShown()&&v.getWidth()>0;});
        EditText command=view(lab,"Console command",EditText.class);
        Button run=view(lab,"Execute console command",Button.class);
        Spinner lang=view(lab,"Console language",Spinner.class);View entries=view(lab,"Console entries",View.class);
        onMainBounded(()->{lang.setSelection(0);command.setText("var g=document.getElementById('scene').getContext('2d');var p=g.getImageData(45,15,1,1).data; if(p[0]!==0||p[1]!==0||p[2]!==255||p[3]!==255)throw Error('Shared Canvas blue pixel missing');g.fillStyle='#ffff00';g.fillRect(60,4,8,8);8317");run.performClick();});
        waitForUi("Real QuickJS reads Lua pixel and paints yellow",()->run.isEnabled()&&uiTextContains(entries,"JS ← 8317"));
        tapView(view(lab,"Close Aurora DevTools",Button.class));
        waitForUi("Canvas inspector closed",()->!panel.isShown());
        awaitCanvasPixel(surface,63,7,0xffff00);
        awaitCanvasPixel(surface,45,15,0x0000ff);
        tapCanvasPoint(surface,40,83);
        waitForSurface(surface,"CANVAS_RESIZED",15);
        awaitCanvasPixel(surface,4,4,0xffffff);awaitCanvasPixel(surface,63,7,0xffffff);
        phase("AURORA_ANDROID_LUA_CANVAS_SHARED_RESIZE_OK");
        // Replacing the page creates a new document and new pixel surface.
        onMainBounded(execute::performClick);
        waitForSurface(surface,"CANVAS_READY",25);
        awaitCanvasPixel(surface,4,4,0xff0000);awaitCanvasPixel(surface,45,15,0xff0000);
        phase("AURORA_ANDROID_LUA_CANVAS_RELOAD_OK");
        // Exact original public canvasLab literal, copied without alterations from cc973f15517fd8142350bc81ff9ea72fb8d9356f.
        final int fullBefore=surface.getHeight();
        onMainBounded(view(lab,"Show editor",Button.class)::performClick);
        waitForUi("Original editor reduced the native viewport",()->surface.getHeight()<fullBefore-80);
        final int editorHeight=surface.getHeight();
        onMainBounded(()->{html.setText("<main class=\"studio\">\n  <small>AURORA · CANVAS 2D</small>\n  <h1>Horizontes</h1>\n  <p>Haz clic en el cielo o cambia de escena.</p>\n  <canvas id=\"landscape\" width=\"320\" height=\"180\"></canvas>\n  <button id=\"next-scene\">Cambiar paisaje</button>\n  <span id=\"scene-name\">Amanecer</span>\n</main>");
            css.setText("* { box-sizing: border-box; }\nbody { margin: 0; padding: 24px; color: #f0f4ff; background: #151d2d; font: 16px system-ui; }\n.studio { max-width: 420px; margin:auto; padding: 20px; border: 1px solid #46536b; border-radius: 16px; background: #202b40; }\nsmall { color: #b6c5e8; letter-spacing:2px; }\nh1 { margin: 6px 0; font-size: 28px; }\np { color: #c2cadc; }\ncanvas { display:block; width:320px; height:180px; max-width:100%; background:#283a55; border-radius:10px; cursor:pointer; margin:18px 0; }\nbutton { background:#c1d9ff; color:#18263c; border:0; border-radius:8px; padding:10px 14px; font:inherit; cursor:pointer; }\nspan { margin-left:10px; color:#d5e4ff; }");
            lua.setText("local canvas = document:getElementById(\"landscape\")\nlocal ctx = canvas:getContext(\"2d\")\nlocal label = document:getElementById(\"scene-name\")\nlocal palettes = {\n  {\"Amanecer\", \"#F2A77D\", \"#FFD899\", \"#624D78\", \"#293F5C\", \"#F7E2BF\"},\n  {\"Montaña\", \"#8CC7E8\", \"#F8E9B6\", \"#658E9B\", \"#355A59\", \"#DBF4E6\"},\n  {\"Medianoche\", \"#202D57\", \"#CFD9FF\", \"#4B5185\", \"#15293A\", \"#A9C5F4\"}\n}\nlocal scene = 1\nlocal function mountain(color, x, y, peak, right)\n  ctx.fillStyle = color\n  ctx:beginPath()\n  ctx:moveTo(x, 145)\n  ctx:lineTo(peak, y)\n  ctx:lineTo(right, 145)\n  ctx:closePath()\n  ctx:fill()\nend\nlocal function draw()\n  local p = palettes[scene]\n  ctx:clearRect(0, 0, canvas.width, canvas.height)\n  ctx.fillStyle = p[2]\n  ctx:fillRect(0, 0, canvas.width, canvas.height)\n  ctx.fillStyle = p[3]\n  ctx:beginPath()\n  ctx:arc(238, 48, 24, 0, math.pi * 2)\n  ctx:fill()\n  mountain(p[4], -30, 42, 86, 220)\n  mountain(p[4], 154, 63, 268, 370)\n  mountain(p[5], -38, 82, 49, 168)\n  mountain(p[5], 96, 75, 174, 316)\n  ctx.fillStyle = p[5]\n  ctx:fillRect(0, 145, canvas.width, 35)\n  ctx.strokeStyle = p[6]\n  ctx.lineWidth = 2\n  for i = 1, 5 do\n    ctx:beginPath()\n    ctx:moveTo(42 + i * 38, 150 + i)\n    ctx:lineTo(64 + i * 38, 150 + i)\n    ctx:stroke()\n  end\n  ctx.fillStyle = p[6]\n  ctx.font = \"13px sans-serif\"\n  ctx:fillText(p[1], 10, 171)\n  label.textContent = p[1]\nend\nlocal function advance()\n  scene = scene % #palettes + 1\n  draw()\nend\ncanvas:addEventListener(\"click\", function() advance() end)\ndocument:getElementById(\"next-scene\"):addEventListener(\"click\", function() advance() end)\ndraw()");
            view(lab,"Expand preview",Button.class).performClick();});
        waitForUi("Original full preview measured before loading",()->surface.getHeight()>editorHeight+80);
        onMainBounded(execute::performClick);
        waitForSurface(surface,"Horizontes",25);
        originalCanvasTap(lab,surface,0xf2a77d);
        waitForSurface(surface,"Montaña",15);
        originalCanvasTap(lab,surface,0x8cc7e8);
        waitForSurface(surface,"Medianoche",15);
        originalCanvasTap(lab,surface,0x202d57);
        waitForSurface(surface,"Amanecer",15);
        assertVisibleCanvasColor(surface,0xf2a77d);
        phase("AURORA_ANDROID_HORIZONTES_ORIGINAL_OK");
    }
    private void originalCanvasTap(Activity lab,View surface,int expected)throws Exception {
        // Geometry is obtained from the actual native guest's DOM and actual
        // hit testing, without opening DevTools or changing the viewport.
        Object preview=reflectedField(lab,"preview");
        java.lang.reflect.Method loaderMethod=preview.getClass().getDeclaredMethod("getLoader");loaderMethod.setAccessible(true);
        Object loader=loaderMethod.invoke(preview);
        Class<?> callback=Class.forName(PACKAGE+".AuroraNativePageLoader$InspectorCallback",false,loader.getClass().getClassLoader());
        java.lang.reflect.Method evaluate=loader.getClass().getDeclaredMethod("evaluateInspector",String.class,String.class,callback);
        evaluate.setAccessible(true);
        java.util.concurrent.CountDownLatch finished=new java.util.concurrent.CountDownLatch(1);
        String[] response={null};
        Object listener=java.lang.reflect.Proxy.newProxyInstance(callback.getClassLoader(),new Class<?>[]{callback},(proxy,method,args)->{
            if("onResult".equals(method.getName())||"onError".equals(method.getName())){response[0]=method.getName()+":"+args[0];finished.countDown();}
            return null;
        });
        String probe="var c=document.getElementById('landscape');c.scrollIntoView({block:'center',behavior:'instant'});var r=c.getBoundingClientRect(), x=Math.ceil(r.left+r.width*.15), y=Math.ceil(r.top+r.height*.10), hit=document.elementFromPoint(x,y);JSON.stringify({probe:'canvas-geometry',x,y,rect:[r.left,r.top,r.width,r.height],viewport:[innerWidth,innerHeight],scroll:scrollY,hit:hit&&hit.id,sky:Array.from(c.getContext('2d').getImageData(48,18,1,1).data)})";
        evaluate.invoke(loader,"js",probe,listener);
        require(finished.await(15,java.util.concurrent.TimeUnit.SECONDS),"Original Horizontes geometry callback");
        require(response[0]!=null&&response[0].startsWith("onResult:"),"Actual native Canvas geometry failed: "+response[0]);
        org.json.JSONObject reply=new org.json.JSONObject(response[0].substring("onResult:".length()));
        require(reply.optBoolean("success"),"Native Canvas geometry command failed: "+reply);
        org.json.JSONArray entries=reply.getJSONArray("entries");org.json.JSONObject geometry=null;
        for(int i=entries.length()-1;i>=0;i--){String msg=entries.getJSONObject(i).optString("message");
            if(msg.startsWith("JS ←")&&msg.contains("canvas-geometry")){String raw=msg.substring("JS ←".length()).trim();if(raw.startsWith("\""))raw=(String)new org.json.JSONTokener(raw).nextValue();geometry=new org.json.JSONObject(raw);break;}}
        require(geometry!=null,"Missing genuine Canvas DOM geometry: "+reply);
        phase("original-Horizontes-native-geometry:"+geometry);
        final float[] physicalCss=new float[2];
        onMainBounded(()->{float density=surface.getResources().getDisplayMetrics().density;physicalCss[0]=surface.getWidth()/density;physicalCss[1]=surface.getHeight()/density;});
        org.json.JSONArray viewport=geometry.getJSONArray("viewport");
        phase("original-Horizontes-physical-viewport:"+physicalCss[0]+"x"+physicalCss[1]);
        require(Math.abs(viewport.getDouble(0)-physicalCss[0])<2&&Math.abs(viewport.getDouble(1)-physicalCss[1])<2,"Actual guest viewport differs from measured native surface: "+geometry);
        org.json.JSONArray sky=geometry.getJSONArray("sky");
        require((sky.getInt(0)<<16|sky.getInt(1)<<8|sky.getInt(2))==expected&&sky.getInt(3)==255,"Original native Canvas actual pixel readback");
        int x=geometry.getInt("x"),y=geometry.getInt("y");
        require("landscape".equals(geometry.optString("hit")),"Original canvas native elementFromPoint not canvas: "+geometry);
        awaitCanvasPixel(surface,x,y,expected);
        tapCanvasPoint(surface,x,y);
    }
    private void assertVisibleCanvasColor(View surface,int expected) {
        long deadline=SystemClock.uptimeMillis()+15000;
        while(SystemClock.uptimeMillis()<deadline) {
            Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
            android.graphics.Bitmap screenshot=getUiAutomation().takeScreenshot();
            if(screenshot!=null){
                int count=0;
                for(int y=Math.max(0,bounds.top+4);y<Math.min(bounds.bottom-4,screenshot.getHeight()-4);y+=3)
                    for(int x=Math.max(0,bounds.left+4);x<Math.min(bounds.right-4,screenshot.getWidth()-4);x+=3)
                        if((screenshot.getPixel(x,y)&0xffffff)==expected)count++;
                screenshot.recycle();
                if(count>30){phase("original-Horizontes-sky:#"+Integer.toHexString(expected)+":pixels="+count);return;}
            }
            SystemClock.sleep(150);
        }
        throw new AssertionError("Actual original Horizontes sky color absent: #"+Integer.toHexString(expected));
    }
    private void tapCanvasPoint(View surface,int x,int y) {
        float[] point=new float[2];
        onMainBounded(()->{int[] where=new int[2];surface.getLocationOnScreen(where);float density=surface.getResources().getDisplayMetrics().density;point[0]=where[0]+x*density;point[1]=where[1]+y*density;});
        touchScreen(point[0],point[1]);
    }
    private void awaitCanvasPixel(View surface,int x,int y,int expected) {
        long deadline=SystemClock.uptimeMillis()+15000;int actual=-1;
        while(SystemClock.uptimeMillis()<deadline){
            int[] location=new int[2];
            onMainBounded(()->{int[] where=new int[2];surface.getLocationOnScreen(where);float density=surface.getResources().getDisplayMetrics().density;location[0]=where[0]+Math.round(x*density);location[1]=where[1]+Math.round(y*density);});
            android.graphics.Bitmap screenshot=getUiAutomation().takeScreenshot();
            if(screenshot!=null){
                if(location[0]>=0&&location[0]<screenshot.getWidth()&&location[1]>=0&&location[1]<screenshot.getHeight())actual=screenshot.getPixel(location[0],location[1])&0xffffff;
                screenshot.recycle();
                if(actual==expected){phase("canvas-pixel:"+x+","+y+"=#"+Integer.toHexString(actual));return;}
            }
            SystemClock.sleep(150);
        }
        throw new AssertionError("Actual native Canvas pixel "+x+","+y+" expected #"+Integer.toHexString(expected)+" got #"+Integer.toHexString(actual));
    }

    private void runSunnySuite() {
        Bundle result=new Bundle();Activity main=null,lab=null;int code=Activity.RESULT_OK;
        try {
            memoryPhase("sunny-main-launch");
            main=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            lab=openMenu(main,"Lua Playground",PACKAGE+".LabActivity");
            require(findType(lab.getWindow().getDecorView(),WebView.class)==null,"Sunny must render in Aurora, not WebView");
            Spinner examples=view(lab,"Lua examples",Spinner.class);
            View surface=view(lab,"Aurora native renderer",View.class);
            require(examples!=null&&surface!=null,"Missing native Sunny viewport");
            final boolean diagnosticSoftware = "sunny-software".equals(suite);
            final boolean alternateHardware = "sunny-alt-hardware".equals(suite);
            onMainBounded(() -> {
                if (diagnosticSoftware) surface.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
                int expected = diagnosticSoftware ? View.LAYER_TYPE_SOFTWARE : View.LAYER_TYPE_HARDWARE;
                require(surface.getLayerType() == expected, "Unexpected Sunny Canvas layer type");
            });
            phase(diagnosticSoftware ? "AURORA_ANDROID_SUNNY_SOFTWARE_LAYER" : alternateHardware
                    ? "AURORA_ANDROID_SUNNY_ALT_HARDWARE_LAYER" : "AURORA_ANDROID_SUNNY_HARDWARE_LAYER");

            Button expand=view(lab,"Expand preview",Button.class);
            require(expand!=null,"Missing preview expansion");
            onMainBounded(expand::performClick);
            memoryPhase("sunny-catalog-choose");
            choose(examples,"Sunny Cluck");
            memoryPhase("sunny-selection-dispatched");
            waitForSurface(surface,"Sunny Cluck",60);
            waitForSurface(surface,"PLAY",35);
            if(alternateHardware)waitForUi("Sunny alternate hardware-accelerated View",surface::isHardwareAccelerated);
            memoryPhase("sunny-title-ready");
            tapRenderedText(surface,"PLAY");
            memoryPhase("sunny-play-touch-returned");
            waitForSurfaceAbsent(surface,"PLAY","Sunny Cluck",35);
            memoryPhase("sunny-playing");
            waitForGeometryProgress(surface,30);
            memoryPhase("sunny-timer-frames");
            result.putString("sunny", diagnosticSoftware
                    ? "AURORA_ANDROID_SUNNY_SOFTWARE_OK diagnostic-only software Canvas; native title, physical PLAY touch, Lua-driven geometry frames"
                    : alternateHardware
                    ? "AURORA_ANDROID_SUNNY_ALT_HARDWARE_OK alternate emulator hardware Canvas; native title, physical PLAY touch, Lua-driven geometry frames"
                    : "AURORA_ANDROID_SUNNY_CLUCK_OK hardware Canvas; native title, physical PLAY touch, Lua-driven geometry frames");
        }catch(Throwable error){
            phase("sunny-failed:"+error.getClass().getSimpleName()+":"+error.getMessage());
            result.putString("failure",android.util.Log.getStackTraceString(error));code=Activity.RESULT_CANCELED;
        }finally{
            final Activity closeLab=lab,closeMain=main;
            try{onMainBounded(()->{if(closeLab!=null)closeLab.finish();if(closeMain!=null)closeMain.finish();});}
            catch(Throwable error){result.putString("cleanupFailure",android.util.Log.getStackTraceString(error));code=Activity.RESULT_CANCELED;}
        }
        phase("sunny-finish:"+code);finish(code,result);
    }
    private void waitForSurfaceAbsent(View surface,String removed,String retained,int seconds)throws Exception {
        long deadline=SystemClock.uptimeMillis()+seconds*1000L;
        while(SystemClock.uptimeMillis()<deadline){
            String actual=surfaceText(surface);
            if(actual.contains(retained)&&!actual.contains(removed))return;
            SystemClock.sleep(250);
        }
        throw new AssertionError("Sunny PLAY overlay did not disappear after the physical tap");
    }
    private long geometryHash(View surface) {
        final long[] hash={0};
        onMainBounded(()->{
            try {
                Object list=surface.getClass().getMethod("getDisplayList").invoke(surface);
                if(list==null)return;
                long value=1469598103934665603L;
                Class<?> cls=null;java.lang.reflect.Field[] fields=null;java.lang.reflect.Field transform=null;
                int count=0;
                for(Object command:(Iterable<?>)list.getClass().getMethod("commands").invoke(list)){
                    if(command.getClass()!=cls){
                        cls=command.getClass();
                        fields=new java.lang.reflect.Field[]{cls.getField("x"),cls.getField("y"),cls.getField("width"),cls.getField("height"),cls.getField("x2"),cls.getField("y2")};
                        transform=cls.getField("transform");
                    }
                    for(java.lang.reflect.Field f:fields)value=(value^Float.floatToIntBits(f.getFloat(command)))*1099511628211L;
                    for(float n:(float[])transform.get(command))value=(value^Float.floatToIntBits(n))*1099511628211L;
                    count++;
                }
                hash[0]=count==0?0:value;
            }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
        });
        return hash[0];
    }
    private void waitForGeometryProgress(View surface,int seconds) {
        long deadline=SystemClock.uptimeMillis()+seconds*1000L,previous=geometryHash(surface);
        int changes=0;
        while(SystemClock.uptimeMillis()<deadline){
            SystemClock.sleep(350);
            long next=geometryHash(surface);
            if(next!=0&&next!=previous){if(previous!=0)changes++;previous=next;}
            if(changes>=2)return;
        }
        throw new AssertionError("Sunny Lua timer did not produce two subsequent distinct geometry frames");
    }

    private void verifyNativeTabs(Activity owner)throws Exception{
        View first=view(owner,"Native Android Canvas surface",View.class);
        waitForSurface(first,"Local HTML fixture",15);
        int w=first.getWidth(),h=first.getHeight();
        tapOverflow(owner,"DevTools",PACKAGE+".DevTools");
        waitDevTools(owner);
        waitForUi("Tab console actual control laid out",()->{Button v=view(owner,"DevTools Console",Button.class);return v!=null&&v.isShown()&&v.getWidth()>0&&v.getHeight()>0;});
        tapView(view(owner,"DevTools Console",Button.class));
        waitForUi("Tab native console editor visible",()->{EditText v=view(owner,"Console command",EditText.class);return v!=null&&v.isShown()&&v.getWidth()>0&&v.getHeight()>0;});
        EditText command=view(owner,"Console command",EditText.class);
        Button execute=view(owner,"Execute console command",Button.class);
        android.widget.Spinner lang=view(owner,"Console language",android.widget.Spinner.class);
        onMainBounded(()->{lang.setSelection(0);command.setText("document.querySelector('h1').textContent='Tab one retained'");execute.performClick();});
        waitForUi("Native tab mutation completed",execute::isEnabled);
        tapView(view(owner,"Close Aurora DevTools",Button.class));
        waitForSurface(first,"Tab one retained",10);
        openTabs(owner);
        require(first.getWidth()==w&&first.getHeight()==h,"Sidebar changed page viewport");
        checkDarkAppearance(owner,null,"main-tabs");
        sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        waitForUi("System Back closes browser tabs first",()->view(owner,"Browser tabs panel",View.class)==null);
        require(first.getWidth()==w&&first.getHeight()==h,"System Back changed viewport");
        openTabs(owner);
        tapMeasuredTabAction(owner,"New browser tab");
        waitForUi("Independent native tab surface attached",()->{View v=view(owner,"Native Android Canvas surface",View.class);return v!=null&&v!=first&&v.getHeight()>0;});
        View second=view(owner,"Native Android Canvas surface",View.class);
        require(first!=second,"Tab reused first surface");
        waitForSurface(second,"Local HTML fixture",15);
        require(!surfaceText(second).contains("Tab one retained"),"Tab state leaked into fresh document");
        openTabs(owner);
        tapMeasuredTabAction(owner,"Select browser tab 1");
        waitForUi("Original native surface reattached",()->view(owner,"Native Android Canvas surface",View.class)==first);
        waitForSurface(first,"Tab one retained",10);
        openTabs(owner);
        tapMeasuredTabAction(owner,"Close browser tab 2");
        waitForUi("Closed tab removed from actual sidebar",()->view(owner,"Close browser tab 2",Button.class)==null);
        tapMeasuredTabAction(owner,"Close browser tabs");
        require(view(owner,"Native Android Canvas surface",View.class)==first,"Closing background tab replaced active view");
        memoryPhase("native-tabs-retained-and-closed");
        phase("AURORA_ANDROID_ZEN_TABS_OK independent native DOM, attached surface identity, close");
    }
    private void runSvgArcsSuite(){
        Bundle result=new Bundle();Activity screen=null;int resultCode=Activity.RESULT_CANCELED;
        try{
            screen=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".ComparisonActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View canvas=view(screen,"Aurora native renderer",View.class);
            EditText address=view(screen,"Comparison web address",EditText.class);
            require(canvas!=null&&address!=null,"Actual native comparison controls");
            waitForSurface(canvas,"Aurora vs WebView",30);
            final Activity owner=screen;
            waitForUi("Signed arc comparison has focus",()->owner.getWindow().getDecorView().hasWindowFocus());
            verifySignedSvgArcs(screen,address,canvas,result);
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(screen!=null){Activity owner=screen;onMainBounded(owner::finish);}finish(resultCode,result);}
    }

    private void verifySignedSvgArcs(Activity screen,EditText address,View canvas,Bundle result)throws Exception {
        // Exact original Linux synthetic controls, never actual DuckDuckGo artwork.
        final String flags="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><marker id=\"arrow\" markerWidth=\"8\" markerHeight=\"8\" refX=\"7\" refY=\"4\" orient=\"auto\" markerUnits=\"userSpaceOnUse\"><path d=\"M0 0L8 4 0 8Z\" fill=\"#e03040\"/></marker></defs>\n<g fill=\"#3040d0\"><path d=\"M30 20 A18 18 0 0 0 12 38Z\"/></g><g transform=\"translate(55 0)\" fill=\"#45dcb4\"><path d=\"M30 20 A18 18 0 0 1 12 38Z\"/></g><g transform=\"translate(110 0)\" fill=\"#e03040\"><path d=\"M30 20 A18 18 0 1 0 12 38Z\"/></g><g transform=\"translate(165 0)\" fill=\"#f2c14e\"><path d=\"M30 20 A18 18 0 1 1 12 38Z\"/></g>\n<path d=\"M20 82 A22 12 35 0 0 66 85\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M86 82 A22 12 -35 0 1 132 85\" fill=\"none\" stroke=\"#45dcb4\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M108 110 A0 10 0 0 1 152 110\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"3\"/><path d=\"M150 70 A12 10 0 1 1 150 70\" fill=\"none\" stroke=\"#e03040\" stroke-width=\"3\"/>\n<path d=\"M170 82 A8 5 35 0 1 224 90L224 106 170 106Z\" fill=\"#a0e020\"/>\n</svg>";
        final String opacity="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><clipPath id=\"window\"><path clip-rule=\"evenodd\" d=\"M0 0H240V120H0Z M102 48H138V72H102Z\"/></clipPath></defs><g clip-path=\"url(#window)\"><path fill=\"#f2c14e\" fill-rule=\"evenodd\" d=\"M15 8 C40 4 46 50 74 25 S105 12 110 35 Q95 62 65 52 T15 45 Z M25 20 C38 12 44 30 33 36 Z\"/><path fill=\"#45dcb4\" d=\"M140 12 a22 12 30 0 1 42 20 22 12 30 0 1 -42 -20Z M165 10a12 18 -25 1 0 24 0 12 18 -25 1 0 -24 0Z\"/><g opacity=\".8\"><path fill=\"#3040d0\" d=\"M15 75C45 58 72 70 90 105L15 112Z\"/><path fill=\"#e03040\" d=\"M42 75a28 10 15 1 1 52 12a28 10 15 1 1 -52 -12Z\"/></g><path fill=\"#fff\" d=\"M145 65a18 18 0 1 0 36 0 18 18 0 1 0 -36 0Z\"/><path fill=\"#14213d\" d=\"M149 65a14 14 0 1 0 28 0 14 14 0 1 0 -28 0Z\"/><path fill=\"#a0e020\" d=\"M194.5 76.5c12.3.4 26.5-5.2 30.5.5s-3.5 16.5-15.5 23.5l-16.5 6.5z m5.2-.6a4.5 4.5 0 014.5 4.5 4.5 4.5 0 01-4.5-4.5z\"/></g></svg>";
        java.net.ServerSocket hostSocket=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"));
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        Thread host=localFixtureHost(hostSocket,stopped,path->{
            if("/flags.html".equals(path)||"/opacity.html".equals(path)){
                String fixture=path.startsWith("/flags")?"flags":"opacity";
                String inline=fixture.equals("flags")?flags:opacity;
                return new LocalReply("text/html","<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}"
                    +".arc{position:absolute;left:16px;top:32px;width:240px;height:120px;background:#fff}.arc svg{display:block;width:240px;height:120px}</style>"
                    +"<h1>Native signed arc "+fixture+"</h1><div class='arc'>"+inline+"</div>");
            }
            return null;
        });
        try{
            float density=screen.getResources().getDisplayMetrics().density;
            int width=Math.round(240*density),height=Math.round(120*density);
            org.json.JSONArray reports=new org.json.JSONArray();
            for(String fixture:new String[]{"flags","opacity"}){
                tapView(view(screen,"Comparison mode Aurora",Button.class));
                onMainBounded(()->address.setText("http://127.0.0.1:"+hostSocket.getLocalPort()+"/"+fixture+".html"));
                onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
                waitForSurface(canvas,"Native signed arc "+fixture,30);
                checkDarkAppearance(screen,null,"ddg-arc-"+fixture+"-native");
                int[] actual=arcCrop(screen,canvas,density);
                tapView(view(screen,"Comparison mode Reference",Button.class));
                long deadline=SystemClock.uptimeMillis()+20000;
                while(SystemClock.uptimeMillis()<deadline&&!comparisonStatus(screen,"referenceStatus").contains("Listo"))SystemClock.sleep(150);
                require(comparisonStatus(screen,"referenceStatus").contains("Listo"),"Signed arc WebView oracle unavailable");
                WebView reference=view(screen,"Android WebView reference",WebView.class);
                checkDarkAppearance(screen,null,"ddg-arc-"+fixture+"-reference");
                int[] expected=arcCrop(screen,reference,density);
                int severe=0,interior=0,interiorErrors=0,actualColored=0,expectedColored=0;
                for(int y=0;y<height;y++)for(int x=0;x<width;x++){
                    int at=y*width+x,delta=colorDelta(actual[at],expected[at]);
                    if(delta>64)severe++;
                    if(colorDelta(actual[at],0xffffffff)>64)actualColored++;
                    if(colorDelta(expected[at],0xffffffff)>64)expectedColored++;
                    if(x<2||y<2||x+2>=width||y+2>=height)continue;
                    boolean flat=true;
                    for(int dy=-2;dy<=2&&flat;dy++)for(int dx=-2;dx<=2;dx++)
                        if(colorDelta(expected[at],expected[(y+dy)*width+x+dx])>8){flat=false;break;}
                    if(flat){interior++;if(delta>16)interiorErrors++;}
                }
                org.json.JSONObject metric=new org.json.JSONObject();
                metric.put("fixture",fixture);metric.put("pixels",actual.length);metric.put("severeGt64",severe);
                metric.put("flatInterior",interior);metric.put("interiorGt16",interiorErrors);
                metric.put("actualColored",actualColored);metric.put("referenceColored",expectedColored);reports.put(metric);
                result.putString("nativeArcReport",reports.toString());
                require(actualColored>2000&&expectedColored>2000&&interior>10000,"Signed arc fixture must contain real geometry and independent oracle");
                require(interiorErrors<=2 && severe<300,"Native signed arc differs from independent SVG oracle: "+metric);
            }
            result.putString("nativeSignedArcs","AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK "+reports);
        }finally{stopped.set(true);hostSocket.close();host.join(1500);}
    }


    private static final class LocalReply {
        final String mime;final byte[] bytes;
        LocalReply(String mime,byte[] bytes){this.mime=mime;this.bytes=bytes;}
        LocalReply(String mime,String text){this(mime,text.getBytes(java.nio.charset.StandardCharsets.UTF_8));}
    }

    private static Thread localFixtureHost(java.net.ServerSocket server,java.util.concurrent.atomic.AtomicBoolean stopped,
            java.util.function.Function<String,LocalReply> responder) throws Exception {
        server.setSoTimeout(500);
        Thread host=new Thread(()->{
            while(!stopped.get())try(java.net.Socket socket=server.accept()){
                socket.setSoTimeout(2000);
                java.io.BufferedReader in=new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(),java.nio.charset.StandardCharsets.US_ASCII));
                String line=in.readLine();if(line==null)continue;
                String[] fields=line.split(" ");String path=fields.length>=2?fields[1]:"";
                for(int i=0;i<32;i++){String header=in.readLine();if(header==null||header.isEmpty())break;}
                LocalReply reply=responder.apply(path);
                String status=reply==null?"404 Not Found":"200 OK";
                if(reply==null)reply=new LocalReply("text/plain","");
                java.io.OutputStream out=socket.getOutputStream();
                out.write(("HTTP/1.1 "+status+"\r\nContent-Type: "+reply.mime+"\r\nContent-Length: "+reply.bytes.length+
                    "\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                out.write(reply.bytes);out.flush();
            }catch(java.net.SocketTimeoutException wait){}catch(java.io.IOException failure){if(!stopped.get())android.util.Log.w("AuroraLabSmoke","Local stylesheet-origin fixture host unavailable",failure);}
        },"aurora-stylesheet-origin-host");
        host.setDaemon(true);host.start();return host;
    }

    /** Original 21px transparent magnifier: exact cyan source vs red decoy. */
    private static byte[] magnifierPng(int colour) {
        android.graphics.Bitmap bitmap=android.graphics.Bitmap.createBitmap(21,21,android.graphics.Bitmap.Config.ARGB_8888);
        for(int y=0;y<21;y++)for(int x=0;x<21;x++){
            int dx=x-8,dy=y-8,r=dx*dx+dy*dy;
            boolean ring=r>=16&&r<=49;
            boolean handle=x>=11&&y>=11&&x<=19&&y<=19&&Math.abs(x-y)<=1;
            if(ring||handle)bitmap.setPixel(x,y,colour);
        }
        java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
        bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,bytes);bitmap.recycle();return bytes.toByteArray();
    }

    private void assertActualSchemePixel(View view,int expected) throws Exception {
        long deadline=SystemClock.uptimeMillis()+8000;
        int actual=-1;
        while(SystemClock.uptimeMillis()<deadline){
            int[] location=new int[2];onMainBounded(()->view.getLocationOnScreen(location));
            int offset=Math.max(2,Math.round(5*view.getResources().getDisplayMetrics().density));
            android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();
            if(shot!=null){
                try{
                    int px=location[0]+offset,py=location[1]+offset;
                    if(px>=0&&py>=0&&px<shot.getWidth()&&py<shot.getHeight())actual=shot.getPixel(px,py)&0xffffff;
                }finally{shot.recycle();}
            }
            if(actual==expected){phase("actual-guest-scheme:"+Integer.toHexString(actual));return;}
            SystemClock.sleep(100);
        }
        require(actual==expected,"Actual guest CSS scheme expected "+Integer.toHexString(expected)+" actual "+Integer.toHexString(actual));
    }
    private boolean tapNativeImeDone(){
        android.app.UiAutomation automation=getUiAutomation();
        android.accessibilityservice.AccessibilityServiceInfo service=automation.getServiceInfo();
        if(service==null)return false;
        int old=service.flags;service.flags|=android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        automation.setServiceInfo(service);
        try{
            long deadline=SystemClock.uptimeMillis()+4000;
            while(SystemClock.uptimeMillis()<deadline){
                for(android.view.accessibility.AccessibilityWindowInfo window:automation.getWindows()){
                    if(window.getType()!=android.view.accessibility.AccessibilityWindowInfo.TYPE_INPUT_METHOD)continue;
                    android.view.accessibility.AccessibilityNodeInfo root=window.getRoot();
                    if(root==null)continue;
                    java.util.ArrayDeque<android.view.accessibility.AccessibilityNodeInfo> pending=new java.util.ArrayDeque<>();pending.add(root);
                    int seen=0;while(!pending.isEmpty()&&seen++<512){
                        android.view.accessibility.AccessibilityNodeInfo n=pending.remove();
                        String desc=String.valueOf(n.getContentDescription()),txt=String.valueOf(n.getText());
                        if(n.isVisibleToUser()&&(desc.matches("(?i)done|enter|go|search")||txt.matches("(?i)done|enter|go|search"))){
                            Rect bounds=new Rect();n.getBoundsInScreen(bounds);
                            if(!bounds.isEmpty()){
                                // Instrumentation.sendPointerSync is target-UID
                                // confined and cannot tap the separate IME app.
                                // UiAutomation uses the emulator's authorized
                                // system input route for this physical screen event.
                                long time=SystemClock.uptimeMillis();
                                MotionEvent down=MotionEvent.obtain(time,time,MotionEvent.ACTION_DOWN,bounds.centerX(),bounds.centerY(),0);
                                try{down.setSource(InputDevice.SOURCE_TOUCHSCREEN);require(automation.injectInputEvent(down,true),"IME key down injected");}finally{down.recycle();}
                                SystemClock.sleep(40);
                                MotionEvent up=MotionEvent.obtain(time,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,bounds.centerX(),bounds.centerY(),0);
                                try{up.setSource(InputDevice.SOURCE_TOUCHSCREEN);require(automation.injectInputEvent(up,true),"IME key up injected");}finally{up.recycle();}
                                return true;
                            }
                        }
                        for(int i=0;i<n.getChildCount();i++){android.view.accessibility.AccessibilityNodeInfo child=n.getChild(i);if(child!=null)pending.add(child);}
                    }
                }
                SystemClock.sleep(200);
            }
            return false;
        }finally{service.flags=old;automation.setServiceInfo(service);}
    }

    private int focusedCaretX(View surface,float density,boolean requireBlink){
        long deadline=SystemClock.uptimeMillis()+3200;
        boolean absent=false;int found=-1;
        while(SystemClock.uptimeMillis()<deadline){
            Rect rect=new Rect();onMainBounded(()->setScreenBounds(surface,rect));
            android.graphics.Bitmap snap=getUiAutomation().takeScreenshot();
            if(snap!=null){
                int n=0,sum=0;
                for(int y=rect.top+Math.round(47*density);y<rect.top+Math.round(80*density);y++)
                    for(int x=rect.left+Math.round(18*density);x<rect.left+Math.round(198*density);x++){
                        if(x<0||y<0||x>=snap.getWidth()||y>=snap.getHeight())continue;
                        int rgb=snap.getPixel(x,y)&0xffffff,r=rgb>>16,g=rgb>>8&255,b=rgb&255;
                        if(r>140&&g<80&&b<100&&r>g+90){n++;sum+=x-rect.left;}
                    }
                snap.recycle();
                if(n>=4)found=sum/n;else absent=true;
                if(found>=0&&(!requireBlink||absent))return found;
            }
            SystemClock.sleep(70);
        }
        throw new AssertionError("Actual authored red caret did not "+(requireBlink?"blink":"appear")+"; found="+found+" absent="+absent);
    }
    private int focusedGlyphPixels(View surface,float density,int expected){
        Rect b=new Rect();onMainBounded(()->setScreenBounds(surface,b));
        android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"Actual native image screenshot");
        int count=0;
        for(int y=b.top+Math.round(44*density);y<b.top+Math.round(86*density);y++)
            for(int x=b.left+Math.round(215*density);x<b.left+Math.round(286*density);x++){
                if(x<0||y<0||x>=shot.getWidth()||y>=shot.getHeight())continue;
                if((shot.getPixel(x,y)&0xffffff)==expected)count++;
            }
        shot.recycle();return count;
    }

    private int waitFocusedGlyphPixels(View surface,float density,int color){
        long deadline=SystemClock.uptimeMillis()+5000;
        int n=0;while(SystemClock.uptimeMillis()<deadline){n=focusedGlyphPixels(surface,density,color);if(n>30)return n;SystemClock.sleep(100);}
        return n;
    }
    private int displayListReplacements(View surface,long duration){
        Object previous=null;int changes=0;long deadline=SystemClock.uptimeMillis()+duration;
        while(SystemClock.uptimeMillis()<deadline){
            final Object[] value={null};
            onMainBounded(()->{try{value[0]=surface.getClass().getMethod("getDisplayList").invoke(surface);}catch(Exception x){throw new RuntimeException(x);}});
            if(previous!=null&&value[0]!=previous)changes++;
            previous=value[0];SystemClock.sleep(80);
        }
        return changes;
    }
    /** Real native search: open keyboard, authored outline suppression and newly applicable icon. */
    private void runFocusedSearchSuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        try(java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"))){
            java.util.concurrent.atomic.AtomicInteger normal=new java.util.concurrent.atomic.AtomicInteger(),focused=new java.util.concurrent.atomic.AtomicInteger();
            byte[] ordinary=magnifierPng(0xff00aadd),active=magnifierPng(0xffff00ff);
            String root="http://127.0.0.1:"+server.getLocalPort();
            String page="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><style>"
                +"html,body{margin:0;background:#f4f4f4;color:#222;font:16px sans-serif}"
                +"form{position:absolute;left:10px;top:44px;width:272px;height:40px;border:1px solid #aaa;background:#fff}"
                +"input{appearance:none;box-sizing:border-box;position:absolute;left:8px;top:0;width:180px;height:38px;background:#fff;border:0;padding:4px;color:#111;caret-color:#d01020}"
                +"input:focus{outline:none}button{position:absolute;right:0;top:0;width:48px;height:38px;border:0;background:#fff;background-image:url('/gray.png');background-position:center;background-size:auto;background-repeat:no-repeat}"
                +"form:focus-within button{background-color:#5b9e4d;background-image:url('/active.png')}</style>"
                +"<h1 style='font-size:16px;margin:4px'>Focused native search</h1><form><input name='q' type='search' aria-label='Search'><button type='submit' aria-label='Search'></button></form><p style='position:absolute;top:95px'>Blur target</p>";
            Thread host=localFixtureHost(server,stopped,path->{
                if("/page.html".equals(path))return new LocalReply("text/html",page);
                if("/gray.png".equals(path)){normal.incrementAndGet();return new LocalReply("image/png",ordinary);}
                if("/active.png".equals(path)){focused.incrementAndGet();return new LocalReply("image/png",active);}
                return null;
            });
            try{
                owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
                require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser only");
                waitForSurface(surface,"Local HTML fixture",15);
                navigateNative(owner,root+"/page.html","Focused native search");
                Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                float density=activity.getResources().getDisplayMetrics().density;Rect before=new Rect();onMainBounded(()->setScreenBounds(surface,before));
                require(normal.get()==1&&focused.get()==0,"Only normal asset loaded initially");
                int normalPixels=waitFocusedGlyphPixels(surface,density,0x00aadd);
                require(normalPixels>30,"Full neutral magnifier observed before focus: "+normalPixels);
                checkDarkAppearance(owner,null,"search-unfocused");
                touchScreen(before.left+70*density,before.top+63*density);
                waitForUi("Native search editable",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                waitForUi("Real keyboard visible",()->{android.view.WindowInsets insets=activity.getWindow().getDecorView().getRootWindowInsets();return insets!=null&&insets.isVisible(android.view.WindowInsets.Type.ime());});
                if(!baseline)waitForUi("Adaptive focused image fetched",()->focused.get()==1);
                SystemClock.sleep(800);
                Rect b=new Rect();onMainBounded(()->setScreenBounds(surface,b));android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"Native focused screenshot");
                int blue=0,magenta=0,green=0;
                for(int y=b.top+Math.round(44*density);y<b.top+Math.round(84*density);y++)for(int x=b.left+Math.round(10*density);x<b.left+Math.round(282*density);x++){
                    if(x<0||y<0||x>=shot.getWidth()||y>=shot.getHeight())continue;
                    int rgb=shot.getPixel(x,y)&0xffffff,r=rgb>>16,g=rgb>>8&255,bl=rgb&255;
                    if(x<b.left+200*density&&bl>r+40&&bl>g+15)blue++;
                    if(rgb==0xff00ff)magenta++;if(rgb==0x5b9e4d)green++;
                }shot.recycle();
                phase("FOCUSED_SEARCH_NATIVE baseline="+baseline+" authoredRingBlue="+blue+" focusedGlyph="+magenta+" focusedGreen="+green+" requests="+normal.get()+"/"+focused.get());
                checkDarkAppearance(owner,null,"search-focused-empty");
                require(green>100,"Focused authored button color");
                if(baseline){require(blue>20&&magenta==0&&focused.get()==0,"Reproduce baseline unconditional blue overlay and absent focused icon");}
                else{
                    int actual=waitFocusedGlyphPixels(surface,density,0xff00ff);
                    phase("FOCUSED_GLYPH_PAIR normal="+normalPixels+" active="+actual);
                    require(blue==0&&actual==normalPixels&&focused.get()==1,"No forced outline; full same-shape focused icon");
                }
                int emptyCaret=baseline?-1:focusedCaretX(surface,density,true);
                onMainBounded(()->{android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());require(input!=null&&input.commitText("hola",1),"Native IME commit");});
                waitForSurface(surface,"hola",8);
                checkDarkAppearance(owner,null,"search-focused-typed");
                if(!baseline){
                    int endCaret=focusedCaretX(surface,density,false);
                    onMainBounded(()->{android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());require(input!=null&&input.setSelection(2,2),"Native caret middle");});
                    waitForUi("Native selection confirmed by engine callback",()->{
                        String state=String.valueOf(reflectedField(activity,"lastTextInputState"));
                        return state.contains("\"selectionStart\":2")&&state.contains("\"selectionEnd\":2");
                    });
                    SystemClock.sleep(180); // compositor publication after confirmed input callback
                    int middleCaret=focusedCaretX(surface,density,false);
                    phase("FOCUSED_CARET_NATIVE empty="+emptyCaret+" middle="+middleCaret+" end="+endCaret);
                    require(emptyCaret<middleCaret&&middleCaret<endCaret,"Native caret position matches empty, middle and end");
                    checkDarkAppearance(owner,null,"search-focused-middle");
                    int focusedReplacements=displayListReplacements(surface,2200);
                    phase("FOCUSED_CARET_ACTIVE_REPLACEMENTS "+focusedReplacements);
                    require(focusedReplacements>=2&&focusedReplacements<=8,"Caret replacement lists bounded to blink cadence");
                }
                touchScreen(b.left+38*density,b.top+109*density);
                waitForUi("Search blurred",()->!String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                checkDarkAppearance(owner,null,"search-blurred");
                if(!baseline){
                    SystemClock.sleep(600);
                    int idleReplacements=displayListReplacements(surface,2200);
                    phase("FOCUSED_CARET_IDLE_REPLACEMENTS "+idleReplacements);
                    require(idleReplacements==0,"Blur cancels caret-driven list replacements");
                }
                phase(baseline?"AURORA_FOCUSED_SEARCH_BASELINE_REPRODUCED":"AURORA_FOCUSED_SEARCH_FIXED");
                resultCode=Activity.RESULT_OK;
            }finally{stopped.set(true);host.join(800);}
        }catch(Throwable error){phase("focused-search-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}finish(resultCode,result);}
    }

    private void runMagnifierOriginSuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        try(java.net.ServerSocket doc=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"));
            java.net.ServerSocket css=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"))){
            final java.util.concurrent.atomic.AtomicInteger wrong=new java.util.concurrent.atomic.AtomicInteger(),correct=new java.util.concurrent.atomic.AtomicInteger();
            final java.util.concurrent.ConcurrentHashMap<String,java.util.concurrent.atomic.AtomicInteger> visits=new java.util.concurrent.ConcurrentHashMap<>();
            final byte[] good=magnifierPng(0xff00aadd),bad=magnifierPng(0xffff0033);
            String root="http://127.0.0.1:"+doc.getLocalPort(),style="http://127.0.0.1:"+css.getLocalPort()+"/style.css";
            String page="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><link rel='stylesheet' href='"+style+"'><h1>Native cross-origin search</h1>"
                +"<form class='search' action='/results' method='get'><input class='query' type='search' name='q' value='seed'><input class='submit icon' type='submit' aria-label='Search' value=''></form>"
                +"<div class='normal icon'></div><div class='flex'><span class='icon'></span></div><div class='grid'><span class='icon'></span></div><table class='table'><tr><td class='icon'></td></tr></table>";
            String rules="body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}"
                +".icon{background-image:url('/origin.png');background-repeat:no-repeat;background-position:50% 50%;background-size:auto}"
                +".search{position:absolute;left:10px;top:26px;width:272px;height:40px;box-sizing:border-box;border:1px solid #aaa;border-radius:4px}"
                +".query{position:absolute;left:12px;top:0;width:140px;height:38px;box-sizing:border-box;appearance:none;border:none}"
                +".submit{appearance:none;display:block;position:absolute;top:0;bottom:0;right:2px;width:1em;min-width:26px;height:auto;min-height:1.8em;box-sizing:content-box;border:none;font-size:20px;padding:0 .64em;margin:auto;margin-top:-1px;margin-bottom:-1px;margin-right:-3px;border-radius:0 4px 4px 0;background-color:transparent}"
                +".normal{margin:58px 0 0 10px;width:32px;height:32px}.flex,.grid,.table{position:absolute;top:84px;width:40px;height:40px}"
                +".flex{left:65px;display:flex}.flex span{flex:1}.grid{left:120px;display:grid;grid-template-columns:1fr;grid-template-rows:1fr}.table{left:175px;border-collapse:collapse;border:1px solid #ddd}td{padding:3px}";
            Thread docThread=localFixtureHost(doc,stopped,path->{
                visits.computeIfAbsent(path,key->new java.util.concurrent.atomic.AtomicInteger()).incrementAndGet();
                if("/page.html".equals(path))return new LocalReply("text/html",page);
                if("/origin.png".equals(path)){wrong.incrementAndGet();return new LocalReply("image/png",bad);}
                if("/results?q=seed".equals(path))return new LocalReply("text/html","<!doctype html><h1>Search result by click</h1><a href='/results?q=seed&amp;page=2'>Next</a>");
                if("/results?q=seed&page=2".equals(path))return new LocalReply("text/html","<!doctype html><h1>Native next result</h1>");
                if("/results?q=second".equals(path))return new LocalReply("text/html","<!doctype html><h1>Search result by Enter</h1>");
                return null;
            });
            Thread cssThread=localFixtureHost(css,stopped,path->{
                if("/style.css".equals(path))return new LocalReply("text/css",rules);
                if("/origin.png".equals(path)){correct.incrementAndGet();return new LocalReply("image/png",good);}
                return null;
            });
            try{
                owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
                require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser only");
                waitForSurface(surface,"Local HTML fixture",15);
                navigateNative(owner,root+"/page.html","Native cross-origin search");
                Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                SystemClock.sleep(500);
                int[][] regions={{200,24,84,44},{10,80,32,40},{65,84,40,40},{120,84,40,40},{175,84,40,40}};
                Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));float density=activity.getResources().getDisplayMetrics().density;
                android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"Real native pixels");
                int[] cyan=new int[5],red=new int[5];
                for(int i=0;i<regions.length;i++){
                    int[] r=regions[i];for(int y=bounds.top+Math.round(r[1]*density);y<bounds.top+Math.round((r[1]+r[3])*density);y++)
                        for(int x=bounds.left+Math.round(r[0]*density);x<bounds.left+Math.round((r[0]+r[2])*density);x++){
                            if(x<0||y<0||x>=shot.getWidth()||y>=shot.getHeight())continue;
                            int rgb=shot.getPixel(x,y)&0xffffff;if(rgb==0x00aadd)cyan[i]++;if(rgb==0xff0033)red[i]++;
                        }
                }
                shot.recycle();phase("NATIVE_MAGNIFIER_PIXELS cyan="+java.util.Arrays.toString(cyan)+" red="+java.util.Arrays.toString(red)+" requests="+correct.get()+"/"+wrong.get()+" baseline="+baseline);
                require(correct.get()>0&&wrong.get()==0,"Canonical CSS origin fetched; no document-origin decoy");
                if(baseline){
                    require(cyan[0]==0&&cyan[1]>30&&cyan[2]==0&&cyan[3]==0,"Exact old missing icon and derived layout source loss");
                    phase("AURORA_NATIVE_MAGNIFIER_ORIGIN_BASELINE_MISSING");
                    checkDarkAppearance(owner,null,"magnifier-origin-baseline");
                }else{
                    // The table control has exactly 29 visible cyan pixels both
                    // before and after; its narrower cell clips the 21px icon.
                    // Other four regions are exact full 67-pixel glyphs from
                    // the same source. Don't mistake unchanged clipping for
                    // a provenance regression.
                    for(int i=0;i<5;i++)require(cyan[i]==(i==4?29:67)&&red[i]==0,"Native button/block/flex/grid/table source and pixels at "+i);
                    checkDarkAppearance(owner,null,"magnifier-origin-fixed");
                    // Physical tap on the painted magnifier, not a DOM submit call.
                    touchScreen(bounds.left+250*density,bounds.top+46*density);
                    waitForSurface(surface,"Search result by click",15);
                    require(visits.get("/results?q=seed").get()==1,"Actual GET from visible magnifier click");
                    checkDarkAppearance(owner,null,"magnifier-origin-click-result");
                    tapRenderedText(surface,"Next");waitForSurface(surface,"Native next result",15);
                    require(visits.get("/results?q=seed&page=2").get()==1,"Actual Next link GET");
                    navigateNative(owner,root+"/page.html","Native cross-origin search");
                    close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                    tapRenderedText(surface,"seed");
                    waitForUi("Native search input focused",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                    onMainBounded(()->{
                        android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                        require(input!=null&&input.setSelection(0,4)&&input.commitText("second",1),"Native input edit");
                    });
                    waitForSurface(surface,"second",8);
                    // Prefer the real IME action key on the physical keyboard window.
                    // If the emulator does not expose it, exercise the actual
                    // InputConnection action route and report that distinction.
                    String enterPath=tapNativeImeDone()?"physical-ime-key":"native-editor-action";
                    if("native-editor-action".equals(enterPath))onMainBounded(()->{
                        android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                        require(input!=null&&input.performEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE),"Native editor action");
                    });
                    waitForSurface(surface,"Search result by Enter",15);
                    require(visits.get("/results?q=second").get()==1,"Actual native Enter GET");
                    phase("NATIVE_MAGNIFIER_ENTER_PATH "+enterPath);
                    checkDarkAppearance(owner,null,"magnifier-origin-enter-result");
                    phase("AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK five layout cases, physical magnifier click, Next and native Enter GET");
                }
                resultCode=Activity.RESULT_OK;
            }finally{stopped.set(true);docThread.join(800);cssThread.join(800);}
        }catch(Throwable error){phase("magnifier-origin-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}finish(resultCode,result);}
    }

    private String comparisonStatus(Activity owner, String field) throws Exception {
        java.lang.reflect.Field f=owner.getClass().getDeclaredField(field); f.setAccessible(true);
        TextView status=(TextView)f.get(owner); final String[] value={""};
        onMainBounded(()->value[0]=status.getText().toString());
        return value[0];
    }

    private int[] arcCrop(Activity owner,View surface, float density) throws Exception {
        Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
        int width=Math.round(240*density),height=Math.round(120*density);
        int x=bounds.left+Math.round(16*density),y=bounds.top+Math.round(32*density);
        android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();
        require(x>=0&&y>=0&&x+width<=shot.getWidth()&&y+height<=shot.getHeight()
            &&x+width<=bounds.right&&y+height<=bounds.bottom,"SVG oracle crop must fit actual viewport");
        int[] pixels=new int[width*height];shot.getPixels(pixels,0,width,x,y,width,height);shot.recycle();return pixels;
    }

    private static int colorDelta(int a,int b) {
        return Math.max(Math.abs((a>>>16&255)-(b>>>16&255)),Math.max(Math.abs((a>>>8&255)-(b>>>8&255)),Math.abs((a&255)-(b&255))));
    }

    /** Loopback original scriptless search site. No external traffic or challenge bypass. */
    private static final class NavigationLoopback implements AutoCloseable {
        final java.net.ServerSocket server;
        final Thread thread;
        final byte[] raster=ZenLoopback.png(0xff33bb66);
        final java.util.concurrent.ConcurrentHashMap<String,java.util.concurrent.atomic.AtomicInteger> paths=new java.util.concurrent.ConcurrentHashMap<>();
        final java.util.concurrent.ConcurrentHashMap<String,String> posts=new java.util.concurrent.ConcurrentHashMap<>();
        volatile boolean closed;
        NavigationLoopback()throws Exception{
            server=new java.net.ServerSocket(0,8,java.net.InetAddress.getByName("127.0.0.1"));
            thread=new Thread(()->{while(!closed){try(java.net.Socket socket=server.accept()){
                socket.setSoTimeout(3000);
                java.io.BufferedReader reader=new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(),java.nio.charset.StandardCharsets.US_ASCII));
                String request=reader.readLine();if(request==null)continue;
                String line;int headers=0,length=0;String contentType="";
                while((line=reader.readLine())!=null&&!line.isEmpty()&&++headers<64){
                    if(line.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:")) length=Integer.parseInt(line.substring(15).trim());
                    if(line.toLowerCase(java.util.Locale.ROOT).startsWith("content-type:")) contentType=line.substring(13).trim();
                }
                if(length<0||length>65536)throw new java.io.IOException("Fixture body limit");
                StringBuilder received=new StringBuilder();
                for(int i=0;i<length;i++){int c=reader.read();if(c<0)throw new java.io.IOException("Truncated fixture body");received.append((char)c);}
                String method=request.split(" ")[0],path=request.split(" ")[1];
                if("POST".equals(method))posts.put(path,method+" "+contentType+" "+received);
                paths.computeIfAbsent(path,key->new java.util.concurrent.atomic.AtomicInteger()).incrementAndGet();
                byte[] body;String type="text/html; charset=ISO-8859-1",extra="";int status=200;
                String html="";
                if("/start".equals(path)){status=302;extra="Location: /html/\r\n";}
                else if("/html/".equals(path)){
                    status=202;
                    html="<!doctype html><html><head><title>Native Search</title><link rel='stylesheet' href='site.css'></head><body><h1>HTTP 202 SEARCH CAFÉ</h1><img src='green.png' width='32' height='32'><form action='search/entry' method='get'><input id='query' aria-label='Query' type='search' name='q' value='seed'><button type='submit'>Submit</button></form></body></html>";
                }else if("/html/site.css".equals(path)){type="text/css";html="html,body{margin:8px;background:#fff;color:#16304f}h1{font:20px sans-serif}input,button{display:block;width:180px;height:38px;font:16px sans-serif}";}
                else if("/html/green.png".equals(path)){type="image/png";}
                else if("/html/search/entry?q=aurora".equals(path)){status=302;extra="Location: ?q=aurora&next=1\r\n";}
                else if("/html/search/entry?q=aurora&next=1".equals(path)){
                    html="<!doctype html><h1>Native search results</h1><a href='?q=aurora&page=2'>Next</a>";
                }else if("/html/search/entry?q=aurora&page=2".equals(path)){html="<!doctype html><h1>Native next results</h1>";}
                else if("/double//route".equals(path)){html="<!doctype html><h1>Exact double slash route</h1>";}
                else if("/hidden-canary".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:8px;background:#fff;color:#14213d}input,button{display:block;width:200px;height:35px;font:16px sans-serif}</style></head><body><h1>Hidden input fixture</h1><form action='/hidden-result' method='get'><input type='hidden' name='source' value='HiddenValueOne' style='display:block!important'><input type='HIDDEN' name='channel' value='HiddenValueTwo'><input type='text' name='q' value='VisibleValue'><button type='submit'>Submit</button></form></body></html>";
                }else if("/post-form".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:8px;background:#fff;color:#14213d}input,button{display:block;width:180px;height:38px;font:16px sans-serif}</style></head><body><h1>Native POST search</h1><form action='/wrong' method='get'><input type='hidden' name='source' value='web search'><input name='q' type='search' value='seed'><button type='submit' name='go' value='yes' formaction='/post-search' formmethod='post'>SearchPost</button></form></body></html>";
                }else if("/post-search".equals(path)&&"POST".equals(method)){status=303;extra="Location: /post-results\r\n";}
                else if("/post-results".equals(path)&&"GET".equals(method)){
                    html="<!doctype html><h1>Native POST results</h1><form action='/post-next' method='post'><input type='hidden' name='page' value='2'><button type='submit'>NextPost</button></form>";
                }else if("/post-next".equals(path)&&"POST".equals(method)){status=307;extra="Location: /post-next-final\r\n";}
                else if("/post-next-final".equals(path)&&"POST".equals(method)){html="<!doctype html><h1>Native POST next results</h1>";}
                else if("/paint-recovery".equals(path)||"/paint-error-reload".equals(path)){
                    String ordinary="<!doctype html><html><head><style>html,body{margin:0;background:#eee}.card{width:180px;height:100px;overflow:hidden;transform:translate(4px,3px);clip-path:inset(1px);background:#cc2040}.inner{width:60px;height:25px;opacity:.8;background:linear-gradient(red,blue)}input{display:block;width:160px;height:30px;margin-top:12px}#deep div{overflow:hidden;width:120px;height:40px}</style></head><body><div class=card><div class=inner></div>Paint recovery ready</div><input aria-label='Test input' value='ready'><div style='height:650px'></div><p>Scroll reached</p>";
                    if("/paint-error-reload".equals(path)&&count(path)==1){
                        StringBuilder deep=new StringBuilder("<div id=deep>");
                        for(int i=0;i<66;i++)deep.append("<div>");
                        deep.append("Ordinary nested content");
                        for(int i=0;i<66;i++)deep.append("</div>");
                        html=ordinary.replace("#deep div{","#deep{position:absolute;left:0;top:0}#deep div{")+deep+"</div></body></html>";
                    }else html=ordinary+"</body></html>";
                    extra="Cache-Control: no-store\r\n";
                }
                else if("/ordinary-preferences".equals(path)){html="<!doctype html><html><head><style> html,body{margin:0;padding:0;background:white;font:16px Arial,sans-serif} .row{position:relative;height:54px;width:290px;margin:5px 0 0 10px} .choice{display:block;width:240px;height:42px;background:rgb(238,238,238);line-height:42px;padding-left:10px} input:checked + .choice{background:rgb(32,140,80)} .hidden{display:none} .visually-hidden{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden} .implicit{position:relative;display:block;width:240px;height:42px;background:rgb(238,238,238)} .implicit .choice{position:absolute;top:0;left:0} .opacity{position:absolute;opacity:0;left:0;top:0;width:18px;height:18px} #under{position:absolute;left:10px;top:0;width:240px;height:42px;background:rgb(90,130,200);border:0} #decoration{position:absolute;left:10px;top:0;width:240px;height:42px;z-index:3;pointer-events:none;line-height:42px;background:transparent} #active-decoration{position:absolute;left:170px;top:0;width:55px;height:32px;pointer-events:auto} #save{display:block;margin:8px 10px;width:160px;height:36px} </style></head><body><form action=\"/preferences-result\"> <div class=\"row\"><input id=\"news\" class=\"hidden\" type=\"checkbox\" name=\"news\" value=\"yes\"><label class=\"choice\" id=\"news-label\" for=\"news\">Weekly newsletter</label></div> <div class=\"row\"><input id=\"reminders\" class=\"visually-hidden\" type=\"checkbox\" name=\"reminders\" value=\"yes\"><label class=\"choice\" id=\"rem-label\" for=\"reminders\"><span>Appointment reminders</span></label></div> <div class=\"row\"><label class=\"implicit\"><input id=\"sounds\" class=\"opacity\" type=\"checkbox\" name=\"sounds\" value=\"yes\"><span class=\"choice\" id=\"sounds-label\">Notification sounds</span></label></div> <div class=\"row\"><input id=\"digest\" type=\"checkbox\" name=\"digest\" value=\"yes\"><label for=\"digest\">Daily digest</label></div> <div class='row'><span>Additional settings</span></div> <button id=\"save\" type=\"submit\">Save</button></form></body></html>";}
                else if("/preferences-result?news=yes&reminders=yes&sounds=yes&digest=yes".equals(path)){html="<!doctype html><h1>Preferences saved</h1>";}
                else if("/ordinary-overlay".equals(path)){html="<!doctype html><html><head><style>html,body{margin:0;background:#fff;font:16px sans-serif}#under{position:absolute;left:10px;top:60px;width:240px;height:42px;line-height:42px;background:#5a82c8}#decor{position:absolute;left:10px;top:60px;width:240px;height:42px;z-index:3;pointer-events:none;line-height:42px;color:#18283f}#help{position:absolute;left:170px;top:0;width:55px;height:32px;pointer-events:auto;background:#eee}</style></head><body><h1 style=\"font:16px sans-serif;margin:0\">Preview preferences</h1><a id=\"under\" href=\"/ordinary-preview\">Preview</a><div id=\"decor\">Decorative watermark<a id=\"help\" href=\"/ordinary-help\">Help</a></div></body></html>";}
                else if("/ordinary-preview".equals(path)){html="<!doctype html><h1>Local preview opened</h1>";}
                else if("/ordinary-help".equals(path)){html="<!doctype html><h1>Local help opened</h1>";}
                else if("/ordinary-order".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:0;background:#fff;color:#172338;font:16px sans-serif}h1{font:16px sans-serif;margin:0;height:28px}button{position:absolute;left:8px;width:145px;height:34px;display:block;font:16px sans-serif}#orphan{top:70px}#restore{top:110px}#apply{top:150px}#note{position:absolute;top:200px;left:8px;width:180px;height:34px}#matte{position:absolute;left:8px;top:35px}label{position:absolute;left:30px;top:35px;width:90px;height:30px}#gloss{position:absolute;left:8px;top:58px;opacity:0;width:1px;height:1px}#apply img{width:16px;height:16px}</style></head><body><h1>Desk order</h1><form id='first' action='/ordinary-wrong'><input type='hidden' name='source' value='first'><input id='matte' type='radio' name='material' value='matte'><label for='matte'>Matte</label><input id='gloss' form='second' type='radio' name='material' value='gloss' checked><button id='orphan' form='missing'>Orphan</button><button id='restore' form='second' type='reset'>Restore</button><button id='apply' form='second' type='SUBMIT' name='operation' value='apply'><img src='/html/green.png' alt=''><span>Apply</span></button></form><form id='second' action='/ordinary-receipt' method='post'><input type='hidden' name='source' value='desk'><input disabled name='excluded' value='disabled'><input type='checkbox' name='extra' value='yes' style='display:none'></form><input id='note' form='second' name='note' value='original'></body></html>";
                }else if("/ordinary-receipt".equals(path)&&"POST".equals(method)){html="<!doctype html><h1>Order saved</h1>";}
                else if("/ordinary-single".equals(path)){html="<!doctype html><html><head><style>body{margin:8px}input{display:block;width:180px;height:38px;font:16px sans-serif}</style></head><body><h1>Single note</h1><form method='post' action='/ordinary-single-result'><input name='note' value='seed' type='text'></form></body></html>";}
                else if("/ordinary-single-result".equals(path)&&"POST".equals(method)){html="<!doctype html><h1>Single note saved</h1>";}
                else if("/nested-scroll-title".equals(path)){
                    html="<!doctype html><style>html,body{margin:0;background:white;color:#222;font:16px sans-serif}h1{font-size:18px;margin:0;height:30px}.port{position:absolute;left:10px;top:35px;width:230px;height:240px;overflow:auto;border:3px solid #404040;background:white}.space{height:650px}.mark{width:30px;height:12px;background:#00aa99}.port h2{font-size:20px;line-height:24px;color:#b00000;margin:0}.tail{height:350px}</style><h1>Nested scroll fixture</h1><div class='port'><div class='space'></div><div class='mark'></div><section><h2>Nested original title</h2><p>Original sample text.</p></section><div class='tail'></div></div>";
                }
                else if("/finish-options".equals(path)||"/finish-options?scroll=1".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:0;background:#fff;color:#172338}h1{font:16px sans-serif;height:28px;margin:0}.choices{display:grid;grid-template-columns:96px 96px;gap:8px}.choice{position:relative}.choice input{position:absolute;width:1px;height:1px;opacity:0}.choice label,.choice span{display:block;height:64px;background:#6f2a41}.choice:nth-child(2) span{background:#334b77}.choice input:checked+label,.choice input:checked+span{background:#1a995a}.choice img{display:block;width:36px;height:36px;margin-left:10px;padding-top:10px}.choice label,.choice span{color:white;font:12px sans-serif}</style></head><body><h1>Choose finishes</h1><form action='/finish-result'><div class='choices'><div class='choice'><input type='checkbox' id='warm' name='finish' value='warm'><label for='warm'><img src='/html/green.png' alt='Warm swatch'>Warm finish</label></div><label class='choice'><input type='checkbox' name='finish' value='cool'><span><img src='/html/green.png' alt='Cool swatch'>Cool finish</span></label></div><div style='height:"+("/finish-options?scroll=1".equals(path)?"560":"8")+"px'></div><button type='submit' "+("/finish-options?scroll=1".equals(path)?"":"style='position:absolute;left:0;top:110px;width:140px;height:38px;display:block;border:0;padding:0;background:#492e8f;color:white;font:16px sans-serif'")+">Save finishes</button></form></body></html>";
                }else if("/finish-result?finish=warm&finish=cool".equals(path)){html="<!doctype html><h1>Both finishes saved</h1>";}
                else if("/hidden-result?source=HiddenValueOne&channel=HiddenValueTwo&q=VisibleValue".equals(path)){html="<!doctype html><h1>Hidden form retained correct fields</h1>";}
                else if("/clip-boundary".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:0;background:#fff}h1{position:absolute;left:8px;top:0;font:16px sans-serif;margin:0}#cx,#cy{position:absolute}#cx{left:20px;top:40px;width:60px;height:30px;overflow-x:clip;overflow-y:visible;transform:translate(7px,9px)}#cx div{position:absolute;left:-10px;top:0;width:90px;height:60px;background:#d02040}#cy{left:20px;top:130px;width:40px;height:45px;overflow-y:clip;overflow-x:visible;transform:translate(11px,8px)}#cy div{position:absolute;left:-10px;top:0;width:90px;height:70px;background:#20a040}.ellipsis{position:absolute;left:20px;top:225px;width:90px;height:24px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transform:translateY(9px)}</style></head><body><h1>Clip boundary fixture</h1><div id=\"cx\"><div></div></div><div id=\"cy\"><div></div></div><div class=\"ellipsis\">Native text overflows this constrained row</div></body></html>";
                }else if("/engine-svg".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:0;background:#fff}h1{font:16px sans-serif;margin:0}.box{position:absolute;width:40px;height:40px;background-size:40px 40px;background-repeat:no-repeat}#one{left:20px;top:65px;background-image:url('/red.svg')}#two{left:80px;top:65px;background-image:url('/purple')}#three{left:140px;top:65px}#four{left:200px;top:65px}#five{left:20px;top:125px;background-image:url('/html/green.png')}</style></head><body><h1>Native SVG route</h1><div class='box' id='one'></div><div class='box' id='two'></div><img class='box' id='three' src='/blue.svg'><img class='box' id='four' src='/cyan'><div class='box' id='five'></div></body></html>";
                }else if("/engine-invalid".equals(path)){
                    html="<!doctype html><html><head><style>html,body{margin:0;background:#fff}h1{font:16px sans-serif;margin:0}.box{position:absolute;width:40px;height:40px;background:#eee;background-size:40px 40px}#a{left:20px;top:65px;background-image:url('/fake-html')}#b{left:80px;top:65px;background-image:url('/active')}#c{left:140px;top:65px;background-image:url('/external')}#d{left:200px;top:65px;background-image:url('/malformed')}#e{left:20px;top:125px;background-image:url('/wrong-mime')}</style></head><body><h1>Invalid images are not documents</h1><div class='box' id='a'></div><div class='box' id='b'></div><div class='box' id='c'></div><div class='box' id='d'></div><div class='box' id='e'></div></body></html>";
                }else if(java.util.Arrays.asList("/red.svg","/purple","/blue.svg","/cyan","/fake-html","/active","/external","/malformed","/wrong-mime").contains(path)){
                    type="image/svg+xml; charset=UTF-8";
                    if("/fake-html".equals(path))html="<html><svg width='40' height='40'><rect width='40' height='40' fill='#ff0000'/></svg></html>";
                    else if("/active".equals(path))html="<svg width='40' height='40'><script>throw Error('must not execute')</script><rect width='40' height='40' fill='#ff0000'/></svg>";
                    else if("/external".equals(path))html="<svg width='40' height='40'><image href='/must-not-load' width='40' height='40'/><rect width='40' height='40' fill='#ff0000'/></svg>";
                    else if("/malformed".equals(path))html="<svg width='40' height='40'><rect width='40' height='40' fill='#ff0000'/>";
                    else if("/wrong-mime".equals(path)){type="text/html";html="<svg width='40' height='40'><rect width='40' height='40' fill='#ff0000'/></svg>";}
                    else {
                        String colour="/red.svg".equals(path)?"#cc2040":"/purple".equals(path)?"#8030c0":"/blue.svg".equals(path)?"#2455cc":"#16baca";
                        html="<?xml version='1.0' encoding='UTF-8'?>\n<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40' width='40' height='40'><rect width='40' height='40' fill='"+colour+"'/></svg>";
                    }
                }else if("/blocked".equals(path)){status=403;html="<h1>Server denied</h1>";}
                else if("/limited".equals(path)){status=429;html="<h1>Server limited</h1>";}
                else {status=404;html="<h1>Wrong server route</h1>";}
                body="/html/green.png".equals(path)?raster:html.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
                java.io.OutputStream out=socket.getOutputStream();
                out.write(("HTTP/1.1 "+status+" Fixture\r\n"+extra+"Content-Type: "+type+"\r\nContent-Length: "+body.length+"\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                out.write(body);out.flush();
            }catch(Exception error){if(!closed)android.util.Log.w("AuroraLabSmoke","Native navigation fixture",error);}}},"aurora-navigation-loopback");
            thread.setDaemon(true);thread.start();
        }
        String url(String path){return "http://127.0.0.1:"+server.getLocalPort()+path;}
        int count(String path){java.util.concurrent.atomic.AtomicInteger n=paths.get(path);return n==null?0:n.get();}
        @Override public void close()throws Exception{closed=true;server.close();thread.join(3500);}
    }
    /** One live HTML-only root navigation, no submitted query or response-body capture. */
    private org.json.JSONObject liveSearchProbe(Activity owner)throws Exception{
        final Object[] loader={null};onMainBounded(()->loader[0]=reflectedField(reflectedField(owner,"activeTab"),"pageLoader"));
        java.util.concurrent.Executor thread=(java.util.concurrent.Executor)reflectedField(loader[0],"runtimeThread");
        java.util.concurrent.FutureTask<String> task=new java.util.concurrent.FutureTask<>(()->{
            Object runtime=reflectedField(loader[0],"runtime");
            String query="(()=>{let input=null,button=null;const root=AuroraAndroid.inspectTree();if(root){const q=[...root.nodes];for(let i=0;i<q.length&&i<512;i++){const n=q[i];if(n.tag==='input'){if(!input&&(n.label.includes('search__input')||n.label.includes('search_form_input')))input=AuroraAndroid.inspectSelect(root.generation,n.id);if(!button&&n.label.includes('search__button'))button=AuroraAndroid.inspectSelect(root.generation,n.id)}if(n.hasChildren){const p=AuroraAndroid.inspectTree(root.generation,n.id,0);if(p)q.push(...p.nodes.slice(0,64))}}}return JSON.stringify({input:input?.bounds??null,button:button?.bounds??null,computed:(button?.computed??[]).filter(d=>['background-image','background-color'].includes(d.name)),resources:AuroraAndroid.getResourceDiagnostics()})})()";
            return (String)runtime.getClass().getMethod("evaluate",String.class,String.class,long.class).invoke(runtime,query,"native-live-focus-observation.js",4000L);
        });thread.execute(task);return new org.json.JSONObject(task.get(7,java.util.concurrent.TimeUnit.SECONDS));
    }
    private void runFocusedSearchLive(){
        Bundle result=new Bundle();Activity owner=null;int code=Activity.RESULT_CANCELED;
        try{
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Live native browser, no WebView");
            waitForSurface(surface,"Local HTML fixture",15);
            submitNativeAddress(owner,"https://html.duckduckgo.com/");
            final String[] status={""};long deadline=SystemClock.uptimeMillis()+50000;
            while(SystemClock.uptimeMillis()<deadline){
                onMainBounded(()->status[0]=String.valueOf(reflectedField(reflectedField(activity,"activeTab"),"status")));
                if(status[0].startsWith("Aurora rendered")||status[0].startsWith("Navigation failed:"))break;
                SystemClock.sleep(250);
            }
            require(status[0].startsWith("Aurora rendered"),"Live page did not render; no retry");
            Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            SystemClock.sleep(350);
            String visible=surfaceText(surface).toLowerCase(java.util.Locale.ROOT);
            require(!(visible.contains("bots use")||visible.contains("verify you are human")||visible.contains("select all squares")||visible.contains("challenge")),"Live access challenge; no retry");
            org.json.JSONObject prior=liveSearchProbe(owner),input=prior.optJSONObject("input");
            require(input!=null&&prior.optJSONObject("button")!=null,"Live input and submit geometry");
            org.json.JSONArray history=prior.getJSONArray("resources");
            int statusCode=0;
            for(int i=0;i<history.length();i++){org.json.JSONObject item=history.getJSONObject(i);if("document".equals(item.optString("destination")))statusCode=item.optInt("status");}
            require(statusCode>=200&&statusCode<300,"Live document HTTP success");
            checkDarkAppearance(owner,null,"live-search-unfocused");
            Rect before=new Rect();onMainBounded(()->setScreenBounds(surface,before));
            float density=activity.getResources().getDisplayMetrics().density;
            touchScreen((float)(before.left+(input.getDouble("x")+Math.min(28,input.getDouble("width")/3))*density),(float)(before.top+(input.getDouble("y")+input.getDouble("height")/2)*density));
            waitForUi("Native live editable input",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
            waitForUi("Native live keyboard",()->{android.view.WindowInsets insets=activity.getWindow().getDecorView().getRootWindowInsets();return insets!=null&&insets.isVisible(android.view.WindowInsets.Type.ime());});
            String iconUrl="",iconId="";int iconStatus=0;org.json.JSONObject after=null;
            long finish=SystemClock.uptimeMillis()+12000;
            while(SystemClock.uptimeMillis()<finish){
                after=liveSearchProbe(owner);org.json.JSONArray props=after.getJSONArray("computed");String background="";
                for(int i=0;i<props.length();i++){org.json.JSONObject item=props.getJSONObject(i);if("background-image".equals(item.optString("name")))background=item.optString("value");}
                org.json.JSONArray values=after.getJSONArray("resources");
                for(int i=0;i<values.length();i++){
                    org.json.JSONObject item=values.getJSONObject(i);String url=item.optString("url"),lower=url.toLowerCase(java.util.Locale.ROOT);int response=item.optInt("status");
                    if("engine-image".equals(item.optString("destination"))&&response>=200&&response<300&&(lower.contains("loupe")||lower.contains("magnif"))&&background.contains(url)){iconUrl=url;iconStatus=response;}
                }
                if(!iconUrl.isEmpty()){byte[] hash=java.security.MessageDigest.getInstance("SHA-256").digest(iconUrl.getBytes(java.nio.charset.StandardCharsets.UTF_8));StringBuilder hex=new StringBuilder();for(byte b:hash)hex.append(String.format(java.util.Locale.ROOT,"%02x",b&255));iconId=hex.toString();break;}
                SystemClock.sleep(200);
            }
            checkDarkAppearance(owner,null,"live-search-focused");
            require(!iconId.isEmpty()&&iconStatus>=200&&iconStatus<300,"Actual authored focused magnifier response");
            final String expected=iconId;final int[] paint={0,0};final StringBuilder geometry=new StringBuilder();
            onMainBounded(()->{try{Object list=surface.getClass().getMethod("getDisplayList").invoke(surface);scanMagnifierImages(list,expected,0,paint,geometry);}catch(Exception failure){throw new RuntimeException(failure);}});
            require(paint[0]>0,"Focused image referenced by actual Canvas display list");
            org.json.JSONObject box=after.optJSONObject("button");require(box!=null,"Live focus button bounds");
            Rect b=new Rect();onMainBounded(()->setScreenBounds(surface,b));
            android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"Actual focused screenshot");
            int bright=0,green=0;
            int left=b.left+(int)Math.ceil((box.getDouble("x")+2)*density),top=b.top+(int)Math.ceil((box.getDouble("y")+2)*density);
            int right=b.left+(int)Math.floor((box.getDouble("x")+box.getDouble("width")-2)*density),bottom=b.top+(int)Math.floor((box.getDouble("y")+box.getDouble("height")-2)*density);
            for(int y=top;y<bottom;y++)for(int x=left;x<right;x++){
                if(x<0||y<0||x>=shot.getWidth()||y>=shot.getHeight())continue;
                int rgb=shot.getPixel(x,y)&0xffffff,r=rgb>>16,g=rgb>>8&255,bl=rgb&255;
                if(Math.min(r,Math.min(g,bl))>=225)bright++;if(g>r+20&&g>bl+20)green++;
            }shot.recycle();
            phase("LIVE_FOCUSED_SEARCH status="+statusCode+" iconStatus="+iconStatus+" paint="+paint[0]+" bright="+bright+" green="+green+" keyboard=true icon="+iconUrl.split("[?#]",2)[0]+" geometry="+geometry);
            require(bright>=10&&green>100,"Visible white focused magnifier on green authored button");
            phase("AURORA_FOCUSED_SEARCH_LIVE_OK");code=Activity.RESULT_OK;
        }catch(Throwable error){phase("focused-search-live-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}finish(code,result);}
    }

    private void scanMagnifierImages(Object list,String imageId,int depth,int[] counts,StringBuilder geometry)throws Exception{
        if(list==null||depth>8||counts[1]>=12000)return;
        for(Object cmd:(Iterable<?>)list.getClass().getMethod("commands").invoke(list)){
            if(++counts[1]>12000)return;Class<?> c=cmd.getClass();
            Object id=c.getField("imageId").get(cmd);
            if(imageId.equals(id)){
                counts[0]++;
                if(geometry.length()<200)geometry.append("d").append(depth).append(":").append(c.getField("x").get(cmd)).append(",").append(c.getField("y").get(cmd)).append(",").append(c.getField("width").get(cmd)).append("x").append(c.getField("height").get(cmd)).append(";");
            }
            scanMagnifierImages(c.getField("imageCommands").get(cmd),imageId,depth+1,counts,geometry);
        }
    }


    private int finishPixel(View surface, float x, float y) {
        Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
        float density=surface.getResources().getDisplayMetrics().density;
        android.graphics.Bitmap capture=getUiAutomation().takeScreenshot();
        int pixel=capture.getPixel(bounds.left+Math.round(x*density),bounds.top+Math.round(y*density));
        capture.recycle();
        return pixel;
    }
    private void tapFinishPoint(View surface,float x,float y) {
        Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
        float density=surface.getResources().getDisplayMetrics().density;
        touchScreen(bounds.left+x*density,bounds.top+y*density);
    }
    private void expectFinishPixel(View surface,float x,float y,int expected,String label) {
        waitForUi(label,()->finishPixel(surface,x,y)==expected);
        phase("finish-pixel:"+label+":"+Integer.toHexString(finishPixel(surface,x,y)));
    }
    private int[] nestedScrollPixelState(Activity owner,View surface) {
        android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"Actual native nested screenshot");
        int[] loc=new int[2];onMainBounded(()->surface.getLocationOnScreen(loc));
        float d=owner.getResources().getDisplayMetrics().density;
        int count=0,marker=0,markerMin=10000,markerMax=-1;
        for(int y=38;y<270;y++)for(int x=15;x<235;x++){
            int sx=loc[0]+Math.round(x*d),sy=loc[1]+Math.round(y*d);
            require(sx>=0&&sx<shot.getWidth()&&sy>=0&&sy<shot.getHeight(),"Nested viewport visible");
            int rgb=shot.getPixel(sx,sy)&0xffffff,r=rgb>>16,g=rgb>>8&255,b=rgb&255;
            if(r>100&&r>g+45&&r>b+45)count++;
            if(rgb==0x00aa99){marker++;markerMin=Math.min(markerMin,y);markerMax=Math.max(markerMax,y);}
        }
        shot.recycle();return new int[]{count,marker,markerMin,markerMax};
    }
    private void nestedScrollGesture(Activity owner,View surface,int direction){
        int[] loc=new int[2];onMainBounded(()->surface.getLocationOnScreen(loc));
        float d=owner.getResources().getDisplayMetrics().density;
        float x=loc[0]+120*d,y0=loc[1]+190*d,y1=y0-direction*60*d;
        dragScreen(x,y0,x,y1);
        SystemClock.sleep(400);
    }
    private void runNestedScrollCullingSuite(){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser");
            waitForSurface(surface,"Local HTML fixture",20);
            navigateNative(owner,fixture.url("/nested-scroll-title"),"Nested scroll fixture");
            require(fixture.count("/nested-scroll-title")==1,"Exact local fixture route");
            Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            SystemClock.sleep(300);
            require(surface.getWidth()/owner.getResources().getDisplayMetrics().density>=240&&surface.getHeight()/owner.getResources().getDisplayMetrics().density>=270,"Actual fixture clip fits surface");
            int[] initial=nestedScrollPixelState(owner,surface);
            require(initial[0]==0&&initial[1]==0,"Initially hidden title and marker");
            boolean seen=false,exited=false;
            for(int k=0;k<24;k++){
                nestedScrollGesture(owner,surface,1);
                int[] state=nestedScrollPixelState(owner,surface);
                phase("NESTED_SCROLL_TITLE_STEP "+k+" "+java.util.Arrays.toString(state));
                if(state[1]>100&&state[2]>=43&&state[3]<=234){
                    require(state[0]>100,"Visible nested heading has actual red text pixels");
                    require(surfaceText(surface).contains("Nested original title"),"Actual recorded heading commands");
                    if(!seen)contextScreenshot("nested-scroll-title-visible");
                    seen=true;
                }
                if(seen&&state[0]==0&&state[1]==0){
                    exited=true;contextScreenshot("nested-scroll-title-clipped");break;
                }
            }
            require(seen&&exited,"Physical nested scroll reveals and clips title again");
            phase("AURORA_ANDROID_NATIVE_NESTED_SCROLL_CULLING_OK actual nested marker, text commands, pixels, clip");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("nested-scroll-culling-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(resultCode,result);}
    }
    /** Preserve the actual same screenshot and sampled coordinates before any
     * exact probe assertion or Activity cleanup. */
    private void capturePaintRecoveryProbe(Activity owner,View surface,String label)throws Exception{
        waitForUi("Actual native probe window focused",()->owner.getWindow().getDecorView().hasWindowFocus()&&surface.isShown());
        Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
        float density=surface.getResources().getDisplayMetrics().density;
        android.graphics.Bitmap image=getUiAutomation().takeScreenshot();require(image!=null,"Actual native paint probe screenshot");
        StringBuilder observed=new StringBuilder();
        for(int y:new int[]{15,35,50,70,90})for(int x:new int[]{15,70,100,130,170,200}){
            int px=bounds.left+Math.round(x*density),py=bounds.top+Math.round(y*density);
            if(px>=0&&py>=0&&px<image.getWidth()&&py<image.getHeight())observed.append(x).append(',').append(y).append('=').append(Integer.toHexString(image.getPixel(px,py))).append(' ');
        }
        phase("paint-recovery-probe "+label+" bounds="+bounds+" density="+density+" pixels="+observed+" text="+surfaceText(surface));
        java.io.ByteArrayOutputStream png=new java.io.ByteArrayOutputStream();
        require(image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,png),"Encode actual native probe");
        android.os.ParcelFileDescriptor[] pipes=getUiAutomation().executeShellCommandRw("dd of=/data/local/tmp/aurora-paint-probe-"+label+".png");
        try(java.io.OutputStream out=new android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipes[1])){out.write(png.toByteArray());}
        try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipes[0])){while(in.read()!=-1){}}
        image.recycle();
    }
    // Reference browser verifies this fixed interior point misses both text and the gradient.
    private static final float PAINT_RECOVERY_X=100,PAINT_RECOVERY_Y=70;
    private void runPaintRecoveryUiSuite(){
        Bundle result=new Bundle();Activity owner=null;int code=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null,"Actual native Canvas surface");
            waitForSurface(surface,"Local HTML fixture",20);
            navigateNative(owner,fixture.url("/paint-recovery"),"Paint recovery ready");
            Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            try {
                // Exact content pixel is a presentation barrier: old/default
                // frame cannot satisfy this expected new card color.
                expectFinishPixel(surface,PAINT_RECOVERY_X,PAINT_RECOVERY_Y,0xffcc2040,"ordinary transformed and clipped pixel");
            } finally {capturePaintRecoveryProbe(owner,surface,"before");}
            checkDarkAppearance(owner,null,"paint-recovery-before");
            int fullHeight=surface.getHeight();
            tapFinishPoint(surface,40,127);
            waitForUi("Real page keyboard resizes native viewport",()->{
                android.view.WindowInsets insets=surface.getRootWindowInsets();
                return insets!=null&&insets.isVisible(android.view.WindowInsets.Type.ime())&&surface.getHeight()<fullHeight;
            });
            try {
                // Exact content pixel is a presentation barrier: old/default
                // frame cannot satisfy this expected new card color.
                expectFinishPixel(surface,PAINT_RECOVERY_X,PAINT_RECOVERY_Y,0xffcc2040,"focused resized frame pixel");
            } finally {capturePaintRecoveryProbe(owner,surface,"keyboard");}
            checkDarkAppearance(owner,null,"paint-recovery-keyboard");
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
            waitForUi("Keyboard dismissed and native viewport restored",()->{
                android.view.WindowInsets insets=surface.getRootWindowInsets();
                return insets!=null&&!insets.isVisible(android.view.WindowInsets.Type.ime())&&surface.getHeight()==fullHeight;
            });
            for(int i=0;i<3&&!Float.isFinite(renderedTextLocation(surface,"Scroll reached")[0]);i++)swipeViewport(surface,.55f,.78f,.22f);
            waitForSurface(surface,"Scroll reached",15);
            openBrowserControls(owner);
            Button reload=view(owner,"Reload page",Button.class);require(reload!=null&&reload.isShown(),"Native reload control");
            tapView(reload);
            waitForUi("Ordinary physical reload requested",()->fixture.count("/paint-recovery")==2);
            waitForSurface(surface,"Paint recovery ready",15);
            close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            try {
                // Exact content pixel is a presentation barrier: old/default
                // frame cannot satisfy this expected new card color.
                expectFinishPixel(surface,PAINT_RECOVERY_X,PAINT_RECOVERY_Y,0xffcc2040,"ordinary reload pixel");
            } finally {capturePaintRecoveryProbe(owner,surface,"reload");}
            submitNativeAddress(owner,fixture.url("/paint-error-reload"));
            waitForUi("Visible exact paint refusal before explicit reload",()->{
                Object tab=reflectedField(activity,"activeTab");
                return tab!=null&&String.valueOf(reflectedField(tab,"status")).contains("save stack");
            });
            require(fixture.count("/paint-error-reload")==1,"One refused normal navigation");
            openBrowserControls(owner);
            reload=view(owner,"Reload page",Button.class);require(reload!=null&&reload.isShown(),"Native recovery reload control");
            tapView(reload);
            waitForUi("Explicit reload reaches ordinary recovered response",()->fixture.count("/paint-error-reload")==2);
            waitForUi("Actual recovered page status replaces original failure",()->{Object tab=reflectedField(activity,"activeTab");return tab!=null&&String.valueOf(reflectedField(tab,"status")).startsWith("Aurora rendered ");});
            waitForSurface(surface,"Paint recovery ready",15);
            close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            try {
                // Exact content pixel is a presentation barrier: old/default
                // frame cannot satisfy this expected new card color.
                expectFinishPixel(surface,PAINT_RECOVERY_X,PAINT_RECOVERY_Y,0xffcc2040,"native successful recovered pixel");
            } finally {capturePaintRecoveryProbe(owner,surface,"after");}
            require(!owner.isDestroyed()&&!owner.isFinishing(),"Same Activity survives error and reload");
            checkDarkAppearance(owner,null,"paint-recovery-after");
            phase("AURORA_NATIVE_PAINT_RECOVERY_UI_OK same Activity, actual IME viewport resize, scroll, physical reload and post-error pixel recovery");
            code=Activity.RESULT_OK;
        }catch(Throwable error){phase("paint-recovery-ui-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(code,result);}
    }
    private void runFinishChoiceSuite(boolean scrollRequired) {
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View surface=view(owner,"Native Android Canvas surface",View.class);
            waitForSurface(surface,"Local HTML fixture",20);
            String route="/finish-options"+(scrollRequired?"?scroll=1":"");
            navigateNative(owner,fixture.url(route),"Choose finishes");
            require(fixture.count(route)==1,"Exact ordinary local fixture route HTTP 200");
            Button close=view(owner,"Close browser controls",Button.class);
            if(close!=null&&close.isShown())tapView(close);
            expectFinishPixel(surface,5,34,0xff6f2a41,"first tile");
            expectFinishPixel(surface,109,34,0xff334b77,"second grid column");
            expectFinishPixel(surface,20,50,0xff33bb66,"actual first image");
            expectFinishPixel(surface,124,50,0xff33bb66,"actual second image");
            tapFinishPoint(surface,20,50);
            expectFinishPixel(surface,5,34,0xff1a995a,"explicit image label selected");
            waitForUi("Surface keyboard focus after ordinary label tap",surface::hasFocus);
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_SPACE);
            expectFinishPixel(surface,5,34,0xff6f2a41,"physical Space toggles focused checkbox");
            tapFinishPoint(surface,20,50);
            expectFinishPixel(surface,5,34,0xff1a995a,"explicit image selected again");
            tapFinishPoint(surface,124,50);
            expectFinishPixel(surface,109,34,0xff1a995a,"implicit image label selected");
            checkDarkAppearance(owner,null,"finish-options-selected");
            if(scrollRequired){
                require(!Float.isFinite(renderedTextLocation(surface,"Save")[0]),"Submit starts below the viewport");
                Object loader=reflectedField(reflectedField(owner,"activeTab"),"pageLoader");
                Class<?> listenerClass=Class.forName("dev.aurora.browser.AuroraNativePageLoader$RootScrollListener",false,owner.getClassLoader());
                java.util.concurrent.atomic.AtomicReference<String> scrollState=new java.util.concurrent.atomic.AtomicReference<>("");
                Object proxy=java.lang.reflect.Proxy.newProxyInstance(owner.getClassLoader(),new Class<?>[]{listenerClass},(object,method,args)->{
                    if("onRootScroll".equals(method.getName())){
                        Object position=args[0];
                        scrollState.set("y="+reflectedField(position,"y")+",maxY="+reflectedField(position,"maxY"));
                    }
                    return null;
                });
                java.lang.reflect.Method setListener=loader.getClass().getDeclaredMethod("setRootScrollListener",listenerClass);
                setListener.setAccessible(true);setListener.invoke(loader,proxy);
                waitForUi("Initial root scroll observation",()->!scrollState.get().isEmpty());
                phase("finish-scroll-observe:before:"+scrollState.get()+":viewport="+surface.getWidth()+"x"+surface.getHeight());
                for(int k=0;k<4&&!Float.isFinite(renderedTextLocation(surface,"Save")[0]);k++){
                    swipeViewport(surface,.55f,.78f,.22f);
                    SystemClock.sleep(700);
                    phase("finish-scroll-observe:after-"+k+":"+scrollState.get()+":frames="+reflectedField(loader,"scrollFrameCount")+":text="+surfaceText(surface));
                }
                require(!scrollState.get().startsWith("y=0.0,"),"Actual scroll position changed through physical gesture");
                setListener.invoke(loader,new Object[]{null});
            }
            phase("finish-visible-rendered-text:"+surfaceText(surface));
            if(scrollRequired)tapRenderedText(surface,"Save");
            else {
                expectFinishPixel(surface,5,114,0xff492e8f,"actual visible submit control");
                tapFinishPoint(surface,65,126);
            }
            waitForSurface(surface,"Both finishes saved",15);
            require(fixture.count("/finish-result?finish=warm&finish=cool")==1,"Only successful selected controls serialized");
            phase("NATIVE_FINISH_CHOICE_OK two columns, actual images, label activation, Space, "+(scrollRequired?"scroll, ":"")+"GET serialization");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("finish-choice-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(resultCode,result);}
    }
    private void runOrdinaryPreferenceHitSuite(){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View surface=view(owner,"Native Android Canvas surface",View.class);
            waitForSurface(surface,"Local HTML fixture",20);
            navigateNative(owner,fixture.url("/ordinary-preferences"),"Weekly newsletter");
            require(fixture.count("/ordinary-preferences")==1,"Exact ordinary preference HTTP route");
            Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            expectFinishPixel(surface,240,25,0xffeeeeee,"newsletter default");
            expectFinishPixel(surface,240,84,0xffeeeeee,"reminder default");
            expectFinishPixel(surface,240,143,0xffeeeeee,"sound default");
            tapFinishPoint(surface,105,24);
            expectFinishPixel(surface,240,25,0xff208c50,"explicit newsletter label selected");
            tapFinishPoint(surface,105,83);
            expectFinishPixel(surface,240,84,0xff208c50,"nested reminder label selected");
            waitForUi("Surface keyboard focus after reminder label tap",surface::hasFocus);
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_SPACE);
            expectFinishPixel(surface,240,84,0xffeeeeee,"keyboard toggles reminder off");
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_SPACE);
            expectFinishPixel(surface,240,84,0xff208c50,"keyboard toggles reminder on");
            tapFinishPoint(surface,105,142);
            expectFinishPixel(surface,240,143,0xff208c50,"implicit sound label selected");
            tapFinishPoint(surface,17,194);
            checkDarkAppearance(owner,null,"ordinary-preferences-selected");
            tapFinishPoint(surface,85,317);
            waitForSurface(surface,"Preferences saved",15);
            require(fixture.count("/preferences-result?news=yes&reminders=yes&sounds=yes&digest=yes")==1,"Exact ordinary preferences GET");
            navigateNative(owner,fixture.url("/ordinary-overlay"),"Preview preferences");
            require(fixture.count("/ordinary-overlay")==1,"Exact independent overlay route");
            close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            tapFinishPoint(surface,65,80);
            waitForSurface(surface,"Local preview opened",15);
            require(fixture.count("/ordinary-preview")==1&&fixture.count("/ordinary-help")==0,"Transparent decoration did not block ordinary link");
            navigateNative(owner,fixture.url("/ordinary-overlay"),"Preview preferences");
            close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            tapFinishPoint(surface,196,74);
            waitForSurface(surface,"Local help opened",15);
            require(fixture.count("/ordinary-help")==1,"Explicit interactive descendant remains hittable");
            phase("NATIVE_ORDINARY_PREFERENCE_HIT_OK textual preferences, checked pixels, physical Space, exact local GET, decorative text pass-through and explicit child");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("ordinary-preference-hit-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(resultCode,result);}
    }
    private void runOrdinaryFormOwnershipSuite(){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;
            View surface=view(owner,"Native Android Canvas surface",View.class);
            waitForSurface(surface,"Local HTML fixture",20);
            navigateNative(owner,fixture.url("/ordinary-order"),"Desk order");
            Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            tapRenderedText(surface,"Orphan");
            SystemClock.sleep(600);
            require(fixture.paths.keySet().stream().noneMatch(path->path.startsWith("/ordinary-wrong")),"Disassociated control cannot submit ancestor form");
            waitForSurface(surface,"Desk order",4);
            tapRenderedText(surface,"original");
            waitForUi("External note focused",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
            onMainBounded(()->{
                android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                require(input!=null&&input.setSelection(0,8)&&input.commitText("edited",1),"Native external note edit");
            });
            waitForSurface(surface,"edited",8);
            tapRenderedText(surface,"Restore");
            waitForSurface(surface,"original",8);
            tapRenderedText(surface,"Matte");
            tapRenderedText(surface,"Apply");
            waitForSurface(surface,"Order saved",15);
            require("POST application/x-www-form-urlencoded material=gloss&operation=apply&source=desk&note=original".equals(fixture.posts.get("/ordinary-receipt")),"Exact owner POST excludes other-form, disabled and unchecked fields: "+fixture.posts);
            require(fixture.count("/ordinary-receipt")==1,"Exactly one intended order request");
            navigateNative(owner,fixture.url("/ordinary-single"),"Single note");
            close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
            tapRenderedText(surface,"seed");
            waitForUi("Single note focused",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
            onMainBounded(()->{
                android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                require(input!=null&&input.setSelection(0,4)&&input.commitText("A note",1),"Native single note edit");
            });
            waitForSurface(surface,"A note",8);
            String enterPath=tapNativeImeDone()?"physical-ime-key":"native-editor-action";
            if("native-editor-action".equals(enterPath))onMainBounded(()->{
                android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                require(input!=null&&input.performEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE),"Actual native editor action");
            });
            waitForSurface(surface,"Single note saved",15);
            require("POST application/x-www-form-urlencoded note=A+note".equals(fixture.posts.get("/ordinary-single-result"))&&fixture.count("/ordinary-single-result")==1,"Exact implicit POST");
            phase("NATIVE_ORDINARY_FORM_OWNERSHIP_OK disassociated control, external reset, separate radio owner, intended POST, single-input implicit POST "+enterPath);
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("ordinary-form-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(resultCode,result);}
    }
    private void runSvgImageSuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser");
            waitForSurface(surface,"Local HTML fixture",15);
            submitNativeAddress(owner,fixture.url("/engine-svg"));
            if(baseline){
                waitForUi("Original raster SVG delivery failure",()->{
                    Object tab=reflectedField(activity,"activeTab");
                    return tab!=null&&String.valueOf(reflectedField(tab,"status")).contains("Raster image decoder does not accept SVG documents");
                });
                phase("AURORA_NATIVE_SVG_IMAGE_BASELINE_EXACT_RASTER_SVG_FAILURE");
                checkDarkAppearance(owner,null,"svg-image-baseline");
            }else{
                waitForSurface(surface,"Native SVG route",15);
                Button close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                SystemClock.sleep(200);
                assertSvgImageProbes(owner,surface,new int[][]{{40,85,0xcc2040},{100,85,0x8030c0},{160,85,0x2455cc},{220,85,0x16baca},{40,145,0x33bb66}});
                for(String path:new String[]{"/red.svg","/purple","/blue.svg","/cyan","/html/green.png"})
                    require(fixture.count(path)==1,"Expected one request per valid resource: "+path+" count="+fixture.count(path));
                checkDarkAppearance(owner,null,"svg-image-fixed");
                submitNativeAddress(owner,fixture.url("/engine-invalid"));
                waitForSurface(surface,"Invalid images are not documents",15);
                close=view(owner,"Close browser controls",Button.class);if(close!=null&&close.isShown())tapView(close);
                SystemClock.sleep(200);
                assertSvgImageProbes(owner,surface,new int[][]{{40,85,0xeeeeee},{100,85,0xeeeeee},{160,85,0xeeeeee},{220,85,0xeeeeee},{40,145,0xeeeeee}});
                require(fixture.count("/must-not-load")==0,"External SVG resource must never be requested");
                checkDarkAppearance(owner,null,"svg-image-rejected");
                phase("AURORA_NATIVE_SVG_IMAGE_FIXED_OK five valid exact native pixels; five refused; no external SVG resource and no duplicate valid downloads");
            }
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("svg-image-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}finish(resultCode,result);}
    }

    private void assertSvgImageProbes(Activity owner,View surface,int[][] probes) throws Exception{
        android.graphics.Bitmap actual=getUiAutomation().takeScreenshot();require(actual!=null,"Actual native screenshot");
        final int[] loc=new int[2];onMainBounded(()->surface.getLocationOnScreen(loc));
        float density=owner.getResources().getDisplayMetrics().density;
        for(int[] p:probes){
            int x=loc[0]+Math.round(p[0]*density),y=loc[1]+Math.round(p[1]*density);
            require(x>=0&&x<actual.getWidth()&&y>=0&&y<actual.getHeight(),"Actual probe visible");
            int rgb=actual.getPixel(x,y)&0xffffff;
            require(rgb==p[2],"SVG image probe "+p[0]+","+p[1]+" expected "+Integer.toHexString(p[2])+" got "+Integer.toHexString(rgb));
        }
        actual.recycle();
    }

    private void runHiddenInputSuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser");
            waitForSurface(surface,"Local HTML fixture",15);
            navigateNative(owner,fixture.url("/hidden-canary"),"Hidden input fixture");
            waitForSurface(surface,"VisibleValue",10);
            waitForSurface(surface,"Submit",10);
            String text=surfaceText(surface);boolean one=text.contains("HiddenValueOne"),two=text.contains("HiddenValueTwo");
            phase("NATIVE_HIDDEN_INPUT_VISIBLE_TEXT one="+one+" two="+two+" baseline="+baseline);
            require(baseline?(one||two):(!one&&!two),"Actual native display list hidden input visibility");
            checkDarkAppearance(owner,null,baseline?"hidden-input-baseline":"hidden-input-fixed");
            tapRenderedText(surface,"Submit");
            waitForSurface(surface,"Hidden form retained correct fields",15);
            require(fixture.count("/hidden-result?source=HiddenValueOne&channel=HiddenValueTwo&q=VisibleValue")==1,"Hidden fields retained in actual GET form, visible field retained");
            phase("AURORA_NATIVE_HIDDEN_INPUT_"+(baseline?"BASELINE":"FIXED")+"_OK actual native visibility and GET fields");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("hidden-input-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}finish(resultCode,result);}
    }

    private void runClipBoundarySuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser");
            waitForSurface(surface,"Local HTML fixture",15);
            submitNativeAddress(owner,fixture.url("/clip-boundary"));
            if(baseline){
                waitForUi("Original native out-of-range path failure",()->{
                    Object tab=reflectedField(activity,"activeTab");
                    return tab!=null&&String.valueOf(reflectedField(tab,"status")).contains("Path coordinate is out of range");
                });
                phase("AURORA_NATIVE_CLIP_BOUNDARY_BASELINE_EXACT_PATH_COORDINATE_FAILURE");
                checkDarkAppearance(owner,null,"clip-boundary-baseline");
            }else{
                waitForSurface(surface,"Clip boundary fixture",15);
                SystemClock.sleep(200);
                android.graphics.Bitmap actual=getUiAutomation().takeScreenshot();require(actual!=null,"Actual native screenshot");
                final int[] loc=new int[2];onMainBounded(()->surface.getLocationOnScreen(loc));
                float density=owner.getResources().getDisplayMetrics().density;
                // Each probe sits strictly inside or outside authored edges, not on antialias boundaries.
                int[][] probes={{35,60,0xd02040},{35,99,0xd02040},{22,65,0xffffff},{92,65,0xffffff},
                    {30,150,0x20a040},{75,150,0x20a040},{30,190,0xffffff},{10,150,0xffffff}};
                for(int[] p:probes){
                    int x=loc[0]+Math.round(p[0]*density),y=loc[1]+Math.round(p[1]*density);
                    require(x>=0&&x<actual.getWidth()&&y>=0&&y<actual.getHeight(),"Actual probe visible");
                    int rgb=actual.getPixel(x,y)&0xffffff;
                    require(rgb==p[2],"Native clip probe "+p[0]+","+p[1]+" expected "+Integer.toHexString(p[2])+" got "+Integer.toHexString(rgb));
                }
                actual.recycle();
                phase("AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK 8 exact native visible pixels");
                checkDarkAppearance(owner,null,"clip-boundary-fixed");
            }
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){
            phase("clip-boundary-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));
        }finally{
            if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}
            finish(resultCode,result);
        }
    }

    private void submitNativeAddress(Activity owner,String url){
        openBrowserControls(owner);
        EditText address=view(owner,"Web address",EditText.class);
        require(address!=null,"Native address input missing");
        tapView(address);
        waitForUi("Native address owns focus",()->address.hasFocus()&&address.hasWindowFocus());
        onMainBounded(()->{address.setText(url);address.setSelection(address.getText().length());});
        waitForUi("Exact focused address before IME",()->address.hasFocus()&&address.hasWindowFocus()&&url.equals(address.getText().toString()));
        final View panel=view(owner,"Browser navigation panel",View.class);
        require(panel!=null&&panel.isShown(),"Browser address controls visible before physical submission");
        boolean physicalIme=tapNativeImeDone();
        if(physicalIme){
            long deadline=SystemClock.uptimeMillis()+2000;
            while(panel.isShown()&&SystemClock.uptimeMillis()<deadline)SystemClock.sleep(50);
            if(panel.isShown()){
                waitForUi("Unadmitted IME still leaves exact address focused",()->address.hasFocus()&&address.hasWindowFocus()&&url.equals(address.getText().toString()));
                phase("native-address-ime-unadmitted:physical hardware Enter fallback");
                sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_ENTER);
            }else phase("native-address-submit:physical-ime-go");
        }else{
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_ENTER);
            phase("native-address-submit:physical-enter-key");
        }
        waitForUi("Physical address navigation admitted (chrome closes)",()->!panel.isShown());
    }
    private void requireNativeHttpError(Activity owner,int status){
        waitForUi("Native visible HTTP "+status,()->{
            TextView v=view(owner,"Aurora status",TextView.class);
            Object tab=reflectedField(owner,"activeTab");
            String diagnostic=tab==null?"":String.valueOf(reflectedField(tab,"status"));
            // Old summary truncation is characterized separately. The new
            // candidate must keep the authoritative HTTP code visible.
            return v!=null&&v.isShown()&&v.isClickable()&&diagnostic.contains("HTTP "+status+" al cargar")
                    &&("navigation-baseline".equals(suite)||v.getText().toString().contains("HTTP "+status));
        });
        final String[] report={""};
        onMainBounded(()->report[0]="compact="+view(owner,"Aurora status",TextView.class).getText()+" full="+reflectedField(reflectedField(owner,"activeTab"),"status"));
        phase("NAVIGATION_HTTP_ERROR_"+status+" "+report[0].substring(0,Math.min(1200,report[0].length())));
    }
    private void runNavigationSuite(boolean baseline){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(NavigationLoopback fixture=new NavigationLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;
            View surface=view(owner,"Native Android Canvas surface",View.class);
            require(surface!=null&&findType(owner.getWindow().getDecorView(),WebView.class)==null,"Actual native browser surface only");
            waitForSurface(surface,"Local HTML fixture",15);
            navigateNative(owner,fixture.url("/start"),"HTTP 202 SEARCH CAFÉ");
            require(fixture.count("/start")==1&&fixture.count("/html/")==1,"Actual redirect to HTTP 202 directory document");
            waitForUi("Relative stylesheet and PNG fetched from final document location",()->fixture.count("/html/site.css")>0&&fixture.count("/html/green.png")>0);
            checkDarkAppearance(owner,null,"navigation-home");
            // Use actual engine input and actual native IME connection; no guest script or synthetic DOM mutation.
            tapRenderedText(surface,"seed");
            waitForUi("Actual native text input focused",()->{
                Object state=reflectedField(activity,"lastTextInputState");
                return state instanceof String&&((String)state).contains("\"editable\":true");
            });
            onMainBounded(()->{
                android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                require(input!=null,"Native Aurora InputConnection");
                require(input.setSelection(0,4),"Select existing search text");
                require(input.commitText("aurora",1),"Native commitText");
            });
            waitForSurface(surface,"aurora",8);
            // Explicitly hide IME rather than Android Back, which can traverse history.
            onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(surface.getWindowToken(),0));
            waitForSurface(surface,"Submit",8);
            tapRenderedText(surface,"Submit");
            if(baseline){
                requireNativeHttpError(owner,404);
                require(fixture.count("/html/search/entry?q=aurora")==1&&fixture.count("/html/search/?q=aurora&next=1")==1&&fixture.count("/html/search/entry?q=aurora&next=1")==0,"Exact Java query-only redirect negative control "+fixture.paths);
                phase("NAVIGATION_QUERY_REDIRECT_BASELINE_WRONG_PATH");
            }else{
                waitForSurface(surface,"Native search results",15);
                require(fixture.count("/html/search/entry?q=aurora")==1&&fixture.count("/html/search/entry?q=aurora&next=1")==1&&fixture.count("/html/search/?q=aurora&next=1")==0,"GET query and redirect preserve path "+fixture.paths);
                checkDarkAppearance(owner,null,"navigation-results");
                tapRenderedText(surface,"Next");
                waitForSurface(surface,"Native next results",15);
                require(fixture.count("/html/search/entry?q=aurora&page=2")==1,"Actual next link retains path");
                checkDarkAppearance(owner,null,"navigation-next");
                navigateNative(owner,fixture.url("/post-form"),"Native POST search");
                tapRenderedText(surface,"seed");
                waitForUi("Native POST input focused",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                onMainBounded(()->{
                    android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                    require(input!=null&&input.setSelection(0,4)&&input.commitText("a b+c",1),"Native POST input edit");
                });
                waitForSurface(surface,"a b+c",8);
                tapRenderedText(surface,"SearchPost"); // keyboard intentionally left open
                waitForSurface(surface,"Native POST results",15);
                require("POST application/x-www-form-urlencoded source=web+search&q=a+b%2Bc&go=yes".equals(fixture.posts.get("/post-search")),"Physical focus/POST body "+fixture.posts);
                require(fixture.count("/wrong")==0&&fixture.count("/post-results")==1&&fixture.posts.get("/post-results")==null,"303 redirect became GET");
                tapRenderedText(surface,"NextPost");
                waitForSurface(surface,"Native POST next results",15);
                require("POST application/x-www-form-urlencoded page=2".equals(fixture.posts.get("/post-next"))&&fixture.posts.get("/post-next").equals(fixture.posts.get("/post-next-final")),"307 keeps exact body");
                navigateNative(owner,fixture.url("/post-form"),"Native POST search");
                tapRenderedText(surface,"seed");
                waitForUi("Native POST input focused again",()->String.valueOf(reflectedField(activity,"lastTextInputState")).contains("\"editable\":true"));
                onMainBounded(()->{
                    android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                    require(input!=null&&input.setSelection(0,4)&&input.commitText("second",1),"Native POST input second edit");
                });
                waitForSurface(surface,"second",8);
                String postEnterPath=tapNativeImeDone()?"physical-ime-key":"native-editor-action";
                if("native-editor-action".equals(postEnterPath))onMainBounded(()->{
                    android.view.inputmethod.InputConnection input=surface.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
                    require(input!=null&&input.performEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE),"Native POST editor action");
                });
                waitForSurface(surface,"Native POST results",15);
                require("POST application/x-www-form-urlencoded source=web+search&q=second&go=yes".equals(fixture.posts.get("/post-search"))&&fixture.count("/post-search")==2,"Native POST Enter body");
                phase("NATIVE_POST_FORM_OK physical focused tap, override/hidden encoding, 303/307, Next, "+postEnterPath);
            }
            submitNativeAddress(owner,fixture.url("/double//route"));
            if(baseline){
                requireNativeHttpError(owner,404);
                require(fixture.count("/double/route")==1&&fixture.count("/double//route")==0,"Exact Java normalization negative control "+fixture.paths);
                phase("NAVIGATION_DOUBLE_SLASH_BASELINE_WRONG_PATH");
            }else{
                waitForSurface(surface,"Exact double slash route",15);
                require(fixture.count("/double//route")==1&&fixture.count("/double/route")==0,"Server-significant repeated slash retained");
            }
            submitNativeAddress(owner,fixture.url("/blocked"));requireNativeHttpError(owner,403);
            checkDarkAppearance(owner,null,"navigation-403");
            submitNativeAddress(owner,fixture.url("/limited"));requireNativeHttpError(owner,429);
            checkDarkAppearance(owner,null,"navigation-429");
            phase("AURORA_ANDROID_NAVIGATION_"+(baseline?"BASELINE":"FIXED")+"_OK "+fixture.paths.toString());
            result.putString("navigation","Actual native 202, ISO-8859-1, relative CSS+PNG, physical form and redirect, error classification");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){
            phase("navigation-failure:"+error.getMessage());
            result.putString("failure",android.util.Log.getStackTraceString(error));
        }finally{
            if(owner!=null){final Activity finishOwner=owner;onMainBounded(finishOwner::finish);}
            finish(resultCode,result);
        }
    }

    private static final class ZenLoopback implements AutoCloseable {
        final java.net.ServerSocket server;
        final Thread thread;
        final byte[] red,blue;
        volatile boolean closed;
        final java.util.concurrent.atomic.AtomicInteger missing=new java.util.concurrent.atomic.AtomicInteger(),redCount=new java.util.concurrent.atomic.AtomicInteger(),blueCount=new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicInteger rootCount=new java.util.concurrent.atomic.AtomicInteger();
        final String rootMode,redirectTarget;
        ZenLoopback()throws Exception{this("missing","");}
        ZenLoopback(String rootMode,String redirectTarget)throws Exception{
            this.rootMode=rootMode;this.redirectTarget=redirectTarget;
            server=new java.net.ServerSocket(0,8,java.net.InetAddress.getByName("127.0.0.1"));
            red=png(0xffff3333);blue=png(0xff3355ff);
            thread=new Thread(()->{while(!closed){try(java.net.Socket socket=server.accept()){
                socket.setSoTimeout(2000);
                java.io.BufferedReader reader=new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(),java.nio.charset.StandardCharsets.US_ASCII));
                String request=reader.readLine();if(request==null)continue;
                String line;int count=0;while((line=reader.readLine())!=null&&!line.isEmpty()&&++count<64){}
                String path=request.split(" ")[1];
                byte[] body;String type;int status=200;String extra="";
                if("/favicon.ico".equals(path)){
                    rootCount.incrementAndGet();
                    if("direct".equals(rootMode)){body=blue;type="image/png";}
                    else if("same".equals(rootMode)||"cross".equals(rootMode)){
                        status=302;body=new byte[0];type="text/plain";
                        extra="Location: "+("same".equals(rootMode)?"/blue.png":redirectTarget)+"\r\n";
                    }else{status=404;body=new byte[0];type="text/plain";}
                }else if("/root-only".equals(path)){
                    body="<!doctype html><title>Zen Root</title><h1>Zen Root</h1>".getBytes(java.nio.charset.StandardCharsets.UTF_8);type="text/html";
                }else if("/red.png".equals(path)){redCount.incrementAndGet();body=red;type="image/png";}
                else if("/blue.png".equals(path)){blueCount.incrementAndGet();body=blue;type="image/png";}
                else if("/one".equals(path)||"/two".equals(path)||"/fallback".equals(path)||"/implicit".equals(path)){
                    String label="/one".equals(path)?"Zen One":"/two".equals(path)?"Zen Two":"/implicit".equals(path)?"Zen Implicit":"Zen Fallback";
                    String icon="/one".equals(path)?"red.png":"/two".equals(path)||"/implicit".equals(path)?"blue.png":"missing.png";
                    String html="<!doctype html><html>"+("/implicit".equals(path)?"":"<head>")+"<title>"+label+"</title><link rel='icon' href='/"+icon+"'>"+("/implicit".equals(path)?"":"</head>")+"<body style='margin:0;font-size:18px'><h1>"+label+"</h1><input id='kept' value='initial'><div style='height:1200px'>Long native page</div></body></html>";
                    body=html.getBytes(java.nio.charset.StandardCharsets.UTF_8);type="text/html; charset=utf-8";
                }else{if("/missing.png".equals(path))missing.incrementAndGet();status=404;body=new byte[0];type="text/plain";}
                java.io.OutputStream out=socket.getOutputStream();
                out.write(("HTTP/1.1 "+status+(status==200?" OK":status==302?" Found":" Not Found")+"\r\n"+extra+"Content-Type: "+type+"\r\nContent-Length: "+body.length+"\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                out.write(body);out.flush();
            }catch(Exception error){if(!closed)android.util.Log.w("AuroraLabSmoke","Zen fixture request",error);}}},"aurora-zen-loopback");
            thread.setDaemon(true);thread.start();
        }
        String url(String path){return "http://127.0.0.1:"+server.getLocalPort()+path;}
        private static byte[] png(int color){
            android.graphics.Bitmap bitmap=android.graphics.Bitmap.createBitmap(16,16,android.graphics.Bitmap.Config.ARGB_8888);bitmap.eraseColor(color);
            java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
            require(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,bytes),"Encode test favicon");
            bitmap.recycle();return bytes.toByteArray();
        }
        @Override public void close()throws Exception{closed=true;server.close();thread.join(2500);}
    }
    private void runRootFaviconSuite(){
        Bundle result=new Bundle();Activity owner=null;int resultCode=Activity.RESULT_CANCELED;
        try(ZenLoopback direct=new ZenLoopback("direct","");ZenLoopback same=new ZenLoopback("same","");ZenLoopback foreign=new ZenLoopback("direct","");ZenLoopback cross=new ZenLoopback("cross",foreign.url("/favicon.ico"));ZenLoopback missing=new ZenLoopback()){
            owner=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity activity=owner;
            waitForSurface(view(owner,"Native Android Canvas surface",View.class),"Local HTML fixture",20);
            navigateNative(owner,direct.url("/one"),"Zen One");openTabs(owner);
            waitForUi("Explicit favicon remains preferred",()->faviconMatches(view(activity,"Select browser tab 1",Button.class),"Zen One",0xffff3333));
            require(direct.rootCount.get()==0,"No root request after declared icon success");
            tapMeasuredTabAction(owner,"Close browser tabs");
            navigateNative(owner,direct.url("/root-only"),"Zen Root");openTabs(owner);
            waitForUi("Actual root-only icon in tab",()->direct.rootCount.get()==1&&faviconMatches(view(activity,"Select browser tab 1",Button.class),"Zen Root",0xff3355ff));
            contextScreenshot("favicon-root-only");
            tapMeasuredTabAction(owner,"New browser tab");
            navigateNative(owner,direct.url("/one"),"Zen One");openTabs(owner);
            waitForUi("Two independent real tab icons",()->faviconMatches(view(activity,"Select browser tab 2",Button.class),"Zen One",0xffff3333)&&faviconMatches(view(activity,"Select browser tab 1",Button.class),"Zen Root",0xff3355ff));
            tapMeasuredTabAction(owner,"Close browser tab 2");
            tapMeasuredTabAction(owner,"Close browser tabs");
            navigateNative(owner,same.url("/fallback"),"Zen Fallback");openTabs(owner);
            waitForUi("Missing declaration followed by same-origin root redirect",()->same.missing.get()>0&&same.rootCount.get()==1&&same.blueCount.get()==1&&faviconMatches(view(activity,"Select browser tab 1",Button.class),"Zen Fallback",0xff3355ff));
            tapMeasuredTabAction(owner,"Close browser tabs");
            navigateNative(owner,cross.url("/root-only"),"Zen Root");openTabs(owner);
            waitForUi("Conventional icon requested",()->cross.rootCount.get()==1);
            SystemClock.sleep(450);
            require(foreign.rootCount.get()==0&&view(owner,"Select browser tab 1",Button.class).getCompoundDrawablesRelative()[0]==null,"No foreign implicit redirect or stale icon");
            tapMeasuredTabAction(owner,"Close browser tabs");
            navigateNative(owner,missing.url("/root-only"),"Zen Root");openTabs(owner);
            waitForUi("404 conventional icon observed",()->missing.rootCount.get()==1);
            SystemClock.sleep(450);
            require(view(owner,"Select browser tab 1",Button.class).getCompoundDrawablesRelative()[0]==null,"404 remains generic fallback");
            contextScreenshot("favicon-root-missing");
            phase("AURORA_ANDROID_ROOT_FAVICON_OK actual root-only tab bitmap, same-origin redirect, 404, cross-origin refusal, declared precedence");
            resultCode=Activity.RESULT_OK;
        }catch(Throwable error){phase("root-favicon-failure:"+error.getMessage());result.putString("failure",android.util.Log.getStackTraceString(error));}
        finally{if(owner!=null){final Activity ending=owner;onMainBounded(ending::finish);}finish(resultCode,result);}
    }
    private void openBrowserControls(Activity owner){
        waitForUi("Browser owns window",()->owner.getWindow().getDecorView().hasWindowFocus());
        Button reveal=view(owner,"Open browser controls",Button.class);
        if(reveal!=null&&reveal.isShown())tapView(reveal);
        waitForUi("Browser chrome visible",()->{View panel=view(owner,"Browser navigation panel",View.class);return panel!=null&&panel.isShown()&&panel.getHeight()>0;});
    }
    private void navigateNative(Activity owner,String url,String expected)throws Exception{
        openBrowserControls(owner);
        EditText address=view(owner,"Web address",EditText.class);
        require(address!=null,"Native address input missing");
        tapView(address);
        waitForUi("Native address owns focus",()->address.hasFocus()&&address.hasWindowFocus());
        onMainBounded(()->{address.setText(url);address.setSelection(address.getText().length());});
        waitForUi("Exact focused address before IME",()->address.hasFocus()&&address.hasWindowFocus()&&url.equals(address.getText().toString()));
        final View panel=view(owner,"Browser navigation panel",View.class);
        require(panel!=null&&panel.isShown(),"Browser address controls visible before physical submission");
        boolean physicalIme=tapNativeImeDone();
        if(physicalIme){
            long deadline=SystemClock.uptimeMillis()+2000;
            while(panel.isShown()&&SystemClock.uptimeMillis()<deadline)SystemClock.sleep(50);
            if(panel.isShown()){
                waitForUi("Unadmitted IME still leaves exact address focused",()->address.hasFocus()&&address.hasWindowFocus()&&url.equals(address.getText().toString()));
                phase("native-address-ime-unadmitted:physical hardware Enter fallback");
                sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_ENTER);
            }else phase("native-address-submit:physical-ime-go");
        }else{
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_ENTER);
            phase("native-address-submit:physical-enter-key");
        }
        waitForUi("Physical address navigation admitted (chrome closes)",()->!panel.isShown());
        waitForSurface(view(owner,"Native Android Canvas surface",View.class),expected,15);
    }
    private void openTabs(Activity owner){
        openBrowserControls(owner);
        tapView(view(owner,"Open browser tabs",Button.class));
        waitForUi("Actual left tab sidebar laid out",()->{View p=view(owner,"Browser tabs panel",View.class);return p!=null&&p.isShown()&&p.getWidth()>0;});
    }
    private void tapMeasuredTabAction(Activity owner,String description){
        waitForUi("Real tab action measured: "+description,()->{
            Button action=view(owner,description,Button.class);
            return action!=null&&action.isShown()&&action.getWidth()>0&&action.getHeight()>0;
        });
        tapView(view(owner,description,Button.class));
    }
    private boolean faviconMatches(Button button,String title,int color){
        if(button==null||!button.getText().toString().contains(title))return false;
        android.graphics.drawable.Drawable icon=button.getCompoundDrawablesRelative()[0];
        return icon instanceof android.graphics.drawable.BitmapDrawable && ((android.graphics.drawable.BitmapDrawable)icon).getBitmap().getPixel(16,16)==color;
    }
    private void evalBrowserState(Activity owner,String commandText,String expected)throws Exception{
        tapOverflow(owner,"DevTools",PACKAGE+".DevTools");
        // Reopening intentionally remembers the prior Console tab. Wait for
        // the real panel/control and select Elements before checking its tree.
        Button elements=view(owner,"DevTools Elements",Button.class);
        waitForUi("Actual reopened DevTools and Elements control",()->elements!=null&&elements.isShown()&&elements.getWidth()>0&&owner.getWindow().getDecorView().hasWindowFocus());
        tapView(elements);
        View panel=waitDevTools(owner);
        Button consoleButton=view(owner,"DevTools Console",Button.class);
        waitForUi("Native browser console laid out",()->consoleButton!=null&&consoleButton.isShown()&&consoleButton.getWidth()>0);
        tapView(consoleButton);
        waitForUi("Native browser console editor ready",()->{EditText editor=view(owner,"Console command",EditText.class);return editor!=null&&editor.isShown()&&editor.getWidth()>0;});
        EditText command=view(owner,"Console command",EditText.class);
        Button execute=view(owner,"Execute console command",Button.class);
        android.widget.Spinner lang=view(owner,"Console language",android.widget.Spinner.class);
        View entries=view(owner,"Console entries",View.class);
        onMainBounded(()->{lang.setSelection(0);command.setText(commandText);execute.performClick();});
        waitForUi("Actual browser guest result "+expected,()->execute.isEnabled()&&uiTextContains(entries,"JS ← "+expected));
        tapView(view(owner,"Close Aurora DevTools",Button.class));
        waitForUi("Browser DevTools closed",()->!panel.isShown());
    }
    private org.json.JSONObject probeNativeMetadata(Activity owner)throws Exception{
        Object loader=reflectedField(owner,"pageLoader");
        require(loader!=null,"Active native page loader");
        Class<?> callback=Class.forName(PACKAGE+".AuroraNativePageLoader$InspectorCallback",false,loader.getClass().getClassLoader());
        java.lang.reflect.Method read=loader.getClass().getDeclaredMethod("inspectMetadata",callback);read.setAccessible(true);
        java.util.concurrent.CountDownLatch finished=new java.util.concurrent.CountDownLatch(1);
        String[] response={null};
        Object listener=java.lang.reflect.Proxy.newProxyInstance(callback.getClassLoader(),new Class<?>[]{callback},(proxy,method,args)->{
            if("onResult".equals(method.getName())||"onError".equals(method.getName())){
                response[0]=method.getName()+":"+args[0];finished.countDown();
            }
            return null;
        });
        read.invoke(loader,listener);
        require(finished.await(10,java.util.concurrent.TimeUnit.SECONDS),"Native metadata callback did not settle");
        phase("native-tab-metadata-probe:"+response[0]);
        require(response[0]!=null&&response[0].startsWith("onResult:"),"Native metadata bridge error: "+response[0]);
        return new org.json.JSONObject(response[0].substring("onResult:".length()));
    }
    private void verifyTabFavicons(Activity owner)throws Exception{
        try(ZenLoopback fixture=new ZenLoopback()){
            navigateNative(owner,fixture.url("/one"),"Zen One");
            org.json.JSONObject explicit=probeNativeMetadata(owner);
            require("body-child".equals(explicit.optString("headSource"))&&"Zen One".equals(explicit.optString("title")),"Explicit authored head fallback not actual parser shape: "+explicit);
            evalBrowserState(owner,"(function(){document.getElementById(\'kept\').value=\'retained\';window.scrollTo(0,250);return \'before:\'+document.getElementById(\'kept\').value+\':\'+window.scrollY;})()","before:retained:250");
            openTabs(owner);
            try{waitForUi("Real declared red PNG and actual document title",()->fixture.redCount.get()>0&&faviconMatches(view(owner,"Select browser tab 1",Button.class),"Zen One",0xffff3333));}
            catch(AssertionError error){Button v=view(owner,"Select browser tab 1",Button.class);phase("favicon-red-failure requests="+fixture.redCount.get()+" text="+(v==null?"absent":v.getText())+" drawable="+(v==null?"absent":v.getCompoundDrawablesRelative()[0]));checkDarkAppearance(owner,null,"main-tab-favicons");throw error;}
            tapView(view(owner,"New browser tab",Button.class));
            navigateNative(owner,fixture.url("/two"),"Zen Two");
            openTabs(owner);
            // IDs are monotonic: prior native tab qualification created/closed #2.
            waitForUi("Real independent favicon and title #3",()->fixture.blueCount.get()>0&&faviconMatches(view(owner,"Select browser tab 3",Button.class),"Zen Two",0xff3355ff));
            require(faviconMatches(view(owner,"Select browser tab 1",Button.class),"Zen One",0xffff3333),"Red favicon not retained across tab switch");
            checkDarkAppearance(owner,null,"main-tab-favicons");
            tapView(view(owner,"Select browser tab 1",Button.class));
            evalBrowserState(owner,"\'after:\'+document.getElementById(\'kept\').value+\':\'+window.scrollY","after:retained:250");
            navigateNative(owner,fixture.url("/fallback"),"Zen Fallback");
            openTabs(owner);
            waitForUi("Missing icon uses generic fallback and new title",()->{Button v=view(owner,"Select browser tab 1",Button.class);return fixture.missing.get()>0&&v!=null&&v.getText().toString().contains("Zen Fallback")&&v.getCompoundDrawablesRelative()[0]==null;});
            tapMeasuredTabAction(owner,"Close browser tab 3");
            tapMeasuredTabAction(owner,"Close browser tabs");
            openBrowserControls(owner);tapView(view(owner,"Back in page history",Button.class));
            waitForSurface(view(owner,"Native Android Canvas surface",View.class),"Zen One",10);
            // Back and forward are real navigations through native loader.
            openBrowserControls(owner);tapView(view(owner,"Forward in page history",Button.class));
            waitForSurface(view(owner,"Native Android Canvas surface",View.class),"Zen Fallback",10);
            if(view(owner,"Close browser controls",Button.class)!=null)tapView(view(owner,"Close browser controls",Button.class));
            navigateNative(owner,fixture.url("/implicit"),"Zen Implicit");
            org.json.JSONObject implicit=probeNativeMetadata(owner);
            require("document".equals(implicit.optString("headSource"))&&"Zen Implicit".equals(implicit.optString("title")),"Normal implicit head metadata not actual parser document: "+implicit);
            openTabs(owner);
            waitForUi("Declared favicon in normal implicit head",()->faviconMatches(view(owner,"Select browser tab 1",Button.class),"Zen Implicit",0xff3355ff));
            tapView(view(owner,"Close browser tabs",Button.class));
            phase("AURORA_ANDROID_ZEN_FAVICONS_OK local HTTP, independent native decoded PNG, form state and scroll retained, missing fallback, real back/forward");
        }
    }
    private Activity openMenu(Activity main, String label, String className) throws Exception {
        ActivityMonitor monitor=addMonitor(className,null,false);
        tapOverflow(main,label,className);
        Activity activity=waitForMonitorWithTimeout(monitor,15000);
        removeMonitor(monitor);
        if(activity==null)menuFailure(className,"Menu did not open "+className);
        phase("overflow-activity:"+className);
        return activity;
    }

    private void tapOverflow(Activity main,String label,String className) throws Exception {
        waitForUi("Main browser restored window focus",()->main.getWindow().getDecorView().hasWindowFocus());
        Button reveal=view(main,"Open browser controls",Button.class);
        if(reveal!=null&&reveal.isShown()){
            waitForUi("Browser navigation reveal laid out",()->reveal.isShown()&&reveal.getWidth()>0&&reveal.getHeight()>0);
            tapView(reveal);
            waitForUi("Browser controls opened",()->{View panel=view(main,"Browser navigation panel",View.class);return panel!=null&&panel.isShown()&&panel.getWidth()>0;});
        }
        tapAnchoredMenu(main,main,"screenMenu","Aurora screens",label,className);
    }
    private void tapAnchoredMenu(Activity activity,Object owner,String field,String anchorDescription,String label,String className)throws Exception {
        phase("overflow-wait:" + label);
        Button menu = view(activity,anchorDescription,Button.class);
        require(menu != null, "Missing overflow menu");
        long deadline = SystemClock.uptimeMillis() + 15000;
        Rect anchor = new Rect();
        while (SystemClock.uptimeMillis() < deadline) {
            onMainBounded(() -> {
                if (menu.hasWindowFocus()) setScreenBounds(menu, anchor);
            });
            if (!anchor.isEmpty()) break;
            SystemClock.sleep(75);
        }
        if (anchor.isEmpty()) menuFailure(className, "Overflow anchor never became attached, visible and focused");
        phase("overflow-touch:" + label + ":" + anchor);
        touchScreen(anchor.centerX(), anchor.centerY());

        // The app owns a standard anchored ListPopupWindow. Observe the actual
        // displayed list and row; do not call the click handler or launch an Activity
        // directly. This avoids a global accessibility-service reconnection.
        java.lang.reflect.Field popupField = owner.getClass().getDeclaredField(field);
        popupField.setAccessible(true);
        Rect item = new Rect(), previous = new Rect();
        final String[] diagnostic = { "Popup not shown" };
        int stableSamples = 0;
        deadline = SystemClock.uptimeMillis() + 15000;
        while (SystemClock.uptimeMillis() < deadline) {
            onMainBounded(() -> {
                item.setEmpty();
                try {
                    ListPopupWindow popup = (ListPopupWindow) popupField.get(owner);
                    if (popup == null || !popup.isShowing()) return;
                    ListView list = popup.getListView();
                    if (list == null) { diagnostic[0] = "Popup shown with no list"; return; }
                    diagnostic[0] = "Popup shown: " + list.getCount() + " items, "
                            + list.getChildCount() + " visible rows; " + describeBounds(list);
                    // Android first posts the PopupWindow's view traversal and
                    // then registers its input window. A row can have dimensions
                    // while the old Activity still owns input focus.
                    if (!list.isAttachedToWindow() || !list.isShown() || !list.hasWindowFocus()
                            || list.isLayoutRequested()) return;
                    for (int i = 0; i < list.getCount(); i++) {
                        if (!label.equals(String.valueOf(list.getItemAtPosition(i)))) continue;
                        int rowIndex = i - list.getFirstVisiblePosition();
                        if (rowIndex < 0 || rowIndex >= list.getChildCount()) continue;
                        View row = list.getChildAt(rowIndex);
                        if (row instanceof TextView && label.contentEquals(((TextView) row).getText())) {
                            diagnostic[0] += "; row " + describeBounds(row);
                            if (row.hasWindowFocus() && !row.isLayoutRequested()) setScreenBounds(row, item);
                        }
                    }
                } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
            });
            if (!item.isEmpty()) {
                stableSamples = item.equals(previous) ? stableSamples + 1 : 1;
                previous.set(item);
                if (stableSamples >= 3) break;
            } else { stableSamples = 0; previous.setEmpty(); }
            SystemClock.sleep(100);
        }
        if (item.isEmpty() || stableSamples < 3) {
            menuFailure(className, "Focused popup row did not stabilize: " + diagnostic[0]);
        }
        phase("overflow-popup-ready:" + className + ":" + item + ":" + diagnostic[0]);
        // Allow the host diagnostics watcher to capture the real popup window
        // before sending input, without reconnecting a global UiAutomation service.
        SystemClock.sleep(className.contains("Bubble")?150:1500);
        phase("overflow-item-touch:" + label + ":" + item + ":" + diagnostic[0]);
        touchScreen(item.centerX(), item.centerY());
    }

    private void menuFailure(String className, String reason) {
        phase("overflow-failure:" + className + ":" + reason);
        // The host captures the still-visible Android screen at this phase.
        SystemClock.sleep(2000);
        throw new AssertionError(reason);
    }

    private static String describeBounds(View view) {
        Rect bounds = new Rect(); setScreenBounds(view, bounds);
        int[] global = new int[2], window = new int[2];
        view.getLocationOnScreen(global); view.getLocationInWindow(window);
        Rect frame = new Rect(); view.getWindowVisibleDisplayFrame(frame);
        return view.getClass().getSimpleName() + " screen=" + global[0] + "," + global[1]
                + " window=" + window[0] + "," + window[1] + " bounds=" + bounds
                + " displayFrame=" + frame + " attached=" + view.isAttachedToWindow()
                + " shown=" + view.isShown() + " focus=" + view.hasWindowFocus()
                + " layoutRequested=" + view.isLayoutRequested();
    }

    private static void setScreenBounds(View view, Rect bounds) {
        bounds.setEmpty();
        if (view == null || !view.isShown() || !view.isAttachedToWindow()
                || view.getWidth() <= 0 || view.getHeight() <= 0) return;
        Rect localVisible = new Rect();
        if (!view.getLocalVisibleRect(localVisible)) return;
        // Local visible rectangles are in the view's scrolled content
        // coordinates. WebView's current scroll offset must not be added to
        // its physical screen origin (e.g. y315 + document scroll206).
        localVisible.offset(-view.getScrollX(),-view.getScrollY());
        if(!localVisible.intersect(0,0,view.getWidth(),view.getHeight()))return;
        Rect clip=view.getClipBounds();
        if(clip!=null&&!localVisible.intersect(clip))return;
        int[] location = new int[2]; view.getLocationOnScreen(location);
        // Convert the physical local rectangle into true screen pixels.
        // getGlobalVisibleRect alone is relative to the popup view root.
        bounds.set(localVisible);
        bounds.offset(location[0], location[1]);
        Rect window=new Rect();view.getWindowVisibleDisplayFrame(window);
        if(!window.isEmpty()&&!bounds.intersect(window)){bounds.setEmpty();return;}
        android.view.Display display=view.getDisplay();
        if(display!=null){
            android.graphics.Point size=new android.graphics.Point();display.getRealSize(size);
            if(size.x>0&&size.y>0&&!bounds.intersect(0,0,size.x,size.y))bounds.setEmpty();
        }
    }

    private void touchScreen(float x, float y) {
        long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
        try {
            down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            sendPointerSync(down);
        } finally { down.recycle(); }
        SystemClock.sleep(40);
        MotionEvent up = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y, 0);
        try {
            up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            sendPointerSync(up);
        } finally { up.recycle(); }
    }

    private interface UiCheck { boolean ready(); }

    private void waitForUi(String description, UiCheck condition) {
        long deadline = SystemClock.uptimeMillis() + 10000;
        final boolean[] ok = {false};
        while (SystemClock.uptimeMillis() < deadline) {
            onMainBounded(() -> ok[0] = condition.ready());
            if (ok[0]) return;
            SystemClock.sleep(75);
        }
        throw new AssertionError(description);
    }

    private void tapView(View view) {
        require(view != null, "Missing native comparison control");
        Rect bounds = new Rect();
        onMainBounded(() -> setScreenBounds(view, bounds));
        require(!bounds.isEmpty(), "Native comparison control has no screen bounds");
        touchScreen(bounds.centerX(), bounds.centerY());
    }

    private static Object reflectedField(Object owner,String name) {
        if(owner==null)return null;
        try {
            java.lang.reflect.Field field=owner.getClass().getDeclaredField(name);field.setAccessible(true);
            return field.get(owner);
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
    }
    private static boolean linkedScrollReady(Activity owner,View canvas,WebView web) {
        Object root=reflectedField(owner,"lastRootScroll");
        if(root==null)return false;
        double maxY=((Number)reflectedField(root,"maxY")).doubleValue();
        float scale=web.getScale();
        double refMax=web.getContentHeight()*scale-web.getHeight();
        return Boolean.TRUE.equals(reflectedField(owner,"linkAttached"))
                &&Boolean.TRUE.equals(reflectedField(owner,"referenceReady"))
                &&Boolean.FALSE.equals(reflectedField(owner,"referenceReflowing"))
                &&Double.isFinite(maxY)&&maxY>40&&Float.isFinite(scale)&&scale>0&&refMax>40
                &&canvas.isShown()&&web.isShown()&&!canvas.isLayoutRequested()&&!web.isLayoutRequested()
                &&Math.abs(((Number)reflectedField(root,"y")).doubleValue()-webCssRootY(web))<3;
    }
    private String readScrollDiagnostic(Activity owner,View canvas,WebView web) {
        final String[] value={""};onMainBounded(()->{
            Object root=reflectedField(owner,"lastRootScroll");
            String rootText=root==null?"null":"gen="+reflectedField(root,"generation")
                    +" x="+reflectedField(root,"x")+" y="+reflectedField(root,"y")
                    +" maxY="+reflectedField(root,"maxY");
            TextView status=view(owner,"Linked comparison scroll status",TextView.class);
            value[0]="aurora{"+rootText+"} webY="+webCssRootY(web)+" scale="+web.getScale()
                    +" webContent="+web.getContentHeight()+" refReady="+reflectedField(owner,"referenceReady")
                    +" linked="+reflectedField(owner,"linkAttached")+" reflow="+reflectedField(owner,"referenceReflowing")
                    +" requested="+reflectedField(owner,"latestRequested")+" applied="+reflectedField(owner,"latestApplied")
                    +" view="+describeBounds(canvas)+" web="+describeBounds(web)
                    +" status="+(status==null?"missing":status.getText());
        });return value[0];
    }
    private void waitLinkedScrollReady(Activity owner,View canvas,WebView web,String label) {
        try {waitForUi("Both scrollable views ready: "+label,()->linkedScrollReady(owner,canvas,web));}
        catch(AssertionError failure){comparisonScrollFailure(owner,canvas,web,label+"-readiness",failure);}
    }
    private void waitLinkedScrollAligned(Activity owner,View canvas,WebView web,double before,String label) {
        try {waitForUi("Linked scrolling physical gesture: "+label,()->alignedAfter(owner,web,before));}
        catch(AssertionError failure){comparisonScrollFailure(owner,canvas,web,label+"-alignment",failure);}
        phase("comparison-scroll-aligned:"+label+":"+readScrollDiagnostic(owner,canvas,web));
    }
    private void comparisonScrollFailure(Activity owner,View canvas,WebView web,String label,AssertionError failure) {
        String evidence=readScrollDiagnostic(owner,canvas,web);
        phase("comparison-scroll-failure:"+label+":"+evidence);
        // Preserve the still-visible comparator for CI before Activity teardown.
        SystemClock.sleep(2000);
        throw new AssertionError(failure.getMessage()+"; "+evidence,failure);
    }
    private double readRootY(Activity owner) {
        final double[] value={Double.NaN};
        onMainBounded(()->value[0]=auroraRootY(owner));
        require(Double.isFinite(value[0]),"Missing engine root scroll snapshot");
        return value[0];
    }
    private static double auroraRootY(Activity owner) {
        try {
            java.lang.reflect.Field field=owner.getClass().getDeclaredField("lastRootScroll");field.setAccessible(true);
            Object scroll=field.get(owner);if(scroll==null)return Double.NaN;
            java.lang.reflect.Field y=scroll.getClass().getDeclaredField("y");y.setAccessible(true);
            return y.getDouble(scroll);
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
    }
    private static double webCssRootY(WebView web){
        double scale=web.getScale();
        if(!Double.isFinite(scale)||scale<=0)scale=web.getResources().getDisplayMetrics().density;
        return web.getScrollY()/scale;
    }
    private static boolean alignedAfter(Activity owner,WebView web,double before){
        double y=auroraRootY(owner),reference=webCssRootY(web);
        return Double.isFinite(y)&&y>before+5&&reference>before+5&&Math.abs(y-reference)<3;
    }
    private void swipeViewport(View viewport,float xFraction,float y0,float y1){
        final float[] points=new float[4];
        onMainBounded(()->{
            Rect visible=new Rect();setScreenBounds(viewport,visible);
            require(!visible.isEmpty(),"Cannot swipe a hidden or fully clipped viewport");
            points[0]=points[2]=visible.left+visible.width()*xFraction;
            points[1]=visible.top+visible.height()*y0;
            points[3]=visible.top+visible.height()*y1;
        });
        phase("native-swipe:"+points[0]+","+points[1]+"→"+points[2]+","+points[3]);
        dragScreen(points[0],points[1],points[2],points[3]);
    }

    private void dragScreen(float x0, float y0, float x1, float y1) {
        long downTime = SystemClock.uptimeMillis();
        for (int i = 0; i <= 5; i++) {
            int action = i == 0 ? MotionEvent.ACTION_DOWN : i == 5 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
            float t = i / 5f;
            MotionEvent event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action,
                    x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 0);
            try {
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                sendPointerSync(event);
            } finally { event.recycle(); }
            SystemClock.sleep(30);
        }
    }

    /** Tap a real native screen location derived from the actual Canvas text, not a hardcoded viewport. */
    private float[] renderedTextLocation(View surface, String marker) {
        // First pair is the actual visible screen point; third value describes
        // the nearest offscreen text direction if a physical scroll is needed.
        final float[] hit = {Float.NaN, Float.NaN, Float.NaN};
        onMainBounded(() -> {
            try {
                Object list = surface.getClass().getMethod("getDisplayList").invoke(surface);
                if (list == null || !surface.isShown()) return;
                Rect visible=new Rect();if(!surface.getLocalVisibleRect(visible)||visible.isEmpty())return;
                for (Object command : (Iterable<?>) list.getClass().getMethod("commands").invoke(list)) {
                    Class<?> c = command.getClass();
                    String text = (String) c.getField("text").get(command);
                    if (text == null || !text.contains(marker)) continue;
                    float x = c.getField("x").getFloat(command), y = c.getField("y").getFloat(command);
                    float font = c.getField("fontSize").getFloat(command);
                    String baseline = String.valueOf(c.getField("baseline").get(command));
                    String align = String.valueOf(c.getField("align").get(command));
                    if ("LEFT".equals(align)) x += font * 0.5f;
                    else if ("RIGHT".equals(align)) x -= font * 0.5f;
                    if ("top".equals(baseline) || "hanging".equals(baseline)) y += font * 0.5f;
                    else if (!"middle".equals(baseline)) y -= font * 0.35f;
                    float[] matrix = (float[]) c.getField("transform").get(command);
                    float mappedX = matrix[0] * x + matrix[2] * y + matrix[4];
                    float mappedY = matrix[1] * x + matrix[3] * y + matrix[5];
                    float density = surface.getResources().getDisplayMetrics().density;
                    int[] where = new int[2]; surface.getLocationOnScreen(where);
                    float px=mappedX*density,py=mappedY*density;
                    if(px<=visible.left||px>=visible.right)continue;
                    if(py<=visible.top||py>=visible.bottom){hit[2]=py<=visible.top?-1:1;continue;}
                    hit[0] = where[0] + px; hit[1] = where[1] + py;
                    break;
                }
            } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
        });
        return hit;
    }

    private float[] awaitRenderedText(View surface,String marker,int seconds) {
        long until=SystemClock.uptimeMillis()+seconds*1000L;
        float[] previous={Float.NaN,Float.NaN,Float.NaN},hit=previous;
        while(SystemClock.uptimeMillis()<until){
            hit=renderedTextLocation(surface,marker);
            if(Float.isFinite(hit[0])&&Float.isFinite(hit[1])&&Float.isFinite(previous[0])
                    &&Math.abs(previous[0]-hit[0])<2&&Math.abs(previous[1]-hit[1])<2)return hit;
            previous=hit;SystemClock.sleep(120);
        }
        return new float[]{Float.NaN,Float.NaN,hit[2]};
    }

    private void revealRenderedText(View surface,String marker) {
        for(int attempt=0;attempt<5;attempt++){
            float[] hit=awaitRenderedText(surface,marker,3);
            if(Float.isFinite(hit[0])&&Float.isFinite(hit[1]))return;
            if(attempt==4)break;
            float direction=Float.isFinite(hit[2])?hit[2]:1;
            phase("native-rendered-text-scroll:"+marker+":attempt="+attempt+":direction="+direction);
            swipeViewport(surface,.55f,direction<0?.22f:.78f,direction<0?.78f:.22f);
        }
        throw new AssertionError("Cannot reveal native text by physical scrolling: "+marker);
    }

    private org.json.JSONObject consoleGeometryProbe(Activity lab,View surface,EditText command,Button execute,String label) {
        Object tools=reflectedField(lab,"devTools");
        final String[] diagnostic={null};
        onMainBounded(()->{
            diagnostic[0]="tab="+reflectedField(tools,"tab")+" generation="+reflectedField(tools,"generation")+
                " viewport="+surface.getWidth()+"x"+surface.getHeight()+" entries="+reflectedField(tools,"consoleEntries");
            command.setText("JSON.stringify({probe:'"+label+"',text:document.getElementById('summon').textContent,y:window.scrollY,"+
                "height:window.innerHeight,top:document.getElementById('summon').getBoundingClientRect().top,bottom:document.getElementById('summon').getBoundingClientRect().bottom})");
            execute.performClick();
        });
        phase("console-before-probe:"+label+":"+diagnostic[0].substring(0,Math.min(1800,diagnostic[0].length())));
        final String[] message={null};
        waitForUi("Actual JS geometry probe result "+label,()->{
            org.json.JSONArray entries=(org.json.JSONArray)reflectedField(tools,"consoleEntries");
            for(int i=entries.length()-1;i>=0;i--){
                org.json.JSONObject entry=entries.optJSONObject(i);
                if(entry==null)continue;String value=entry.optString("message");
                if(value.startsWith("JS ←")&&value.contains(label)){message[0]=value;return execute.isEnabled();}
            }return false;
        });
        phase("console-geometry:"+label+":"+message[0]);
        try{
            String raw=message[0].substring("JS ←".length()).trim();
            if(raw.startsWith("\""))raw=(String)new org.json.JSONTokener(raw).nextValue();
            return new org.json.JSONObject(raw);
        }catch(Exception error){throw new AssertionError("Geometry result is not authentic JSON: "+message[0],error);}
    }
    private void assertConsoleMutation(Activity lab,View surface,EditText command,Button execute,String expected) {
        String label=expected.equals("DevTools OK")?"edit":"restore";
        org.json.JSONObject before=consoleGeometryProbe(lab,surface,command,execute,label+"-before");
        require(expected.equals(before.optString("text")),"Native JS mutation did not update actual DOM: "+before);
        // Preserve full docked rendering and physical scroll whenever possible.
        for(int attempt=0;attempt<5;attempt++){
            double y=before.optDouble("y"),top=before.optDouble("top"),bottom=before.optDouble("bottom");
            double height=before.optDouble("height");
            // A label can span multiple actual text draw commands. Preserve the
            // original joined-display-list assertion, with the real element rect
            // inside the viewport and physical scroll verified independently.
            if(top>=0&&bottom<=height){
                try{
                    String rendered=surfaceText(surface);
                    phase("console-draw-commands:"+label+":"+rendered);
                    waitForSurface(surface,expected,5);
                    phase("console-native-visible:"+label+":"+attempt);
                    checkDarkAppearance(lab,view(lab,"Aurora native DevTools",View.class),"console-"+label);
                    return;
                }catch(Exception error){throw new AssertionError("Native visible element lacks expected joined draw commands: "+before,error);}
            }
            require(Double.isFinite(y)&&Double.isFinite(top)&&Double.isFinite(bottom)&&Double.isFinite(height),"Native geometry incomplete");
            // The marker may lie above the viewport after layout changes. Use
            // actual document rect rather than guessing downward from a culled display list.
            boolean above=bottom<=0;
            swipeViewport(surface,.55f,above?.22f:.78f,above?.78f:.22f);
            org.json.JSONObject after=consoleGeometryProbe(lab,surface,command,execute,label+"-touch-"+attempt);
            require(expected.equals(after.optString("text")),"Mutation lost after real touch");
            phase("console-physical-scroll:"+label+":before="+y+":after="+after.optDouble("y")+":top="+top+":newTop="+after.optDouble("top"));
            before=after;
        }
        // Actual user compact control is a documented short-window fallback,
        // not a claim of full docked parity. Record separate geometry.
        tapView(view(lab,"Collapse DevTools details",Button.class));
        phase("console-compact-viewport:"+label+":"+surface.getWidth()+"x"+surface.getHeight());
        // Preserve original rendered marker check after documented fallback.
        try{waitForSurface(surface,expected,10);checkDarkAppearance(lab,view(lab,"Aurora native DevTools",View.class),"console-"+label);}catch(Exception error){throw new AssertionError(error);}
        tapView(view(lab,"Expand DevTools details",Button.class));
    }
    private void ensureVisibleRuneForPick(Activity owner,View surface) {
        revealInspectorText(owner,surface,"Invocar");
    }
    private void revealInspectorText(Activity owner,View surface,String marker) {
        float[] hit=awaitRenderedText(surface,marker,3);
        if(Float.isFinite(hit[0])&&Float.isFinite(hit[1]))return;
        // Safe system insets can reduce the real native viewport. Reveal the
        // actual rendered marker with physical scrolling; never substitute a
        // DOM-only assertion for the visual mutation check.
        Button pick=view(owner,"Inspect element visually",Button.class);
        boolean wasPicking=pick.isSelected();
        if(wasPicking){
            tapView(pick);
            waitForUi("Inspect temporarily disabled for scrolling",()->!pick.isSelected());
        }
        try{revealRenderedText(surface,marker);}
        finally{if(wasPicking){tapView(pick);waitForUi("Inspect restored after scrolling",pick::isSelected);}}
    }

    private void tapRenderedText(View surface,String marker) {
        float[] hit=awaitRenderedText(surface,marker,15);
        require(Float.isFinite(hit[0])&&Float.isFinite(hit[1]),"No stable visible rendered button text: "+marker+" (offscreen direction "+hit[2]+")");
        phase("native-rendered-text-tap:"+marker+":"+hit[0]+","+hit[1]);
        touchScreen(hit[0],hit[1]);
    }

    private View viewport(Activity owner)throws Exception {
        java.lang.reflect.Field field=owner.getClass().getDeclaredField("viewportFrame");field.setAccessible(true);
        return (View)field.get(owner);
    }
    private void toggleBubbleMenu(Activity owner,String option,String tag)throws Exception {
        tapAnchoredMenu(owner,viewport(owner),"bubbleMenu","Aurora floating menu",option,PACKAGE+"."+tag);
    }
    private void bubbleAction(Activity owner,String option,String tag)throws Exception {
        tapAnchoredMenu(owner,viewport(owner),"actionMenu","Floating Aurora DevTools",option,PACKAGE+"."+tag);
    }
    private void verifyBubbleMain(Activity main)throws Exception {
        Button bubble=view(main,"Floating Aurora DevTools",Button.class);
        require(bubble!=null&&!bubble.isShown(),"Bubble must default off");
        tapOverflow(main,"Mostrar burbuja DevTools",PACKAGE+".BubbleMain");
        waitForUi("Main bubble enabled from menu",bubble::isShown);
        verifyFreshEnabledBubbleTab(main,bubble);
        View frame=viewport(main);
        final float[] points=new float[4];
        onMainBounded(()->{
            Rect bounds=new Rect();setScreenBounds(bubble,bounds);
            Rect viewport=new Rect();setScreenBounds(frame,viewport);
            points[0]=bounds.centerX();points[1]=bounds.centerY();
            points[2]=viewport.left+Math.min(30,viewport.width()/4f);points[3]=viewport.centerY();
        });
        dragScreen(points[0],points[1],points[2],points[3]);
        waitForUi("Bubble dragged and docked at left edge",()->bubble.getTranslationX()<frame.getWidth()/3f);

        bubbleAction(main,"Abrir DevTools","BubbleMain");
        View panel=waitDevTools(main);
        waitForUi("In-app floating panel over native viewport",()->panel.isShown()&&panel.getParent()==frame);
        checkDarkAppearance(main,panel,"main-floating");
        final int[] before={0};onMainBounded(()->before[0]=panel.getHeight());
        bubbleAction(main,"Expandir","BubbleMain");
        waitForUi("Floating panel expanded",()->panel.getHeight()>before[0]);
        bubbleAction(main,"Modo normal","BubbleMain");
        waitForUi("Normal panel outside viewport",()->panel.isShown()&&panel.getParent()!=frame);
        bubbleAction(main,"Modo flotante","BubbleMain");
        waitForUi("Floating mode restored",()->panel.isShown()&&panel.getParent()==frame);
        bubbleAction(main,"Minimizar","BubbleMain");
        waitForUi("Minimized to bubble",()->!panel.isShown()&&bubble.isShown());
        bubbleAction(main,"Quitar burbuja","BubbleMain");
        waitForUi("Removed bubble",()->!bubble.isShown());
        tapOverflow(main,"Mostrar burbuja DevTools",PACKAGE+".BubbleMain");
        waitForUi("Bubble recoverable from overflow",bubble::isShown);
    }

    /** Construct a genuinely new BrowserTab while the shared preference is
     * already enabled. It must lay out the button on its first traversal,
     * without a second settings toggle, panel open or manual requestLayout. */
    private void verifyFreshEnabledBubbleTab(Activity main,Button firstBubble)throws Exception {
        View firstSurface=view(main,"Native Android Canvas surface",View.class);
        int width=firstSurface.getWidth(),height=firstSurface.getHeight();
        openTabs(main);
        tapMeasuredTabAction(main,"New browser tab");
        waitForUi("Fresh tab native frame attached",()->{
            View surface=view(main,"Native Android Canvas surface",View.class);
            return surface!=null&&surface!=firstSurface&&surface.getWidth()>0&&surface.getHeight()>0;
        });
        Button fresh=view(main,"Floating Aurora DevTools",Button.class);
        require(fresh!=null&&fresh!=firstBubble,"Fresh tab must own a separate bubble view");
        final String[] geometry={null};
        final boolean[] laidOut={false};
        onMainBounded(()->{
            Rect bounds=new Rect();setScreenBounds(fresh,bounds);
            geometry[0]="visibility="+fresh.getVisibility()+", shown="+fresh.isShown()
                    +", measured="+fresh.getMeasuredWidth()+"x"+fresh.getMeasuredHeight()
                    +", layout="+fresh.getWidth()+"x"+fresh.getHeight()+", visible="+bounds;
            laidOut[0]=fresh.isShown()&&fresh.getMeasuredWidth()>0&&fresh.getMeasuredHeight()>0&&
                    fresh.getWidth()>0&&fresh.getHeight()>0&&!bounds.isEmpty();
        });
        phase("fresh-enabled-tab-first-layout "+geometry[0]);
        require(laidOut[0],"Fresh enabled bubble failed first actual layout: "+geometry[0]);
        View freshSurface=view(main,"Native Android Canvas surface",View.class);
        require(freshSurface.getWidth()==width&&freshSurface.getHeight()==height,"Bubble changed immersive page viewport");
        // Actual physical click uses the fresh, measured button's visible bounds.
        bubbleAction(main,"Abrir DevTools","BubbleFreshTab");
        View panel=waitDevTools(main);
        waitForUi("Fresh restored bubble opens its native panel",()->panel.isShown());
        bubbleAction(main,"Minimizar","BubbleFreshTab");
        waitForUi("Fresh tab minimized back to actual bubble",()->!panel.isShown()&&fresh.isShown());
        Object tab=reflectedField(main,"activeTab");
        long freshId=((Number)reflectedField(tab,"id")).longValue();
        openTabs(main);
        tapMeasuredTabAction(main,"Select browser tab 1");
        waitForUi("Original bubble reattached",()->view(main,"Floating Aurora DevTools",Button.class)==firstBubble&&firstBubble.isShown()&&firstBubble.getWidth()>0);
        openTabs(main);
        tapMeasuredTabAction(main,"Close browser tab "+freshId);
        waitForUi("Fresh test tab closed",()->view(main,"Close browser tab "+freshId,Button.class)==null);
        tapMeasuredTabAction(main,"Close browser tabs");
        require(view(main,"Native Android Canvas surface",View.class)==firstSurface&&firstSurface.getWidth()==width&&firstSurface.getHeight()==height,
                "Bubble test changed original viewport or surface identity");
        phase("AURORA_ANDROID_BUBBLE_FRESH_TAB_LAYOUT_OK");
    }

    private void verifyBubbleEntry(Activity owner,String tag)throws Exception {
        Button bubble=view(owner,"Floating Aurora DevTools",Button.class);
        require(bubble!=null,"Missing in-app bubble control");
        waitForUi("Bubble preference shared across native screens",bubble::isShown);
        toggleBubbleMenu(owner,"Ocultar burbuja DevTools",tag);
        waitForUi("Bubble disabled via this screen overflow",()->!bubble.isShown());
        toggleBubbleMenu(owner,"Mostrar burbuja DevTools",tag);
        waitForUi("Bubble restored via this screen overflow",bubble::isShown);
        bubbleAction(owner,"Abrir DevTools",tag);
        View panel=waitDevTools(owner);View frame=viewport(owner);
        waitForUi("Floating panel attached to this Aurora viewport",()->panel.isShown()&&panel.getParent()==frame);
        checkDarkAppearance(owner,panel,tag+"-floating");
        bubbleAction(owner,"Minimizar",tag);
        waitForUi("This screen minimizes to its bubble",()->!panel.isShown()&&bubble.isShown());
    }

    private View waitDevTools(Activity owner) {
        waitForUi("Native DevTools panel opened",()->{
            View panel=view(owner,"Aurora native DevTools",View.class);
            if(panel==null||!panel.isShown()||panel.getHeight()<=0)return false;
            View tree=view(owner,"Element tree",ListView.class);
            View styles=view(owner,"Element styles",View.class);
            View editor=view(owner,"Console command",EditText.class);
            return tree!=null&&tree.isShown()&&tree.getHeight()>0
                ||styles!=null&&styles.isShown()&&styles.getHeight()>0
                ||editor!=null&&editor.isShown()&&editor.getHeight()>0;
        });
        return view(owner,"Aurora native DevTools",View.class);
    }
    private View waitElementTree(Activity owner) {
        View panel=waitDevTools(owner);
        waitForUi("Native Elements tree ready",()->{
            ListView tree=view(owner,"Element tree",ListView.class);
            return tree!=null&&tree.isShown()&&tree.getHeight()>0&&nativeTreeHas(tree,"<html");
        });
        return panel;
    }

    private void checkDarkAppearance(Activity owner,View panel,String name) {
        waitForUi("Theme activity visible",()->owner.getWindow().getDecorView().hasWindowFocus());
        SystemClock.sleep(150);
        onMainBounded(()->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.view.WindowInsets insets=owner.getWindow().getDecorView().getRootWindowInsets();
                require(insets!=null,"Window insets delivered");
                android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
                android.view.ViewGroup content=owner.findViewById(android.R.id.content);
                View root=content.getChildAt(0);
                float density=owner.getResources().getDisplayMetrics().density;
                int baseTop=Math.round((owner.getClass().getSimpleName().equals("MainActivity")?0:4)*density);
                require(root.getPaddingTop()==baseTop+safe.top,"Safe top inset exactly once: "+name+" root="+root.getPaddingTop()+" safe="+safe.top);
            }
            if(panel!=null){
                TextView heading=view(owner,"DevTools heading",TextView.class);
                require(heading!=null&&heading.isShown()&&heading.getLineCount()==1,"Single-line DevTools title");
                Button bubble=view(owner,"Floating Aurora DevTools",Button.class);
                if(panel.getParent()!=null&&panel.getParent().getClass().getName().equals(PACKAGE+".AuroraViewportFrame")&&bubble!=null&&bubble.isShown()){
                    Rect panelBounds=new Rect(),bubbleBounds=new Rect();setScreenBounds(panel,panelBounds);setScreenBounds(bubble,bubbleBounds);
                    require(!Rect.intersects(panelBounds,bubbleBounds),"Floating bubble must not obscure DevTools toolbar or controls");
                }
            }
            require((owner.getWindow().getDecorView().getSystemUiVisibility()&
                (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR))==0,"Dark system bar icons");
            if(panel!=null)require(panel.getBackground() instanceof android.graphics.drawable.ColorDrawable &&
                ((android.graphics.drawable.ColorDrawable)panel.getBackground()).getColor()==0xff121215,"Dark native DevTools panel");
        });
        waitForUi("Dark capture activity owns window focus",()->owner.getWindow().getDecorView().hasWindowFocus());
        SystemClock.sleep(150); // let SurfaceFlinger present the already-asserted Activity
        android.graphics.Bitmap image=getUiAutomation().takeScreenshot();
        require(image!=null,"Native dark screenshot");
        int dark=0,accent=0;
        for(int y=0;y<image.getHeight();y+=4)for(int x=0;x<image.getWidth();x+=4){
            int rgb=image.getPixel(x,y)&0xffffff;
            if(rgb==0x0a0a0b||rgb==0x121215||rgb==0x17171b||rgb==0x101018)dark++;
            if(rgb==0x2dd4bf||rgb==0xa78bfa)accent++;
        }
        require(dark>20,"Expected actual dark chrome pixels "+name);
        // UiAutomation's shell pipe writes to a shell-owned temporary file.
        // Do not require run-as, root, storage permission or debuggable app.
        require(name.matches("[A-Za-z0-9-]+"),"Fixed screenshot identifier");
        if(android.os.Build.VERSION.SDK_INT<31)throw new AssertionError("Theme evidence shell pipe requires API 31");
        String path="/data/local/tmp/aurora-dark-"+name+".png";
        try{
            java.io.ByteArrayOutputStream png=new java.io.ByteArrayOutputStream();
            require(image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,png),"Encode native screenshot");
            byte[] encoded=png.toByteArray();
            // executeShellCommandRw executes a command directly, not a shell
            // expression; dd's of= argument avoids shell redirection syntax.
            android.os.ParcelFileDescriptor[] pipes=getUiAutomation().executeShellCommandRw("dd of="+path);
            try(java.io.OutputStream out=new android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipes[1])){
                out.write(encoded);
            }
            try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipes[0])){
                while(in.read()!=-1){} // wait for dd exit and flush
            }
            android.os.ParcelFileDescriptor count=getUiAutomation().executeShellCommand("wc -c "+path);
            try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(count)){
                java.io.ByteArrayOutputStream reply=new java.io.ByteArrayOutputStream();
                for(int octet;(octet=in.read())!=-1;)reply.write(octet);
                String size=reply.toString("UTF-8").trim().split("\\s+")[0];
                require(Integer.parseInt(size)==encoded.length,"Shell screenshot exact byte count");
            }
        }catch(java.io.IOException error){throw new AssertionError(error);}finally{image.recycle();}
        phase("dark-theme:"+name+":dark="+dark+":accent="+accent);
    }

    private void checkDevToolsEntry(Activity owner) {
        View panel=waitDevTools(owner);
        require(findType(panel,WebView.class)==null,"DevTools must be native, not WebView");
        checkDarkAppearance(owner,panel,owner.getClass().getSimpleName()+"-docked");
        tapView(view(owner,"Close Aurora DevTools",Button.class));
        waitForUi("Native DevTools panel closed",()->!panel.isShown());
    }

    /** Exercise the actual native authored-rule edit button, dialog value
     * field and Apply button. Assertion reads the returned computed cascade;
     * no engine mutation or callback is invoked directly by the test. */
    private android.view.accessibility.AccessibilityNodeInfo strictDomNode(android.view.accessibility.AccessibilityNodeInfo node,String label){
        if(node==null)return null;
        if(node.isVisibleToUser()&&node.isClickable()&&label.equalsIgnoreCase(node.getText()==null?"":node.getText().toString()))return node;
        for(int i=0;i<node.getChildCount();i++){android.view.accessibility.AccessibilityNodeInfo found=strictDomNode(node.getChild(i),label);if(found!=null)return found;}
        return null;
    }
    private void domRow(String label){
        long until=SystemClock.uptimeMillis()+10000;
        while(SystemClock.uptimeMillis()<until){
            android.view.accessibility.AccessibilityNodeInfo node=strictDomNode(getUiAutomation().getRootInActiveWindow(),label);
            if(node!=null){Rect b=new Rect();node.getBoundsInScreen(b);node.recycle();require(!b.isEmpty(),"DOM action has screen bounds");touchScreen(b.centerX(),b.centerY());return;}
            SystemClock.sleep(100);
        }
        phase("DOM_INSPECTOR_SCREEN devtools-dom-menu-failure");SystemClock.sleep(1200);
        try{contextScreenshot("devtools-dom-menu-failure");}catch(Exception ignored){}
        throw new AssertionError("DOM action missing: "+label);
    }
    private void domField(String description,String value){
        android.view.accessibility.AccessibilityNodeInfo field=awaitDialogNode(getUiAutomation(),description,false);
        Bundle input=new Bundle();input.putCharSequence(android.view.accessibility.AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value);
        require(field.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SET_TEXT,input),"DOM field input failed");field.recycle();
    }
    private void contextDomPixelAndReselect(Activity activity,View surface,int expected,String screenshot)throws Exception{
        View panel=waitElementTree(activity);
        waitForUi("DOM edit dialog has returned the browser window",()->activity.getWindow().getDecorView().hasWindowFocus());
        onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(panel.getWindowToken(),0));
        waitForUi("DOM edit IME fully dismissed",()->{android.view.WindowInsets i=panel.getRootWindowInsets();return i!=null&&!i.isVisible(android.view.WindowInsets.Type.ime())&&activity.getWindow().getDecorView().hasWindowFocus();});
        Button close=view(activity,"Close Aurora DevTools",Button.class);
        waitForUi("Physical inspector close target laid out",()->close!=null&&close.isShown()&&close.isEnabled()&&close.getHeight()>0);
        tapView(close);
        try{waitForUi("DOM pixel probe with inspector closed",()->!panel.isShown());}
        catch(AssertionError failure){phase("DOM_INSPECTOR_SCREEN devtools-dom-close-failure");SystemClock.sleep(1200);contextScreenshot("devtools-dom-close-failure");throw failure;}
        float[] point=contextPoint(activity,surface,180,244);
        float[] blue=contextPoint(activity,surface,250,244),red=contextPoint(activity,surface,280,244);
        long deadline=SystemClock.uptimeMillis()+10000;int rgb=-1,blueScreen=-1,redScreen=-1;
        final int[] actualRaw={-1,-1,-1};boolean matched=false;
        while(SystemClock.uptimeMillis()<deadline){
            onMainBounded(()->{
                float density=surface.getResources().getDisplayMetrics().density;
                android.graphics.Bitmap raw=android.graphics.Bitmap.createBitmap(surface.getWidth(),surface.getHeight(),android.graphics.Bitmap.Config.ARGB_8888);
                try {
                    surface.draw(new android.graphics.Canvas(raw));
                    actualRaw[0]=raw.getPixel(Math.round(180*density),Math.round(244*density))&0xffffff;
                    actualRaw[1]=raw.getPixel(Math.round(250*density),Math.round(244*density))&0xffffff;
                    actualRaw[2]=raw.getPixel(Math.round(280*density),Math.round(244*density))&0xffffff;
                }finally{raw.recycle();}
            });
            android.graphics.Bitmap bitmap=getUiAutomation().takeScreenshot();
            if(bitmap!=null){
                rgb=bitmap.getPixel(Math.round(point[0]),Math.round(point[1]))&0xffffff;
                blueScreen=bitmap.getPixel(Math.round(blue[0]),Math.round(blue[1]))&0xffffff;
                redScreen=bitmap.getPixel(Math.round(red[0]),Math.round(red[1]))&0xffffff;
                bitmap.recycle();
                // Raw native View paint must have exact authored RGBs. The
                // composed physical screen must show exactly the same RGB as
                // an independently rendered, immutable authored reference.
                matched=actualRaw[0]==expected&&actualRaw[1]==0x123456&&actualRaw[2]==0xff0000
                    &&blueScreen!=redScreen&&rgb==(expected==0x123456?blueScreen:redScreen);
                if(matched)break;
            }
            SystemClock.sleep(150);
        }
        phase("DOM_NATIVE_PIXEL "+screenshot+" raw="+Integer.toHexString(actualRaw[0])+"/"+Integer.toHexString(actualRaw[1])+"/"+Integer.toHexString(actualRaw[2])
            +" screen="+Integer.toHexString(rgb)+"/"+Integer.toHexString(blueScreen)+"/"+Integer.toHexString(redScreen));
        phase("DOM_INSPECTOR_SCREEN "+screenshot);SystemClock.sleep(1200);contextScreenshot(screenshot);
        require(matched,"Actual DOM raw and physical reference pixels expected "+Integer.toHexString(expected)+" received raw "+Integer.toHexString(actualRaw[0])+" screen "+Integer.toHexString(rgb));
        float[] p=contextPoint(activity,surface,55,244);
        longPressContext(p[0],p[1]);contextRow("Inspeccionar elemento");waitElementTree(activity);
        waitForUi("Reselected actual paragraph",()->selectedStyle(activity)!=null&&"p".equals(selectedStyle(activity).optJSONObject("selected").optString("tag")));
    }
    private void openDomMenu(Activity activity,Button edit)throws Exception {
        waitForUi("DOM edit dialog fully returned focus",()->activity.getWindow().getDecorView().hasWindowFocus());
        onMainBounded(()->((android.view.inputmethod.InputMethodManager)activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(edit.getWindowToken(),0));
        waitForUi("DOM edit IME cleared before opening menu",()->{android.view.WindowInsets i=edit.getRootWindowInsets();return i!=null&&!i.isVisible(android.view.WindowInsets.Type.ime())&&activity.getWindow().getDecorView().hasWindowFocus()&&edit.isShown()&&edit.isEnabled();});
        tapView(edit);
    }
    private void verifyNativeDomEdit(Activity activity,View surface,String page)throws Exception{
        Button edit=view(activity,"Edit selected DOM node",Button.class);
        require(edit!=null&&edit.isShown()&&edit.isEnabled(),"DOM editor unavailable");
        require(!view(activity,"Inspector selection",TextView.class).isShown(),"Duplicated selection markup visible");
        View tree=view(activity,"Element tree",ListView.class);
        waitForUi("Tree shows real selected markup",()->nativeTreeHas((ListView)tree,"id=\"context-target\""));
        Button ancestor=view(activity,"Inspect ancestor body",Button.class);
        require(ancestor!=null,"Clickable ancestor missing");
        // The physical context menu selected a real paragraph. Edit a safe
        // local data attribute and require a computed style change.
        String before=computedStyle(activity,"background-color");require(before!=null,"Original background absent");
        contextDomPixelAndReselect(activity,surface,0x123456,"devtools-dom-before");
        openDomMenu(activity,edit);domRow("Añadir atributo");domField("DOM edit name","data-state");domField("DOM edit value","changed");domRow("Aplicar");
        waitForUi("Real attribute selector updated style",()->!before.equals(computedStyle(activity,"background-color"))&&nativeTreeHas((ListView)tree,"data-state=\"changed\""));
        phase("DOM_INSPECTOR_SCREEN devtools-dom-edited");SystemClock.sleep(1200);contextScreenshot("devtools-dom-edited");
        contextDomPixelAndReselect(activity,surface,0xff0000,"devtools-dom-pixel-edited");
        openDomMenu(activity,edit);domRow("data-state = changed");domField("DOM edit name","data-note");domRow("Aplicar");
        waitForUi("Attribute rename restored selector state",()->before.equals(computedStyle(activity,"background-color"))&&nativeTreeHas((ListView)tree,"data-note=\"changed\""));
        openDomMenu(activity,edit);domRow("data-note = changed");domRow("Eliminar atributo");
        waitForUi("Actual attribute deletion restored style",()->before.equals(computedStyle(activity,"background-color"))&&!nativeTreeHas((ListView)tree,"data-state=\"changed\""));
        contextDomPixelAndReselect(activity,surface,0x123456,"devtools-dom-pixel-restored");
        openDomMenu(activity,edit);domRow("Añadir atributo");domField("DOM edit name","onclick");domField("DOM edit value","alert(1)");domRow("Aplicar");
        SystemClock.sleep(300);
        require(awaitDialogNode(getUiAutomation(),"DOM edit name",false)!=null,"Protected edit should remain rejected");
        onMainBounded(()->require(before.equals(computedStyle(activity,"background-color"))&&!nativeTreeHas((ListView)tree,"onclick="),"Protected event attribute was not added"));
        domRow("Cancelar");
        openDomMenu(activity,edit);domRow("id = context-target");domField("DOM edit value","context-updated");domRow("Aplicar");
        waitForUi("Direct ID edit updated actual tree",()->nativeTreeHas((ListView)tree,"id=\"context-updated\""));
        openDomMenu(activity,edit);domRow("id = context-updated");domField("DOM edit value","context-target");domRow("Aplicar");
        waitForUi("ID restored",()->nativeTreeHas((ListView)tree,"id=\"context-target\""));
        openDomMenu(activity,edit);domRow("Cambiar etiqueta");domField("DOM edit name","span");domRow("Aplicar");
        waitForUi("Actual passive tag changed",()->selectedStyle(activity)!=null&&"span".equals(selectedStyle(activity).optJSONObject("selected").optString("tag")));
        openDomMenu(activity,edit);domRow("Cambiar etiqueta");domField("DOM edit name","p");domRow("Aplicar");
        waitForUi("Actual passive tag restored",()->selectedStyle(activity)!=null&&"p".equals(selectedStyle(activity).optJSONObject("selected").optString("tag")));
        openDomMenu(activity,edit);domRow("style = width:220px");domField("DOM edit value","width:200px;background-color:#ff0000");domRow("Aplicar");
        waitForUi("Actual inline style geometry changed",()->selectedStyle(activity)!=null&&Math.abs(selectedStyle(activity).optJSONObject("bounds").optDouble("width")-200)<0.1&&!before.equals(computedStyle(activity,"background-color")));
        contextDomPixelAndReselect(activity,surface,0xff0000,"devtools-dom-inline-style-edited");
        openDomMenu(activity,edit);domRow("style = width:200px;background-color:#ff0000");domField("DOM edit value","width:220px");domRow("Aplicar");
        waitForUi("Actual inline style geometry restored",()->selectedStyle(activity)!=null&&Math.abs(selectedStyle(activity).optJSONObject("bounds").optDouble("width")-220)<0.1&&before.equals(computedStyle(activity,"background-color")));
        contextDomPixelAndReselect(activity,surface,0x123456,"devtools-dom-inline-style-restored");
        org.json.JSONObject prior=selectedStyle(activity);long staleGeneration=prior.getLong("generation"),staleId=prior.getJSONObject("selected").getLong("id");
        tapView(view(activity,"Close Aurora DevTools",Button.class));
        navigateNative(activity,page,"Context fixture");
        float[] point=contextPoint(activity,surface,55,244);longPressContext(point[0],point[1]);contextRow("Inspeccionar elemento");
        waitElementTree(activity);waitForUi("New document paragraph selected",()->selectedStyle(activity)!=null&&selectedStyle(activity).optLong("generation")!=staleGeneration);
        final Object[] loader={null};onMainBounded(()->loader[0]=reflectedField(reflectedField(activity,"activeTab"),"pageLoader"));
        java.util.concurrent.Executor thread=(java.util.concurrent.Executor)reflectedField(loader[0],"runtimeThread");
        java.util.concurrent.FutureTask<String> stale=new java.util.concurrent.FutureTask<>(()->{
            Object runtime=reflectedField(loader[0],"runtime");
            String query="(()=>{try{AuroraAndroid.inspectEditDom("+staleGeneration+","+staleId+",'attribute','p','','','data-state','changed');return 'accepted'}catch(e){return String(e)}})()";
            return (String)runtime.getClass().getMethod("evaluate",String.class,String.class,long.class).invoke(runtime,query,"native-stale-inspector-probe.js",4000L);
        });thread.execute(stale);
        require(stale.get(7,java.util.concurrent.TimeUnit.SECONDS).contains("changed; refresh"),"Actual old document edit must be refused");
        contextDomPixelAndReselect(activity,surface,0x123456,"devtools-dom-stale-refused");
        tapView(view(activity,"Close Aurora DevTools",Button.class));
        waitForUi("Page visible for image inspection",()->!view(activity,"Aurora native DevTools",View.class).isShown());
        float[] image=contextPoint(activity,surface,28,318);longPressContext(image[0],image[1]);contextRow("Inspeccionar elemento");waitElementTree(activity);
        final String imageId="fixture-logo-long-segment0-long-segment1-long-segment2-long-segment3-long-segment4-long-segment5-long-segment6-long-segment7-long-segment8-long-segment9",imageSrc="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=";
        try{
            waitForUi("Actual authored image host projection",()->{
                org.json.JSONObject selected=selectedStyle(activity)==null?null:selectedStyle(activity).optJSONObject("selected");
                if(selected==null||!"img".equals(selected.optString("tag")))return false;
                org.json.JSONArray attributes=selected.optJSONArray("attributes");
                if(attributes==null||attributes.length()!=7)return false;
                java.util.Map<String,String> values=new java.util.HashMap<>();
                for(int i=0;i<attributes.length();i++){org.json.JSONObject item=attributes.optJSONObject(i);if(item==null||item.optBoolean("truncated"))return false;values.put(item.optString("name"),item.optString("value"));}
                return imageId.equals(values.get("id"))&&"fixture image".equals(values.get("class"))&&"position:absolute;left:20px;top:310px".equals(values.get("style"))
                    &&"20".equals(values.get("width"))&&"20".equals(values.get("height"))&&imageSrc.equals(values.get("src"))&&"A full final attribute".equals(values.get("title"));
            });
            waitForUi("Actual authored image row wrapping and complete closing bracket",()->{
                TextView label=findMarkupView(tree,imageId);
                if(label==null||label.getLayout()==null)return false;
                String markup=label.getText().toString();int lines=label.getLayout().getLineCount();
                String exact="<img id=\""+imageId+"\" class=\"fixture image\" style=\"position:absolute;left:20px;top:310px\" width=\"20\" height=\"20\" src=\""+imageSrc+"\" title=\"A full final attribute\">";
                return exact.equals(markup)&&!markup.contains("</img>")&&lines>2&&label.getLayout().getLineEnd(lines-1)==markup.length();
            });
        }catch(AssertionError error){
            final String[] diagnostic={""};
            onMainBounded(()->{
                org.json.JSONObject selected=selectedStyle(activity)==null?null:selectedStyle(activity).optJSONObject("selected");
                TextView label=findMarkupView(tree,imageId);
                ListView list=(ListView)tree;
                diagnostic[0]="selected="+selected+" first="+list.getFirstVisiblePosition()+" last="+list.getLastVisiblePosition()+" treeHeight="+tree.getHeight()
                    +" label="+(label==null?"missing":label.getText()+" measured="+label.getMeasuredHeight()+" lines="+(label.getLayout()==null?-1:label.getLayout().getLineCount())+" final="+(label.getLayout()==null?-1:label.getLayout().getLineEnd(label.getLayout().getLineCount()-1)))
                    +" adapterHasImage="+nativeTreeHas(list,imageId);
            });
            phase("DOM_IMAGE_DIAGNOSTIC "+diagnostic[0]);
            phase("DOM_INSPECTOR_SCREEN devtools-dom-long-markup-failure");SystemClock.sleep(1200);contextScreenshot("devtools-dom-long-markup-failure");throw error;
        }
        phase("DOM_INSPECTOR_SCREEN devtools-dom-long-markup");SystemClock.sleep(1200);contextScreenshot("devtools-dom-long-markup");
        TextView[] imageRow={null};onMainBounded(()->imageRow[0]=findMarkupView(tree,"fixture-logo-long-segment0-long-segment1-long-segment2-long-segment3-long-segment4-long-segment5-long-segment6-long-segment7-long-segment8-long-segment9"));
        Rect visible=new Rect();onMainBounded(()->{require(imageRow[0]!=null,"Real image markup row");setScreenBounds(imageRow[0],visible);Rect viewport=new Rect();setScreenBounds(tree,viewport);require(visible.intersect(viewport)&&!visible.isEmpty(),"Real visible image node row");});
        longPressContext(visible.centerX(),visible.centerY());domRow("Ver atributos completos");
        awaitDialogNode(getUiAutomation(),"Cerrar",true);
        phase("DOM_INSPECTOR_SCREEN devtools-dom-node-context");SystemClock.sleep(1200);contextScreenshot("devtools-dom-node-context");
        domRow("Cerrar");

    }

    private void verifyNativeStyleEdit(Activity lab,View surface) throws Exception {
        String authorSelector="button", original="#17162a", replacement="#123456";
        final String[] before={null},uaSelector={null},uaDisplay={null};
        onMainBounded(()->{
            before[0]=computedStyle(lab,"color");
            require(before[0]!=null,"Button color missing before edit");
            require(authoredStyle(lab,authorSelector,"color").equals(original),"Expected original authored rune button color");
            org.json.JSONArray rules=selectedStyle(lab).optJSONArray("matched");
            boolean uaLoser=false;
            for(int i=0;rules!=null&&i<rules.length();i++){
                org.json.JSONObject rule=rules.optJSONObject(i);
                if(rule==null||!rule.optString("source").startsWith("user agent"))continue;
                org.json.JSONArray declarations=rule.optJSONArray("declarations");
                for(int k=0;declarations!=null&&k<declarations.length();k++){
                    org.json.JSONObject d=declarations.optJSONObject(k);
                    if(d==null)continue;
                    if("color".equals(d.optString("name"))&&"overridden".equals(d.optString("status"))){
                        TextView crossed=view(lab,"Edit declaration color in "+rule.optString("selector"),TextView.class);
                        require(crossed!=null&&(crossed.getPaintFlags()&android.graphics.Paint.STRIKE_THRU_TEXT_FLAG)!=0,
                                "Actual overridden UA color must be crossed out");
                        uaLoser=true;
                    }
                    if("display".equals(d.optString("name"))&&"winning".equals(d.optString("status"))){
                        uaSelector[0]=rule.optString("selector");uaDisplay[0]=d.optString("value");
                    }
                }
            }
            require(uaLoser&&uaSelector[0]!=null,"UA losing color / winning display provenance missing");
        });
        android.app.UiAutomation automation=getUiAutomation(android.app.UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        android.accessibilityservice.AccessibilityServiceInfo service=automation.getServiceInfo();
        service.flags|=android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                |android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        automation.setServiceInfo(service);
        applyNativeStyleDialog(lab,automation,"color in "+authorSelector,replacement);
        waitForUi("Actual authored rule and computed color update",()->replacement.equals(authoredStyle(lab,authorSelector,"color"))
                &&computedStyle(lab,"color")!=null&&!before[0].equals(computedStyle(lab,"color")));
        applyNativeStyleDialog(lab,automation,"color in "+authorSelector,original);
        waitForUi("Actual authored rule and computed color restoration",()->original.equals(authoredStyle(lab,authorSelector,"color"))
                &&before[0].equals(computedStyle(lab,"color")));
        applyNativeStyleDialog(lab,automation,"display in "+uaSelector[0],"block");
        waitForUi("Real document-local UA edit changes computed display",()->"block".equals(authoredStyle(lab,uaSelector[0],"display"))
                &&"block".equals(computedStyle(lab,"display")));
        applyNativeStyleDialog(lab,automation,"display in "+uaSelector[0],uaDisplay[0]);
        waitForUi("UA rule and computed display restored",()->uaDisplay[0].equals(authoredStyle(lab,uaSelector[0],"display"))
                &&uaDisplay[0].equals(computedStyle(lab,"display")));
    }

    private static TextView findMarkupView(View current,String marker){
        if(current instanceof TextView&&((TextView)current).getText().toString().contains(marker))return (TextView)current;
        if(current instanceof ViewGroup){ViewGroup group=(ViewGroup)current;for(int i=0;i<group.getChildCount();i++){TextView found=findMarkupView(group.getChildAt(i),marker);if(found!=null)return found;}}
        return null;
    }

    private static boolean nativeTreeHas(ListView tree,String marker){
        android.widget.ListAdapter adapter=tree.getAdapter();
        if(adapter==null)return false;
        for(int i=0;i<Math.min(250,adapter.getCount());i++){
            View row=adapter.getView(i,null,tree);
            if(uiTextContains(row,marker))return true;
        }
        return false;
    }

    private static org.json.JSONObject selectedStyle(Activity lab){
        Object tools=reflectedField(lab,"devTools");
        return (org.json.JSONObject)reflectedField(tools,"selection");
    }
    private static String computedStyle(Activity lab,String name) {
        org.json.JSONObject selected=selectedStyle(lab);
        org.json.JSONArray computed=selected==null?null:selected.optJSONArray("computed");
        if(computed!=null)for(int i=0;i<computed.length();i++){
            org.json.JSONObject declaration=computed.optJSONObject(i);
            if(declaration!=null&&name.equals(declaration.optString("name")))return declaration.optString("value");
        }
        return null;
    }
    private static String authoredStyle(Activity lab,String selector,String name) {
        org.json.JSONObject selected=selectedStyle(lab);
        org.json.JSONArray matched=selected==null?null:selected.optJSONArray("matched");
        if(matched!=null)for(int i=0;i<matched.length();i++){
            org.json.JSONObject rule=matched.optJSONObject(i);
            if(rule==null||!rule.optBoolean("editable")||!selector.equals(rule.optString("selector")))continue;
            org.json.JSONArray declarations=rule.optJSONArray("declarations");
            if(declarations!=null)for(int k=0;k<declarations.length();k++){
                org.json.JSONObject d=declarations.optJSONObject(k);
                if(d!=null&&name.equals(d.optString("name")))return d.optString("value");
            }
        }
        return "";
    }
    private void applyNativeStyleDialog(Activity lab,android.app.UiAutomation automation,String property,String value) throws Exception {
        waitForUi("Actual direct rule edit affordance absent: "+property,()-> {
            TextView candidate=view(lab,"Edit declaration "+property,TextView.class);
            return candidate!=null&&candidate.isShown();
        });
        TextView edit=view(lab,"Edit declaration "+property,TextView.class);
        require(edit!=null,"Actual direct rule edit affordance absent: "+property);
        onMainBounded(()->{require(edit.performClick(),"Native declaration tap did not respond");});
        android.view.accessibility.AccessibilityNodeInfo field=awaitDialogNode(automation,"CSS value",false);
        Bundle input=new Bundle();
        input.putCharSequence(android.view.accessibility.AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value);
        require(field.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SET_TEXT,input),"Native dialog text input failed");
        android.view.accessibility.AccessibilityNodeInfo apply=awaitDialogNode(automation,"Aplicar",true);
        require(apply.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK),"Native dialog apply click failed");
    }
    private android.view.accessibility.AccessibilityNodeInfo awaitDialogNode(android.app.UiAutomation a,String label,boolean byText){
        long deadline=SystemClock.uptimeMillis()+10_000;
        while(SystemClock.uptimeMillis()<deadline){
            android.view.accessibility.AccessibilityNodeInfo root=a.getRootInActiveWindow();
            android.view.accessibility.AccessibilityNodeInfo found=findDialogNode(root,label,byText);
            if(found!=null)return found;
            for(android.view.accessibility.AccessibilityWindowInfo window:a.getWindows()){
                found=findDialogNode(window.getRoot(),label,byText);
                if(found!=null)return found;
            }
            SystemClock.sleep(100);
        }
        throw new AssertionError("Dialog control not accessible: "+label);
    }
    private static android.view.accessibility.AccessibilityNodeInfo findDialogNode(
            android.view.accessibility.AccessibilityNodeInfo node,String label,boolean byText){
        if(node==null)return null;
        CharSequence value=byText?node.getText():node.getContentDescription();
        if(node.isVisibleToUser()){
            if(byText&&("android:id/button1".equals(node.getViewIdResourceName())
                    ||label.equalsIgnoreCase(value==null?"":value.toString()))&&node.isClickable())return node;
            if(!byText&&label.contentEquals(value==null?"":value))return node;
        }
        for(int i=0;i<node.getChildCount();i++){
            android.view.accessibility.AccessibilityNodeInfo found=findDialogNode(node.getChild(i),label,byText);
            if(found!=null)return found;
        }
        return null;
    }

    private static boolean uiTextContains(View tree,String marker) {
        if(tree==null)return false;
        if(tree instanceof TextView&&((TextView)tree).getText().toString().contains(marker))return true;
        if(tree.getContentDescription()!=null&&tree.getContentDescription().toString().contains(marker))return true;
        if(tree instanceof ViewGroup) {
            ViewGroup group=(ViewGroup)tree;
            for(int i=0;i<group.getChildCount();i++)if(uiTextContains(group.getChildAt(i),marker))return true;
        }
        return false;
    }

    private static boolean hasInspectorHighlight(View surface) {
        try {
            java.lang.reflect.Field field=surface.getClass().getDeclaredField("inspectorBounds");
            field.setAccessible(true);
            android.graphics.RectF bounds=(android.graphics.RectF)field.get(surface);
            return bounds!=null&&!bounds.isEmpty();
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
    }

    private void choose(Spinner spinner, String title) {
        int position = -1;
        for (int i = 0; i < spinner.getCount(); i++)
            if (spinner.getItemAtPosition(i).toString().startsWith(title)) { position = i; break; }
        require(position >= 0, "Missing example " + title);
        final int index = position;
        onMainBounded(() -> spinner.setSelection(index));
        // Selection callbacks and display-list production are asynchronous; the caller waits for the actual marker.
    }
    private void waitForSurface(View surface, String marker, int seconds) throws Exception {
        long deadline = SystemClock.uptimeMillis() + seconds * 1000L;
        String text = "";
        while (SystemClock.uptimeMillis() < deadline) {
            text = surfaceText(surface);
            if (text.contains(marker)) return;
            SystemClock.sleep(75);
        }
        throw new AssertionError("Native surface missing " + marker + " (last text " + text.substring(0, Math.min(700, text.length())) + ")");
    }
    private String surfaceText(View surface) throws Exception {
        final String[] result = {""};
        onMainBounded(() -> {
            try {
                Object list = surface.getClass().getMethod("getDisplayList").invoke(surface);
                StringBuilder text = new StringBuilder();
                if (list != null) {
                    for (Object command : (Iterable<?>) list.getClass().getMethod("commands").invoke(list)) {
                        Object part = command.getClass().getField("text").get(command);
                        if (part != null) text.append(part).append(' ');
                    }
                }
                result[0] = text.toString().replaceAll("\\s+", " ").trim();
            } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
        });
        return result[0];
    }
    private <T extends View> T view(Activity activity, String description, Class<T> type) {
        return find(activity.getWindow().getDecorView(), description, type);
    }
    private static <T extends View> T find(View tree, String description, Class<T> type) {
        if (type.isInstance(tree) && description.contentEquals(tree.getContentDescription() == null ? "" : tree.getContentDescription()))
            return type.cast(tree);
        if (tree instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) tree;
            for (int i = 0; i < group.getChildCount(); i++) {
                T found = find(group.getChildAt(i), description, type);
                if (found != null) return found;
            }
        }
        return null;
    }
    private static <T extends View> T findType(View tree, Class<T> type) {
        if (type.isInstance(tree)) return type.cast(tree);
        if (tree instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) tree;
            for (int i = 0; i < group.getChildCount(); i++) {
                T found = findType(group.getChildAt(i), type); if (found != null) return found;
            }
        }
        return null;
    }
    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
