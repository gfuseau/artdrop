# Media: photos, scans, documents

Tool: ImageMagick 7 (`magick`; apt `imagemagick`, brew `imagemagick`).

## Photos

```sh
magick in.jpg -auto-orient -resize 1600x1600\> -strip -quality 75 out.webp
```

About 200–300 KB each; one size, no srcset. Always `-auto-orient`: `cwebp` ignores EXIF orientation, so phone photos come out sideways. `-strip` drops EXIF and GPS.

## Privacy

Published Media stays in the Site's git history, even after an `update` without it or a `delete`. Check before you publish:

1. Look at every document photo for names, ID numbers, addresses, card digits.
2. Pixelate each one coarsely, with blocks at least as tall as the text.

```sh
# pixelate a WxH region at +X+Y (W and H multiples of B); B = block size in px
W=1400 H=120 X=800 Y=940 B=40
magick in.jpg -auto-orient \( +clone -crop ${W}x${H}+${X}+${Y} +repage -scale $((W/B))x$((H/B))! -scale ${W}x${H}! \) \
  -geometry +${X}+${Y} -composite out.jpg
```

X and Y are coordinates on the upright image, the way it looks when opened (`-auto-orient` applies the EXIF rotation first).

3. **Look at the result** (open the image) before publishing.

Pixelate the original, then convert as in Photos.

## PDF pages

```sh
pdftoppm -r 150 -f N -l N -png -singlefile doc.pdf page   # page N -> page.png (poppler)
magick page.png -fill none -stroke red -strokewidth 6 -draw "rectangle 80,120 600,240" out.png   # outline a column
```

Then convert as in Photos.

## Link preview image

`og.jpg`: 1200×630 JPEG cropped from the best photo, placed beside `index.html`.

```sh
magick best.jpg -auto-orient -resize 1200x630^ -gravity center -extent 1200x630 -strip -quality 80 og.jpg
```

The `og:image` tag is in [authoring.md](authoring.md) (Link preview).

## Layout

- Media in a `photos/` folder beside `index.html`; `og.jpg` stays beside `index.html`.
- `width` and `height` attributes on every `<img>`.
- `loading="lazy"` on every `<img>` past the first screen.
