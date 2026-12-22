import { useRouter } from "next/router";

import { Menu } from "@hashintel/ds-components";

import { ChevronDownRegularIcon } from "../../../shared/icons/chevron-down-regular-icon";
import { Button } from "../../../shared/ui/button";
import { DsComponentsScope } from "../../shared/ds-components-scope";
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
            endIcon={<ChevronDownRegularIcon sx={{ fontSize: 10 }} />}
            sx={{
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
              void router.push(kind === "all" ? "/types" : `/types/${kind}`);
            }
          },
        }))}
      />
    </DsComponentsScope>
  );
};
