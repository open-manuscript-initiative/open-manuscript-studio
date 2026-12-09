import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ANDROID_UI_DEPENDENCIES = Object.freeze({
  'androidx.appcompat:appcompat': '1.8.0',
  'androidx.activity:activity-ktx': '1.13.0',
});

export const ANDROID_KOTLIN_VERSION = '2.1.20';
export const ANDROID_NDK_VERSION = '27.3.13750724';

export function patchGradleDownloadPolicy(source) {
  // Keep the generated distribution URL, checksum and validation settings intact.
  let result = source;
  for (const [key, value] of Object.entries({ networkTimeout: 60000, retries: 3, retryBackOffMs: 1000 })) {
    const pattern = new RegExp(`^${key}\\s*[=:].*$`, 'gm');
    result = pattern.test(result)
      ? result.replace(pattern, `${key}=${value}`)
      : `${result.trimEnd()}\n${key}=${value}\n`;
  }
  return result;
}

export const ANDROID_REMOVED_UI_DEPENDENCIES = Object.freeze([
  'com.google.android.material:material',
]);

const TAURI_DEBUG_SYMBOL_GLOBS = Object.freeze([
  '*/arm64-v8a/*.so',
  '*/armeabi-v7a/*.so',
  '*/x86/*.so',
  '*/x86_64/*.so',
]);
const DEBUG_SYMBOL_SCOPE_MARKER = '// OMI: scope Tauri keepDebugSymbols to debug variants only';

const GENERATED_TAURI_THEMES = Object.freeze([
  'Theme.MaterialComponents.DayNight.NoActionBar',
  'Theme.Material3.DayNight.NoActionBar',
]);
const MODERN_THEME = 'Theme.AppCompat.DayNight.NoActionBar';
const LEGACY_ACTIVITY_IMPORT = 'import androidx.activity.enableEdgeToEdge';
const MODERN_ACTIVITY_IMPORT = `import android.os.Build
import android.graphics.Color
import android.view.WindowManager
import android.view.View
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat`;
const LEGACY_ACTIVITY_CALL = '    enableEdgeToEdge()';
const MODERN_ACTIVITY_CALL = `    WindowCompat.setDecorFitsSystemWindows(window, false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val attributes = window.attributes
      attributes.layoutInDisplayCutoutMode =
          WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      window.attributes = attributes
    }`;
const ANDROID_CONTENT_INSETS_CALL = `    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.rgb(255, 254, 250))
    val contentPaddingLeft = content.paddingLeft
    val contentPaddingTop = content.paddingTop
    val contentPaddingRight = content.paddingRight
    val contentPaddingBottom = content.paddingBottom
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val safeAreaInsets = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      view.setPadding(
        contentPaddingLeft + safeAreaInsets.left,
        contentPaddingTop + safeAreaInsets.top,
        contentPaddingRight + safeAreaInsets.right,
        contentPaddingBottom + safeAreaInsets.bottom
      )
      WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.NONE)
        .setInsets(WindowInsetsCompat.Type.displayCutout(), Insets.NONE)
        .build()
    }
    ViewCompat.requestApplyInsets(content)`;
const ANDROID_SYSTEM_BARS_CALL = `    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = true
      isAppearanceLightNavigationBars = true
    }`;
const ANDROID_INSETS_CALL = `${ANDROID_SYSTEM_BARS_CALL}\n${ANDROID_CONTENT_INSETS_CALL}`;
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compareVersions(left, right) {
  const parse = (value) =>
    value
      .split(/[.-]/, 3)
      .map((part) => Number.parseInt(part, 10) || 0);

  const leftParts = parse(left);
  const rightParts = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if ((leftParts[index] ?? 0) !== (rightParts[index] ?? 0)) {
      return (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    }
  }
  return 0;
}

export function patchAndroidKotlinVersion(source) {
  const pattern =
    /(classpath\(\s*["']org\.jetbrains\.kotlin:kotlin-gradle-plugin:)([^"']+)(["']\s*\))/;
  const match = source.match(pattern);

  if (!match) {
    throw new Error('Expected generated Kotlin Gradle plugin declaration is missing.');
  }

  if (compareVersions(match[2], ANDROID_KOTLIN_VERSION) >= 0) {
    return source;
  }

  return source.replace(pattern, `$1${ANDROID_KOTLIN_VERSION}$3`);
}

