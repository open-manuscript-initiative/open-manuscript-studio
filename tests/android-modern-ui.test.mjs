import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  ANDROID_KOTLIN_VERSION,
  ANDROID_NDK_VERSION,
  ANDROID_UI_DEPENDENCIES,
  configureAndroidModernUi,
  patchAndroidActivity,
  patchAndroidDependencies,
  patchAndroidKotlinVersion,
  patchAndroidNdkVersion,
  patchAndroidNativeDebugSymbols,
  patchAndroidTheme,
  patchTauriDebugSymbolScoping,
  patchGradleDownloadPolicy,
} from '../scripts/configure-android-modern-ui.mjs';

const generatedBuildGradle = `android {
    buildTypes {
        getByName("debug") {
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            isMinifyEnabled = true
        }
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
}
`;

const generatedRootBuildGradle = `buildscript {
    dependencies {
        classpath("com.android.tools.build:gradle:8.11.0")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25")
    }
}
`;
const generatedActivity = `package org.openmanuscript.studio

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }
}
`;
const generatedModernActivity = `package org.openmanuscript.studio

import android.os.Build
import android.view.WindowManager
import androidx.core.view.WindowCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val attributes = window.attributes
      attributes.layoutInDisplayCutoutMode =
          WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      window.attributes = attributes
    }
    super.onCreate(savedInstanceState)
  }
}
`;
const generatedTheme = `<resources>
    <style name="Theme.omi_studio" parent="Theme.MaterialComponents.DayNight.NoActionBar">
    </style>
</resources>
`;

test('Android dependency patch pins Android 15-compatible stable UI libraries', () => {
  const patched = patchAndroidDependencies(generatedBuildGradle);
  for (const [coordinate, version] of Object.entries(ANDROID_UI_DEPENDENCIES)) {
    assert.match(patched, new RegExp(`${coordinate.replaceAll('.', '\\.')}[: ]?${version.replaceAll('.', '\\.')}`));
  }
  assert.doesNotMatch(patched, /appcompat:1\.7\.1/);
  assert.doesNotMatch(patched, /activity-ktx:1\.10\.1/);
  assert.doesNotMatch(patched, /material:1\.12\.0/);
  assert.doesNotMatch(patched, /com\.google\.android\.material:material/);
  assert.equal(patchAndroidDependencies(patched), patched);
});

test('Android NDK patch pins the generated application module idempotently', () => {
  const patched = patchAndroidNdkVersion(generatedBuildGradle);
  assert.match(
    patched,
    new RegExp(`ndkVersion\\s*=\\s*"${ANDROID_NDK_VERSION.replaceAll('.', '\\.')}"`),
  );
  assert.equal(patchAndroidNdkVersion(patched), patched);

  const stale = generatedBuildGradle.replace(
    'android {',
    'android {\n    ndkVersion = "26.3.11579264"',
  );
  const updated = patchAndroidNdkVersion(stale);
  assert.match(updated, new RegExp(`ndkVersion\\s*=\\s*"${ANDROID_NDK_VERSION.replaceAll('.', '\\.')}"`));
  assert.doesNotMatch(updated, /ndkVersion\s*=\s*"26\.3\.11579264"/);
});

