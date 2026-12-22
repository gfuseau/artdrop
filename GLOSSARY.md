# Glossary

**Artifact**: A self-contained web page (one-off dashboard, report, disposable page) that is published to get a shareable link. Lives until deliberately deleted.

**Site**: A deployed collection of **Artifacts** under one domain, along with its own pages and config. One **Publisher** can target multiple Sites.
_Avoid_: content

**Starter kit**: The files a new **Site** begins with. They come with the **Publisher**, and once copied they belong to the Site: later versions of the kit never reach it.
_Avoid_: template

**Publisher**: What writes **Artifacts** into a **Site**: a CLI now (`artdrop`), an MCP server later.
_Avoid_: tool

**Unlisted**: Reachable by anyone who holds the link, but not discoverable: not indexed, not listed anywhere public, not guessable. The default visibility of every Artifact; holds only while the **Site**'s repository is private (a public repository keeps responses `noindex` but exposes every **Link** on the host). Link-preview bots (Facebook, X, Telegram, etc.) are the one exception: `robots.txt` lets them fetch a pasted Link for a preview without crawling or indexing, and every response stays `noindex`.

**Link**: The permanent address of an Artifact. Random by default (opaque, unguessable); a **Named** Artifact instead has a human-readable Link chosen at Publish time, for pages meant to be shared widely or printed (e.g. on a QR code). A Named Link is guessable by design.

**Reserved name**: A name that can never be a **Link**: one the site itself uses (its own pages and config), or any name starting with `_` or `.`. Publish refuses it as a Named Link.

**Media**: Images, audio, video and data files that belong to an Artifact and are published with it. Distinct from *external resources* the page loads from elsewhere on the web, which are not part of the Artifact.

**Private**: Reachable only by people who authenticate. Deferred; not part of the first version.

**Publish**: Making an Artifact (new or updated) live at its link. Publishing the same Artifact again replaces its content at the same link.

**Delete**: Taking an Artifact down so its link stops working.
