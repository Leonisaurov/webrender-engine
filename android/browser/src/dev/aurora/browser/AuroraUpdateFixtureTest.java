package dev.aurora.browser;

import android.content.Context;
import java.io.File;
import java.util.Collections;
import org.json.JSONObject;

/** Deterministic updater acceptance fixtures with the actual platform PackageManager. No network/install. */
public final class AuroraUpdateFixtureTest {
    public static String run(Context context,String otherApk)throws Exception {
        String hash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        JSONObject manifest=new JSONObject().put("schema",1).put("package",AuroraUpdates.PACKAGE)
                .put("versionCode",3).put("versionName","0.1.2").put("size",123)
                .put("sha256",hash).put("apk","https://leonisaurov.github.io/webrender-engine/android/aurora-3.apk");
        AuroraUpdates.Offer offer=AuroraUpdates.parseOffer(manifest.toString(),2);
        require(offer!=null&&offer.versionCode==3,"new version");
        require(AuroraUpdates.parseOffer(manifest.toString(),3)==null,"same version");
        require(AuroraUpdates.parseOffer(manifest.toString(),4)==null,"downgrade");
        AuroraUpdates.verifyIntegrity(123,hash,offer);
        rejected(()->AuroraUpdates.verifyIntegrity(123,"b"+hash.substring(1),offer));
        rejected(()->AuroraUpdates.verifyIntegrity(122,hash,offer));
        AuroraUpdates.verifySigners(Collections.singleton("a"),Collections.singleton("a"));
        rejected(()->AuroraUpdates.verifySigners(Collections.singleton("a"),Collections.singleton("b")));
        rejected(()->AuroraUpdates.verifySigners(Collections.emptySet(),Collections.emptySet()));
        rejected(()->AuroraUpdates.verifyArchive(context.getPackageManager(),new File(otherApk),offer));
        rejected(()->AuroraUpdates.verifyArchive(context.getPackageManager(),new File(context.getApplicationInfo().sourceDir),offer));
        for(String url:new String[]{"http://leonisaurov.github.io/webrender-engine/android/aurora.apk",
                "https://evil.test/webrender-engine/android/aurora.apk",
                "https://leonisaurov.github.io/webrender-engine/android/../aurora.apk",
                "https://leonisaurov.github.io/webrender-engine/android/aurora.apk?x=1"}){
            manifest.put("apk",url);rejected(()->AuroraUpdates.parseOffer(manifest.toString(),2));
        }
        manifest.put("apk","https://leonisaurov.github.io/webrender-engine/android/aurora.apk");
        manifest.put("sha256","invalid");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),2));
        manifest.put("sha256",hash).put("package","other");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),2));
        return "AURORA_ANDROID_UPDATE_FIXTURES_OK";
    }
    private interface Probe{void run()throws Exception;}
    private static void rejected(Probe probe)throws Exception{
        try{probe.run();}catch(SecurityException expected){return;}
        throw new IllegalStateException("Unsafe update accepted");
    }
    private static void require(boolean ok,String name){if(!ok)throw new IllegalStateException("Update fixture: "+name);}
}
