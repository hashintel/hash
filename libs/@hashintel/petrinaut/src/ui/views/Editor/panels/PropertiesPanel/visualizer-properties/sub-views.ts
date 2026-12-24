import { VisualizerIcon } from "../../../../../shared/entity-icons";
import {
  VisualizerHeaderActions,
  VisualizerMainContent,
} from "./subviews/main";

import type { SubView } from "../../../../../sub-view/types";

export const visualizerSubViews: SubView[] = [
  {
    id: "visualizer-main-content",
    fullWidthCodeEditor: true,
    title: "Visualizer",
    icon: VisualizerIcon,
    main: true,
    component: VisualizerMainContent,
    headerAction: VisualizerHeaderActions,
    headerActionMutates: true,
  },
];
