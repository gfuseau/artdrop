# My Site

The web pages I publish with [artdrop](https://github.com/gfuseau/artdrop). Each folder in `site/` is one page, online at its own Link.

- **Keep this repository private**: anyone who can read it can find every Link.
- **Publish, update and delete with `artdrop`**, not by hand.
- **`site/` also holds the Site's own pages**: the front page, the "not found" page, and the files that keep search engines out. Those are yours to edit.
- **Every push to `main` deploys**, with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets of this repository. If the token expires, make a new one and replace the secret.
- **The address** is `linkBase` in `site.config.json`. Changing it breaks the Links already shared.
