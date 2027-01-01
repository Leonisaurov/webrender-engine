package dev.aurora.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** Owner-controlled, HTTPS-only testing channel. No installation is initiated by a check alone. */
final class AuroraUpdates implements AutoCloseable {
    // Legacy v3 stays on update.json; new signing cohort uses an explicit independent feed.
    static final String FEED = "https://leonisaurov.github.io/webrender-engine/android/update-v2.json";
    static final String PACKAGE = "dev.aurora.browser";
    private static final long CHECK_INTERVAL_MS = 6L*60*60*1000;
    private static final int MAX_FEED = 16*1024;
    private static final long MAX_APK = 32L*1024*1024;
    static final String APK_NAME = "verified-aurora-update.apk";
    private final Activity activity;
    private final SharedPreferences settings;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean active, closed, running, waitingForPermission;
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private AlertDialog dialog;
    private File verified;
    private Offer pending;

    static final class Offer {
        final long versionCode, size;
        final String versionName, sha256, signerSha256;
        final URL apk;
        Offer(long code, String name, String hash, long size, URL apk, String signer) {
            this.versionCode=code;this.versionName=name;this.sha256=hash;this.size=size;this.apk=apk;this.signerSha256=signer;
        }
    }

    AuroraUpdates(Activity activity) {
        this.activity=activity;
        settings=activity.getSharedPreferences("aurora-updates-v2", Context.MODE_PRIVATE);
    }

    /** Parse only the fixed public schema. Restrict APK URL to the owner's same HTTPS Pages origin/path. */
    static Offer parseOffer(String raw, long current, Set<String> installedSigners) throws Exception {
        JSONObject json=new JSONObject(raw);
        if(json.getInt("schema")!=2 || !PACKAGE.equals(json.getString("package"))) throw new SecurityException("Canal de actualización inválido");
        Object code=json.get("versionCode"), length=json.get("size");
        if(!(code instanceof Number)||!(length instanceof Number))throw new SecurityException("Metadatos de versión inválidos");
        long version=json.getLong("versionCode"), size=json.getLong("size");
        if(((Number)code).doubleValue()!=version || ((Number)length).doubleValue()!=size ||
                version<1 || version>Integer.MAX_VALUE || size<1 || size>MAX_APK)throw new SecurityException("Metadatos de versión inválidos");
        String name=json.getString("versionName"), digest=json.getString("sha256").toLowerCase(Locale.ROOT);
        String signer=json.optString("signerSha256","");
        if(!signer.matches("[a-f0-9]{64}"))throw new SecurityException("Firma del canal inválida");
        // Reject an incompatible signing cohort BEFORE offering an update/download.
        verifySigners(installedSigners,java.util.Collections.singleton(signer));
        URL file=new URL(json.getString("apk"));
        String path=file.getPath();
        if(!"https".equals(file.getProtocol()) || !"leonisaurov.github.io".equalsIgnoreCase(file.getHost())
                || file.getPort()!=-1 || file.getUserInfo()!=null || file.getQuery()!=null || file.getRef()!=null ||
                !path.equals("/webrender-engine/android/aurora-"+version+".apk")
                || !digest.matches("[a-f0-9]{64}") || !name.matches("[A-Za-z0-9._-]{1,48}")) {
            throw new SecurityException("URL o integridad de actualización inválida");
        }
        return version<=current?null:new Offer(version,name,digest,size,file,signer);
    }

    void onResume() {
        active=true;
        if(waitingForPermission) {
            waitingForPermission=false;
            if(Build.VERSION.SDK_INT<26||activity.getPackageManager().canRequestPackageInstalls()) installVerified();
            else { toast("Permiso no concedido. Puedes volver a buscar la actualización.");verified=null;pending=null; }
            return;
        }
        // Give the native browser's first paint priority.
        main.postDelayed(()->{if(active&&!closed)check(false);},1500);
    }
    void onPause(){active=false;}

