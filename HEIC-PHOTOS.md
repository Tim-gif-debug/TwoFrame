# iPhone photos (HEIC) in Chrome and on Android

For version 1.2. Made on December 27, 2026 against the `index.html` in the `android` branch.

**Problem.** Chrome and Android web views can't open HEIC photos, and the error tells people to use Safari, even inside the Android app.

**Fix.** `heic.js` reads the photo with the video decoder already in the device and turns it into a JPEG in memory. No library, no download, no new permission. Safari and the iPhone app still open HEIC directly and never reach this code.

## Adding it to the source

1. Copy `heic.js` into the source next to `media.js`, and load it before `media.js`.
2. In `media.js`, in `load()`, replace the image lines `const img = new Image(); img.src = m.url;` and the `try { await img.decode(); } catch (e) { ... }` after them with:

```js
let img = new Image(); img.src = m.url;
try { await img.decode(); } catch (e) {
  const heic = await Heic.is(rec.blob).catch(() => false);
  if (!heic) throw new Error(`${m.name} couldn’t be opened. Try a JPEG or PNG.`);
  let jpg;
  try { jpg = await Heic.toJpeg(rec.blob); }
  catch (e2) {
    console.warn('HEIC:', (e2 && e2.message) || e2);
    throw new Error(`${m.name} is an iPhone photo in the HEIC format, and this device couldn’t read it. Save it as a JPEG and add that instead.`);
  }
  URL.revokeObjectURL(m.url); m.url = URL.createObjectURL(jpg);
  img = new Image(); img.src = m.url; await img.decode();
}
```

The original HEIC stays in the project (`m.blob`), so a project file still opens on an iPhone.

## Checked

- Four HEIC files, two of them real 12-megapixel iPhone photos (one portrait), match libheif's result in size, rotation and color. Average difference 1 to 3 out of 255.
- Importing them in a copy of the 1.2 app works, and a device that can't decode them gets the plain message above.
- Those tests used a stand-in for the video decoder, because the test machine has none for this format.

## Still to check

- A real Android phone.
