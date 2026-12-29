# ZPLr 0.3.0 browser adaptation

The local npm archive contains the published ZPLr 0.3.0 web and Node entries,
types, package metadata and licenses. Only the web renderer is used. The patch
adds actual document density for physical units, a host-supplied glyph raster for missing resident outlines, byte-preserving
binary command parsing with UTF-8 signature support, a bounded check of ink before
implicit page edges clip the drawing, and a first-output option that retains setup commands and their
diagnostics. The Node entry is unchanged. The upstream archive integrity is
`sha512-/CXrvD6dlqd9Z12qkAwMnb2T37hcX3oyG4J/eaFYg/LZ9YO1jskZEQvBClD0IqCRx9dm/P3otP77X92kPSbCfg==`.

To regenerate, extract that archive into a temporary directory. From the
extracted package directory apply `patch -p1 < /path/to/labeldesk.patch`.
From its parent, create the tarball with these members:

```sh
tar -czf zplr-0.3.0-labeldesk.3.tgz package/dist/index.web.js package/dist/index.web.d.ts package/dist/index.node.js package/dist/index.node.d.ts package/package.json package/LICENSE package/THIRD_PARTY_NOTICES.md
```

The npm lock pins the resulting archive bytes. Original notices are also
available in the editor's About dialog.
