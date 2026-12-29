import type { BaseUrl, Conversions } from "@blockprotocol/type-system";

export type UnitSystem = "Metric" | "Imperial" | "US Customary";

export type UnitDefinition = {
  systems?: UnitSystem[];
  dataTypeBaseUrl?: BaseUrl;
  title: string;
  titlePlural?: string;
  singularTitle?: string;
  description: string;
  symbol: string;
  minimum?: number;
  conversions?: Record<BaseUrl, Conversions>;
};

export type UnitGroup = {
  title: string;
  titlePlural?: string;
  description: string;
  units: UnitDefinition[];
  sharedUnits?: string[];
};