export function patchAndroidNdkVersion(source) {
  const declarationPattern = /(^[ \t]*ndkVersion\s*=\s*)["'][^"']+["']/m;
  if (declarationPattern.test(source)) {
    return source.replace(declarationPattern, `$1"${ANDROID_NDK_VERSION}"`);
  }

  const androidBlockPattern = /^android\s*\{\s*$/m;
  if (!androidBlockPattern.test(source)) {
    throw new Error('Expected generated Android application block is missing.');
  }

  return source.replace(
    androidBlockPattern,
    `$&\n    ndkVersion = "${ANDROID_NDK_VERSION}"`,
  );
}

export function patchAndroidActivity(source) {
  const superCall = '    super.onCreate(savedInstanceState)';
  const insetsStart = source.indexOf('    val content = findViewById<View>(android.R.id.content)');
  const requestInsets = '    ViewCompat.requestApplyInsets(content)';

  // Upgrade already-generated Android projects without leaving deprecated bar
  // setters or registering duplicate insets listeners on repeated builds.
  const deprecatedBarsStart = source.indexOf('    window.statusBarColor = Color.rgb(255, 254, 250)');
  if (deprecatedBarsStart !== -1) {
    const deprecatedInsetsEnd = source.indexOf(requestInsets, deprecatedBarsStart);
    if (deprecatedInsetsEnd === -1) {
      throw new Error('Expected existing Android edge-to-edge setup is incomplete.');
    }
    return patchAndroidActivity(
      source.slice(0, deprecatedBarsStart) +
        ANDROID_INSETS_CALL +
        source.slice(deprecatedInsetsEnd + requestInsets.length),
    );
  }
  if (source.includes(ANDROID_INSETS_CALL)) {
    const superIndex = source.indexOf(superCall);
    const insetsEnd = source.indexOf(requestInsets, insetsStart) + requestInsets.length;
    if (superIndex < 0 || insetsStart < 0 || insetsEnd < requestInsets.length) {
      throw new Error('Expected generated Android insets setup is incomplete.');
    }
    if (insetsStart > superIndex) return source;

    const insetsBlock = source.slice(insetsStart, insetsEnd);
    const withoutInsets = source.slice(0, insetsStart) + source.slice(insetsEnd);
    const updatedSuperIndex = withoutInsets.indexOf(superCall);
    return (
      withoutInsets.slice(0, updatedSuperIndex + superCall.length) +
      '\n' +
      insetsBlock +
      withoutInsets.slice(updatedSuperIndex + superCall.length)
    );
  }

  let result = source;
  if (result.includes(LEGACY_ACTIVITY_IMPORT)) {
    result = result.replace(LEGACY_ACTIVITY_IMPORT, MODERN_ACTIVITY_IMPORT);
  } else if (result.includes('import androidx.core.view.WindowCompat')) {
    const requiredImports = [
      'import android.graphics.Color',
      'import android.view.View',
      'import androidx.core.graphics.Insets',
      'import androidx.core.view.ViewCompat',
      'import androidx.core.view.WindowInsetsCompat',
      'import androidx.core.view.WindowInsetsControllerCompat',
    ];
    for (const importLine of requiredImports) {
      if (!result.includes(importLine)) {
        result = result.replace(
          'import androidx.core.view.WindowCompat',
          `${importLine}\nimport androidx.core.view.WindowCompat`,
        );
      }
    }
  } else if (!result.includes(MODERN_ACTIVITY_IMPORT)) {
    throw new Error('Expected generated Tauri edge-to-edge Activity is missing.');
  }

  if (!result.includes(MODERN_ACTIVITY_CALL)) {
    if (!result.includes(LEGACY_ACTIVITY_CALL)) {
      throw new Error('Expected generated Tauri edge-to-edge Activity is missing.');
    }
    result = result.replace(LEGACY_ACTIVITY_CALL, MODERN_ACTIVITY_CALL);
  }
  if (!result.includes(MODERN_ACTIVITY_CALL)) {
    throw new Error('Expected generated Tauri edge-to-edge Activity is missing.');
  }

  // Upgrade projects previously patched by this script without duplicating the
  // content view or registering a second window-insets listener.
  if (result.includes(ANDROID_CONTENT_INSETS_CALL)) {
    result = result
      .split(ANDROID_SYSTEM_BARS_CALL).join('')
      .split(ANDROID_CONTENT_INSETS_CALL).join('');
    if (!result.includes(superCall)) {
      throw new Error('Expected generated Android Activity onCreate call is missing.');
    }
    return result.replace(superCall, `${superCall}\n${ANDROID_INSETS_CALL}`);
  }

  if (!result.includes(superCall)) {
    throw new Error('Expected generated Android Activity onCreate call is missing.');
  }
  return result.replace(superCall, `${superCall}\n${ANDROID_INSETS_CALL}`);
}
export function patchAndroidDependencies(source) {
  let result = source;
  for (const [coordinate, version] of Object.entries(ANDROID_UI_DEPENDENCIES)) {
    const pattern = new RegExp(
      'implementation\\("' + escapeRegExp(coordinate) + ':[^"]+"\\)',
    );
    if (!pattern.test(result)) {
      throw new Error(`Expected generated Android dependency is missing: ${coordinate}`);
    }
    result = result.replace(
      pattern,
      'implementation("' + coordinate + ':' + version + '")',
    );
  }
  for (const coordinate of ANDROID_REMOVED_UI_DEPENDENCIES) {
    result = result
      .split('\n')
      .filter((line) => !line.trim().startsWith('implementation("' + coordinate + ':'))
      .join('\n');
  }
  return result;
}

export function patchTauriDebugSymbolScoping(source) {
  const alreadyScoped =
    source.includes(DEBUG_SYMBOL_SCOPE_MARKER) &&
    source.includes('withBuildType("debug")') &&
    source.includes('variant.packaging.jniLibs.keepDebugSymbols.add(it)');
  if (alreadyScoped) return source;

  // Tauri's Handlebars template uses whitespace trimming around the ABI loop.
  // Depending on rendering, `packaging {` and the first keepDebugSymbols call can
  // land on the same physical line, so patch the calls themselves rather than
  // relying on line/block formatting.
  const keepPattern = /jniLibs\.keepDebugSymbols\.add\(\s*["']([^"']+)["']\s*\)/g;
  const configuredGlobs = [...source.matchAll(keepPattern)].map((match) => match[1]);

  if (configuredGlobs.length === 0) {
    // Upstream may eventually fix the template. In that case there is nothing to
    // remove; the release debugSymbolLevel patch can operate independently.
    return source;
  }

  const uniqueGlobs = [...new Set(configuredGlobs)];
  const unexpected = uniqueGlobs.filter((glob) => !TAURI_DEBUG_SYMBOL_GLOBS.includes(glob));
  if (unexpected.length > 0) {
    throw new Error(
      `Generated Tauri keepDebugSymbols contains unexpected ABI patterns: ${unexpected.join(', ')}`,
    );
  }

  let result = source.replace(keepPattern, '');
  // Clean up whitespace left by rendered one-line Handlebars output without
  // removing the surrounding packaging block or any unrelated packaging rules.
  result = result
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();

  const globs = uniqueGlobs.map((glob) => `"${glob}"`).join(', ');
  return `${result}\n\n${DEBUG_SYMBOL_SCOPE_MARKER}\nandroidComponents {\n    onVariants(selector().withBuildType("debug")) { variant ->\n        listOf(${globs})\n            .forEach { variant.packaging.jniLibs.keepDebugSymbols.add(it) }\n    }\n}\n`;
}

export function patchAndroidNativeDebugSymbols(source) {
  if (/debugSymbolLevel\s*=\s*["']FULL["']/.test(source)) return source;

  const releasePattern = /(getByName\(["']release["']\)\s*\{)/;
  if (!releasePattern.test(source)) {
    throw new Error('Expected generated Android release build type is missing.');
  }

  return source.replace(
    releasePattern,
    `$1\n            ndk {\n                debugSymbolLevel = "FULL"\n            }`,
  );
}

export function patchAndroidTheme(source) {
  if (source.includes(MODERN_THEME)) return source;
  const generatedTheme = GENERATED_TAURI_THEMES.find((theme) => source.includes(theme));
  if (!generatedTheme) {
    throw new Error('Expected generated Tauri application theme is missing.');
  }
  return source.replaceAll(generatedTheme, MODERN_THEME);
}

function findGeneratedMainActivity(root) {
  const directPath = resolve(root, 'app/src/main/MainActivity.kt');
  if (existsSync(directPath)) return directPath;

  const matches = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === 'build' || entry.name === '.gradle') continue;
        visit(resolve(directory, entry.name));
      } else if (entry.isFile() && entry.name === 'MainActivity.kt') {
        matches.push(resolve(directory, entry.name));
      }
    }
  };
  visit(root);

  if (matches.length !== 1) {
    throw new Error(`Expected exactly one generated Tauri MainActivity.kt, found ${matches.length}.`);
  }
  return matches[0];
}

function updateFile(path, transform) {
  if (!existsSync(path)) throw new Error(`Generated Android file is missing: ${path}`);
  const source = readFileSync(path, 'utf8');
  const next = transform(source);
  if (next !== source) {
    writeFileSync(path, next);
    return true;
  }
  return false;
}

// Tauri already handles size and orientation. Moving the same activity to a
// monitor with a different density should keep its WebView and edit history.
function patchDisplayDensity(source) {
  return source.replace(/<activity\b[^>]*>/g, tag => {
    if (!/android:name="(?:\.MainActivity|org\.openmanuscript\.studio\.MainActivity)"/.test(tag)) return tag;
    return tag.replace(/android:configChanges="([^"]+)"/, (attribute, flags) =>
      flags.split('|').includes('density') ? attribute : `android:configChanges="${flags}|density"`);
  });
}

