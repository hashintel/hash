import { Reveal, useSteps } from "@archinaut/slides";

import { Page } from "./components/page";

export const title = "The gain";
export const notes = {
  default:
    "What it buys, in a 400 pixel field at 14 pixels, the size of the Name field in the properties panel. Today it holds 45 characters.",
  byStep: {
    1: "JetBrains Mono would hold 47.",
    2: "HASH Mono at width 88 holds 52: seven more than today.",
  },
};

const Gain = () => {
  useSteps(3);
  return (
    <Page
      index="07"
      section="The gain"
      title="A 400 px field holds seven more characters"
    >
      <div className="hm-figures">
        <div className="hm-figure">
          <b>45</b>
          <span>HASH Mono today</span>
        </div>
        <Reveal at={1}>
          <div className="hm-figure">
            <b>47</b>
            <span>JetBrains Mono</span>
          </div>
        </Reveal>
        <Reveal at={2}>
          <div className="hm-figure hm-red">
            <b>52</b>
            <span>HASH Mono at width 88</span>
          </div>
        </Reveal>
      </div>
    </Page>
  );
};

export default Gain;
