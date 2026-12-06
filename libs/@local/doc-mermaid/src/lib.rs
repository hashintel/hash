#![cfg_attr(doc, doc = include_str!("../README.md"))]
#![no_std]

/// Expands to the pinned Mermaid release as a string literal.
///
/// Use `mermaid_release!(version)` for the npm version and `mermaid_release!(integrity)` for the
/// subresource integrity value of its `dist/mermaid.min.js`. Both are literals, so [`mermaid!`]
/// can pass them to [`concat!`].
#[doc(hidden)]
#[macro_export]
macro_rules! mermaid_release {
    (version) => {
        // renovate: datasource=npm depName=mermaid
        "11.17.2"
    };
    (integrity) => {
        // SHA-384 of `dist/mermaid.min.js` in the npm package of the version above.
        "sha384-EOXBFmc3gx5mb+vn0vPvvGqACToJD24hhacX5Yx+8NUUQrHIle/Qi5Bg9o3zKwW2"
    };
}

/// Expands to the rustdoc HTML that renders the Mermaid diagram in the given file.
///
/// The path is resolved relative to the file that invokes the macro, as with [`include_str!`].
///
/// # Examples
///
/// ```rust,ignore
/// #![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
/// ```
#[macro_export]
macro_rules! mermaid {
    ($file:literal) => {
        ::core::concat!(
            "<pre class=\"mermaid\" style=\"text-align: center; background: transparent\">\n",
            ::core::include_str!($file),
            "</pre>\n",
            "<script\n",
            "  src=\"https://cdn.jsdelivr.net/npm/mermaid@",
            $crate::mermaid_release!(version),
            "/dist/mermaid.min.js\"\n",
            "  integrity=\"",
            $crate::mermaid_release!(integrity),
            "\"\n",
            "  crossorigin=\"anonymous\"\n",
            "  defer\n",
            "></script>\n",
            "<script type=\"module\">\n",
            "  const doc_theme = localStorage.getItem(\"rustdoc-theme\");\n",
            "  if (doc_theme === \"dark\" || doc_theme === \"ayu\")\n",
            "    mermaid.initialize({ theme: \"dark\" });\n",
            "</script>\n",
        )
    };
}
