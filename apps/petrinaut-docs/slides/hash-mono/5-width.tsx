import { useSteps } from "@archinaut/slides";

import { Label, Page, Specimen } from "./components/page";

export const title = "The width axis";
export const notes = {
  default:
    "Width is now a number. At 100 the word is exactly what ships today.",
  byStep: {
    1: "At 88 each character takes 0.546 em: 13% narrower than today, and narrower than JetBrains Mono. This is where I would start.",
    2: "At 70 it still reads, but round letters are turning oval. Below about 80 the squeeze starts to show.",
  },
};

const widths = [100, 88, 70];

const Width = () => {
  const { step } = useSteps(widths.length);
  const width = widths[step] ?? 100;
  return (
    <Page
      index="05"
      section="The result"
      title="Width becomes a setting, like weight"
    >
      <div className="hm-row">
        <Label name="Width" value={`${width}`} />
        <Specimen size={12.5} weight={410} width={width}>
          Infection
        </Specimen>
      </div>
      <div className="hm-readout">
        <div>
          <b>{((0.62 * width) / 100).toFixed(3)} em</b>
          <span>per character</span>
        </div>
        <div>
          <b className={width < 100 ? "hm-red" : undefined}>
            {width === 100
              ? "As shipped"
              : `${(100 - (62 * width) / 63).toFixed(0)}% narrower`}
          </b>
          <span>against today’s 0.630 em</span>
        </div>
      </div>
    </Page>
  );
};

export default Width;
