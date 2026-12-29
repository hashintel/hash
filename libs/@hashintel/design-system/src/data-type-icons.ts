import {
  fa100,
  faAtRegular,
  faBracketsCurly,
  faCalendarClockRegular,
  faCalendarRegular,
  faClockRegular,
  faEmptySet,
  faInputPipeRegular,
  faRulerRegular,
  faSquareCheck,
  faText,
} from "./fa-icons/icons";

import type { HashIconDefinition } from "./hash-svg-icon";
import type { StringConstraints } from "@blockprotocol/type-system";

export const identifierTypeTitles = ["URL", "URI"];

export const measurementTypeTitles = [
  "Length",
  "Imperial Length (UK)",
  "Imperial Length (US)",
  "Metric Length (SI)",
  "Inches",
  "Feet",
  "Yards",
  "Miles",
  "Nanometers",
  "Millimeters",
  "Centimeters",
  "Meters",
  "Kilometers",
];

export const getIconForDataType = ({
  title,
  format,
  type,
}: {
  title: string;
  format?: StringConstraints["format"];
  type: string;
}): HashIconDefinition["icon"] => {
  if (type === "boolean") {
    return faSquareCheck;
  }
  if (type === "number") {
    if (measurementTypeTitles.includes(title)) {
      return faRulerRegular;
    }
    return fa100;
  }
  if (type === "object") {
    return faBracketsCurly;
  }
  if (type === "null") {
    return faEmptySet;
  }
  if (type === "string") {
    if (format) {
      switch (format) {
        case "uri":
          return faInputPipeRegular;
        case "email":
          return faAtRegular;
        case "date":
          return faCalendarRegular;
        case "time":
          return faClockRegular;
        case "date-time":
          return faCalendarClockRegular;
      }
    }
    if (title === "Email") {
      return faAtRegular;
    }
    if (identifierTypeTitles.includes(title)) {
      return faInputPipeRegular;
    }
    return faText;
  }

  throw new Error(`Unhandled type: ${type}`);
};
