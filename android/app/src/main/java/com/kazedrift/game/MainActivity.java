package com.kazedrift.game;

import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Arrays;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // the in-game store (Google Play Billing); plugins are registered before the bridge starts
        registerPlugin(BillingPlugin.class);
        super.onCreate(savedInstanceState);
        // let the game draw behind the display cutout (Android 9+; older phones have no such setting)
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        final WebView web = getBridge().getWebView();
        WebSettings ws = web.getSettings();
        ws.setMediaPlaybackRequiresUserGesture(false);
        // the layout is sized for the screen, not for the phone's font-size setting (a large system font
        // pushed the main menu's Settings off the bottom edge)
        ws.setTextZoom(100);
        // the game keeps the screen awake only while driving (window.KazeNative.keepAwake)
        web.addJavascriptInterface(new Native(), "KazeNative");
        // BACK goes to the game first (pause / previous screen); it leaves the app only from the main menu
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript("(function(){try{return window.__kazeBack?window.__kazeBack():'exit'}catch(e){return 'exit'}})()", v -> {
                    if (v == null || v.contains("exit")) moveTaskToBack(true);
                });
            }
        });
        // the steering wheel and the pedals sit at the screen edges: no system back swipe from there
        web.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> excludeEdgeGestures(v));
        hideSystemBars();
    }

    /** Android allows up to 200dp per edge: cover the lower part, where the controls are. */
    private void excludeEdgeGestures(View v) {
        if (Build.VERSION.SDK_INT < 29) return;
        float d = getResources().getDisplayMetrics().density;
        int w = v.getWidth(), h = v.getHeight(), edge = (int) (48 * d), tall = (int) Math.min(h, 200 * d);
        v.setSystemGestureExclusionRects(Arrays.asList(new Rect(0, h - tall, edge, h), new Rect(w - edge, h - tall, w, h)));
    }

    @Override
    public void onPause() {
        // phone call, home button, screen lock: stop the car and the sound right away
        try { getBridge().getWebView().evaluateJavascript("window.__kazePause&&window.__kazePause()", null); } catch (Exception e) { /* view gone */ }
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
        // notification shade, power menu, a dialog over the game
        else try { getBridge().getWebView().evaluateJavascript("window.__kazePause&&window.__kazePause()", null); } catch (Exception e) { /* view gone */ }
    }

    /** Immersive full screen: status and navigation bars hidden, swipe to reveal temporarily. */
    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    private class Native {
        @JavascriptInterface
        public void keepAwake(final boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void exit() { runOnUiThread(() -> moveTaskToBack(true)); }
    }
}
