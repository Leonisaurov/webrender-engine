package dev.aurora.browser;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ListPopupWindow;

/** An ordinary in-app viewport, with optional edge-docking DevTools control.
 * The preference is shared by all screens, disabled by default. No overlay permission. */
final class AuroraViewportFrame extends FrameLayout implements SharedPreferences.OnSharedPreferenceChangeListener {
    private static final String ENABLED = "floatingDevToolsEnabled";
    private static final String RIGHT = "floatingDevToolsRight";
    private static final String VERTICAL = "floatingDevToolsVertical";
    private final SharedPreferences preferences;
    private final Button bubble;
    private final int diameter, margin, slop;
    private boolean dockRight, dragging;
    private float vertical, downX, downY, startX, startY;
    private int exposedWidth = -1;
    private AuroraDevTools tools;
    private View floatingPanel;
    private boolean panelExpanded,panelCompact;
    private ListPopupWindow bubbleMenu, actionMenu;

    AuroraViewportFrame(Context context, AuroraSurfaceView surface) {
        super(context);
        preferences=context.getSharedPreferences("aurora-devtools-ui",Context.MODE_PRIVATE);
        diameter=dp(48); margin=dp(8); slop=ViewConfiguration.get(context).getScaledTouchSlop();
        dockRight=preferences.getBoolean(RIGHT,true);
        vertical=preferences.getFloat(VERTICAL,0f);
        addView(surface,new FrameLayout.LayoutParams(-1,-1));
        bubble=new Button(context);
        bubble.setText("</>");
        bubble.setAllCaps(false);
        bubble.setTextSize(14);
        bubble.setTypeface(Typeface.MONOSPACE,Typeface.BOLD);
        bubble.setTextColor(AuroraTheme.ON_ACCENT);
        bubble.setContentDescription("Floating Aurora DevTools");
        bubble.setMinWidth(0); bubble.setMinimumWidth(0);
        bubble.setMinHeight(0); bubble.setMinimumHeight(0);
        bubble.setPadding(0,0,0,0);
        // A platform Button has a state-list elevation animator. Its normal/
        // focused state may reset elevation beneath our floating panel, covering
        // the bubble and intercepting its next touch after opening DevTools.
        bubble.setStateListAnimator(null);
        bubble.setElevation(dp(12));
        bubble.setTranslationZ(0);
        bubble.setFocusable(true); bubble.setClickable(true);
        setBubbleColor(false);
        bubble.setOnClickListener(v -> showActionMenu());
        bubble.setOnTouchListener((v,event)->touchBubble(event));
        addView(bubble,new FrameLayout.LayoutParams(diameter,diameter,Gravity.TOP|Gravity.LEFT));
        refreshBubble();
    }

    void setTools(AuroraDevTools controller) { tools=controller; }
    void setToolsOpen(boolean open) { bubble.setSelected(open); setBubbleColor(open); }
    boolean isBubbleEnabled() { return preferences.getBoolean(ENABLED,false); }
    String bubbleOption() { return isBubbleEnabled()?"Ocultar burbuja DevTools":"Mostrar burbuja DevTools"; }
    void toggleBubbleEnabled() { preferences.edit().putBoolean(ENABLED,!isBubbleEnabled()).apply(); }
    void setExposedWidth(int pixels) {
        if(exposedWidth==pixels)return;
        exposedWidth=Math.max(0,pixels);
        refreshBubble();
        refreshFloatingPanel();
    }
    private Runnable pageThemeAction;
    void setPageThemeAction(Runnable action){pageThemeAction=action;}
    void showBubbleMenu(View anchor) {
        if(bubbleMenu!=null)bubbleMenu.dismiss();
        ListPopupWindow menu=new ListPopupWindow(getContext());
        bubbleMenu=menu;
        menu.setAnchorView(anchor);menu.setDropDownGravity(Gravity.END);menu.setWidth(dp(244));
        menu.setModal(true);menu.setInputMethodMode(ListPopupWindow.INPUT_METHOD_NOT_NEEDED);
        menu.setAdapter(new ArrayAdapter<>(getContext(),android.R.layout.simple_list_item_1,
                pageThemeAction==null?new String[]{bubbleOption()}:new String[]{bubbleOption(),AuroraPageTheme.MENU}));
        menu.setOnDismissListener(()->{if(bubbleMenu==menu)bubbleMenu=null;});
        menu.setOnItemClickListener((parent,row,position,id)->{
            menu.dismiss();if(position==0)toggleBubbleEnabled();else if(position==1&&pageThemeAction!=null)pageThemeAction.run();
        });
        menu.show();
    }
    void dismissBubbleMenu() {
        if(bubbleMenu!=null)bubbleMenu.dismiss();
        if(actionMenu!=null)actionMenu.dismiss();
    }

