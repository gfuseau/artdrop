# Authoring an Artifact

What makes a page good. `publish` and `update` check the sections marked (checked) on `index.html` and print one warning on stderr per problem; a warning never blocks. Fix warnings with an `update`.

## Self-contained

The Link opens `index.html` and nothing else is set up for it: no build step, no server, no framework runtime. Write plain HTML with the CSS in a `<style>` and the script in a `<script>`, or in files beside it. Reference everything else by a relative path (`photos/photo.webp`), never an absolute `/` path: the page lives under `/<slug>/`, not at the root.

## Title (checked)

One `<title>` in the `<head>`, with text. It names the browser tab and the Artifact in `list`; without one the Artifact shows as `(untitled)`.

## Viewport (checked)

```html
<meta name="viewport" content="width=device-width, initial-scale=1">
```

Without it a phone shows the page as a shrunken desktop layout.

## Phone width and both themes

People open Links from chat apps, so design for about 400 px wide first: one column, text at least 16 px, tap targets you can hit with a thumb, no horizontal scrolling of the page (wide tables and code scroll inside their own box). Let `max-width` and wrapping do the work rather than fixed pixel widths.

Support light and dark. Set the colours as variables on `:root` for light, override them under `@media (prefers-color-scheme: dark)`, and give `body` an explicit background. Add `color-scheme: light dark` so form controls follow.

## Link preview (checked)

A pasted Link shows a card built from these tags in the `<head>`:

```html
<meta property="og:title" content="…">
<meta property="og:description" content="…">
<meta property="og:url" content="{{ARTIFACT_LINK}}">
<meta property="og:image" content="{{ARTIFACT_LINK}}og.jpg">
```

- Write `{{ARTIFACT_LINK}}` as it stands: `publish` and `update` replace each one in the top-level `index.html` with the Artifact's Link, trailing slash included. One publish is enough, for a random Link too. Other files are never changed, so keep it out of scripts and stylesheets beside the page.
- The first three tags always. `og:url` has to be exactly the Artifact's Link; a different one is warned about.
- `og:image` only when the folder has an `og.jpg` (made per [media.md](media.md)). It must be an **absolute** `https://` URL: a relative one shows no preview, and is warned about.
- A page copied with `get` holds the real Link where the placeholder was. Leave it for an `update`; put the placeholder back to publish the page as a new Artifact.

## Media

Images, audio, video and data that belong to the Artifact go in the folder beside `index.html` and are referenced by relative paths. Read [media.md](media.md) (Privacy) before adding photos or scans: published Media outlives `delete`.

## External resources

A page may load public `https://` scripts, stylesheets, fonts and images from elsewhere. Prefer few, pin a version in the URL, and remember the page breaks if that host goes away. Anything that is a local file belongs in the folder as Media instead. Never put secrets in a page: every Link holder can read its source.
