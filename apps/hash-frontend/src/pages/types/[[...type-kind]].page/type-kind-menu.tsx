import { useRouter } from "next/router";

import { Menu } from "@hashintel/ds-components";

import { Button } from "../../../shared/ui/button";
import { DsComponentsScope } from "../../shared/ds-components-scope";
import { listHref, readListQuery } from "../../shared/list-query";
import { typeKindTitles } from "./type-kind-titles";

import type { TypesTableKind } from "../../shared/types-table/shared/type-filters";

export const TypeKindMenu = ({
  currentKind,
}: {
  currentKind: TypesTableKind;
}) => {
  const router = useRouter();
  return (
    <DsComponentsScope portalOnly>
      <Menu
        trigger={
          <Button
            variant="tertiary_quiet"
            size="xs"
            sx={{
              minWidth: 0,
              px: 1,
              color: "inherit",
              background: "transparent",
              "&:hover, &[aria-expanded=true]": {
                bgcolor: "gray.20",
                color: "gray.90",
              },
            }}
          >
            {typeKindTitles[currentKind]}
          </Button>
        }
        items={Object.entries(typeKindTitles).map(([kind, title]) => ({
          id: kind,
          text: title,
          selected: kind === currentKind,
          selectedStyle: "tick",
          onClick: () => {
            if (kind !== currentKind) {
              const path = kind === "all" ? "/types" : `/types/${kind}`;
              void router.push(listHref(path, readListQuery(router.asPath)));
            }
          },
        }))}
      />
    </DsComponentsScope>
  );
};
