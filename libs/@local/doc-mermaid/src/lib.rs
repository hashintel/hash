#![cfg_attr(doc, doc = include_str!("../README.md"))]
#![no_std]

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
            "  src=\"https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js\"\n",
            "  integrity=\"",
            // SHA-384 of `dist/mermaid.min.js` in the npm package of the same version.
            "sha384-EOXBFmc3gx5mb+vn0vPvvGqACToJD24hhacX5Yx+8NUUQrHIle/Qi5Bg9o3zKwW2",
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