    private void showActionMenu() {
        if(tools==null)return;
        if(actionMenu!=null)actionMenu.dismiss();
        ListPopupWindow menu=new ListPopupWindow(getContext());
        actionMenu=menu;
        menu.setAnchorView(bubble);menu.setDropDownGravity(Gravity.END);menu.setWidth(dp(208));
        menu.setModal(true);menu.setInputMethodMode(ListPopupWindow.INPUT_METHOD_NOT_NEEDED);
        String[] actions={tools.isVisible()?"Minimizar":"Abrir DevTools",
                tools.isExpanded()?"Reducir":"Expandir",
                tools.isFloating()?"Modo normal":"Modo flotante",
                "Quitar burbuja"};
        menu.setAdapter(new ArrayAdapter<>(getContext(),android.R.layout.simple_list_item_1,actions));
        menu.setOnDismissListener(()->{if(actionMenu==menu)actionMenu=null;});
        menu.setOnItemClickListener((parent,row,position,id)->{
            menu.dismiss();
            if(tools==null)return;
            if(position==0) { if(tools.isVisible())tools.hide();else tools.showFloating(); }
            else if(position==1)tools.toggleExpandedFromBubble();
            else if(position==2)tools.switchFloatingMode();
            else if(position==3) {
                if(tools.isFloating())tools.hide();
                preferences.edit().putBoolean(ENABLED,false).apply();
            }
        });
        menu.show();
    }

