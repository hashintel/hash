/**
 * What the agent reads: the bundle on disk, through the manifest, the
 * model, the search index and the pages. Nothing here reads source code;
 * the bundle is the agent's whole world, which is what keeps its answers
 * citable.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import MiniSearch from "minisearch";

import { sectionsOf } from "../bundle/headings";
import {
  plainTextOf,
  type SearchDocument,
  type SearchIndex,
} from "../bundle/search";
import { architectureModelSchema, type ArchitectureModel } from "../model";

import type { BundleManifest, ManifestPage } from "../bundle/outputs";

export interface SearchHit {
  /** `slug` or `slug#heading`, which is also the citation. */
  id: string;
  slug: string;
  title: string;
  heading: string | null;
  kind: SearchDocument["kind"];
  score: number;
  excerpt: string;
}

export interface PageSectionText {
  /** The citation: `slug` for the lead, `slug#heading-slug` below it. */
  id: string;
  heading: string | null;
  text: string;
}

export interface BundleReader {
  manifest: BundleManifest;
  model: ArchitectureModel;
  search: (query: string, limit?: number) => SearchHit[];
  /** The page's sections as plain text, or null when no page has the slug. */
  readPage: (
    slug: string,
    heading?: string,
  ) => Promise<{ page: ManifestPage; sections: PageSectionText[] } | null>;
}

const frontmatterPattern = /^---\n[\s\S]*?\n---\n?/u;
const excerptLength = 240;

/**
 * The same engine the site searches with, so what the agent finds is what
 * the reader would find with the same words. (The site's `engine.ts` holds
 * the same options; a real implementation moves them to `src/bundle/`.)
 */
const createSearch = (documents: SearchDocument[]): BundleReader["search"] => {
  const index = new MiniSearch<SearchDocument>({
    fields: ["title", "headingText", "description", "text"],
    storeFields: ["slug", "title", "kind", "heading", "text"],
    extractField: (document, field) =>
      field === "headingText"
        ? (document.heading?.text ?? "")
        : (document[field as keyof SearchDocument] as string),
    searchOptions: {
      boost: { title: 4, headingText: 3, description: 2 },
      prefix: true,
      fuzzy: 0.15,
      combineWith: "AND",
    },
  });
  index.addAll(documents);
  // The site requires every term (AND), which suits a reader typing two
  // words and fails a model writing a sentence; any term (OR) is the fallback.
  return (query, limit = 8) =>
    (index.search(query).length > 0
      ? index.search(query)
      : index.search(query, { combineWith: "OR" })
    )
      .slice(0, limit)
      .map((result) => {
        const document = result as unknown as SearchDocument & {
          score: number;
          terms: string[];
        };
        const first = document.terms
          .map((term) =>
            document.text.toLowerCase().indexOf(term.toLowerCase()),
          )
          .filter((position) => position >= 0)
          .sort((left, right) => left - right)[0];
        const start = Math.max(0, (first ?? 0) - excerptLength / 3);
        return {
          id: document.id,
          slug: document.slug,
          title: document.title,
          heading: document.heading?.text ?? null,
          kind: document.kind,
          score: Math.round(document.score * 100) / 100,
          excerpt: `${start > 0 ? "…" : ""}${document.text.slice(start, start + excerptLength)}${start + excerptLength < document.text.length ? "…" : ""}`,
        };
      });
};

export const openBundle = async (bundleRoot: string): Promise<BundleReader> => {
  const read = (name: string): Promise<string> =>
    readFile(join(bundleRoot, name), "utf8");
  const [manifest, model, searchIndex] = await Promise.all([
    read("manifest.json").then((text) => JSON.parse(text) as BundleManifest),
    read("architecture.json").then((text) =>
      architectureModelSchema.parse(JSON.parse(text)),
    ),
    read("search.json").then((text) => JSON.parse(text) as SearchIndex),
  ]);
  const pages = new Map(manifest.pages.map((page) => [page.slug, page]));
  return {
    manifest,
    model,
    search: createSearch(searchIndex.documents),
    readPage: async (slug, heading) => {
      const page = pages.get(slug);
      if (page === undefined) {
        return null;
      }
      const contents = (await read(page.path)).replace(frontmatterPattern, "");
      const sections = sectionsOf(contents)
        .map((section) => ({
          id:
            section.heading === null ? slug : `${slug}#${section.heading.slug}`,
          heading: section.heading?.text ?? null,
          text: plainTextOf(section.lines),
        }))
        .filter((section) => section.text !== "");
      return {
        page,
        sections:
          heading === undefined
            ? sections
            : sections.filter(
                (section) =>
                  section.id.endsWith(`#${heading}`) ||
                  section.heading === heading,
              ),
      };
    },
  };
};
