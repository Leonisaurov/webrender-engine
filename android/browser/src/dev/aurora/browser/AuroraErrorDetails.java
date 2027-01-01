package dev.aurora.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Typeface;
import android.net.Uri;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Full diagnostic text remains in-app, with a bounded, sanitized explicit copy action. */
final class AuroraErrorDetails {
    private static final int MAX_CHARS=12000;
    private static final Pattern URL=Pattern.compile("(?i)https?://[^\\s<>\"']+");
    private static final Pattern DOCUMENT_HTTP_STATUS=Pattern.compile("No se pudo cargar el documento: HTTP ([1-5][0-9]{2}) al cargar");
    private static final Pattern SECRET=Pattern.compile("(?i)(\\b(?:authorization|password|passwd|token|api[_-]?key|secret|cookie)\\s*[:=]\\s*(?:bearer\\s+)?)[^\\s,;]+");
    private AuroraErrorDetails() {}

    static String sanitize(String message) {
        if(message==null)return "Error desconocido";
        String bounded=message.substring(0,Math.min(message.length(),MAX_CHARS));
        Matcher match=URL.matcher(bounded);
        StringBuffer urls=new StringBuffer();
        while(match.find()){
            String raw=match.group();
            String safe=raw;
            try{
                Uri uri=Uri.parse(raw);
                String host=uri.getHost();
                if(host!=null){
                    safe=uri.getScheme()+"://"+host+(uri.getPort()>=0?":"+uri.getPort():"")
                        +(uri.getEncodedPath()==null?"":uri.getEncodedPath());
                }else{
                    int q=raw.indexOf('?'),h=raw.indexOf('#');
                    int end=q<0?h:h<0?q:Math.min(q,h);
                    if(end>=0)safe=raw.substring(0,end);
                }
            }catch(RuntimeException ignored){
                int q=raw.indexOf('?'),h=raw.indexOf('#');
                int end=q<0?h:h<0?q:Math.min(q,h);
                if(end>=0)safe=raw.substring(0,end);
            }
            match.appendReplacement(urls,Matcher.quoteReplacement(safe));
        }
        match.appendTail(urls);
        String result=SECRET.matcher(urls).replaceAll("$1[redactado]");
        return message.length()>MAX_CHARS?result+"\n[Diagnóstico limitado]":result;
    }

    static void status(TextView target,String message) {
        target.setOnClickListener(null);
        target.setClickable(false);
        target.setText(message);
    }

    static void error(Activity owner,TextView target,String prefix,String message) {
        final String diagnostic=sanitize(message);
        String summary=diagnostic.replace('\n',' ').replace('\r',' ');
        if(summary.length()>160)summary=summary.substring(0,160)+"…";
        // The nested QuickJS phase/GC prefix can exceed the compact summary.
        // Preserve an authoritative document HTTP status before that truncation.
        Matcher httpStatus=DOCUMENT_HTTP_STATUS.matcher(diagnostic);
        String category=httpStatus.find()?" HTTP "+httpStatus.group(1):"";
        target.setText(prefix+category+" · toca para detalles: "+summary);
        target.setClickable(true);
        target.setOnClickListener(v->show(owner,prefix,diagnostic));
    }

    private static void show(Activity owner,String title,String diagnostic) {
        if(owner.isFinishing()||owner.isDestroyed())return;
        ScrollView scroller=new ScrollView(owner);
        TextView message=new TextView(owner);
        int pad=Math.round(16*owner.getResources().getDisplayMetrics().density);
        message.setPadding(pad,pad,pad,pad);
        message.setTypeface(Typeface.MONOSPACE);
        message.setTextSize(12);
        message.setText(diagnostic);
        message.setTextIsSelectable(true);
        scroller.addView(message,new ScrollView.LayoutParams(-1,-2));
        new AlertDialog.Builder(owner).setTitle(title).setView(scroller)
                .setPositiveButton("Cerrar",null)
                .setNeutralButton("Copiar",(dialog,which)->{
                    ClipboardManager clipboard=(ClipboardManager)owner.getSystemService(Context.CLIPBOARD_SERVICE);
                    if(clipboard!=null){
                        clipboard.setPrimaryClip(ClipData.newPlainText("Aurora diagnostic",diagnostic));
                        Toast.makeText(owner,"Diagnóstico copiado",Toast.LENGTH_SHORT).show();
                    }
                }).show();
    }
}
