import { useState } from "react";

import {
  Button,
  Dialog,
  Form,
  Select,
  Tooltip,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  DEFAULT_DIFFERENTIAL_EQUATION_CODE,
  generateDefaultDifferentialEquationCode,
  placeUsesDifferentialEquation,
  tokenTypesOf,
} from "@hashintel/petrinaut-core";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { UI_MESSAGES } from "../../../../shared/ui-messages";
import { CodeTemplateMenu } from "../../code-template-menu";
import { DraftFieldInput } from "../../draft-field-input";
import { PropertyValue } from "../../property-value";
import { TitleField } from "../../title-field";
import { tokenCountLabel } from "../../token-count-label";
import { useDiffEqPropertiesContext } from "../context";
import { DifferentialEquationCodeField } from "./code-field";

import type { Color, DifferentialEquation } from "@hashintel/petrinaut-core";

// A column that fills the panel: the section of fields keeps its own height,
// and Code, below it, takes the height left over.
const equationColumnStyle = css({
  display: "flex",
  flexDirection: "column",
  paddingTop: "3",
  flex: "[1]",
  minHeight: "[0]",
});

const colorDotStyle = css({
  width: "[12px]",
  height: "[12px]",
  borderRadius: "[50%]",
  flexShrink: 0,
});

const confirmTextStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
  marginBottom: "3",
});

const confirmListStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
  marginBottom: "3",
  paddingLeft: "[20px]",
});

const confirmHintStyle = css({
  textStyle: "sm",
  color: "neutral.s80",
});

const typeOptionStyle = css({
  display: "flex",
  gap: "2",
  alignItems: "center",
});

/** Arities the select offers; a file may carry a larger one, listed then. */
const OFFERED_ARITIES = [1, 2, 3, 4];

const arityItems = (arity: number) =>
  [...OFFERED_ARITIES, ...(OFFERED_ARITIES.includes(arity) ? [] : [arity])]
    .toSorted((left, right) => left - right)
    .map((candidate) => ({
      value: String(candidate),
      text: tokenCountLabel(candidate),
    }));

/**
 * The code the equation takes when its arity changes. How the equation sees
 * tokens shapes its code, so a template nobody has edited is swapped for
 * the new arity's template; edited code is kept for the author to adapt.
 */
const codeForArity = (
  { code, arity: currentArity }: Pick<DifferentialEquation, "code" | "arity">,
  type: Color | undefined,
  arity: number,
): string => {
  if (type === undefined) {
    return code;
  }
  const untouched =
    code.trim() === "" ||
    code === DEFAULT_DIFFERENTIAL_EQUATION_CODE ||
    code === generateDefaultDifferentialEquationCode(type, currentArity);
  return untouched
    ? generateDefaultDifferentialEquationCode(type, arity)
    : code;
};

