#![cfg_attr(doc, doc = include_str!("../README.md"))]
#![no_std]

/// Expands to the rustdoc HTML that renders the Mermaid diagram in the given file.
///
/// The path is resolved relative to the file that invokes the macro, as with [`include_str!`].
///
/// The `integrity` value is the SHA-384 of `dist/mermaid.min.js` in the npm package of the same
/// version.
#[macro_export]
macro_rules! mermaid {
    ($file:literal) => {
        concat!(
            "<pre class=\"mermaid\" style=\"text-align: center; background: transparent\">\n",
            include_str!($file),
            "</pre>\n",
            "<script\n",
            "  src=\"https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js\"\n",
            "  integrity=\"",
            "sha384-EOXBFmc3gx5mb+vn0vPvvGqACToJD24hhacX5Yx+8NUUQrHIle/Qi5Bg9o3zKwW2",
            "\"\n",
            "  crossorigin=\"anonymous\"\n",
            "></script>\n",
            "<script>\n",
            "  var doc_theme = localStorage.getItem(\"rustdoc-theme\");\n",
            "  if (doc_theme === \"dark\" || doc_theme === \"ayu\")\n",
            "    mermaid.initialize({ theme: \"dark\" });\n",
            "</script>\n",
        )
    };
}
