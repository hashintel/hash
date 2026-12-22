import { Stack } from "@mui/material";
import { useRouter } from "next/router";

import {
  AsteriskRegularIcon,
  BarcodeIcon,
  LinkIcon,
} from "@hashintel/design-system";
import { Menu } from "@hashintel/ds-components";
import { blockProtocolEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { PlusRegularIcon } from "../../../shared/icons/plus-regular";
import { CreateButton } from "../../shared/create-button";
import { DsComponentsScope } from "../../shared/ds-components-scope";

import type { TypesTableKind } from "../../shared/types-table/shared/type-filters";

const createOptions = {
  "entity-type": {
    text: "Entity type",
    href: "/new/types/entity-type",
    Icon: AsteriskRegularIcon,
  },
  "link-type": {
    text: "Link type",
    href: `/new/types/entity-type?extends=${blockProtocolEntityTypes.link.entityTypeId}`,
    Icon: LinkIcon,
  },
  "data-type": {
    text: "Data type",
    href: "/new/types/data-type",
    Icon: BarcodeIcon,
  },
};

export const CreateTypeButton = ({
  currentKind,
}: {
  currentKind: TypesTableKind;
}) => {
  const router = useRouter();
  // TODO(H-773): add the property type creation button
  if (currentKind === "property-type") {
    return null;
  }
  const option = currentKind === "all" ? undefined : createOptions[currentKind];
  const button = (
    <CreateButton
      href={option?.href}
      variant="tertiary_quiet"
      endIcon={<PlusRegularIcon />}
    >
      {option ? `Create ${option.text.toLowerCase()}` : "Create type"}
    </CreateButton>
  );
  if (option) {
    return button;
  }

  return (
    <DsComponentsScope portalOnly>
      <Menu
        trigger={button}
        items={Object.values(createOptions).map(({ text, href, Icon }) => ({
          id: text,
          text: (
            <Stack component="span" direction="row" alignItems="center" gap={1}>
              <Icon sx={{ color: "gray.60", fontSize: 14 }} />
              {text}
            </Stack>
          ),
          onClick: () => {
            void router.push(href);
          },
        }))}
      />
    </DsComponentsScope>
  );
};