    void attachFloatingPanel(View panel,boolean expanded,boolean compact) {
        if(floatingPanel!=panel) {
            if(floatingPanel!=null)removeView(floatingPanel);
            floatingPanel=panel;
            panel.setClickable(true);
            panel.setElevation(dp(4));
            addView(panel,indexOfChild(bubble),new FrameLayout.LayoutParams(dp(160),dp(120),Gravity.BOTTOM|Gravity.LEFT));
        }
        updateFloatingPanel(expanded,compact);
        keepBubbleAbovePanel();
    }
    void updateFloatingPanel(boolean expanded,boolean compact) {
        panelExpanded=expanded;panelCompact=compact;refreshFloatingPanel();
    }
    void detachFloatingPanel(View panel) {
        if(floatingPanel==panel) { removeView(panel);floatingPanel=null;panel.setElevation(0);refreshBubble(); }
    }
    private void refreshFloatingPanel() {
        View panel=floatingPanel;
        if(panel==null)return;
        int availableW=allowedWidth()-margin*2,availableH=getHeight()-margin*2;
        // Reserve a visible rail above the floating panel so the bubble cannot
        // cover its title or action buttons on a narrow display.
        int panelSpace=availableH-diameter-margin;
        boolean fits=availableW>=dp(140)&&panelSpace>=dp(108);
        panel.setVisibility(fits?View.VISIBLE:View.GONE);
        if(!fits){refreshBubble();return;}
        int w=Math.min(availableW,dp(panelExpanded?540:390));
        int desired=panelCompact?dp(108):panelExpanded?panelSpace:
            Math.max(dp(108),Math.min(Math.round(panelSpace*0.75f),Math.max(dp(205),Math.round(availableH*0.62f))));
        int h=Math.min(panelSpace,desired);
        FrameLayout.LayoutParams params=(FrameLayout.LayoutParams)panel.getLayoutParams();
        if(params.width!=w||params.height!=h||params.leftMargin!=margin||params.bottomMargin!=margin) {
            params.width=w;params.height=h;params.leftMargin=margin;params.bottomMargin=margin;
            panel.setLayoutParams(params);
        }
        refreshBubble();
    }

    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        preferences.registerOnSharedPreferenceChangeListener(this);
        // This frame may have been detached while another tab moved the
        // shared bubble. Read the actual persisted docking state on attach.
        dockRight=preferences.getBoolean(RIGHT,true);
        vertical=preferences.getFloat(VERTICAL,0f);
        refreshBubble();
    }
    @Override protected void onDetachedFromWindow() {
        dismissBubbleMenu();preferences.unregisterOnSharedPreferenceChangeListener(this);super.onDetachedFromWindow();
    }
    @Override public void onSharedPreferenceChanged(SharedPreferences prefs,String key) {
        if(ENABLED.equals(key)||RIGHT.equals(key)||VERTICAL.equals(key)) {
            dockRight=preferences.getBoolean(RIGHT,true);
            vertical=preferences.getFloat(VERTICAL,0f);
            refreshBubble();
        }
    }
    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH) {
        super.onSizeChanged(w,h,oldW,oldH);refreshBubble();refreshFloatingPanel();
    }
    private void setBubbleColor(boolean open) {
        GradientDrawable background=new GradientDrawable();
        background.setShape(GradientDrawable.OVAL);
        background.setColor(open?AuroraTheme.VIOLET:AuroraTheme.ACCENT);
        background.setStroke(dp(1),AuroraTheme.LINE);
        bubble.setBackgroundTintList(null);
        bubble.setBackground(background);
    }
    private int allowedWidth() { return exposedWidth<0?getWidth():Math.min(getWidth(),exposedWidth); }
    private float maxX() { return Math.max(margin,allowedWidth()-diameter-margin); }
    private float maxY() { return Math.max(margin,getHeight()-diameter-margin); }
    private float bubbleMaxY(){
        if(floatingPanel==null||floatingPanel.getVisibility()!=View.VISIBLE)return maxY();
        int height=floatingPanel.getLayoutParams().height;
        return Math.max(margin,Math.min(maxY(),getHeight()-margin-height-diameter-margin));
    }
    private float clamp(float value,float low,float high) { return Math.max(low,Math.min(high,value)); }
    private void refreshBubble() {
        boolean canFit=allowedWidth()>=diameter+margin*2&&getHeight()>=diameter+margin*2;
        // The initial constructor/attach refresh runs at 0x0, before the
        // first FrameLayout measurement. GONE excludes the child from that
        // measurement; turning it VISIBLE from onSizeChanged can leave a
        // persisted bubble zero-sized until an unrelated later layout.
        // INVISIBLE keeps its fixed dimensions measured without drawing,
        // accepting touch, or exposing an off/occluded control.
        bubble.setVisibility(isBubbleEnabled()&&canFit?View.VISIBLE:View.INVISIBLE);
        keepBubbleAbovePanel();
        if(!canFit||dragging)return;
        bubble.setTranslationX(dockRight?maxX():margin);
        bubble.setTranslationY(Math.min(bubbleMaxY(),margin+clamp(vertical,0,1)*(maxY()-margin)));
    }
    private void keepBubbleAbovePanel() {
        // Both drawing order and Z matter: touch dispatch also sorts children
        // by effective Z. Keep the actual interactive control foremost.
        if(bubble.getElevation()!=dp(12))bubble.setElevation(dp(12));
        if(bubble.getTranslationZ()!=0)bubble.setTranslationZ(0);
        if(indexOfChild(bubble)!=getChildCount()-1)bubble.bringToFront();
    }
    private boolean touchBubble(MotionEvent event) {
        switch(event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                dragging=false;
                downX=event.getRawX();downY=event.getRawY();
                startX=bubble.getTranslationX();startY=bubble.getTranslationY();
                bubble.setPressed(true);
                if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(true);
                return true;
            case MotionEvent.ACTION_MOVE:
                float dx=event.getRawX()-downX,dy=event.getRawY()-downY;
                if(!dragging&&Math.hypot(dx,dy)>slop)dragging=true;
                if(dragging) {
                    bubble.setPressed(false);
                    bubble.setTranslationX(clamp(startX+dx,margin,maxX()));
                    bubble.setTranslationY(clamp(startY+dy,margin,bubbleMaxY()));
                }
                return true;
            case MotionEvent.ACTION_UP:
                bubble.setPressed(false);
                if(dragging) {
                    dockRight=bubble.getTranslationX()+diameter/2f>=allowedWidth()/2f;
                    float range=maxY()-margin;
                    vertical=range>0?clamp((bubble.getTranslationY()-margin)/range,0,1):0f;
                    dragging=false;
                    preferences.edit().putBoolean(RIGHT,dockRight).putFloat(VERTICAL,vertical).apply();
                    refreshBubble();
                } else bubble.performClick();
                if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            case MotionEvent.ACTION_CANCEL:
                dragging=false;bubble.setPressed(false);refreshBubble();
                if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            default:return true;
        }
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
}
