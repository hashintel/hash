import { useMutation } from "@apollo/client";
import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { Alert, Box, Divider, Stack, Typography } from "@mui/material";
import { useState } from "react";

import { FontAwesomeIcon, TextField } from "@hashintel/design-system";
import {
  blockProtocolDataTypes,
  blockProtocolPropertyTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { useSnackbar } from "../../../components/hooks/use-snackbar";
import {
  createEntityMutation,
  queryCustomViewsQuery,
  updateEntityMutation,
} from "../../../graphql/queries/knowledge/entity.queries";
import { Button, MenuItem, Modal } from "../../../shared/ui";
import { viewId } from "./model";
import { ViewForm } from "./view-manager/view-form";

import type {
  CreateEntityMutation,
  CreateEntityMutationVariables,
  UpdateEntityMutation,
  UpdateEntityMutationVariables,
} from "../../../graphql/api-types.gen";
import type { CustomViews } from "../custom-views";
import type { Layout } from "./model";

type Target = CustomViews["editable"][number];

const targetLabel = ({ kind, type }: Target) =>
  kind === "type"
    ? `${type.schema.title} type page`
    : `${type.schema.title} entities`;

export const ViewManager = ({
  customViews,
  selected,
}: {
  customViews: CustomViews;
  selected: string;
}) => {
  const [target, setTarget] = useState<Target>();
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { triggerSnackbar } = useSnackbar();
  const mutationOptions = {
    refetchQueries: [queryCustomViewsQuery],
    awaitRefetchQueries: true,
  };
  const [create, { loading: creating }] = useMutation<
    CreateEntityMutation,
    CreateEntityMutationVariables
  >(createEntityMutation, mutationOptions);
  const [update, { loading: updating }] = useMutation<
    UpdateEntityMutation,
    UpdateEntityMutationVariables
  >(updateEntityMutation, mutationOptions);
  const saving = creating || updating;
  const choose = (choice?: Target) => {
    setRemoving(false);
    setFailed(false);
    setTarget(choice);
  };
  const save = async (name: string, layout?: Layout) => {
    if (!target || saving) {
      return;
    }
    const { entityId, entityUuid } = viewId(target);
    const title = blockProtocolPropertyTypes.name.propertyTypeBaseUrl;
    const config = systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl;
    const nameProperty = {
      value: name,
      metadata: { dataTypeId: blockProtocolDataTypes.text.dataTypeId },
    };
    const configProperty = {
      // Reuse the same graph identity when a removed view is created again.
      value: layout ?? { disabled: true },
      metadata: { dataTypeId: blockProtocolDataTypes.object.dataTypeId },
    };
    setFailed(false);
    try {
      if (target.exists) {
        await update({
          variables: {
            entityUpdate: {
              entityId,
              propertyPatches: [
                { op: "add", path: [title], property: nameProperty },
                { op: "add", path: [config], property: configProperty },
              ],
            },
          },
        });
      } else {
        await create({
          variables: {
            webId: target.webId,
            entityUuid,
            makePublic: true,
            entityTypeIds: [systemEntityTypes.customView.entityTypeId],
            properties: {
              value: { [title]: nameProperty, [config]: configProperty },
            },
          },
        });
      }
      triggerSnackbar.success(
        layout ? "Shared view saved" : "Shared view removed",
      );
      choose();
    } catch {
      setFailed(true);
    }
  };
  if (!customViews.editable.length && !target) {
    return null;
  }
  return (
    <>
      <Button
        size="small"
        variant="tertiary_quiet"
        startIcon={<FontAwesomeIcon icon={faSliders} />}
        onClick={() =>
          choose(
            customViews.editable.find(
              (item) =>
                item.kind === selected ||
                item.type.metadata.recordId.baseUrl === selected,
            ) ?? customViews.editable[0],
          )
        }
      >
        Customize views
      </Button>
      {target && (
        <Modal
          open
          onClose={() => {
            if (!saving) {
              choose();
            }
          }}
          header={{ title: "Customize shared views" }}
          contentStyle={{ width: 640, maxWidth: "95vw", p: 0 }}
        >
          <Stack gap={2.5} p={3}>
            {failed && (
              <Alert severity="error">
                Could not save the view. Check your permissions and try again.
              </Alert>
            )}
            {removing ? (
              <Stack gap={2}>
                <Typography>
                  Remove “{target.view?.name}” for everyone viewing{" "}
                  {targetLabel(target)}?
                </Typography>
                <Stack gap={2} direction="row" justifyContent="flex-end">
                  <Button
                    size="small"
                    variant="tertiary"
                    disabled={saving}
                    onClick={() => setRemoving(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="small"
                    disabled={saving}
                    onClick={() => {
                      void save(targetLabel(target));
                    }}
                  >
                    Remove for everyone
                  </Button>
                </Stack>
              </Stack>
            ) : (
              <>
                <TextField
                  label="Applies to"
                  select
                  size="small"
                  value={viewId(target).entityId}
                  disabled={saving}
                  onChange={(event) =>
                    choose(
                      customViews.editable.find(
                        (item) => viewId(item).entityId === event.target.value,
                      ),
                    )
                  }
                >
                  {customViews.editable.map((item) => (
                    <MenuItem
                      key={viewId(item).entityId}
                      value={viewId(item).entityId}
                    >
                      {targetLabel(item)}
                    </MenuItem>
                  ))}
                </TextField>
                <Divider />
                <Box
                  component="fieldset"
                  sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}
                  disabled={saving}
                >
                  <ViewForm
                    key={viewId(target).entityId}
                    target={target}
                    onChange={(name, layout) => {
                      void save(name, layout);
                    }}
                  />
                </Box>
                {target.view && (
                  <Button
                    variant="tertiary_quiet"
                    size="small"
                    disabled={saving}
                    onClick={() => setRemoving(true)}
                    sx={{ alignSelf: "start", color: "red.70" }}
                  >
                    Remove view
                  </Button>
                )}
              </>
            )}
          </Stack>
        </Modal>
      )}
    </>
  );
};
