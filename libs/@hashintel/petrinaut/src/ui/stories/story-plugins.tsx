import { useState } from "react";

import { Button, Icon } from "@hashintel/ds-components";

import { useStore } from "../../react/shared/use-store";
import {
  definePetrinautPlugin,
  type PluginHook,
} from "../plugins/define-petrinaut-plugin";
import { describeRefusal } from "../plugins/plugin-access";
import { textEditScope, writeUntilChecked } from "../plugins/text-edit";
import { EchoChat, PlaceCount, TransitionList } from "./story-plugin-parts";

import type { TextEditReply, TextEditRequest } from "../plugins/text-edit";
import type { Tour } from "../tour/tour-player";
import type { SDCPN, SelectionItem } from "@hashintel/petrinaut-core";

const CounterPlugin = definePetrinautPlugin({
  id: "story.counter",
  name: "Counter",
  description: "Counts clicks at the end of the top bar.",
  author: "Storybook",
  topBarItems: { counter: { place: "top-bar-end" } },
});

const useCounterPlugin: PluginHook<typeof CounterPlugin> = () => {
  const [count, setCount] = useState(0);

  return {
    topBarItems: {
      counter: (
        <Button size="sm" variant="ghost" onClick={() => setCount(count + 1)}>
          {`Clicked ${count}`}
        </Button>
      ),
    },
  };
};

const NetSummaryPlugin = definePetrinautPlugin({
  id: "story.net-summary",
  name: "Net summary",
  description:
    "Shows the place count before the title, and lays the net out from the viewport controls.",
  author: "Storybook",
  access: { document: "write" },
  settings: {
    showCount: {
      type: "boolean",
      default: true,
      label: "Place count",
      description: "Show the number of places before the title.",
      section: "viewport",
    },
  },
  buttons: { layout: { label: "Lay out the net", place: "viewport-controls" } },
  topBarItems: { count: { place: "top-bar-start" } },
});

const useNetSummaryPlugin: PluginHook<typeof NetSummaryPlugin> = (api) => ({
  buttons: {
    layout: {
      icon: <Icon name="diagramProject" size="xs" />,
      onClick: () => {
        void api.document.edit.applyAutoLayout().then((result) => {
          if (!result.applied) {
            api.notifications.add({
              message: describeRefusal(result.reason),
              tone: "error",
            });
          }
        });
      },
    },
  },
  topBarItems: {
    count: api.settings.get("showCount") ? (
      <PlaceCount document={api.document} />
    ) : null,
  },
});

const StoryNetsPlugin = definePetrinautPlugin({
  id: "story.nets",
  name: "Nets",
  description:
    "New and Open in the menu, over the nets the story keeps in memory.",
  author: "Storybook",
  access: { nets: "write" },
  menuItems: { new: { label: "New" }, open: { label: "Open" } },
});

const useStoryNetsPlugin: PluginHook<typeof StoryNetsPlugin> = (api) => {
  const nets = useStore(api.nets.existing);

  return {
    menuItems: {
      new: {
        run: () =>
          api.nets.create({
            title: "Untitled",
            petriNetDefinition: {
              places: [],
              transitions: [],
              types: [],
              parameters: [],
              differentialEquations: [],
            },
          }),
      },
      open: {
        items: nets.map((net) => ({
          id: net.netId,
          label: net.title,
          run: () => api.nets.open(net.netId),
        })),
      },
    },
  };
};

/** New and Open in the menu, as a host that stores nets would add them. */
export const storyNetsPlugin = StoryNetsPlugin(useStoryNetsPlugin);

const TransitionsPlugin = definePetrinautPlugin({
  id: "story.transitions",
  name: "Transitions",
  description: "Lists the transitions, and highlights the one pointed at.",
  author: "Storybook",
  access: { document: "read", editor: "write" },
  bottomPanelViews: { transitions: { title: "Transitions" } },
});

const useTransitionsPlugin: PluginHook<typeof TransitionsPlugin> = ({
  document,
  editor,
}) => ({
  bottomPanelViews: {
    transitions: {
      content: <TransitionList document={document} editor={editor} />,
    },
  },
});

const TourPlugin = definePetrinautPlugin({
  id: "story.tour",
  name: "Tour",
  description: "Shows a person around the epidemic model.",
  author: "Storybook",
  access: { document: "read", tours: "write" },
  topBarItems: { start: { place: "top-bar-end" } },
});

