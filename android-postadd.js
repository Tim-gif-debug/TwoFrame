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
