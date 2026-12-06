#![cfg_attr(doc, doc = include_str!("../README.md"))]
#![no_std]

/// Expands to the pinned Mermaid release as a string literal.
///
/// Use `mermaid_release!(version)` for the cdnjs version and `mermaid_release!(integrity)` for the
/// subresource integrity value of its `mermaid.min.js`. Both are literals, so [`mermaid!`] can pass
/// them to [`concat!`].
#[doc(hidden)]
#[macro_export]
macro_rules! mermaid_release {
    ($field:ident) => {
        $crate::mermaid_release!(
            @select $field,
            // renovate: datasource=cdnjs depName=mermaid packageName=mermaid/mermaid.min.js
            version = "12.4.1",
            integrity = "sha512-emFFPYePijlf582lkUxroFFhHkTnsz9HvemlDA4i1TS2G+LX12HVNMoCOnEP2x/Quu8rtcXXKNOnFLWoyI2Uyw==",
        )
    };
    (@select version, version = $version:literal, integrity = $integrity:literal,) => {
        $version
    };
    (@select integrity, version = $version:literal, integrity = $integrity:literal,) => {
        $integrity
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
            "  src=\"https://cdnjs.cloudflare.com/ajax/libs/mermaid/",
            $crate::mermaid_release!(version),
            "/mermaid.min.js\"\n",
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
