import { useRouter } from "next/router";

import { getLayoutWithSidebar } from "../../shared/layout";
import { NotFound } from "./not-found";
import { PropertyTypeDefinition } from "./property-type";
import { parsePropertyTypePath } from "./property-type-route";

import type { NextPageWithLayout } from "../../shared/layout";

export const PropertyTypePage: NextPageWithLayout = () => {
  const router = useRouter();

  if (!router.isReady) {
    return null;
  }

  const route = parsePropertyTypePath(router.asPath);
  if (!route) {
    return (
      <NotFound
        resourceLabel={{
          label: "property type",
          withArticle: "a property type",
        }}
      />
    );
  }

  return <PropertyTypeDefinition {...route} />;
};

PropertyTypePage.getLayout = (page) =>
  getLayoutWithSidebar(page, { fullWidth: true });
