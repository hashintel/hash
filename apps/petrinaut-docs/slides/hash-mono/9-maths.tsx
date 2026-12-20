import { Reveal, useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "Maths operators";
export const notes = {
  default:
    "Petrinaut's expressions are mostly arithmetic. As shipped, the asterisk sits high like a footnote mark, and the hyphen is two thirds the width of the plus.",
  byStep: {
    1: "The maths set moves a larger star onto the line the other operators sit on, and swaps the hyphen for a true minus as wide as the plus.",
    2: "Comments, the power operator, arrows and exponents such as 1e-10 are left as typed. It is a stylistic set, so it belongs on expression fields and the code editor, not on names.",
  },
};

const Maths = () => {
  const { step } = useSteps(3);
  const on = step >= 1;
  return (
    <Page
      index="09"
      section="Added on the way"
      title="The star and the minus join the other operators"
    >
      <div className="hm-row">
        <Label name="Maths set" value={on ? "on" : "off, as shipped"} />
        <Specimen size={8.5} features={on ? '"ss20"' : "normal"}>
          a * b - c + d
        </Specimen>
      </div>
      <Reveal at={2}>
        <div className="hm-row">
          <Label name="Left as typed" />
          <Specimen size={2.75} features='"ss20"'>
            {"/* note */   x ** 2   1e-10"}
          </Specimen>
        </div>
      </Reveal>
    </Page>
  );
};

export default Maths;