test('Tauri keepDebugSymbols is scoped to debug variants only', () => {
  const patched = patchTauriDebugSymbolScoping(generatedBuildGradle);
  assert.match(patched, /androidComponents\s*\{/);
  assert.match(patched, /withBuildType\("debug"\)/);
  assert.match(patched, /variant\.packaging\.jniLibs\.keepDebugSymbols\.add\(it\)/);
  assert.doesNotMatch(patched, /^\s*jniLibs\.keepDebugSymbols\.add\(/m);
  assert.equal(patchTauriDebugSymbolScoping(patched), patched);
});

test('Android native debug symbol patch enables full release symbols idempotently', () => {
  const patched = patchAndroidNativeDebugSymbols(generatedBuildGradle);
  assert.match(patched, /debugSymbolLevel\s*=\s*"FULL"/);
  assert.equal(patchAndroidNativeDebugSymbols(patched), patched);
});

test('Android Activity patch uses non-deprecated edge-to-edge APIs', () => {
  const patched = patchAndroidActivity(generatedActivity);
  assert.match(patched, /androidx\.core\.view\.WindowCompat/);
  assert.match(patched, /LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS/);
  assert.match(patched, /WindowInsetsCompat\.Type\.systemBars\(\)/);
  assert.match(patched, /WindowInsetsCompat\.Type\.displayCutout\(\)/);
  assert.match(patched, /contentPaddingTop \+ safeAreaInsets\.top/);
  assert.match(patched, /contentPaddingLeft \+ safeAreaInsets\.left/);
  assert.match(patched, /content\.setBackgroundColor\(Color\.rgb/);
  assert.match(patched, /contentPaddingBottom \+ safeAreaInsets\.bottom/);
  assert.doesNotMatch(patched, /window\.(?:statusBarColor|navigationBarColor|isStatusBarContrastEnforced)/);
  assert.match(patched, /WindowInsetsCompat\.Builder\(insets\)/);
  assert.doesNotMatch(patched, /androidx\.activity\.enableEdgeToEdge/);
  assert.doesNotMatch(patched, /LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES/);
  assert.doesNotMatch(patched, /enableEdgeToEdge\(\)/);
  assert.ok(
    patched.indexOf('super.onCreate(savedInstanceState)') < patched.indexOf('val content = findViewById'),
    'the Android content view must exist before attaching the system inset listener',
  );
  assert.equal(patchAndroidActivity(patched), patched);
  const obsoleteBarSetup = `    window.statusBarColor = Color.rgb(255, 254, 250)
    window.navigationBarColor = Color.rgb(255, 254, 250)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isStatusBarContrastEnforced = false
      window.isNavigationBarContrastEnforced = false
    }
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = true
      isAppearanceLightNavigationBars = true
    }
    val content = findViewById<View>(android.R.id.content)
    val contentPaddingBottom = content.paddingBottom
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val navigationBarBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
      view.setPadding(view.paddingLeft, view.paddingTop, view.paddingRight, contentPaddingBottom + navigationBarBottom)
      WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.NONE)
        .build()
    }
    ViewCompat.requestApplyInsets(content)`;
  const modernStart = patched.indexOf('    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)');
  const modernEnd = patched.indexOf('    ViewCompat.requestApplyInsets(content)') +
    '    ViewCompat.requestApplyInsets(content)'.length;
  const previouslyGenerated = patched.slice(0, modernStart) + obsoleteBarSetup + patched.slice(modernEnd);
  const migrated = patchAndroidActivity(previouslyGenerated);
  assert.equal(migrated, patched, 'existing generated Android projects must migrate in place');
  assert.equal(patchAndroidActivity(migrated), migrated);
  const requestInsets = '    ViewCompat.requestApplyInsets(content)';
  const contentStart = patched.indexOf('    val content = findViewById');
  const insetsEnd = patched.indexOf(requestInsets, contentStart) + requestInsets.length;
  const insetsBlock = patched.slice(contentStart, insetsEnd);
  const withoutInsets = patched.slice(0, contentStart) + patched.slice(insetsEnd);
  const superIndex = withoutInsets.indexOf('    super.onCreate(savedInstanceState)');
  const oldOrdering =
    withoutInsets.slice(0, superIndex) +
    insetsBlock +
    '\n' +
    withoutInsets.slice(superIndex);
  const repairedOrdering = patchAndroidActivity(oldOrdering);
  assert.ok(
    repairedOrdering.indexOf('super.onCreate(savedInstanceState)') <
      repairedOrdering.indexOf('val content = findViewById'),
  );
  assert.equal(patchAndroidActivity(repairedOrdering), repairedOrdering);
  const upgraded = patchAndroidActivity(generatedModernActivity);
  assert.match(upgraded, /import androidx\.core\.view\.ViewCompat/);
  assert.match(upgraded, /ViewCompat\.requestApplyInsets\(content\)/);
  assert.equal(patchAndroidActivity(upgraded), upgraded);
});
test('Kotlin compiler patch aligns the generated template with modern AndroidX metadata', () => {
  const patched = patchAndroidKotlinVersion(generatedRootBuildGradle);
  assert.match(
    patched,
    new RegExp(`kotlin-gradle-plugin:${ANDROID_KOTLIN_VERSION.replaceAll('.', '\\.')}`),
  );
  assert.doesNotMatch(patched, /kotlin-gradle-plugin:1\.9\.25/);
  assert.equal(patchAndroidKotlinVersion(patched), patched);

  const newerTemplate = generatedRootBuildGradle.replace('1.9.25', '2.2.10');
  assert.equal(patchAndroidKotlinVersion(newerTemplate), newerTemplate);
});
test('Android theme patch migrates generated Tauri theme to AppCompat', () => {
  const patched = patchAndroidTheme(generatedTheme);
  assert.match(patched, /Theme\.AppCompat\.DayNight\.NoActionBar/);
  assert.doesNotMatch(patched, /Theme\.MaterialComponents\.DayNight\.NoActionBar/);
  assert.equal(patchAndroidTheme(patched), patched);
});

test('Android theme patch supports the Material 3 theme from Tauri 2.12', () => {
  const material3Theme = generatedTheme.replace(
    'Theme.MaterialComponents.DayNight.NoActionBar',
    'Theme.Material3.DayNight.NoActionBar',
  );
  const patched = patchAndroidTheme(material3Theme);
  assert.match(patched, /Theme\.AppCompat\.DayNight\.NoActionBar/);
  assert.doesNotMatch(patched, /Theme\.Material3\.DayNight\.NoActionBar/);
  assert.equal(patchAndroidTheme(patched), patched);
});

test('Android modern UI configuration patches a generated project idempotently', () => {
  const root = mkdtempSync(join(tmpdir(), 'omi-android-modern-ui-'));
  try {
    const app = join(root, 'app');
    const day = join(app, 'src/main/res/values');
    const night = join(app, 'src/main/res/values-night');
    const activityPath = join(app, 'src/main/java/org/openmanuscript/studio/MainActivity.kt');
    mkdirSync(day, { recursive: true });
    mkdirSync(night, { recursive: true });
    mkdirSync(join(activityPath, '..'), { recursive: true });
    mkdirSync(join(root, 'gradle/wrapper'), { recursive: true });
    writeFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'),
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.6.1-bin.zip\nnetworkTimeout=10000\nvalidateDistributionUrl=true\n');
    writeFileSync(join(root, 'build.gradle.kts'), generatedRootBuildGradle);
    const manifest = join(app, 'src/main/AndroidManifest.xml');
    writeFileSync(manifest, '<manifest><application><activity android:name=".MainActivity" android:configChanges="orientation|screenSize"/></application></manifest>');
    writeFileSync(activityPath, generatedActivity);
    writeFileSync(join(app, 'build.gradle.kts'), generatedBuildGradle);
    writeFileSync(join(day, 'themes.xml'), generatedTheme);
    writeFileSync(join(night, 'themes.xml'), generatedTheme);

    configureAndroidModernUi(root);
    const rootOnce = readFileSync(join(root, 'build.gradle.kts'), 'utf8');
    const wrapperOnce = readFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8');
    const activityOnce = readFileSync(activityPath, 'utf8');
    const once = readFileSync(join(app, 'build.gradle.kts'), 'utf8');
    const dayOnce = readFileSync(join(day, 'themes.xml'), 'utf8');
    configureAndroidModernUi(root);

    assert.equal(readFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8'), wrapperOnce);
    assert.match(readFileSync(manifest, 'utf8'), /android:configChanges="orientation\|screenSize\|density"/);
    assert.match(wrapperOnce, /^networkTimeout=60000$/m);
    assert.match(wrapperOnce, /^retries=3$/m);
    assert.match(wrapperOnce, /^retryBackOffMs=1000$/m);
    assert.equal(readFileSync(join(root, 'build.gradle.kts'), 'utf8'), rootOnce);
    assert.equal(readFileSync(activityPath, 'utf8'), activityOnce);
    assert.match(activityOnce, /WindowCompat\.setDecorFitsSystemWindows/);
    assert.doesNotMatch(activityOnce, /enableEdgeToEdge\(\)/);
    assert.match(rootOnce, /kotlin-gradle-plugin:2\.1\.20/);
    assert.equal(readFileSync(join(app, 'build.gradle.kts'), 'utf8'), once);
    assert.match(once, new RegExp(`ndkVersion\\s*=\\s*"${ANDROID_NDK_VERSION.replaceAll('.', '\\.')}"`));
    assert.match(once, /debugSymbolLevel\s*=\s*"FULL"/);
    assert.match(once, /withBuildType\("debug"\)/);
    assert.match(once, /variant\.packaging\.jniLibs\.keepDebugSymbols\.add\(it\)/);
    assert.doesNotMatch(once, /^\s*jniLibs\.keepDebugSymbols\.add\(/m);
    assert.equal(readFileSync(join(day, 'themes.xml'), 'utf8'), dayOnce);
    assert.match(dayOnce, /Theme\.AppCompat\.DayNight.NoActionBar/);
    assert.match(readFileSync(join(night, 'themes.xml'), 'utf8'), /Theme\.AppCompat\.DayNight\.NoActionBar/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Gradle download policy preserves the trusted distribution, checksum and validation', () => {
  for (const newline of ['\n', '\r\n']) {
    const source = ['distributionUrl=https\\://services.gradle.org/distributions/gradle-9.6.1-bin.zip',
      'distributionSha256Sum=synthetic-checksum', 'validateDistributionUrl=true',
      'networkTimeout=10000', 'retries=0', 'retryBackOffMs=500', ''].join(newline);
    const patched = patchGradleDownloadPolicy(source);
    for (const line of source.split(/\r?\n/).slice(0, 3)) assert.ok(patched.includes(line));
    assert.match(patched, /^networkTimeout=60000$/m);
    assert.match(patched, /^retries=3$/m);
    assert.equal(patchGradleDownloadPolicy(patched), patched);
  }
});

test('Android activity patch fails closed when the Tauri template changes unexpectedly', () => {
  assert.throws(
    () => patchAndroidActivity(generatedActivity.replace('enableEdgeToEdge()', 'legacyFullscreenSetup()')),
    /Expected generated Tauri edge-to-edge Activity is missing/,
  );
});

test('Android dependency patch fails closed when the Tauri template changes unexpectedly', () => {
  assert.throws(
    () => patchAndroidDependencies('dependencies { implementation("androidx.appcompat:appcompat:1.7.1") }'),
    /Expected generated Android dependency is missing/,
  );
});
