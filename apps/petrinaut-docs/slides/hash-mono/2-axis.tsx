import { Reveal, useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "The constraint";
export const notes = {
  default:
    "HASH Mono is a variable font with one axis, weight, from 200 to 900. These are its seven masters.",
  byStep: {
    1: "It has no width axis, so there is no setting that narrows it. Whatever we do has to come from outside the font, or change the font.",
  },
};

const weights = [200, 300, 400, 500, 600, 700, 900];

const Axis = () => {
  useSteps(2);
  return (
    <Page
      index="02"
      section="The constraint"
      title="The font varies in weight, and in nothing else"
    >
      <div className="hm-row">
        <Label name="Weight" value="200 to 900" />
        <div className="hm-masters">
          {weights.map((weight) => (
            <Specimen key={weight} size={7} weight={weight}>
              Rg
            </Specimen>
          ))}
        </div>
      </div>
      <Reveal at={1}>
        <div className="hm-row">
          <Label name="Width" value="none" />
          <p className="hm-caption hm-red">
            No axis to turn. Narrowing has to come from spacing, or from new
            outlines.
          </p>
        </div>
      </Reveal>
    </Page>
  );
};

export default Axis;
