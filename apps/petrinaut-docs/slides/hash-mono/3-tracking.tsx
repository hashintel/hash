import { useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "Tracking";
export const notes = {
  default:
    "The first route is tracking: negative letter-spacing in CSS. It leaves the font files alone. This is the text as it ships.",
  byStep: {
    1: "To reach the length of width 88 the tracking has to be -0.074 em. The letters keep their width, so only the gaps close and neighbours start to touch. Around -0.02 em is the most that still reads well, and that saves under 5%.",
  },
};

const Tracking = () => {
  const { step } = useSteps(2);
  const tight = step >= 1;
  return (
    <Page
      index="03"
      section="First route"
      title="Tracking closes the gaps and leaves the letters as wide"
    >
      <div className="hm-row">
        <Label
          name="Tracking"
          value={tight ? "-0.074 em" : "0.010 em, as shipped"}
        />
        <Specimen face="shipped" size={6.5} tracking={tight ? -0.074 : 0.01}>
          SupplierDisruption
        </Specimen>
      </div>
      <div className="hm-readout">
        <div>
          <b>{tight ? "0.546" : "0.630"} em</b>
          <span>per character</span>
        </div>
        <div>
          <b className={tight ? "hm-red" : undefined}>
            {tight ? "Letters touch" : "Even rhythm"}
          </b>
          <span>spacing</span>
        </div>
      </div>
    </Page>
  );
};

export default Tracking;
