# Client sync decision

[Русский](SYNC.ru.md) · [Issue 10](https://github.com/verf1x/herdr-kit/issues/10)

Keep sync in JS for the PWA and implement it in Kotlin for Android. Share protocol fixtures and expected actions. UI, keys, background work and notifications stay on each platform. The production PWA is unchanged.

Rust would give us one place to update replay and retry rules. For this subset the two implementations total 139 lines (local.js and Local.java), plus the existing receipt helper. Rust already takes 144 lines including both bridges, before the JS loader and Java declaration. It also needs two build targets, NDK packaging for each ABI, and tests for string conversion and WASM memory growth. Maintaining two implementations risks drift, so add cases to both clients whenever the protocol changes. Revisit sharing if duplicated logic grows or the clients repeatedly disagree.

## Cold start of the sync core

[CI measurements](https://github.com/verf1x/herdr-kit-mobile/actions/runs/52382347101) at 06b5713, Rust 1.100.1, Ubuntu 24.04. Each variant passed all 15 scenarios on every run. Compare only within each platform.

| Platform | Implementation | Median ms | Max ms |
| --- | --- | ---: | ---: |
| Chromium 161.0.8219.4 | JS | 7.3 | 9.8 |
| Chromium 161.0.8219.4 | Rust/WASM | 9.5 | 11.1 |
| Android API 30 x86_64 emulator | Java | 0.251 | 0.290 |
| Android API 30 x86_64 emulator | Rust/JNI | 0.306 | 0.368 |

WASM alone was 74,117 bytes (31,640 with gzip level 9). With its loader the compressed download was 31,945 bytes versus 954 for JS including the receipt helper. Both paths fetched two files. The extra 30,991 bytes and build work weigh more than small timing differences on shared runners.

We alternated order over 15 pairs of fresh processes. The timer covers module loading and the first JSON trace through v2 hello, snapshot, queue and first send. Chromium starts timing before dynamic import from loopback HTTP without caching. Android starts in ART before System.load or the first Java call and stops after parsing the result. Java with org.json approximates platform code. These numbers exclude browser and VM startup and say nothing about Kotlin, Compose, first paint or real phone networks.

## Reproduce

Run [Sync probe](.github/workflows/probe.yml) on Ubuntu 24.04 or use the following commands with Node 22.18+, stable Rust and the dependencies listed in the workflow.

```sh
npm ci --ignore-scripts
node probe/test.js
npx playwright install chromium
rustup target add wasm32-unknown-unknown x86_64-linux-android
cargo build --manifest-path probe/Cargo.toml --locked --release --target wasm32-unknown-unknown
node probe/browser.js
bash probe/android.sh
```

The last command needs a JDK, Android SDK with platform 35 and build tools, NDK, ANDROID_HOME and ANDROID_NDK_HOME, and one disposable x86_64 API 30 emulator connected through adb. The script writes the DEX archive, library and fixtures to /data/local/tmp.

[Cases](probe/cases.js) use the pinned protocol examples. Each process checks the full ordered actions for 15 trusted traces. They cover v1/v2 and unsupported versions, one FIFO with one pending command, lost receipts, duplicate events, gaps, replay and snapshot recovery. A simulated restart drops queued bodies and keeps the pending receipt ID. Only a confirmed missing command with a retained body and no uncertain outcome may retry with the same ID. The experiment skips disk, sockets, UI and malformed input. Never pass network data directly to these prototypes.
