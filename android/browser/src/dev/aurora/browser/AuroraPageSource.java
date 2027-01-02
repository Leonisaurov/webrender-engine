package dev.aurora.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Typeface;
import android.text.Selection;
import android.text.Spannable;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** An inert, owner-only view of the received main-document text. */
final class AuroraPageSource {
    private AuroraPageSource() {}
    static AlertDialog show(Activity activity,String source) {
        int pad=Math.round(12*activity.getResources().getDisplayMetrics().density);
        LinearLayout content=new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(pad,pad,pad,pad);
        content.setBackgroundColor(AuroraTheme.PANEL);
        TextView note=new TextView(activity);
        note.setTextColor(AuroraTheme.MUTED);
        note.setText("HTML recibido · "+source.length()+" caracteres · texto original, no DOM");
        content.addView(note,new LinearLayout.LayoutParams(-1,-2));
        LinearLayout search=new LinearLayout(activity);
        EditText query=new EditText(activity);
        query.setSingleLine(true);
        query.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        query.setHint("Buscar en el código");
        query.setContentDescription("Buscar en el código fuente");
        query.setTextColor(AuroraTheme.TEXT);
        query.setHintTextColor(AuroraTheme.MUTED);
        search.addView(query,new LinearLayout.LayoutParams(0,-2,1));
        Button find=new Button(activity);find.setText("Siguiente");find.setContentDescription("Buscar siguiente coincidencia");
        search.addView(find,new LinearLayout.LayoutParams(-2,-2));
        content.addView(search,new LinearLayout.LayoutParams(-1,-2));
        LinearLayout action=new LinearLayout(activity);
        TextView match=new TextView(activity);match.setTextColor(AuroraTheme.MUTED);
        match.setContentDescription("Estado de búsqueda del código fuente");
        action.addView(match,new LinearLayout.LayoutParams(0,-2,1));
        Button copy=new Button(activity);copy.setText("Copiar");copy.setContentDescription("Copiar selección o coincidencia del código fuente");
        action.addView(copy,new LinearLayout.LayoutParams(-2,-2));
        content.addView(action,new LinearLayout.LayoutParams(-1,-2));
        ScrollView scroll=new ScrollView(activity);scroll.setFillViewport(true);scroll.setContentDescription("Desplazamiento del código fuente");
        TextView text=new TextView(activity);
        text.setTypeface(Typeface.MONOSPACE);text.setTextSize(12);
        text.setTextColor(AuroraTheme.TEXT);
        text.setBackgroundColor(AuroraTheme.BG);
        text.setPadding(pad,pad,pad,pad);
        text.setTextIsSelectable(true);text.setAutoLinkMask(0);
        text.setLinksClickable(false);text.setContentDescription("HTML recibido");
        text.setText(source,TextView.BufferType.SPANNABLE);
        scroll.addView(text,new ScrollView.LayoutParams(-1,-2));
        content.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        final int[] next={0};final String[] last={""};final int[] found={-1,-1};
        find.setOnClickListener(v->{
            String needle=query.getText().toString();
            if(needle.isEmpty()){found[0]=found[1]=-1;match.setText("Escribe texto para buscar.");return;}
            if(!needle.equals(last[0])){last[0]=needle;next[0]=0;}
            int at=source.indexOf(needle,next[0]);
            if(at<0)at=source.indexOf(needle);
            if(at<0){found[0]=found[1]=-1;match.setText("Sin coincidencias");return;}
            int start=at,end=at+needle.length();next[0]=end;found[0]=start;found[1]=end;
            match.setText("Coincidencia en "+(start+1)+" / "+source.length());
            text.requestFocus();
            if(text.getText() instanceof Spannable)Selection.setSelection((Spannable)text.getText(),start,end);
            text.post(()->{if(text.getLayout()!=null){
                int line=text.getLayout().getLineForOffset(start);
                scroll.smoothScrollTo(0,Math.max(0,text.getLayout().getLineTop(line)));
            }});
        });
        copy.setOnClickListener(v->{
            int start=text.getSelectionStart(),end=text.getSelectionEnd();
            if(start<0||end<0||start==end){start=found[0];end=found[1];}
            if(start<0||end<=start||end>source.length()){match.setText("Selecciona texto o busca una coincidencia.");return;}
            if(end-start>65_536){match.setText("Selecciona hasta 65 536 caracteres para copiar.");return;}
            android.content.ClipboardManager clipboard=(android.content.ClipboardManager)activity.getSystemService(android.content.Context.CLIPBOARD_SERVICE);
            if(clipboard!=null){clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Aurora código fuente",source.substring(start,end)));match.setText("Selección copiada");}
        });
        AlertDialog dialog=new AlertDialog.Builder(activity).setTitle("Código fuente de la página")
                .setView(content).setPositiveButton("Cerrar",null).create();
        dialog.setOnDismissListener(d->{text.setText("");query.setText("");find.setOnClickListener(null);copy.setOnClickListener(null);});
        dialog.show();
        if(dialog.getWindow()!=null)dialog.getWindow().setLayout(-1,-1);
        return dialog;
    }
}
