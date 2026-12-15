#!/usr/bin/env python3
"""Inject the Android VPN/backend sources into a generated Tauri project.

Run this after `tauri android init`. It:
  * copies the Kotlin overlay (VPN service + bootstrap) into the app package
  * starts the VPN bootstrap from MainActivity
  * adds the VpnService + foreground-service permissions to AndroidManifest.xml
  * enables legacy jniLibs packaging so `libadblock_backend.so` is extracted to
    `applicationInfo.nativeLibraryDir` at install time
"""
from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OVERLAY = ROOT / "src-tauri" / "mobile" / "android" / "java" / "com" / "adblock" / "app"
OVERLAY_FILES = ("AdBlockVpn.kt", "AdBlockVpnService.kt")

SERVICE_BLOCK = """
        <service
            android:name=".AdBlockVpnService"
            android:permission="android.permission.BIND_VPN_SERVICE"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="vpn" />
            <intent-filter>
                <action android:name="android.net.VpnService" />
            </intent-filter>
        </service>
"""

PERMISSIONS = """
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.WRITE_SECURE_SETTINGS" />
"""

ACTIVITY_RESULT = """
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == AdBlockVpn.REQUEST_CODE) {
      AdBlockVpn.onConsentResult(this, resultCode == Activity.RESULT_OK)
    }
  }
"""


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(1)


def find_main_activity(gen: Path) -> Path:
    matches = sorted(gen.glob("app/src/main/**/MainActivity.kt"))
    if not matches:
        fail(f"MainActivity.kt not found under {gen}/app/src/main")
    return matches[0]


def copy_kotlin_sources(package_dir: Path) -> None:
    for name in OVERLAY_FILES:
        source = OVERLAY / name
        if not source.exists():
            fail(f"missing overlay source {source}")
        shutil.copy2(source, package_dir / name)
    print(f"copied Kotlin overlay into {package_dir}")


def patch_main_activity(path: Path) -> None:
    source = path.read_text()
    if "AdBlockVpn" in source:
        print("MainActivity already patched")
        return

    lines = source.splitlines()
    import_indexes = [i for i, line in enumerate(lines) if line.strip().startswith("import ")]
    if import_indexes:
        insert_at = import_indexes[-1] + 1
    else:
        package_index = next(
            (i for i, line in enumerate(lines) if line.strip().startswith("package ")),
            -1,
        )
        insert_at = package_index + 1
    lines[insert_at:insert_at] = [
        "import android.app.Activity",
        "import android.content.Intent",
    ]
    source = "\n".join(lines) + "\n"

    match = re.search(r"^(\s*)super\.onCreate\(savedInstanceState\)", source, re.M)
    if match is None:
        fail(f"could not find super.onCreate in {path}")
    indent = match.group(1)
    source = (
        source[: match.end()]
        + f"\n{indent}AdBlockVpn.maybeStart(this)"
        + source[match.end():]
    )

    closing = source.rstrip().rfind("}")
    if closing == -1:
        fail(f"could not find class closing brace in {path}")
    source = source[:closing] + ACTIVITY_RESULT + source[closing:]
    path.write_text(source)
    print(f"patched {path}")


def patch_manifest(path: Path) -> None:
    manifest = path.read_text()
    if "AdBlockVpnService" in manifest:
        print("AndroidManifest already patched")
        return

    anchor = '<uses-permission android:name="android.permission.INTERNET" />'
    if anchor not in manifest:
        fail("INTERNET permission not found in AndroidManifest.xml")
    manifest = manifest.replace(anchor, anchor + "\n" + PERMISSIONS, 1)

    closing = "    </application>"
    if closing in manifest:
        manifest = manifest.replace(closing, SERVICE_BLOCK + closing, 1)
    elif "</application>" in manifest:
        manifest = manifest.replace("</application>", SERVICE_BLOCK + "</application>", 1)
    else:
        fail("</application> not found in AndroidManifest.xml")
    path.write_text(manifest)
    print(f"patched {path}")


def patch_gradle(path: Path) -> None:
    source = path.read_text()
    if "useLegacyPackaging" not in source:
        if "    buildTypes {" not in source:
            fail(f"buildTypes block not found in {path}")
        packaging = """    packaging {
        jniLibs {
            useLegacyPackaging = true
            keepDebugSymbols.add("**/libadblock_backend.so")
        }
    }

"""
        source = source.replace("    buildTypes {", packaging + "    buildTypes {", 1)

    # The webview talks to the Go API over http://127.0.0.1:8081.
    release_marker = '        getByName("release") {'
    if release_marker in source:
        index = source.index(release_marker)
        tail = source[index:index + 400]
        if "usesCleartextTraffic" not in tail:
            source = (
                source[:index]
                + release_marker
                + '\n            manifestPlaceholders["usesCleartextTraffic"] = "true"'
                + source[index + len(release_marker):]
            )
    else:
        print("warning: release buildType not found; cleartext patch skipped")

    path.write_text(source)
    print(f"patched {path}")


MIRRORS_GROOVY = (
    "maven { url 'https://maven-central.storage-download.googleapis.com/maven2/' }",
    "maven { url 'https://maven.aliyun.com/repository/public' }",
    "maven { url 'https://maven.aliyun.com/repository/gradle-plugin' }",
)
MIRRORS_KTS = (
    'maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }',
    'maven { url = uri("https://maven.aliyun.com/repository/public") }',
    'maven { url = uri("https://maven.aliyun.com/repository/gradle-plugin") }',
)
GRADLE_FILES = ("settings.gradle", "settings.gradle.kts", "build.gradle", "build.gradle.kts")
MIRROR_MARKER = "storage-download.googleapis.com"


def inject_repository_mirrors(path: Path) -> None:
    """Put Maven Central mirrors first in every Gradle repositories block.

    GitHub-hosted runners are frequently rate limited (HTTP 429) by
    repo.maven.apache.org, and a 429 aborts resolution instead of falling
    through to the next repository. Listing a mirror first keeps both the
    root build and the nested `buildSrc` build (which ignores init scripts)
    away from the rate-limited host.
    """
    source = path.read_text()
    mirrors = MIRRORS_GROOVY if path.suffix == ".gradle" else MIRRORS_KTS
    lines = source.splitlines()
    out: list[str] = []
    injected = 0
    for line in lines:
        out.append(line)
        match = re.match(r"^(\s*)repositories\s*\{\s*$", line)
        if match is None:
            continue
        out.extend(f"{match.group(1)}    {m}" for m in mirrors)
        injected += 1
    if injected == 0:
        return
    updated = "\n".join(out) + "\n"
    path.write_text(updated)
    print(f"injected Maven mirrors into {injected} repositories block(s) of {path}")


def patch_gradle_repositories(gen: Path) -> None:
    for directory in (gen, gen / "buildSrc"):
        if not directory.is_dir():
            continue
        for name in GRADLE_FILES:
            candidate = directory / name
            if not candidate.is_file():
                continue
            if MIRROR_MARKER in candidate.read_text():
                print(f"maven mirrors already configured in {candidate}")
                continue
            inject_repository_mirrors(candidate)


def main() -> None:
    gen = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "src-tauri" / "gen" / "android"
    if not gen.is_dir():
        fail(f"{gen} does not exist; run `tauri android init` first")

    main_activity = find_main_activity(gen)
    copy_kotlin_sources(main_activity.parent)
    patch_main_activity(main_activity)
    patch_manifest(gen / "app" / "src" / "main" / "AndroidManifest.xml")
    patch_gradle(gen / "app" / "build.gradle.kts")
    patch_gradle_repositories(gen)
    print("android project prepared")


if __name__ == "__main__":
    main()
