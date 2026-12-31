package dev.aurora.browser;

/** Chrome palette matched to web Playground and compare; authored page pixels are not themed. */
final class AuroraTheme {
    static final int BG=0xff0a0a0b, PANEL=0xff121215, PANEL_2=0xff17171b, LINE=0xff33333b;
    static final int TEXT=0xffe4e4e7, MUTED=0xffa5a5b7, ACCENT=0xff2dd4bf, ON_ACCENT=0xff03110e;
    static final int EDITOR=0xff101018, EDITOR_TEXT=0xffe3def9, VIOLET=0xffa78bfa, SELECTED=0xff403674;
    static final int WARNING=0xfffbbf24, ERROR=0xfffb7185;
    static void installSafeInsets(android.app.Activity activity,android.view.View root){
        // Target SDK 35 enforces edge-to-edge on Android 15. Use one explicit
        // inset owner on API 30+; older releases retain decor-managed fitting.
        if(android.os.Build.VERSION.SDK_INT<30)return;
        activity.getWindow().setDecorFitsSystemWindows(false);
        final int left=root.getPaddingLeft(),top=root.getPaddingTop(),right=root.getPaddingRight(),bottom=root.getPaddingBottom();
        root.setOnApplyWindowInsetsListener((view,insets)->{
            android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
            view.setPadding(left+safe.left,top+safe.top,right+safe.right,bottom+safe.bottom);
            return insets;
        });
        root.post(root::requestApplyInsets);
    }
    private AuroraTheme(){}
}
