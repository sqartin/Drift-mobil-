# KAZE Drift website

Static site for https://sqartin.github.io (the GitHub Pages user site, repository `sqartin/sqartin.github.io`):
the game's page (`index.html`, Turkish / English), the privacy policy (`privacy.html`) and `app-ads.txt` for AdMob,
which must sit at the root of the developer website given in the Play Store listing.

- Contact address: rapstargamings@gmail.com (`index.html`, `privacy.html`, `docs/privacy-policy.md`).
- Hero picture: `node tools/site-hero.cjs` with the dev server running (writes `assets/img/hero-*.png`; pick one).
- Screenshots: from `release/play-listing/` (tools/store-listing.cjs), resized to WebP.
- Keep `privacy.html` in step with `docs/privacy-policy.md`.
