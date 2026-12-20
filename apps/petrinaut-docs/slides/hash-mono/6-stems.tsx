import { useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "Stroke thickness";
export const notes = {
  default:
    "The squeeze has a cost. This is weight 410 at full width; its vertical stems are 76 units thick.",
  byStep: {
    1: "At width 70 the same stems are 53 units, because they were scaled with everything else. Horizontal strokes did not change, so the letters look lighter and uneven.",
    2: "The weight axis makes up for it. Raising the weight to 537 brings the stems back to 76 units. The playground does this automatically as the width changes.",
  },
};

const states = [
  { width: 100, weight: 410, stem: 76, note: "As shipped" },
  { width: 70, weight: 410, stem: 53, note: "Stems thinned" },
  { width: 70, weight: 537, stem: 76, note: "Stems restored" },
];

const Stems = () => {
  const { step } = useSteps(states.length);
  const state = states[step] ?? states[0];
  if (state === undefined) {
    return null;
  }
  return (
    <Page
      index="06"
      section="The cost"
      title="Squeezing thins the stems; weight puts them back"
    >
      <div className="hm-row">
        <Label
          name={`Width ${state.width}`}
          value={`weight ${state.weight}`}
        />
        <Specimen size={12.5} weight={state.weight} width={state.width}>
          minimum
        </Specimen>
      </div>
      <div className="hm-readout">
        <div>
          <b className={state.stem < 76 ? "hm-red" : undefined}>
            {state.stem} units
          </b>
          <span>vertical stem</span>
        </div>
        <div>
          <b>{state.note}</b>
          <span>weight {state.weight}</span>
        </div>
      </div>
    </Page>
  );
};

export default Stems;
