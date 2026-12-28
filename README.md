# Herdr Kit Mobile

English · [Русский](README.ru.md)

The PWA connects to your computer through [Herdr Kit Relay](https://github.com/verf1x/herdr-kit-relay). It checks the connection when you return, keeps the thread visible and lets you edit your draft while reconnecting. Android is still in planning.

## Build and test

Use Node.js 22.18 or newer. A clean checkout contains all application sources.

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
npm test
```

Serve the contents of `dist/pwa.tar.gz` at the root of the relay's HTTPS origin. Keep `/socket` on that origin for WebSocket connections. The archive supports existing access keys and v2 pairing. Check the SHA-256 digest against `dist/pwa.tar.gz.sha256`. CI builds the archive twice, compares the bytes and runs Chromium with a simulated gateway.

## Update from Kit

[KIT_REVISION](KIT_REVISION) records the source commit. To refresh the checked-in copy manually, run `npm run sync -- ../herdr-kit` against a trusted local checkout. This overwrites the files listed in [assets.js](assets.js) from its committed HEAD and copies the MIT license. Review the diff, check dependency versions against Kit's mobile lockfile and run the tests before committing.

The six window modules provide access modes, model choices, thread metadata and translations. The remaining files come from Kit's mobile directory. The build adds markdown-it and jsQR from the lockfile with their licenses.

[Herdr Kit](https://github.com/verf1x/herdr-kit) · [Design and milestones](https://github.com/verf1x/herdr-kit/blob/main/docs/mobile-design.md) · [Specification in Russian](https://github.com/verf1x/herdr-kit/issues/3)

## Test a deployed PWA

Use a disposable HTTPS relay serving the archive. Set KIT_TEST_BIN to the absolute path of a built herdr-kitd, KIT_TEST_ORIGIN to the HTTPS origin, KIT_TEST_SSH to the test host alias and KIT_TEST_SSH_DIR to an isolated directory containing only the SSH client or its wrapper. Give that client a test identity and pinned host key. Run `node --test tests/paired.test.js`. For a localhost fixture, KIT_TEST_LOCAL_PORT maps the origin to a local TLS port and KIT_TEST_CERT accepts the fixture certificate's base64 SHA-256 SPKI digest in the temporary browser.

The test uses temporary desktop state and a fresh Chromium profile. It creates an empty thread, pairs a phone, interrupts access, checks the draft after recovery and revokes the phone. No agent turn is sent.

## Client sync experiment

[Measurements and decision](SYNC.md) for the isolated Android and browser prototypes. The PWA archive excludes them.
