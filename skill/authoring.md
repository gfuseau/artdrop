# Authoring an Artifact

What a page needs to work at its Link. How it looks is not artdrop's to say:

1. Follow what the user gave: a style, a brand, a design skill, a page to match.
2. Otherwise load the design guidance your harness has for its own artifacts or sites, before writing. Take the design from it, not the hosting: publish with artdrop, and skip its rules on tags, allowed hosts and themes set by its viewer.
3. With neither, use your own judgement.

The Link opens `index.html` as it is: no build step, no server. Refer to the Artifact's own files by relative paths (`photos/photo.webp`), since the page lives under `/<slug>/`, not at the root. Pin the version of anything loaded from another host.

`publish` and `update` warn when one of these is missing or wrong in the `<head>`:

```html
<title>…</title> <!-- also the Artifact's name in `list` -->
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="…">
<meta property="og:description" content="…">
<meta property="og:url" content="{{ARTIFACT_LINK}}">
<meta property="og:image" content="{{ARTIFACT_LINK}}og.jpg"> <!-- only with an og.jpg in the folder: media.md makes it -->
```

- **`{{ARTIFACT_LINK}}`**: write it as it stands. It becomes the Artifact's Link, trailing slash included, in the top-level `index.html` only.
- A page copied with `get` holds the real Link instead. Keep it for an `update`; put the placeholder back to publish the page as a new Artifact.

## On a phone

Links get opened on phones. At 400 px wide: no sideways scrolling, text at least 16 px, thumb-sized tap targets, wide tables and code scrolling inside their own box.

## Before publishing it

Look at the rendered page, at phone width too, if you have a way to.
