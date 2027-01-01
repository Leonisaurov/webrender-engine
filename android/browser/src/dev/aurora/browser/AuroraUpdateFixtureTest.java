package dev.aurora.browser;

import android.content.Context;
import java.io.File;
import java.util.Collections;
import java.util.Set;
import org.json.JSONObject;

/** Deterministic updater acceptance fixtures with the actual platform PackageManager. No network/install. */
public final class AuroraUpdateFixtureTest {
    public static String run(Context context,String otherApk)throws Exception {
        require(AuroraUpdates.FEED.equals("https://leonisaurov.github.io/webrender-engine/android/update-v2.json"),"separate signer-cohort feed");
        Set<String> current=AuroraUpdates.signers(context.getPackageManager().getPackageInfo(AuroraUpdates.PACKAGE,AuroraUpdates.signingFlags()));
        require(current.size()==1,"actual installed signer");
        String signer=current.iterator().next();
        String legacy="142eb3135d7a0779cafb1724c03b3c55c45c1b991be477c365806b6f3185f4cd";
        require(!legacy.equals(signer),"new signer cohort is not the retired signer");
        String hash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        JSONObject manifest=new JSONObject().put("schema",2).put("package",AuroraUpdates.PACKAGE).put("signerSha256",signer)
                .put("versionCode",5).put("versionName","0.1.4").put("size",123)
                .put("sha256",hash).put("apk","https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk");
        AuroraUpdates.Offer offer=AuroraUpdates.parseOffer(manifest.toString(),4,current);
        require(offer!=null&&offer.versionCode==5,"new version");
        require(AuroraUpdates.parseOffer(manifest.toString(),5,current)==null,"same version");
        require(AuroraUpdates.parseOffer(manifest.toString(),6,current)==null,"downgrade");
        require(signer.equals(offer.signerSha256),"offer matches actual installed signer");
        manifest.put("schema",1);rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        manifest.put("schema",2);
        manifest.put("signerSha256",legacy);rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        manifest.remove("signerSha256");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        manifest.put("signerSha256","invalid");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        manifest.put("signerSha256",signer);
        rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,Collections.emptySet()));
        rejected(()->AuroraUpdates.verifySigners(current,Collections.singleton(legacy)));
        AuroraUpdates.verifyIntegrity(123,hash,offer);
        rejected(()->AuroraUpdates.verifyIntegrity(123,"b"+hash.substring(1),offer));
        rejected(()->AuroraUpdates.verifyIntegrity(122,hash,offer));
        AuroraUpdates.verifySigners(Collections.singleton("a"),Collections.singleton("a"));
        rejected(()->AuroraUpdates.verifySigners(Collections.singleton("a"),Collections.singleton("b")));
        rejected(()->AuroraUpdates.verifySigners(Collections.emptySet(),Collections.emptySet()));
        rejected(()->AuroraUpdates.verifyArchive(context.getPackageManager(),new File(otherApk),offer));
        rejected(()->AuroraUpdates.verifyArchive(context.getPackageManager(),new File(context.getApplicationInfo().sourceDir),offer));
        for(String url:new String[]{"http://leonisaurov.github.io/webrender-engine/android/aurora-5.apk",
                "https://evil.test/webrender-engine/android/aurora-5.apk",
                "https://leonisaurov.github.io/webrender-engine/android/../aurora.apk",
                "https://leonisaurov.github.io/webrender-engine/android/aurora-4.apk",
                "https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk?x=1"}){
            manifest.put("apk",url);rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        }
        manifest.put("apk","https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk");
        manifest.put("sha256","invalid");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        manifest.put("sha256",hash).put("package","other");rejected(()->AuroraUpdates.parseOffer(manifest.toString(),4,current));
        return "AURORA_ANDROID_UPDATE_FIXTURES_OK";
    }
    private interface Probe{void run()throws Exception;}
    private static void rejected(Probe probe)throws Exception{
        try{probe.run();}catch(SecurityException expected){return;}
        throw new IllegalStateException("Unsafe update accepted");
    }
    private static void require(boolean ok,String name){if(!ok)throw new IllegalStateException("Update fixture: "+name);}
}
