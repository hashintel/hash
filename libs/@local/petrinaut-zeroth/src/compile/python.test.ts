import { expect, test } from "vitest";

import {
  createPythonNamer,
  pythonAssignment,
  pythonComment,
  pythonString,
} from "./python";

test("names become snake case, and no name is handed out twice", () => {
  const nameOf = createPythonNamer(["net"]);

  expect(nameOf("FreeStaff")).toBe("free_staff");
  expect(nameOf("free staff")).toBe("free_staff_2");
  expect(nameOf("Net")).toBe("net_2");
  expect(nameOf("2Fast")).toBe("_2_fast");
  expect(nameOf("lambda")).toBe("lambda_");
  expect(nameOf("…")).toBe("unnamed");
});

test("a call is broken over lines once it passes the line width", () => {
  expect(pythonAssignment("arc", "Arc", ['"production"', "2"])).toBe(
    'arc = Arc("production", 2)',
  );
  expect(
    pythonAssignment("place", "Place", [
      "0",
      "inputs=[a_long_arc_name_one, a_long_arc_name_two, a_long_arc_name_three]",
      'name="Place"',
    ]),
  ).toBe(
    'place = Place(\n    0,\n    inputs=[a_long_arc_name_one, a_long_arc_name_two, a_long_arc_name_three],\n    name="Place",\n)',
  );
});

test("text is quoted and commented as Python reads it", () => {
  expect(pythonString('a "b"\n')).toBe('"a \\"b\\"\\n"');
  expect(pythonComment("one\n\ntwo")).toBe("# one\n#\n# two");
});
