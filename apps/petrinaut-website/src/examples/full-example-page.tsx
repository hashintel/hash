import { canonicalSearchString } from "./example-search";
import { getOEmbedDiscoveryUrl } from "./oembed-discovery";
import {
  ReadonlyDocumentPage,
  type ReadonlyDocumentPageProps,
} from "./readonly-document-page";
import { getReadonlyExampleHandle } from "./readonly-example-handle";

import type { LoadedExample } from "./catalog";
import type { SharedExampleSearch } from "./example-search";

export type FullExamplePageProps = Omit<
  ReadonlyDocumentPageProps,
  "handle" | "title"
> & { example: LoadedExample };

// A shared selection, including a scenario on its own, opens exactly as linked.
const initialSearch = (
  example: LoadedExample,
  search: SharedExampleSearch,
): SharedExampleSearch => {
  if (
    example.catalog.slug !== "pet-weekly-schedule" ||
    canonicalSearchString(search)
  ) {
    return search;
  }
  return {
    scenario: example.definition.scenarios?.find(
      (scenario) => scenario.name === "LateSugarOriginalPlan",
    )?.id,
    itemType: "visualizer",
    itemId: example.definition.visualizers?.[0]?.id,
  };
};

export const FullExamplePage = ({
  example,
  ...props
}: FullExamplePageProps) => {
  const search = initialSearch(example, props.search);
  return (
    <>
      {/* The website is a client-rendered SPA, so the oEmbed discovery link
          cannot be baked into index.html; React 19 hoists this <link> into
          document.head. Consumers that execute the page's JavaScript can then
          discover the same production oEmbed endpoint used by server
          integrations. */}
      <link
        href={getOEmbedDiscoveryUrl(example.catalog.slug, search)}
        rel="alternate"
        title={`${example.catalog.title} oEmbed profile`}
        type="application/json+oembed"
      />
      <ReadonlyDocumentPage
        {...props}
        handle={getReadonlyExampleHandle(example)}
        search={search}
        title={example.catalog.title}
      />
    </>
  );
};
