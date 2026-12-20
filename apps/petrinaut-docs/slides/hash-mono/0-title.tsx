import { Slide } from "@archinaut/slides";

export const title = "HASH Mono, narrower";
export const notes =
  "This deck covers an experiment on HASH Mono, the monospaced face Petrinaut uses for names and code. It started from one question: can the font be made narrower? The answer is a width axis, plus two additions that came up on the way: code ligatures and a set of maths operators. Nothing here has shipped.";

const Title = () => (
  <Slide className="hm-cover">
    <header className="hm__head">
      <span className="hm__index">00</span>
      <span>Petrinaut typography</span>
    </header>
    <h1>{"HASH Mono,\nnarrower"}</h1>
    <p>
      A width axis, code ligatures and maths operators for Petrinaut’s
      monospaced text.
    </p>
  </Slide>
);

export default Title;