export function configureAndroidModernUi(root = resolve('src-tauri/gen/android')) {
  const changes = [];
  const wrapperProperties = resolve(root, 'gradle/wrapper/gradle-wrapper.properties');
  if (updateFile(wrapperProperties, patchGradleDownloadPolicy)) changes.push('gradle/wrapper/gradle-wrapper.properties');
  const rootBuildGradle = resolve(root, 'build.gradle.kts');
  if (updateFile(rootBuildGradle, patchAndroidKotlinVersion)) changes.push('build.gradle.kts');

  const manifest = 'app/src/main/AndroidManifest.xml';
  if (updateFile(resolve(root, manifest), patchDisplayDensity)) changes.push(manifest);
  const activity = findGeneratedMainActivity(root);
  if (updateFile(activity, patchAndroidActivity)) changes.push('MainActivity.kt');

  const buildGradle = resolve(root, 'app/build.gradle.kts');
  if (
    updateFile(buildGradle, (source) =>
      patchAndroidNativeDebugSymbols(
        patchAndroidNdkVersion(
          patchTauriDebugSymbolScoping(patchAndroidDependencies(source)),
        ),
      ),
    )
  ) {
    changes.push('app/build.gradle.kts');
  }

  for (const relative of [
    'app/src/main/res/values/themes.xml',
    'app/src/main/res/values-night/themes.xml',
  ]) {
    if (updateFile(resolve(root, relative), patchAndroidTheme)) changes.push(relative);
  }

  const dependencySummary = Object.entries(ANDROID_UI_DEPENDENCIES)
    .map(([name, version]) => `${name}:${version}`)
    .join(', ');
  console.log(
    changes.length > 0
      ? `Android compatibility updated (${changes.join(', ')}): Kotlin Gradle plugin ${ANDROID_KOTLIN_VERSION}; NDK ${ANDROID_NDK_VERSION}; ${dependencySummary}; removed ${ANDROID_REMOVED_UI_DEPENDENCIES.join(', ')}; ${MODERN_THEME}; debug-only native keep symbols; release native debug symbols FULL`
      : `Android compatibility already current: Kotlin Gradle plugin ${ANDROID_KOTLIN_VERSION}; NDK ${ANDROID_NDK_VERSION}; ${dependencySummary}; removed ${ANDROID_REMOVED_UI_DEPENDENCIES.join(', ')}; ${MODERN_THEME}; debug-only native keep symbols; release native debug symbols FULL`,
  );
}

const executedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (executedDirectly) configureAndroidModernUi();
