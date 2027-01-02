package dev.aurora.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.res.Configuration;

/** Page media preference only: never recolor authored pixels or browser chrome. */
final class AuroraPageTheme {
    private static final String PREFS="aurora_page_preferences", KEY="page_color_scheme";
    static final String MENU="Tema de página";
    private static final String[] VALUES={"system","light","dark"};
    private static final String[] LABELS={"Sistema","Claro","Oscuro"};
    private AuroraPageTheme(){}
    static String get(Context context){
        String value=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString(KEY,"system");
        return "light".equals(value)||"dark".equals(value)?value:"system";
    }
    static String effective(Context context){
        String preference=get(context);
        if(!"system".equals(preference))return preference;
        int night=context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return night==Configuration.UI_MODE_NIGHT_YES?"dark":"light";
    }
    static void show(Activity owner,Runnable changed){
        String current=get(owner);int index=0;
        for(int i=0;i<VALUES.length;i++)if(VALUES[i].equals(current))index=i;
        new AlertDialog.Builder(owner).setTitle(MENU)
            .setSingleChoiceItems(LABELS,index,(dialog,which)->{
                dialog.dismiss();
                if(which<0||which>=VALUES.length)return;
                String next=VALUES[which];
                if(next.equals(get(owner)))return;
                owner.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit().putString(KEY,next).apply();
                changed.run();
            }).setNegativeButton("Cancelar",null).show();
    }
}
