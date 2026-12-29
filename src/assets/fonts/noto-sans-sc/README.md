# Noto Sans SC offline glyphs

Source package: `@fontsource-variable/noto-sans-sc` **5.3.2** (Fontsource
package, `publishHash` `8defb8c7efbea01d99d0d0916bffbef92d19b8eb463600df8fe03ed14b2cfad5`).
Official package archive SHA-256:
`e678bc56cf30395c0977ff45269f59d8d1552cdedce7606c5af1362bd38af8d1`.

The bundled font is Noto Sans SC **v41** from Google Fonts, distributed under
the SIL Open Font License 1.1. The full license text is in `LICENSE` and is also
reproduced in the repository-root `THIRD_PARTY_NOTICES.md`, which is distributed
with the built app.

Only the variable `wght` WOFF2 blocks whose Unicode ranges are not already
covered by the bundled `@fontsource-variable/noto-sans` 5.3.0 faces are kept
here. `src/styles/noto-sans-cjk.css` aliases them to the existing
`Noto Sans Variable` family with `unicode-range`, so the default label font keeps
its original Latin, numeric and symbol faces while Simplified Chinese text uses
these packaged glyphs. The 96 WOFF2 files cover the complete Simplified Chinese
subset split by Fontsource; they are not reduced to a sample of label text.

Do not substitute operating-system fonts or a hand-picked subset. Regenerate
`noto-sans-cjk.css` from the official package if this version changes.

Known boundary: the package's Google Fonts `chinese-simplified` subset does not
declare every rare CJK Extension A/B ideograph (for example U+4DAE or U+20000+).
Labels using one of those characters still reach the platform fallback. Common
Simplified Chinese, the tested name characters and CJK punctuation are covered;
fully offline coverage of every rare name character would require a larger
Noto Sans CJK SC resource and a new size decision.
