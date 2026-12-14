package com.aurora.runtime.smoke;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import android.widget.TextView;

import com.aurora.runtime.NativeQuickJsRuntime;

public final class RuntimeSmokeActivity extends Activity {
    private static final String TAG = "AuroraQuickJS";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView status = new TextView(this);
        status.setPadding(32, 48, 32, 32);
        status.setTextSize(18);
        setContentView(status);
        try (NativeQuickJsRuntime runtime = new NativeQuickJsRuntime()) {
            String result = runtime.evaluate("JSON.stringify({ answer: 6 * 7, unicode: 'Aurora 🌌' })", "activity-smoke.js", 250);
            if (!"{\"answer\":42,\"unicode\":\"Aurora 🌌\"}".equals(result)) {
                throw new IllegalStateException("unexpected runtime result: " + result);
            }
            status.setText("Native QuickJS-NG runtime OK\n" + result);
            Log.i(TAG, "RUNTIME_SMOKE_OK " + result);
        } catch (Throwable error) {
            status.setText("Native QuickJS-NG runtime failed\n" + error);
            Log.e(TAG, "RUNTIME_SMOKE_FAILED", error);
        }
    }
}
