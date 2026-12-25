package com.comicbookhistorians.twoframe;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private static long firstLoss = 0;
    private static int losses = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TFNativePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.BLACK);
        // Phones stay upright, like the iPhone app. Tablets may turn, which gives them the wide layout.
        if (getResources().getConfiguration().smallestScreenWidthDp >= 600) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
        // If Android stops the web engine to get memory back, open the editor again instead of closing. Projects save themselves as you go.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                long now = SystemClock.elapsedRealtime();
                if (now - firstLoss > 60000) { firstLoss = now; losses = 0; }
                // Three times in a minute means reopening does not help, so close normally.
                boolean again = ++losses <= 3;
                runOnUiThread(() -> { if (again) recreate(); else finish(); });
                return true;
            }
        });
        // The back button closes what is open in the editor first. With nothing open, the app goes to the background and stays as it was.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null || getBridge().getWebView() == null) { moveTaskToBack(true); return; }
                getBridge().getWebView().evaluateJavascript("window.tfAndroidBack ? String(window.tfAndroidBack()) : 'false'", (r) -> { if (r == null || !r.contains("true")) moveTaskToBack(true); });
            }
        });
    }
}
