import { Reveal, useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "Code ligatures";
export const notes = {
  default:
    "HASH Mono has no ligatures. These are the nine operator sequences I added, shown as typed.",
  byStep: {
    1: "And as ligatures. Each one is assembled from the font's own hyphen, equals, chevrons and slash at every weight and width, so the strokes match the text around them. Bars are lengthened by moving their end points, which keeps their thickness.",
    2: "They are a discretionary feature, off unless a surface asks for it. The code editor can turn them on; a Name field keeps showing exactly what was typed.",
  },
};

const operators = "->  <-  =>  ==  ===\n!=  !==  <=  >=";

const Ligatures = () => {
  const { step } = useSteps(3);
  const on = step >= 1;
  return (
    <Page
      index="08"
      section="Added on the way"
      title="Nine code ligatures, built from the font’s own strokes"
    >
      <div className="hm-row">
        <Label name="Ligatures" value={on ? "on" : "off, as typed"} />
        <Specimen size={6.5} features={on ? '"dlig"' : "normal"}>
          {operators}
        </Specimen>
      </div>
      <Reveal at={2}>
        <p className="hm-caption">
          Off unless asked for:{" "}
          <code className="hm-red">font-feature-settings: "dlig"</code>
        </p>
      </Reveal>
    </Page>
  );
};

export default Ligatures;
