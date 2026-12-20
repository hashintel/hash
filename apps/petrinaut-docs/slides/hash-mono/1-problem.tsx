import { Reveal, useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "The problem";
export const notes = {
  default:
    "HASH Mono has an advance of 0.62 em, and the small text styles add 0.01 em of tracking, so each character takes 0.63 em.",
  byStep: {
    1: "JetBrains Mono, which the code editor uses, takes 0.60 em. The same expression is visibly shorter.",
    2: "The difference is 4.8% per character. In the properties panel that decides whether a name fits its field, and the Definitions view and the code editor do not line up.",
  },
};

const line = "infection_rate * susceptible * infected";

const Problem = () => {
  useSteps(3);
  return (
    <Page
      index="01"
      section="The problem"
      title="HASH Mono sets wider than the code editor’s font"
    >
      <div className="hm-row">
        <Label name="HASH Mono" value="0.630 em" />
        <Specimen face="shipped" size={2.75} tracking={0.01}>
          {line}
        </Specimen>
      </div>
      <Reveal at={1}>
        <div className="hm-row">
          <Label name="JetBrains Mono" value="0.600 em" />
          <Specimen face="reference" size={2.75} weight={400}>
            {line}
          </Specimen>
        </div>
      </Reveal>
      <Reveal at={2}>
        <p className="hm-caption">
          <span className="hm-red">4.8% wider per character.</span> Names fill
          their fields sooner, and the two views of the same code do not line
          up.
        </p>
      </Reveal>
    </Page>
  );
};

export default Problem;
