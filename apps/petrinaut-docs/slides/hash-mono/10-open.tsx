import { Page } from "./components/page";

export const title = "What is open";
export const notes =
  "This is an experiment, not a release. The narrow masters are a mechanical squeeze, not a drawn condensed design, and below about width 80 it shows. Rebuilding the outlines dropped the font's hinting, which mostly matters for small text on Windows. And I have only looked at it in Chromium on Linux. The decisions to take: which width, whether ligatures and the maths set are wanted, and whether a type designer should redraw the narrow masters.";

const Open = () => (
  <Page
    index="10"
    section="Before it ships"
    title="An experiment, with three things open"
  >
    <ol className="hm-list">
      <li>
        <b>Mechanical squeeze</b>
        <span>Below width 80, round letters turn oval.</span>
      </li>
      <li>
        <b>Hinting removed</b>
        <span>Small text on Windows is untested.</span>
      </li>
      <li>
        <b>One browser</b>
        <span>Seen in Chromium on Linux only.</span>
      </li>
    </ol>
  </Page>
);

export default Open;
