# Freeze Glass

**Live app:** <https://peterkuo.github.io/freeze-glass/>  
**Public directory:** <https://peterkuo.github.io/webApps/>

Freeze Glass is a zero-upload, offline steady-frame optical magnifier designed for medicine bags, expiry dates, and tiny IC chip markings. Hold the camera near small print for half a second: Freeze Glass measures edge sharpness using discrete Laplacian variance and frame motion, automatically locks the sharpest frame from a short rolling buffer, and lets you pull your phone back to a comfortable reading distance.

You can also tap the central shutter manually, pinch-to-zoom (or use the large **− / +** step buttons), pan, rotate 90°, switch between **Color**, **B/W** (adaptive white paper / black ink), and **Amber** (high-contrast yellow on black), and turn on the **Light** button (LED torch when supported, otherwise a soft screen bezel fill light).

> **Note:** Version `v001 · Beta` focuses on fast, pure optical freezing and reading — intentionally free of heavy OCR bundles, photo library saving, or cloud uploads.

## Privacy and zero-upload design

- Camera frames and locally selected photos are processed strictly in temporary browser memory.
- Nothing is saved to your photo library or uploaded anywhere.
- Works 100% offline with zero external runtime CDNs.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/freeze-glass/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, fragments, user input and actions. Local previews, offline launches and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy. Use **? → Check for updates and install** in the installed app to upgrade it. If you are actively viewing a frozen frame or live feed, reopen the app after finishing. Both modes can use their last complete copy offline.

With the page focused, use **Ctrl+S**, **⌘S**, or **? → Download offline HTML** to save a standalone single-file HTML copy. Open it in a modern browser with JavaScript enabled. Saved HTML files never auto-update.

- **iPhone / iPad:** In Safari, tap **Share → Add to Home Screen → Add**.
- **Android:** In Chrome, open **⋮ → Install** or **Add to Home screen**.

Note: live camera access requires **HTTPS** (or `localhost` / `127.0.0.1`). When opening over plain HTTP or on a device without a camera, use **Open photo** to inspect any local image purely in memory with the same zoom and high-contrast reading filters.

## Languages

Automatic mode uses the browser’s primary language (or English if unsupported). All 18 languages are included out of the box. Language and reading preferences are stored locally only.

## Version history

Open **? → Version history** while online to inspect or download earlier fixed versions. Each archived version runs with isolated preferences.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root:

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs tools/optics.test.mjs
node tools/preview.mjs
```

After release authorization, run `node tools/publish.mjs` on a clean `main` branch (or from the sibling `webapp-kit` using `node tools/publish-app.mjs freeze-glass --publish --queue`).

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
