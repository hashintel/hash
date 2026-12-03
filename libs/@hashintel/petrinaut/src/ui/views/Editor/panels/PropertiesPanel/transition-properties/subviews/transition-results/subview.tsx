import { use } from "react";

import {
  generateDefaultTransitionKernelCode,
  getArcEndpoint,
  getDocumentUri,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../../react/document/active-net-context";
import { CompositionContext } from "../../../../../../../../react/document/composition-context";
import { SDCPNContext } from "../../../../../../../../react/document/sdcpn-context";
import { useIsReadOnly } from "../../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../../react/editing/use-petrinaut-mutations";
import { useEditorState } from "../../../../../../../../react/state/editor-context";
import { CodeEditor } from "../../../../../../../monaco/code-editor";
import { UI_MESSAGES } from "../../../../../shared/ui-messages";
import { resolvePort } from "../../../arc-endpoint";
import { CodeTemplateMenu } from "../../../code-template-menu";
import { codeSectionStyle } from "../../../styles";
import { useTransitionPropertiesContext } from "../../context";

import type {
  Color,
  InputArc,
  OutputArc,
  ResolvedLibraries,
  SDCPN,
  Transition,
} from "@hashintel/petrinaut-core";

type Net = Pick<SDCPN, "places" | "types" | "componentInstances">;

/**
 * The name in kernel code of the place an arc ends at, and the token type of
 * that place, where the net still has both. A port is named `Instance::Port`.
 *
 * An id names a token type within one net alone, so the type is read from
 * the net that holds the place: `net` for one of its own places, the
 * component of the instance for a port.
 */
const arcPlace = (
  arc: InputArc | OutputArc,
  net: Net,
  sdcpn: SDCPN,
  libraries: ResolvedLibraries,
): { placeName: string; type: Color } | undefined => {
  const endpoint = getArcEndpoint(arc);

  if (endpoint.kind === "place") {
    const place = net.places.find(({ id }) => id === endpoint.placeId);
    const type = net.types.find(({ id }) => id === place?.colorId);
    return place && type ? { placeName: place.id, type } : undefined;
  }

  const { instance, component, port } = resolvePort(
    endpoint,
    net,
    sdcpn,
    libraries,
  );
  const type = component?.types.find(({ id }) => id === port?.colorId);
  return instance && port?.isPort && type
    ? { placeName: `${instance.id}::${port.id}`, type }
    : undefined;
};

/** The default kernel code of a transition, from its arcs to typed places. */
const defaultKernelCode = ({
  transition,
  net,
  sdcpn,
  libraries,
}: {
  transition: Transition;
  net: Net;
  sdcpn: SDCPN;
  libraries: ResolvedLibraries;
}) => {
  const templateArcs = (arcs: (InputArc | OutputArc)[]) =>
    arcs.flatMap((arc) => {
      const resolved = arcPlace(arc, net, sdcpn, libraries);
      return resolved ? [{ ...resolved, weight: arc.weight }] : [];
    });

  return generateDefaultTransitionKernelCode(
    templateArcs(
      transition.inputArcs.filter((arc) => arc.type !== "inhibitor"),
    ),
    templateArcs(transition.outputArcs),
  );
};

export const ResultsHeaderAction: React.FC = () => {
  const { logicAvailability, transition } = useTransitionPropertiesContext();
  const { updateTransition } = usePetrinautMutations();
  const { petriNetDefinition: sdcpn } = use(SDCPNContext);
  const { activeNet } = use(ActiveNetContext);
  const globalMode = useEditorState((editor) => editor.globalMode);
  const { libraries } = use(CompositionContext);

  if (globalMode !== "edit" || !logicAvailability.transitionKernel) {
    return null;
  }

  return (
    <CodeTemplateMenu
      onLoadDefault={() =>
        updateTransition({
          transitionId: transition.id,
          update: {
            transitionKernelCode: defaultKernelCode({
              transition,
              net: activeNet,
              sdcpn,
              libraries,
            }),
          },
        })
      }
    />
  );
};

export const TransitionResultsContent: React.FC = () => {
  const { transition } = useTransitionPropertiesContext();
  const { updateTransition } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  return (
    <div className={codeSectionStyle}>
      <CodeEditor
        path={getDocumentUri("transition-kernel", transition.id)}
        language="typescript"
        value={transition.transitionKernelCode || ""}
        height="100%"
        onChange={(value) => {
          if (value === undefined) {
            return;
          }

          updateTransition({
            transitionId: transition.id,
            update: { transitionKernelCode: value },
          });
        }}
        options={{ readOnly: isReadOnly }}
        tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : undefined}
      />
    </div>
  );
};
