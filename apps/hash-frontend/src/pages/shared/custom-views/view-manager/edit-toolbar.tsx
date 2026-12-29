import { ApolloError, useMutation } from "@apollo/client";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";

import {
  Banner,
  Button,
  Checkbox,
  Icon,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  blockProtocolDataTypes,
  blockProtocolPropertyTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  archiveEntityMutation,
  createEntityMutation,
  queryCustomViewsQuery,
  updateEntityMutation,
} from "../../../../graphql/queries/knowledge/entity.queries";
import { writeView } from "../collection";
import { hasIncompleteFilters } from "../lookup";
import { hasViewContent, layoutSchema, viewScope } from "../model";
import { row, hint } from "../styles";

import type {
  ArchiveEntityMutation,
  ArchiveEntityMutationVariables,
  CreateEntityMutation,
  CreateEntityMutationVariables,
  UpdateEntityMutation,
  UpdateEntityMutationVariables,
} from "../../../../graphql/api-types.gen";
import type { Editor } from "../use-view-editor";

export const EditToolbar = ({
  editor,
  onSaved,
  onCancel,
}: {
  editor: Editor;
  onCancel: () => void;
  onSaved: (id?: string) => void;
}) => {
  const { group: target, current, existing, change, undo, redo } = editor;
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const record = existing?.record;
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const { events } = useRouter();
  useEffect(() => {
    if (!closing) {
      return;
    }
    const reset = () => setClosing(false);
    events.on("routeChangeError", reset);
    return () => events.off("routeChangeError", reset);
  }, [closing, events]);
  const duplicate = target.views.some(
    (view) =>
      view.id !== current.id &&
      view.name.toLowerCase() === current.name.trim().toLowerCase(),
  );
  const valid =
    !!current.name.trim() &&
    !duplicate &&
    !(current.layout.lookup && hasIncompleteFilters(current.layout.lookup)) &&
    hasViewContent(current.layout);
  const scope =
    target.type.schema.title +
    (target.kind === "type" ? " type page" : " entities");
  const lockedDefault = !target.views.length || existing?.isDefault;

  const mutationOptions = {
    refetchQueries: [queryCustomViewsQuery],
    awaitRefetchQueries: true,
  };
  const [create] = useMutation<
    CreateEntityMutation,
    CreateEntityMutationVariables
  >(createEntityMutation, mutationOptions);
  const [update] = useMutation<
    UpdateEntityMutation,
    UpdateEntityMutationVariables
  >(updateEntityMutation, mutationOptions);

  const [archive] = useMutation<
    ArchiveEntityMutation,
    ArchiveEntityMutationVariables
  >(archiveEntityMutation, mutationOptions);

  const save = async (remove = false) => {
    if (saving || (!remove && !valid)) {
      return;
    }
    const layout = layoutSchema.safeParse(current.layout);
    if (!remove && !layout.success) {
      setFailure(
        "Check the properties and filters in this view before saving.",
      );
      return;
    }
    const configuration = writeView(
      layout.success ? { ...current, layout: layout.data } : current,
      current.published,
      current.isDefault,
      existing,
    );
    const title = blockProtocolPropertyTypes.name.propertyTypeBaseUrl;
    const config = systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl;
    const nameProperty = {
      value: configuration.view.name,
      metadata: { dataTypeId: blockProtocolDataTypes.text.dataTypeId },
    };
    const configProperty = {
      value: {
        ...configuration,
        [systemPropertyTypes.scopeKey.propertyTypeBaseUrl]: viewScope(target),
      },
      metadata: { dataTypeId: blockProtocolDataTypes.object.dataTypeId },
    };
    setFailure(undefined);
    setSaving(true);
    try {
      if (remove) {
        if (!record) {
          return;
        }
        await archive({
          variables: {
            entityId: record.entityId,
            expectedEditionId: record.editionId,
          },
        });
      } else if (record) {
        await update({
          variables: {
            entityUpdate: {
              entityId: record.entityId,
              expectedEditionId: record.editionId,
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
            entityTypeIds: [systemEntityTypes.customView.entityTypeId],
            properties: {
              value: { [title]: nameProperty, [config]: configProperty },
            },
          },
        });
      }
      onSaved(remove ? undefined : current.id);
    } catch (error) {
      const conflict =
        error instanceof ApolloError &&
        error.graphQLErrors.some(
          ({ extensions }) => extensions.code === "CONFLICT",
        );
      setFailure(
        conflict
          ? "Someone else changed this view. Cancel and reopen it to see the latest version."
          : "Couldn’t save your changes. Check your permissions and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={css({
        display: "flex",
        flexDirection: "column",
        gap: "2",
        pb: "3",
      })}
    >
      {failure && (
        <Banner tone="error" role="alert">
          <Banner.Description>{failure}</Banner.Description>
        </Banner>
      )}
      {removing ? (
        <div className={row}>
          <span className={css({ mr: "auto", textStyle: "sm" })}>
            Remove “{existing?.name}” from {scope} for everyone?
          </span>
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            disabled={saving}
            onClick={() => setRemoving(false)}
          >
            Keep view
          </Button>
          <Button
            size="sm"
            tone="error"
            loading={saving}
            onClick={() => {
              void save(true);
            }}
          >
            Remove for everyone
          </Button>
        </div>
      ) : (
        <>
          <div className={row}>
            <div className={css({ flex: "[1 1 210px]", minWidth: "0" })}>
              <TextInput
                value={current.name}
                size="md"
                width="fullWidth"
                placeholder="Name this view"
                aria-label="View name"
                autoFocus={!existing}
                maxLength={48}
                disabled={saving}
                invalid={duplicate}
                onChange={(name) => change({ name })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                  }
                }}
              />
            </div>
            <div className={css({ display: "flex", gap: "1" })}>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName="undo"
                tooltip="Undo"
                onClick={undo}
                disabled={saving || !undo}
              />
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                prefix={
                  <Icon
                    name="undo"
                    className={css({ transform: "[scaleX(-1)]" })}
                  />
                }
                tooltip="Redo"
                onClick={redo}
                disabled={saving || !redo}
              />
              {record && (
                <Button
                  size="sm"
                  variant="ghost"
                  tone="neutral"
                  iconName="trash"
                  tooltip="Remove view"
                  onClick={() => setRemoving(true)}
                  disabled={saving}
                />
              )}
            </div>
            <div className={css({ display: "flex", gap: "2", ml: "auto" })}>
              <Button
                size="sm"
                tone="neutral"
                variant="ghost"
                disabled={saving}
                loading={closing}
                onClick={() => {
                  setClosing(true);
                  onCancel();
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                tone="brand"
                loading={saving}
                disabled={closing || !valid || (!editor.dirty && !!existing)}
                onClick={() => {
                  void save();
                }}
              >
                {current.published
                  ? record?.published
                    ? "Save public view"
                    : "Publish view"
                  : record?.published
                    ? "Unpublish and save"
                    : "Save for web"}
              </Button>
            </div>
          </div>
          <div className={row}>
            <span className={hint}>Shared on {scope}</span>
            {lockedDefault ? (
              <span
                className={css({
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "1",
                  textStyle: "xs",
                  color: "fg.body",
                })}
              >
                <Icon name="starFilled" size="xs" />
                Default view
              </span>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                tone={current.isDefault ? "brand" : "neutral"}
                disabled={saving}
                iconName={current.isDefault ? "starFilled" : "star"}
                aria-pressed={current.isDefault}
                onClick={() => change({ isDefault: !current.isDefault })}
              >
                {current.isDefault ? "Default view" : "Make default"}
              </Button>
            )}
            {duplicate && (
              <span role="alert" className={hint}>
                Choose a different view name.
              </span>
            )}
          </div>
          <div className={row}>
            <Checkbox
              value={current.published}
              label="Make this view public"
              onChange={(published) => change({ published })}
              disabled={saving}
            />
            <span className={hint}>
              {current.published
                ? "Anyone can read this view’s layout, filters and earlier versions. Access to the underlying entities stays the same."
                : record?.published
                  ? "Saving removes this view’s public sharing rule. Other sharing permissions still apply."
                  : "This view and its filters use the web’s sharing permissions."}
            </span>
          </div>
        </>
      )}
    </div>
  );
};
