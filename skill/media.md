# Media: photos, scans, documents

These use ImageMagick 7 (`magick`). Leave the images already in a page the user made as they are, apart from private details (GPS metadata included).

## Private details

Look at every photo and scan for names, ID numbers, addresses and card digits, and pixelate each one at full size, before converting:

```sh
# a WxH region at +X+Y of the upright image; B = block size, at least the text's height; W and H multiples of B
W=1440 H=120 X=800 Y=940 B=120
magick in.jpg -auto-orient \( +clone -crop ${W}x${H}+${X}+${Y} +repage -scale $((W/B))x$((H/B))! -scale ${W}x${H}! \) \
  -geometry +${X}+${Y} -composite out.jpg
```

**Look at the result** before publishing: git history keeps every published file.

## Photos

```sh
magick in.jpg -auto-orient -resize 1600x1600\> -strip -quality 75 out.webp   # upright, without EXIF and GPS
```

Give every `<img>` its `width` and `height`, and `loading="lazy"` past the first screen.

## Link preview image

```sh
magick best.jpg -auto-orient -resize 1200x630^ -gravity center -extent 1200x630 -strip -quality 80 og.jpg   # beside index.html
```

## PDF pages

```sh
pdftoppm -r 150 -f N -l N -png -singlefile doc.pdf page   # page N -> page.png (poppler)
magick page.png -fill none -stroke red -strokewidth 6 -draw "rectangle 80,120 600,240" out.png   # mark an area
```

Then convert as in Photos.
