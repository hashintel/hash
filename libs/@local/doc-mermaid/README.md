# Mermaid diagrams in rustdoc

Renders a Mermaid diagram file in a crate's rustdoc page.

```rust,ignore
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
```

The macro expands to HTML at compile time: the diagram in a `<pre class="mermaid">` element, followed by a script tag that loads a pinned Mermaid release from jsDelivr with a Subresource Integrity hash, and a script that switches Mermaid to its dark theme when rustdoc shows a dark theme.

The path is resolved relative to the file that invokes the macro, as with `include_str!`.

Use the attribute without `cfg_attr(doc, …)`: the macro is then expanded in every build, so the dependency on this crate counts as used.
