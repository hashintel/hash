export const chipSizes = ["xxs", "xs", "sm", "md", "lg"] as const;

export type ChipSize = (typeof chipSizes)[number];
