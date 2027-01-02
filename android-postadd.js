// Runs once after `npx cap add android`: signing with the key Codemagic holds, version numbers, name,
// permissions for the camera and microphone, and the app's own save helper.
const fs = require('fs'), path = require('path');
const here = path.join(__dirname, '..'), root = path.join(here, 'android'), main = path.join(root, 'app', 'src', 'main');
const edit = (file, fn) => { const s = fs.readFileSync(file, 'utf8'), n = fn(s); fs.writeFileSync(file, n); return n; };
const must = (ok, what) => { if (!ok) { console.error('Android set-up failed: ' + what); process.exit(1); } };

const g = edit(path.join(root, 'app', 'build.gradle'), (s) => s
  .replace(/android \{\n/, `android {
    signingConfigs {
        release {
            if (System.getenv("CM_KEYSTORE_PATH")) {
                storeFile file(System.getenv("CM_KEYSTORE_PATH"))
                storePassword System.getenv("CM_KEYSTORE_PASSWORD")
                keyAlias System.getenv("CM_KEY_ALIAS")
                keyPassword System.getenv("CM_KEY_PASSWORD")
            }
        }
    }
`)
  .replace(/release \{\n\s+minifyEnabled (?:true|false)/, 'release {\n            signingConfig signingConfigs.release\n            minifyEnabled false')
  .replace(/versionCode \d+/, 'versionCode (project.hasProperty("versionCode") ? project.property("versionCode").toInteger() : 1)')
  .replace(/versionName "[^"]*"/, 'versionName (project.hasProperty("versionName") ? project.property("versionName") : "1.2")'));
must(g.includes('signingConfig signingConfigs.release') && g.includes('project.property("versionCode")') && g.includes('project.property("versionName")'), 'build.gradle was not patched');

const m = edit(path.join(main, 'AndroidManifest.xml'), (s) => {
  if (!s.includes('screenOrientation')) s = s.replace('<activity', '<activity\n            android:screenOrientation="portrait"');
  const add = `
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />
    <uses-feature android:name="android.hardware.screen.portrait" android:required="false" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
`;
  return s.includes('RECORD_AUDIO') ? s : s.replace('</manifest>', add + '</manifest>');
});
must(m.includes('RECORD_AUDIO') && m.includes('screenOrientation'), 'AndroidManifest.xml was not patched');

const name = process.env.ANDROID_APP_NAME || 'Maximum Video Editor';
edit(path.join(main, 'res', 'values', 'strings.xml'), (s) => s.replace(/(<string name="(?:app_name|title_activity_main)">)[^<]*/g, '$1' + name));

const java = path.join(main, 'java', 'com', 'comicbookhistorians', 'twoframe');
must(fs.existsSync(path.join(java, 'MainActivity.java')), 'the app package is not com.comicbookhistorians.twoframe');
for (const f of ['MainActivity.java', 'TFNativePlugin.java']) { const from = [path.join(here, f), path.join(here, 'android-app', f)].find((x) => fs.existsSync(x)); must(from, f + ' is missing from the repository'); fs.copyFileSync(from, path.join(java, f)); }
console.log('Android project ready: signing, versions, permissions, save helper, back button.');

{
  const ageGradle = path.join(root, 'app', 'build.gradle'); let gradle;
// 4. Age range request (California Digital Age Assurance Act). The app asks Google Play
// for the age range only where Play says sharing is mandatory. Nothing is saved or sent.
const AGE_DEP = "implementation 'com.google.android.play:age-signals:0.0.6'";
gradle = fs.readFileSync(ageGradle, 'utf8');
if (!gradle.includes('play:age-signals')) {
  gradle = gradle.replace(/\ndependencies \{\n/, '\ndependencies {\n    ' + AGE_DEP + '\n');
  if (!gradle.includes('play:age-signals')) throw new Error('Age signals: no dependencies block in app/build.gradle');
  fs.writeFileSync(ageGradle, gradle);
}
const javaRoot = path.join(root, 'app', 'src', 'main', 'java');
const findMain = dir => fs.readdirSync(dir, { withFileTypes: true }).map(e => e.isDirectory() ? findMain(path.join(dir, e.name)) : e.name === 'MainActivity.java' ? path.join(dir, e.name) : null).find(Boolean);
const mainPath = findMain(javaRoot);
if (!mainPath) throw new Error('Age signals: MainActivity.java not found');
let main = fs.readFileSync(mainPath, 'utf8');
if (!main.includes('AgeRange.ask')) {
  const pkg = main.match(/package ([\w.]+);/)[1];
  fs.writeFileSync(path.join(path.dirname(mainPath), 'AgeRange.java'), `package ${pkg};

import android.app.Activity;
import com.google.android.play.agesignals.AgeSignalsAccessRequest;
import com.google.android.play.agesignals.AgeSignalsManager;
import com.google.android.play.agesignals.AgeSignalsManagerFactory;
import com.google.android.play.agesignals.AgeSignalsRequest;
import com.google.android.play.agesignals.ApplicableAgeFeaturesRequest;
import com.google.android.play.agesignals.model.AgeSignalsStatus;
import com.google.android.play.agesignals.model.ApplicableAgeFeature;

/**
 * Asks Google Play for the age range where Play reports that the law requires it.
 * Runs each time the app comes to the front until it gets an answer. Nothing is saved, logged or sent.
 */
final class AgeRange {
    private static boolean busy;
    private static boolean done;

    private AgeRange() {}

    static void ask(Activity activity) {
        if (busy || done) return;
        busy = true;
        try {
            AgeSignalsManager m = AgeSignalsManagerFactory.create(activity.getApplicationContext());
            m.getApplicableAgeFeatures(ApplicableAgeFeaturesRequest.builder().build())
                .addOnSuccessListener(f -> {
                    boolean required = f.features() != null && f.features().contains(ApplicableAgeFeature.MANDATORY_SHARING);
                    if (!required) {
                        busy = false;
                        done = true;
                    } else if (activity.isFinishing() || activity.isDestroyed()) {
                        busy = false;
                    } else {
                        request(activity, m);
                    }
                })
                .addOnFailureListener(e -> busy = false);
        } catch (Throwable t) {
            busy = false;
        }
    }

    private static void request(Activity activity, AgeSignalsManager m) {
        try {
            m.requestAgeSignalsAccess(AgeSignalsAccessRequest.builder().setActivity(activity).build())
                .addOnSuccessListener(a -> {
                    Integer status = a.ageSignalsStatus();
                    if (status == null || status != AgeSignalsStatus.SHARED) {
                        busy = false;
                        done = true;
                        return;
                    }
                    check(m);
                })
                .addOnFailureListener(e -> busy = false);
        } catch (Throwable t) {
            busy = false;
        }
    }

    private static void check(AgeSignalsManager m) {
        try {
            m.checkAgeSignals(AgeSignalsRequest.builder().build())
                .addOnSuccessListener(r -> {
                    busy = false;
                    done = true;
                })
                .addOnFailureListener(e -> busy = false);
        } catch (Throwable t) {
            busy = false;
        }
    }
}
`);
  const before = main;
  if (/void onResume\(/.test(main)) main = main.replace(/(super\.onResume\(\);)/, '$1\n        AgeRange.ask(this);');
  else main = main.replace(/class MainActivity extends BridgeActivity\s*\{/, `class MainActivity extends BridgeActivity {
    @Override
    public void onResume() {
        super.onResume();
        AgeRange.ask(this);
    }
`);
  if (main === before) throw new Error('Age signals: MainActivity.java has a shape this script does not know');
  fs.writeFileSync(mainPath, main);
}
console.log('Age range request added.');
}