    void check(boolean manual) {
        if(closed||running||dialog!=null||waitingForPermission)return;
        long now=System.currentTimeMillis(), last=settings.getLong("lastCheck",0);
        if(!manual&&last<=now&&now-last<CHECK_INTERVAL_MS)return;
        settings.edit().putLong("lastCheck",now).apply();
        running=true;
        if(manual)toast("Buscando actualizaciones…");
        worker.execute(()->{
            try {
                PackageInfo installed=activity.getPackageManager().getPackageInfo(PACKAGE,signingFlags());
                String feed=readFeed();
                Offer offer=feed==null?null:parseOffer(feed,versionCode(installed),signers(installed));
                main.post(()->{
                    running=false;
                    if(!usable())return;
                    if(offer==null) {if(manual)toast(feed==null?"Canal todavía no disponible":"Aurora está actualizada");return;}
                    if(!manual&&settings.getLong("dismissed",0)==offer.versionCode)return;
                    prompt(offer);
                });
            }catch(Exception error) {
                main.post(()->{running=false;if(manual&&usable())toast("No se pudo comprobar la actualización.");});
            }
        });
    }
    private void prompt(Offer offer) {
        dialog=new AlertDialog.Builder(activity).setTitle("Actualización disponible")
                .setMessage("Aurora "+offer.versionName+" · "+String.format(Locale.ROOT,"%.1f MB",offer.size/1_000_000.0)
                        +"\nLa descarga se comprobará antes de abrir el instalador de Android.")
                .setNegativeButton("Más tarde",(d,w)->settings.edit().putLong("dismissed",offer.versionCode).apply())
                .setPositiveButton("Descargar e instalar",(d,w)->download(offer)).create();
        dialog.setOnDismissListener(d->dialog=null);
        dialog.show();
    }
    private void download(Offer offer) {
        running=true;
        worker.execute(()->{
            File candidate = new File(activity.getCacheDir(),"aurora-update.part.apk");
            File target = new File(activity.getCacheDir(),APK_NAME);
            try {
                if(candidate.exists()&&!candidate.delete())throw new SecurityException("Descarga anterior bloqueada");
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                HttpsURLConnection connection=connect(offer.apk);
                long total=0;
                try {
                    if(connection.getResponseCode()!=200)throw new SecurityException("APK no disponible");
                    long declared=connection.getContentLength();
                    if(declared>MAX_APK||(declared>=0&&declared!=offer.size))throw new SecurityException("Tamaño incorrecto");
                    try(InputStream in=connection.getInputStream();FileOutputStream output=new FileOutputStream(candidate)) {
                        byte[] buffer=new byte[32*1024];int read;
                        while((read=in.read(buffer))!=-1) {
                            total+=read;
                            if(total>offer.size||total>MAX_APK)throw new SecurityException("APK demasiado grande");
                            output.write(buffer,0,read);digest.update(buffer,0,read);
                        }
                        output.getFD().sync();
                    }
                } finally {connection.disconnect();}
                verifyIntegrity(total,hex(digest.digest()),offer);
                verifyArchive(activity.getPackageManager(),candidate,offer);
                // Never serve an unverified file. Rename only after all integrity/package checks.
                if(target.exists()&&!target.delete())throw new SecurityException("APK anterior bloqueado");
                if(!candidate.renameTo(target))throw new SecurityException("No se pudo preparar el APK");
                main.post(()->{
                    running=false;
                    if(!usable())return;
                    verified=target;pending=offer;
                    if(Build.VERSION.SDK_INT>=26&&!activity.getPackageManager().canRequestPackageInstalls()) {
                        dialog=new AlertDialog.Builder(activity).setTitle("Permiso de instalación")
                                .setMessage("Android requiere permiso para instalar actualizaciones desde Aurora. Puedes retirarlo después.")
                                .setNegativeButton("Cancelar",(d,w)->{verified=null;pending=null;})
                                .setPositiveButton("Abrir ajustes",(d,w)->{
                                    waitingForPermission=true;
                                    try{activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+PACKAGE)));}
                                    catch(Exception error){waitingForPermission=false;toast("No se pudieron abrir los ajustes de instalación");}
                                }).create();
                        dialog.setOnDismissListener(d->dialog=null);
                        dialog.show();
                    }else installVerified();
                });
            }catch(Exception error){
                candidate.delete();
                main.post(()->{running=false;if(usable())toast("Actualización rechazada: "+safeMessage(error));});
            }
        });
        toast("Descargando actualización…");
    }

    private void installVerified() {
        File file=verified;Offer offer=pending;
        verified=null;pending=null;
        if(!usable()||file==null||offer==null||!file.isFile())return;
        // User has chosen Download and Install. The system still asks for install confirmation.
        try {
            Uri uri=Uri.parse("content://"+PACKAGE+".updates/"+APK_NAME);
            Intent intent=new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri,"application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        }catch(Exception error){toast("No se puede abrir el instalador de Android");}
    }

    static void verifyArchive(PackageManager manager, File apk, Offer offer) throws Exception {
        int flags=signingFlags();
        PackageInfo installed=manager.getPackageInfo(PACKAGE,flags);
        PackageInfo candidate=manager.getPackageArchiveInfo(apk.getAbsolutePath(),flags);
        if(candidate==null||!PACKAGE.equals(candidate.packageName)||versionCode(candidate)!=offer.versionCode
                ||versionCode(candidate)<=versionCode(installed)||!offer.versionName.equals(candidate.versionName)) {
            throw new SecurityException("Paquete o versión incorrectos");
        }
        Set<String> current=signers(installed),next=signers(candidate);
        verifySigners(current,java.util.Collections.singleton(offer.signerSha256));
        verifySigners(current,next);
    }
    static void verifyIntegrity(long size,String sha256,Offer offer) {
        if(size!=offer.size||!offer.sha256.equals(sha256))throw new SecurityException("Integridad incorrecta");
    }
    static void verifySigners(Set<String> current,Set<String> next) {
        if(current.isEmpty()||!current.equals(next))throw new SecurityException("Firma diferente de Aurora instalada");
    }
    static int signingFlags() { return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES; }
    static Set<String> signers(PackageInfo info) throws Exception {
        Signature[] signatures=Build.VERSION.SDK_INT>=28
                ?(info.signingInfo==null?null:info.signingInfo.getApkContentsSigners()):info.signatures;
        Set<String> hashes=new HashSet<>();
        if(signatures!=null)for(Signature s:signatures)hashes.add(hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray())));
        return hashes;
    }
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;
    }
    static String hex(byte[] bytes) {
        StringBuilder out=new StringBuilder(bytes.length*2);
        for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    private static HttpsURLConnection connect(URL url)throws Exception{
        HttpsURLConnection connection=(HttpsURLConnection)url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8000);connection.setReadTimeout(12000);
        connection.setUseCaches(false);
        return connection;
    }
    private static String readFeed() throws Exception {
        HttpsURLConnection connection=connect(new URL(FEED));
        try {
            int status=connection.getResponseCode();
            if(status==404)return null;
            if(status!=200)throw new SecurityException("Canal inaccesible");
            try(InputStream in=connection.getInputStream(); ByteArrayOutputStream output=new ByteArrayOutputStream()) {
                byte[] bytes=new byte[2048];int count;
                while((count=in.read(bytes))!=-1) {
                    if(output.size()+count>MAX_FEED)throw new SecurityException("Canal demasiado grande");
                    output.write(bytes,0,count);
                }
                return output.toString("UTF-8");
            }
        }finally{connection.disconnect();}
    }
    private boolean usable(){return active&&!closed&&!activity.isFinishing()&&!activity.isDestroyed();}
    private void toast(String text){Toast.makeText(activity,text,Toast.LENGTH_LONG).show();}
    private static String safeMessage(Exception error) {
        return error instanceof SecurityException&&error.getMessage()!=null?error.getMessage():"falló la descarga o validación";
    }
    @Override public void close(){
        closed=true;active=false;
        main.removeCallbacksAndMessages(null);
        if(dialog!=null){dialog.dismiss();dialog=null;}
        worker.shutdownNow();
    }
}
