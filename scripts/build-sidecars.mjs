#!/usr/bin/env node
/**
 * Builds the Go sidecar for Tauri.
 *
 *   node scripts/build-sidecars.mjs              # host desktop binary
 *   node scripts/build-sidecars.mjs --android    # arm64-v8a / armeabi-v7a / x86_64
 *   node scripts/build-sidecars.mjs --all        # both
 *
 * Android binaries are written both with the Rust target-triple suffix that
 * Tauri's externalBin mechanism expects and, when an Android project has been
 * generated, into jniLibs as libadblock-backend.so.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(root, "backend");
const binDir = path.join(root, "src-tauri", "binaries");

const args = new Set(process.argv.slice(2));
const androidOnly = args.has("--android");
const desktopOnly = args.has("--desktop");
const buildAll = args.has("--all");
const shouldBuildDesktop = desktopOnly || !androidOnly || buildAll;
const shouldBuildAndroid = androidOnly || buildAll;

function log(message) {
  console.log(`[sidecar] ${message}`);
}

function hostTriple() {
  try {
    const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
    const match = out.match(/^host:\s*(\S+)$/m);
    if (match) return match[1];
  } catch {
    // rustc is optional when only the Go host binary is needed.
  }
  const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch] ?? process.arch;
  if (process.platform === "win32") return `${arch}-pc-windows-msvc`;
  if (process.platform === "darwin") return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

function buildGo({ goos, goarch, goarm, cgo, cc, out, label }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const env = {
    ...process.env,
    CGO_ENABLED: cgo ? "1" : "0",
  };
  if (goos) env.GOOS = goos;
  if (goarch) env.GOARCH = goarch;
  if (goarm) env.GOARM = goarm;
  if (cc) env.CC = cc;

  log(`building ${label} -> ${path.relative(root, out)}`);
  const result = spawnSync(
    "go",
    ["build", "-trimpath", "-ldflags=-s -w", "-o", out, "."],
    { cwd: backendDir, env, stdio: "inherit" }
  );
  if (result.status !== 0) {
    throw new Error(`go build failed for ${label}`);
  }
  try {
    fs.chmodSync(out, 0o755);
  } catch {
    // Windows ignores POSIX permissions.
  }
}

function buildDesktopSidecar() {
  const triple = hostTriple();
  const ext = process.platform === "win32" ? ".exe" : "";
  buildGo({
    out: path.join(binDir, `adblock-backend-${triple}${ext}`),
    label: `desktop ${triple}`,
  });
}

const androidTargets = [
  {
    abi: "arm64-v8a",
    triple: "aarch64-linux-android",
    goarch: "arm64",
    clang: "aarch64-linux-android21-clang",
    cgo: false,
  },
  {
    abi: "armeabi-v7a",
    triple: "armv7-linux-androideabi",
    goarch: "arm",
    goarm: "7",
    clang: "armv7a-linux-androideabi21-clang",
    cgo: true,
  },
  {
    abi: "x86",
    triple: "i686-linux-android",
    goarch: "386",
    clang: "i686-linux-android21-clang",
    cgo: true,
  },
  {
    abi: "x86_64",
    triple: "x86_64-linux-android",
    goarch: "amd64",
    clang: "x86_64-linux-android21-clang",
    cgo: true,
  },
];

function findNdk() {
  const direct = process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT;
  if (direct && fs.existsSync(direct)) return direct;

  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) return null;
  const ndkDir = path.join(sdk, "ndk");
  if (!fs.existsSync(ndkDir)) return null;
  const versions = fs
    .readdirSync(ndkDir)
    .filter((name) => fs.statSync(path.join(ndkDir, name)).isDirectory())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return versions.length ? path.join(ndkDir, versions[versions.length - 1]) : null;
}

function ndkHostTag() {
  if (process.platform === "win32") return "windows-x86_64";
  if (process.platform === "darwin") return "darwin-x86_64";
  return "linux-x86_64";
}

function buildAndroidSidecars() {
  const ndk = findNdk();
  const hostTag = ndkHostTag();
  const jniRoot = path.join(
    root,
    "src-tauri",
    "gen",
    "android",
    "app",
    "src",
    "main",
    "jniLibs"
  );
  const hasAndroidProject = fs.existsSync(path.join(root, "src-tauri", "gen", "android"));

  for (const target of androidTargets) {
    let cgo = target.cgo;
    let cc;

    if (cgo) {
      if (!ndk) {
        log(`skipping ${target.abi}: set ANDROID_NDK_HOME to build this ABI`);
        continue;
      }
      cc = path.join(
        ndk,
        "toolchains",
        "llvm",
        "prebuilt",
        hostTag,
        "bin",
        target.clang
      );
      if (!fs.existsSync(cc)) {
        log(`skipping ${target.abi}: missing NDK compiler ${cc}`);
        continue;
      }
    }

    const out = path.join(binDir, `adblock-backend-${target.triple}`);
    buildGo({
      goos: "android",
      goarch: target.goarch,
      goarm: target.goarm,
      cgo,
      cc,
      out,
      label: `android ${target.abi}`,
    });

    if (hasAndroidProject) {
      const jniDir = path.join(jniRoot, target.abi);
      fs.mkdirSync(jniDir, { recursive: true });
      const jniBinary = path.join(jniDir, "libadblock-backend.so");
      fs.copyFileSync(out, jniBinary);
      try {
        fs.chmodSync(jniBinary, 0o755);
      } catch {
        // Windows ignores POSIX permissions.
      }
      log(`copied ${target.abi} -> ${path.relative(root, jniBinary)}`);
    }
  }

  if (!hasAndroidProject) {
    log("src-tauri/gen/android not found; run `npm run android:init` before packaging");
  }
}

if (shouldBuildDesktop) buildDesktopSidecar();
if (shouldBuildAndroid) buildAndroidSidecars();
log("done");
