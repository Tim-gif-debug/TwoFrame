package com.comicbookhistorians.twoframe;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Saves finished videos and other files, and keeps the screen on while a video is being made. */
@CapacitorPlugin(name = "TFNative", permissions = @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }))
public class TFNativePlugin extends Plugin {

    private static class Item { File file; String name; String mime; }

    private final Map<String, Item> items = new ConcurrentHashMap<>();
    private final ExecutorService disk = Executors.newSingleThreadExecutor();

    private File folder() { return new File(getContext().getCacheDir(), "saving"); }

    @Override
    public void load() {
        // Anything left behind by an earlier run that was closed half way.
        disk.execute(() -> { File[] old = folder().listFiles(); if (old != null) for (File f : old) f.delete(); });
    }

    @PluginMethod
    public void fileBegin(PluginCall call) {
        disk.execute(() -> {
            try {
                Item it = new Item();
                it.name = clean(call.getString("name", "Maximum"));
                it.mime = call.getString("mime", "application/octet-stream");
                File dir = folder();
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no working folder");
                String id = UUID.randomUUID().toString();
                it.file = new File(dir, id);
                if (!it.file.createNewFile()) throw new IOException("no working file");
                items.put(id, it);
                call.resolve(new JSObject().put("id", id));
            } catch (Exception e) { call.reject("Could not start the file: " + e.getMessage()); }
        });
    }

    @PluginMethod
    public void fileAppend(PluginCall call) {
        Item it = items.get(String.valueOf(call.getString("id")));
        String data = call.getString("data");
        if (it == null || data == null) { call.reject("Bad file piece."); return; }
        disk.execute(() -> {
            try (OutputStream out = new FileOutputStream(it.file, true)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            } catch (Exception e) { call.reject("Could not write the file: " + e.getMessage()); return; }
            call.resolve();
        });
    }

    @PluginMethod
    public void fileDrop(PluginCall call) {
        Item it = items.remove(String.valueOf(call.getString("id")));
        if (it != null) disk.execute(() -> it.file.delete());
        call.resolve();
    }

    @PluginMethod
    public void fileFinish(PluginCall call) {
        Item it = items.get(String.valueOf(call.getString("id")));
        if (it == null) { call.reject("Unknown file."); return; }
        if ("gallery".equals(call.getString("to"))) {
            // Android 9 and older ask for permission before an app may add to the gallery.
            if (Build.VERSION.SDK_INT < 29 && getPermissionState("storage") != PermissionState.GRANTED) { requestPermissionForAlias("storage", call, "storageAnswer"); return; }
            disk.execute(() -> toGallery(call, it));
        } else {
            Intent ask = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            ask.addCategory(Intent.CATEGORY_OPENABLE);
            ask.setType(it.mime);
            ask.putExtra(Intent.EXTRA_TITLE, it.name);
            try { startActivityForResult(call, ask, "placePicked"); } catch (Exception e) { done(call, it); call.reject("This device has no place to save files: " + e.getMessage()); }
        }
    }

    @PermissionCallback
    private void storageAnswer(PluginCall call) {
        if (call == null) return;
        Item it = items.get(String.valueOf(call.getString("id")));
        if (it == null) { call.reject("Unknown file."); return; }
        if (getPermissionState("storage") == PermissionState.GRANTED) disk.execute(() -> toGallery(call, it));
        else { done(call, it); call.reject("Maximum needs permission to add the video to your gallery."); }
    }

    @ActivityCallback
    private void placePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Item it = items.get(String.valueOf(call.getString("id")));
        if (it == null) { call.reject("Unknown file."); return; }
        Intent back = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || back == null || back.getData() == null) { done(call, it); call.resolve(new JSObject().put("result", "cancelled")); return; }
        Uri to = back.getData();
        disk.execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(to, "w")) {
                copy(it.file, out);
            } catch (Exception e) { done(call, it); call.reject("Could not save the file: " + e.getMessage()); return; }
            done(call, it);
            call.resolve(new JSObject().put("result", "file"));
        });
    }

    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    private void toGallery(PluginCall call, Item it) {
        boolean video = it.mime.startsWith("video/");
        String place = (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES);
        try {
            String at;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver r = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, it.name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, it.mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, place + "/Maximum");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri into = r.insert(video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                if (into == null) throw new IOException("the gallery did not accept the file");
                try (OutputStream out = r.openOutputStream(into, "w")) { copy(it.file, out); }
                catch (Exception e) { r.delete(into, null, null); throw e; }
                ContentValues ready = new ContentValues();
                ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
                r.update(into, ready, null, null);
                at = into.toString();
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(place), "Maximum");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("the gallery folder could not be made");
                int dot = it.name.lastIndexOf('.');
                String a = dot > 0 ? it.name.substring(0, dot) : it.name, b = dot > 0 ? it.name.substring(dot) : "";
                File out = new File(dir, it.name);
                for (int n = 1; out.exists(); n++) out = new File(dir, a + " (" + n + ")" + b);
                try (OutputStream o = new FileOutputStream(out)) { copy(it.file, o); } catch (Exception e) { out.delete(); throw e; }
                MediaScannerConnection.scanFile(getContext(), new String[] { out.getPath() }, new String[] { it.mime }, null);
                at = out.getPath();
            }
            done(call, it);
            call.resolve(new JSObject().put("result", "gallery").put("at", at));
        } catch (Exception e) { done(call, it); call.reject("Could not save to the gallery: " + e.getMessage()); }
    }

    private void done(PluginCall call, Item it) { items.remove(String.valueOf(call.getString("id"))); it.file.delete(); }

    private static void copy(File from, OutputStream out) throws IOException {
        if (out == null) throw new IOException("the place could not be opened");
        byte[] buf = new byte[1 << 18];
        try (InputStream in = new FileInputStream(from)) { for (int n; (n = in.read(buf)) > 0;) out.write(buf, 0, n); }
        out.flush();
    }

    private static String clean(String s) {
        String n = s.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").trim();
        return n.isEmpty() ? "Maximum" : n;
    }
}