export const DiffEqMainContent: React.FC = () => {
  const {
    differentialEquation,
    types: netTypes,
    places,
  } = useDiffEqPropertiesContext();
  const types = tokenTypesOf(netTypes);
  const { updateDifferentialEquation } = usePetrinautMutations();
  const names = useEntityNames();
  // The type the user picked, while the dialog asks to confirm it.
  const [pendingTypeId, setPendingTypeId] = useState<string | null>(null);
  const isReadOnly = useIsReadOnly();
  const presentation = usePetrinautPresentation();

  const placesUsingEquation = places.filter((place) =>
    placeUsesDifferentialEquation(place, differentialEquation.id),
  );
  const equationType = types.find(
    (candidate) => candidate.id === differentialEquation.colorId,
  );

  const handleArityChange = (value: string) => {
    const arity = Number(value);
    updateDifferentialEquation({
      equationId: differentialEquation.id,
      update: {
        arity,
        code: codeForArity(differentialEquation, equationType, arity),
      },
    });
  };

  const handleTypeChange = (newTypeId: string) => {
    if (placesUsingEquation.length > 0) {
      setPendingTypeId(newTypeId);
    } else {
      updateDifferentialEquation({
        equationId: differentialEquation.id,
        update: { colorId: newTypeId },
      });
    }
  };

  const confirmTypeChange = () => {
    if (pendingTypeId !== null) {
      updateDifferentialEquation({
        equationId: differentialEquation.id,
        update: { colorId: pendingTypeId },
      });
    }
    setPendingTypeId(null);
  };

  const cancelTypeChange = () => setPendingTypeId(null);

  return (
    <>
      <div className={equationColumnStyle}>
        <Form.Section>
          <DraftFieldInput
            label="Name"
            sourceId={differentialEquation.id}
            sourceValue={differentialEquation.name}
            validate={(value) =>
              names.validate(
                { kind: "differentialEquation" },
                value,
                differentialEquation.id,
              )
            }
            onCommit={(name) =>
              updateDifferentialEquation({
                equationId: differentialEquation.id,
                update: { name },
              })
            }
            monospace
          />

          <TitleField
            sourceId={differentialEquation.id}
            sourceValue={differentialEquation.title}
            onCommit={(title) =>
              updateDifferentialEquation({
                equationId: differentialEquation.id,
                update: { title },
              })
            }
          />

          <Form.Field label="Associated Type" size="md">
            <PropertyValue text={equationType?.name}>
              <Tooltip
                content={UI_MESSAGES.READ_ONLY_MODE}
                disableTooltip={!isReadOnly}
              >
                <Select
                  required
                  value={differentialEquation.colorId ?? ""}
                  onChange={(colorId) => {
                    if (colorId) {
                      handleTypeChange(colorId);
                    }
                  }}
                  items={types.map((type) => ({
                    value: type.id,
                    text: type.name,
                  }))}
                  placeholder="Select a type"
                  size="md"
                  renderItem={(value) => {
                    const type = types.find((tp) => tp.id === value);
                    return (
                      <div className={typeOptionStyle}>
                        <div
                          className={colorDotStyle}
                          style={{ backgroundColor: type?.displayColor }}
                        />
                        {type?.name ?? value}
                      </div>
                    );
                  }}
                />
              </Tooltip>
            </PropertyValue>
          </Form.Field>

          <Form.Field label="Tokens" size="md">
            <PropertyValue text={tokenCountLabel(differentialEquation.arity)}>
              <Tooltip
                content={UI_MESSAGES.READ_ONLY_MODE}
                disableTooltip={!isReadOnly}
              >
                <Select
                  aria-label="Tokens"
                  required
                  value={String(differentialEquation.arity)}
                  onChange={handleArityChange}
                  items={arityItems(differentialEquation.arity)}
                  size="md"
                />
              </Tooltip>
            </PropertyValue>
          </Form.Field>
        </Form.Section>

        {presentation.showSourceCode && <DifferentialEquationCodeField />}
      </div>

      {pendingTypeId !== null && (
        <Dialog size="xs" onClose={cancelTypeChange}>
          <Dialog.Header title="Change Associated Type?" />
          <Dialog.Body>
            <div className={confirmTextStyle}>
              {placesUsingEquation.length === 1 ? (
                <>
                  <strong>1 place</strong> is currently using this differential
                  equation:
                </>
              ) : (
                <>
                  <strong>{placesUsingEquation.length} places</strong> are
                  currently using this differential equation:
                </>
              )}
            </div>
            <ul className={confirmListStyle}>
              {placesUsingEquation.map((place) => (
                <li key={place.id}>{place.name}</li>
              ))}
            </ul>
            <div className={confirmHintStyle}>
              Changing the type may affect how these places behave. Are you sure
              you want to continue?
            </div>
          </Dialog.Body>
          <Dialog.Footer
            actions={
              <>
                <Button
                  variant="subtle"
                  tone="neutral"
                  size="md"
                  onClick={cancelTypeChange}
                >
                  Cancel
                </Button>
                <Button
                  variant="solid"
                  tone="brand"
                  size="md"
                  onClick={confirmTypeChange}
                >
                  Change Type
                </Button>
              </>
            }
          />
        </Dialog>
      )}
    </>
  );
};

export const DiffEqCodeAction: React.FC = () => {
  const { differentialEquation, types } = useDiffEqPropertiesContext();
  const { updateDifferentialEquation } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  if (isReadOnly) {
    return null;
  }

  return (
    <CodeTemplateMenu
      onLoadDefault={() => {
        const equationType = types.find(
          (tp) => tp.id === differentialEquation.colorId,
        );

        updateDifferentialEquation({
          equationId: differentialEquation.id,
          update: {
            code: equationType
              ? generateDefaultDifferentialEquationCode(
                  equationType,
                  differentialEquation.arity,
                )
              : DEFAULT_DIFFERENTIAL_EQUATION_CODE,
          },
        });
      }}
    />
  );
};
