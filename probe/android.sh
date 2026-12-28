#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk=$ANDROID_HOME
tools=$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
jar=$sdk/platforms/android-35/android.jar
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/x86_64-linux-android30-clang"
cargo build --locked --release --target x86_64-linux-android
javac --release 8 -cp "$jar" -d target Probe.java Local.java
"$tools/d8" --min-api 30 --lib "$jar" --output target/probe.jar target/*.class
node android.js
