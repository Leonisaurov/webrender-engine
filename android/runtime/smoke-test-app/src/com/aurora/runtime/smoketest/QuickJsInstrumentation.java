package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class QuickJsInstrumentation extends Instrumentation {
    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        phase("create");
        start();
    }

    @Override
    public void onStart() {
        super.onStart();
        phase("start");
        Bundle result = new Bundle();
        try (NativeQuickJsRuntime runtime = new NativeQuickJsRuntime()) {
            phase("quickjs-primitives");
            assertEquals("42", runtime.evaluate("6 * 7", "arithmetic.js", 250));
            assertEquals("Aurora 🌌", runtime.evaluate("'Aurora 🌌'", "unicode.js", 250));
            assertEquals("resolved", runtime.evaluateAwaitingPromise(
                    "Promise.resolve('resolved')", "promise.js", 250));

            phase("interrupt-start");
            boolean interrupted = false;
            try {
                runtime.evaluate("while (true) {}", "busy-loop.js", 30);
            } catch (IllegalStateException expected) {
                interrupted = true;
            }
            if (!interrupted) throw new AssertionError("interrupt budget did not stop an infinite loop");
            assertEquals("43", runtime.evaluate("6 * 7 + 1", "after-interrupt.js", 250));
            phase("interrupt-complete");

            phase("engine-bundle-start");
            Context browser = getTargetContext();
            String bundle = readAsset(browser, "aurora-engine.js");
            String html = readAsset(browser, "fixtures/hello.html");
            runtime.evaluate(bundle, "aurora-engine.js", 20_000);
            phase("engine-bundle-complete");
            assertEquals("ready", runtime.evaluate(
                    "typeof AuroraAndroid === 'object' && typeof AuroraAndroid.load === 'function' "
                            + "&& typeof AuroraAndroid.scrollAt === 'function' "
                            + "&& typeof AuroraAndroid.tapAt === 'function' ? 'ready' : 'missing'",
                    "aurora-bridge-check.js", 250));
            String displayListJson = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(html) + ",320,600,'https://aurora.local/')",
                    "load.html.js", 20_000);
            phase("bundled-fixture-complete");
            JSONArray displayList = new JSONArray(displayListJson);
            if (displayList.length() == 0) throw new AssertionError("Aurora returned an empty display list");
            boolean renderedFixtureText = false;
            for (int index = 0; index < displayList.length(); index++) {
                JSONObject command = displayList.getJSONObject(index);
                if ("text".equals(command.optString("op"))
                        && command.optString("text").contains("Aurora")) {
                    renderedFixtureText = true;
                    break;
                }
            }
            if (!renderedFixtureText) {
                throw new AssertionError("Aurora display list did not contain the fixture heading");
            }

            phase("http-fixture-start");
            String networkPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(null,320,600,'http://10.0.2.2:4174/network.html')",
                    "load-local-network.html.js", 20_000);
            phase("http-fixture-loaded");
            JSONArray networkDisplayList = new JSONArray(networkPage);
            boolean renderedNetworkDocument = false;
            boolean renderedLinkedStylesheet = false;
            for (int index = 0; index < networkDisplayList.length(); index++) {
                JSONObject command = networkDisplayList.getJSONObject(index);
                if (!"text".equals(command.optString("op"))) continue;
                String text = command.optString("text");
                if (text.contains("LOCAL_NETWORK_RENDER_OK")) renderedNetworkDocument = true;
                if (text.contains("CSS_RESOURCE_APPLIED")
                        && Color.BLUE == Color.parseColor(command.optString("color"))) {
                    renderedLinkedStylesheet = true;
                }
            }
            if (!renderedNetworkDocument || !renderedLinkedStylesheet) {
                throw new AssertionError("HTTP document or linked CSS did not reach Aurora's display list");
            }
            result.putString("network", "AURORA_HTTP_NAVIGATION_OK document and linked stylesheet");
            runtime.evaluate("AuroraAndroid.close()", "close-network-page.js", 2_000);

            phase("activity-launch-start");
            Intent launch = new Intent().setClassName(
                    "dev.aurora.browser", "dev.aurora.browser.MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            android.app.Activity browserActivity = startActivitySync(launch);
            phase("activity-launch-complete");
            if (browserActivity == null) throw new AssertionError("Aurora Activity did not start");
            EditText address = findView(browserActivity.getWindow().getDecorView(), "Web address", EditText.class);
            Button load = findView(browserActivity.getWindow().getDecorView(),
                    "Load the HTTP or HTTPS address with Aurora", Button.class);
            TextView status = findView(browserActivity.getWindow().getDecorView(), "Aurora status", TextView.class);
            if (address == null || load == null || status == null) {
                throw new AssertionError("Aurora address field, Load button, or status view is missing");
            }
            final String activityUrl = "http://10.0.2.2:4174/network.html";
            phase("activity-navigation-start");
            runOnMainSync(() -> {
                address.setText(activityUrl);
                load.performClick();
            });
            phase("activity-navigation-clicked");
            String activityStatus = "";
            for (int attempt = 0; attempt < 120; attempt++) {
                final String[] currentStatus = new String[1];
                runOnMainSync(() -> currentStatus[0] = status.getText().toString());
                activityStatus = currentStatus[0];
                if (activityStatus.equals("Aurora rendered " + activityUrl)
                        || activityStatus.startsWith("Navigation failed:")) break;
                try {
                    Thread.sleep(250);
                } catch (InterruptedException sleepInterrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError("Interrupted while waiting for Aurora navigation", sleepInterrupted);
                }
            }
            assertEquals("Aurora rendered " + activityUrl, activityStatus);
            phase("activity-navigation-complete");
            result.putString("activity", "AURORA_ACTIVITY_HTTP_NAVIGATION_OK " + activityUrl);

            result.putString("result", "QUICKJS_INSTRUMENTATION_OK");
            result.putString("runtime", "QuickJS-NG JNI loaded Aurora and rendered the bundled HTML and HTTP fixtures");
            phase("complete");
            sendStatus(Activity.RESULT_OK, result);
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            phase("failed: " + failure);
            result.putString("result", "QUICKJS_INSTRUMENTATION_FAILED");
            result.putString("failure", failure.toString());
            sendStatus(Activity.RESULT_CANCELED, result);
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private static void phase(String value) {
        String message = "AURORA_PHASE " + value;
        Log.i("AuroraInstrumentation", message);
        System.out.println(message);
        System.out.flush();
    }

    private static void assertEquals(String expected, String actual) {
        if (!expected.equals(actual)) {
            throw new AssertionError("expected <" + expected + "> but was <" + actual + ">");
        }
    }

    private static String readAsset(Context context, String name) throws IOException {
        try (InputStream input = context.getAssets().open(name);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static <T extends View> T findView(View root, String contentDescription, Class<T> type) {
        if (type.isInstance(root) && root.getContentDescription() != null
                && contentDescription.contentEquals(root.getContentDescription())) {
            return type.cast(root);
        }
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int index = 0; index < group.getChildCount(); index++) {
                T match = findView(group.getChildAt(index), contentDescription, type);
                if (match != null) return match;
            }
        }
        return null;
    }
}
