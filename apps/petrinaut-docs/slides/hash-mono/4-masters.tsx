import { Reveal, useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "The build";
export const notes = {
  default:
    "The second route changes the font. Start from the seven weight masters.",
  byStep: {
    1: "For each one, make a narrow copy by scaling every horizontal coordinate to 60%. Heights, baselines and the order of points stay the same, which is what lets the two interpolate.",
    2: "The fourteen masters are compiled back into one variable font with two axes. At width 100 its outlines and advances are identical to the shipped font.",
  },
};

const weights = [200, 300, 400, 500, 600, 700, 900];

const Masters = () => {
  useSteps(3);
  return (
    <Page
      index="04"
      section="Second route"
      title="Each weight master gets a narrow twin"
    >
      <div className="hm-row">
        <Label name="Width 100" value="as drawn" />
        <div className="hm-masters">
          {weights.map((weight) => (
            <Specimen key={weight} size={6} weight={weight}>
              ag
            </Specimen>
          ))}
        </div>
      </div>
      <Reveal at={1}>
        <div className="hm-row">
          <Label name="Width 60" value="squeezed" />
          <div className="hm-masters">
            {weights.map((weight) => (
              <Specimen key={weight} size={6} weight={weight} width={60}>
                ag
              </Specimen>
            ))}
          </div>
        </div>
      </Reveal>
      <Reveal at={2}>
        <p className="hm-caption">
          Fourteen masters, one variable font:{" "}
          <span className="hm-red">weight 200–900, width 60–100.</span>
        </p>
      </Reveal>
    </Page>
  );
};

export default Masters;