/** The objects with these names, in this order. A document gives its objects their ids. */
const itemsNamed = (net: SDCPN, ...names: string[]): SelectionItem[] => {
  const objects = [
    ...net.places.map((place) => ({ ...place, type: "place" as const })),
    ...net.transitions.map((transition) => ({
      ...transition,
      type: "transition" as const,
    })),
    ...net.parameters.map((parameter) => ({
      ...parameter,
      type: "parameter" as const,
    })),
  ];

  return names.flatMap((wanted) =>
    objects.flatMap(({ type, id, name }) =>
      name === wanted ? { type, id } : [],
    ),
  );
};

const epidemicTour = (net: SDCPN): Tour => ({
  title: "How an epidemic spreads",
  steps: [
    { text: "Every person is a token in one of three places.", items: [] },
    {
      text: "An infection takes one person from each of these places.",
      items: itemsNamed(net, "Susceptible", "Infected"),
      gesture: "surround",
    },
    {
      text: "It puts two infected people back, so the infection spreads.",
      items: itemsNamed(net, "Infection", "Infected"),
    },
    {
      text: "Each infected person recovers in the end.",
      items: itemsNamed(net, "Infected", "Recovery", "Recovered"),
      gesture: "trace",
    },
    {
      text: "Raise the infection rate, and the epidemic peaks earlier.",
      items: itemsNamed(net, "infection_rate"),
    },
  ],
});

const useTourPlugin: PluginHook<typeof TourPlugin> = ({ document, tours }) => ({
  topBarItems: {
    start: (
      <Button
        size="sm"
        onClick={() => tours.start(epidemicTour(document.net.get()))}
      >
        Show me around
      </Button>
    ),
  },
});

const BrokenPlugin = definePetrinautPlugin({
  id: "story.broken",
  name: "Broken example",
  description: "Throws while it starts, so the editor runs on without it.",
  author: "Storybook",
});

const useBrokenPlugin: PluginHook<typeof BrokenPlugin> = () => {
  throw new Error("The broken example plugin failed to start");
};

const EchoAssistantPlugin = definePetrinautPlugin({
  id: "storybook.echo-assistant",
  name: "Echo assistant",
  description: "Repeats what you send, to show an assistant plugin's panel.",
  assistant: true,
});

const WritingAssistantPlugin = definePetrinautPlugin({
  id: "storybook.writing-assistant",
  name: "Writing assistant",
  description:
    "Writes code back under the request as a comment, after one text that fails the check.",
  assistant: true,
  textEdit: true,
});

/** Long enough to read what the row says of the text that failed. */
const pause = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 1800);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("Stopped."));
    });
  });

/**
 * A scripted `edit`: the first text it writes names something that does not
 * exist, the check of the request says so, and the second is the code it
 * was given under the request as a comment.
 */
const writeBack = async (request: TextEditRequest): Promise<TextEditReply> => {
  const { instruction, target, signal } = request;
  if (target.language === "petrinaut-expression") {
    await pause(signal);
    return {
      kind: "declined",
      note: "The assistant of this story writes code only.",
    };
  }
  return writeUntilChecked({
    request,
    write: async ({ previous }) => {
      await pause(signal);
      return previous.length === 0
        ? { kind: "edit", text: "return notDefined;", note: "" }
        : {
            kind: "edit",
            text: `// ${instruction}\n${textEditScope(request)}`,
            note: "The same code, under the request as a comment.",
          };
    },
  });
};

/** A top-bar counter, and a place count with a setting and a layout button. */
export const contributingPlugins = [
  CounterPlugin(useCounterPlugin),
  NetSummaryPlugin(useNetSummaryPlugin),
];

/** The contributing plugins, and one whose hook throws. */
export const pluginsWithOneBroken = [
  ...contributingPlugins,
  BrokenPlugin(useBrokenPlugin),
];

export const transitionsPlugin = TransitionsPlugin(useTransitionsPlugin);

export const tourPlugin = TourPlugin(useTourPlugin);

export const echoAssistantPlugin = EchoAssistantPlugin({
  assistant: { content: <EchoChat /> },
});

export const writingAssistantPlugin = WritingAssistantPlugin({
  assistant: { content: <EchoChat /> },
  textEdit: { edit: writeBack },
});
