import type { SDCPN } from "../types/sdcpn";

/**
 * Single-stage supply chain framed as a profit-optimization problem.
 *
 * Raw inventory is replenished by a reorder policy, converted into finished
 * goods by production, and sold to arriving customer demand; demand that shows
 * up while finished-goods stock is empty is lost to a stockout. All five places
 * are uncolored — the model is about token counts and firing rates rather than
 * per-token attributes.
 *
 * Six operational decision parameters (production rate, replenishment aggressiveness,
 * batch size, selling price, expedited-shipping fraction, and marketing spend)
 * plus a market `demand_multiplier` feed a single `Profit` metric that nets
 * revenue against fulfilment, holding, backlog, stockout, and policy costs.
 * That makes this the example used to demonstrate parameter optimization;
 * scenario defaults are deliberately near — but not at — the profit optimum.
 *
 * Ships with four scenarios: baseline demand and a demand surge, each in a
 * variant that starts with stock on hand and one that starts empty.
 */
export const supplyChainProfit: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Supply Chain Profit Model",
  petriNetDefinition: {
    description:
      "Single-stage supply chain framed as a profit-optimization problem: a reorder policy replenishes raw inventory, production converts it into finished goods, and arriving demand is either sold from stock or lost to a stockout. Six decision parameters feed a single profit metric.",
    places: [
      {
        id: "place_raw_inventory",
        name: "RawInventory",
        description:
          "Raw-material stock on hand, replenished in batches by the reorder policy and consumed one unit per production run.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 400,
        y: 253,
      },
      {
        id: "place_finished_goods",
        name: "FinishedGoods",
        description:
          "Sellable stock produced from raw material; demand arriving while this is empty becomes a lost sale.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 253,
      },
      {
        id: "place_customer_demand",
        name: "CustomerDemand",
        description:
          "Open customer orders waiting to be fulfilled from stock; each accrues a backlog cost in the profit metric until it is sold or lost.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 103,
      },
      {
        id: "place_sold_orders",
        name: "SoldOrders",
        description:
          "Cumulative count of orders fulfilled from stock; the revenue side of the profit metric.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 1520,
        y: 262,
      },
      {
        id: "place_lost_sales",
        name: "LostSales",
        description:
          "Cumulative count of demand lost to stockouts; each carries a penalty cost in the profit metric.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 1520,
        y: 95,
      },
    ],
    transitions: [
      {
        id: "trans_replenish_raw",
        name: "ReplenishRawInventory",
        title: "Replenish raw inventory",
        description:
          "External supplier deliveries: each firing adds a batch of 10 raw units, at a rate set by the replenishment aggressiveness, batch size, and expedited-shipping fraction.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "place_raw_inventory",
            weight: 10,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Reorder policy driving raw-material replenishment (no input arcs, so this is
// an external source). The rate rises with the reorder threshold above a
// baseline of 80, with the batch size relative to 180, and with the expedited-
// shipping fraction. Each firing adds a batch of 10 raw tokens (output weight).
const reorderGap = Math.max(0, parameters.replenishment_aggressiveness - 80);
const batchEffect = Math.max(10, parameters.batch_size) / 180;
const expediteBoost = 1 + Math.max(0, Math.min(1, parameters.expedite_fraction)) * 0.6;
return Math.max(0, 0.015 * reorderGap * batchEffect * expediteBoost);`,
        transitionKernelCode: `// This transition only creates/routes tokens — the destination place is
// uncolored, so the kernel returns no token data.
return {};`,
        x: 120,
        y: 253,
      },
      {
        id: "trans_produce_finished",
        name: "ProduceFinishedGoods",
        title: "Produce finished goods",
        description:
          "Converts one unit of raw material into one finished good at the configured production rate.",
        inputArcs: [
          {
            placeId: "place_raw_inventory",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "place_finished_goods",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Convert raw materials into finished goods at the configured production rate
// (clamped non-negative). Each firing consumes one raw-material token and
// produces one finished good.
return Math.max(0, parameters.production_rate);`,
        transitionKernelCode: `// This transition only creates/routes tokens — the destination place is
// uncolored, so the kernel returns no token data.
return {};`,
        x: 680,
        y: 253,
      },
      {
        id: "trans_create_demand",
        name: "CustomerDemandArrives",
        title: "Customer demand arrives",
        description:
          "External demand source: arrival rate scales with the market demand multiplier and marketing spend, and falls as the selling price rises.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "place_customer_demand",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// External customer-demand arrival source (no input arcs). Base demand scales
// with the market demand multiplier, decreases as the selling price rises above
// its 34 baseline, and increases with marketing spend.
const baseDemand = 100 * parameters.demand_multiplier;
const priceEffect = Math.max(0.1, 1 - 0.018 * (parameters.selling_price - 34));
const marketingEffect = 1 + 0.015 * parameters.marketing_spend;
return Math.max(0, baseDemand * priceEffect * marketingEffect);`,
        transitionKernelCode: `// This transition only creates/routes tokens — the destination place is
// uncolored, so the kernel returns no token data.
return {};`,
        x: 680,
        y: 103,
      },
      {
        id: "trans_sell_order",
        name: "SellOrder",
        title: "Sell order",
        description:
          "Fulfils one open order from finished-goods stock; its high rate means selling wins over losing the sale whenever stock is available.",
        inputArcs: [
          {
            placeId: "place_finished_goods",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "place_customer_demand",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "place_sold_orders",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Fulfil a unit of demand from stock: requires both a finished good and an open
// demand token (two standard input arcs), so it can only fire while stock
// lasts. The high constant rate makes selling win the race against the lost-
// sale transition whenever inventory is available.
return 250;`,
        transitionKernelCode: `// This transition only creates/routes tokens — the destination place is
// uncolored, so the kernel returns no token data.
return {};`,
        x: 1240,
        y: 262,
      },
      {
        id: "trans_lost_sale",
        name: "DemandLostToStockout",
        title: "Demand lost to stockout",
        description:
          "An open order goes unmet: the inhibitor arc from FinishedGoods lets this fire only while stock is zero, turning waiting demand into lost sales.",
        inputArcs: [
          {
            placeId: "place_customer_demand",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "place_finished_goods",
            weight: 1,
            type: "inhibitor",
          },
        ],
        outputArcs: [
          {
            placeId: "place_lost_sales",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// The competing outcome when the shelf is empty: the inhibitor arc from
// FinishedGoods lets this fire ONLY when finished-goods stock is zero, turning
// otherwise-unmet demand into a lost sale.
return 40;`,
        transitionKernelCode: `// This transition only creates/routes tokens — the destination place is
// uncolored, so the kernel returns no token data.
return {};`,
        x: 1240,
        y: 95,
      },
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      {
        id: "param_production_rate",
        name: "production_rate",
        title: "Production rate",
        type: "real",
        defaultValue: "100",
      },
      {
        id: "param_replenishment_aggressiveness",
        name: "replenishment_aggressiveness",
        title: "Replenishment aggressiveness",
        type: "integer",
        defaultValue: "160",
      },
      {
        id: "param_batch_size",
        name: "batch_size",
        title: "Batch size",
        type: "integer",
        defaultValue: "180",
      },
      {
        id: "param_selling_price",
        name: "selling_price",
        title: "Selling price",
        type: "real",
        defaultValue: "34",
      },
      {
        id: "param_expedite_fraction",
        name: "expedite_fraction",
        title: "Expedited shipping fraction",
        type: "real",
        defaultValue: "0.25",
      },
      {
        id: "param_marketing_spend",
        name: "marketing_spend",
        title: "Marketing spend",
        type: "real",
        defaultValue: "20",
      },
      {
        id: "param_demand_multiplier",
        name: "demand_multiplier",
        title: "Demand multiplier",
        type: "real",
        defaultValue: "1",
      },
    ],
    metrics: [
      {
        id: "metric_service_level",
        name: "ServiceLevel",
        title: "Service level",
        description:
          "Fraction of realized customer outcomes that were sold rather than lost to stockout.",
        code: `const sold = state.places.SoldOrders.count;
const lost = state.places.LostSales.count;
const total = sold + lost;
return total === 0 ? 1 : sold / total;`,
      },
      {
        id: "metric_profit",
        name: "AdjustedProfit",
        title: "Adjusted profit",
        description:
          "Adjusted profit objective based on sold orders, lost sales, inventory/backlog holding costs, and policy costs from selling price, production rate, marketing spend, and expedited shipping fraction.",
        code: `const soldOrders = state.places.SoldOrders.count;
const lostSales = state.places.LostSales.count;
const rawInventory = state.places.RawInventory.count;
const finishedGoods = state.places.FinishedGoods.count;
const customerDemand = state.places.CustomerDemand.count;

// Metrics can read parameters directly
const sellingPrice = parameters.selling_price;
const productionRate = parameters.production_rate;
const marketingSpend = parameters.marketing_spend;
const rawExpediteFraction = parameters.expedite_fraction;
const expediteFraction = Math.max(0, Math.min(1, rawExpediteFraction));

const fulfillmentCostPerSoldOrder = 18;
const rawInventoryHoldingCost = 0.02;
const finishedGoodsHoldingCost = 0.05;
const customerDemandBacklogCost = 0.10;
const lostSalePenaltyCost = 12;

// Policy costs make all major tunable levers visible in the objective.
// They are expressed as a per-observation economic charge, so compare runs at
// the same simulation horizon.
const productionCapacityCost = 0.08 * productionRate;
const marketingCost = marketingSpend;
const expeditePremiumCost = expediteFraction * (3.5 * soldOrders + 0.02 * rawInventory + 0.05 * finishedGoods);

const revenue = soldOrders * sellingPrice;
const variableCost =
  soldOrders * fulfillmentCostPerSoldOrder +
  rawInventory * rawInventoryHoldingCost +
  finishedGoods * finishedGoodsHoldingCost +
  customerDemand * customerDemandBacklogCost +
  lostSales * lostSalePenaltyCost;

return revenue - variableCost - productionCapacityCost - marketingCost - expeditePremiumCost;`,
      },
    ],
    scenarios: [
      {
        id: "scenario_supply_chain_with_stock",
        name: "RichStock",
        title: "Rich stock",
        description: "Rich raw material and finished good stock in place.",
        scenarioParameters: [
          {
            id: "scenario_supply_chain_with_stock__param__production_rate",
            type: "real",
            name: "production_rate",
            default: 125,
          },
          {
            id: "scenario_supply_chain_with_stock__param__replenishment_aggressiveness",
            type: "integer",
            name: "replenishment_aggressiveness",
            default: 190,
          },
          {
            id: "scenario_supply_chain_with_stock__param__batch_size",
            type: "integer",
            name: "batch_size",
            default: 220,
          },
          {
            id: "scenario_supply_chain_with_stock__param__selling_price",
            type: "real",
            name: "selling_price",
            default: 37,
          },
          {
            id: "scenario_supply_chain_with_stock__param__expedite_fraction",
            type: "ratio",
            name: "expedite_fraction",
            default: 0.33,
          },
          {
            id: "scenario_supply_chain_with_stock__param__marketing_spend",
            type: "real",
            name: "marketing_spend",
            default: 32,
          },
          {
            id: "scenario_supply_chain_with_stock__param__demand_multiplier",
            type: "real",
            name: "demand_multiplier",
            default: 1,
          },
        ],
        parameterOverrides: {
          param_production_rate: "scenario.production_rate",
          param_replenishment_aggressiveness:
            "scenario.replenishment_aggressiveness",
          param_batch_size: "scenario.batch_size",
          param_selling_price: "scenario.selling_price",
          param_expedite_fraction: "scenario.expedite_fraction",
          param_marketing_spend: "scenario.marketing_spend",
          param_demand_multiplier: "scenario.demand_multiplier",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "production_rate",
                type: "real",
                expression: "125",
                exposed: true,
                optimize: null,
              },
              {
                name: "replenishment_aggressiveness",
                type: "integer",
                expression: "190",
                exposed: true,
                optimize: null,
              },
              {
                name: "batch_size",
                type: "integer",
                expression: "220",
                exposed: true,
                optimize: null,
              },
              {
                name: "selling_price",
                type: "real",
                expression: "37",
                exposed: true,
                optimize: null,
              },
              {
                name: "expedite_fraction",
                type: "ratio",
                expression: "0.33",
                exposed: true,
                optimize: null,
              },
              {
                name: "marketing_spend",
                type: "real",
                expression: "32",
                exposed: true,
                optimize: null,
              },
              {
                name: "demand_multiplier",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param_production_rate",
                expression: "scenario.production_rate",
                optimize: null,
              },
              {
                parameterId: "param_replenishment_aggressiveness",
                expression: "scenario.replenishment_aggressiveness",
                optimize: null,
              },
              {
                parameterId: "param_batch_size",
                expression: "scenario.batch_size",
                optimize: null,
              },
              {
                parameterId: "param_selling_price",
                expression: "scenario.selling_price",
                optimize: null,
              },
              {
                parameterId: "param_expedite_fraction",
                expression: "scenario.expedite_fraction",
                optimize: null,
              },
              {
                parameterId: "param_marketing_spend",
                expression: "scenario.marketing_spend",
                optimize: null,
              },
              {
                parameterId: "param_demand_multiplier",
                expression: "scenario.demand_multiplier",
                optimize: null,
              },
            ],
            places: {
              place_raw_inventory: {
                kind: "uncoloured",
                count: {
                  expression: "200",
                  optimize: null,
                },
              },
              place_finished_goods: {
                kind: "uncoloured",
                count: {
                  expression: "100",
                  optimize: null,
                },
              },
              place_customer_demand: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_sold_orders: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_lost_sales: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
      {
        id: "scenario_supply_chain_without_stock",
        name: "EmptyStock",
        title: "Empty stock",
        description: "No raw material and finished good stock in place.",
        scenarioParameters: [
          {
            id: "scenario_supply_chain_without_stock__param__production_rate",
            type: "real",
            name: "production_rate",
            default: 300,
          },
          {
            id: "scenario_supply_chain_without_stock__param__replenishment_aggressiveness",
            type: "integer",
            name: "replenishment_aggressiveness",
            default: 160,
          },
          {
            id: "scenario_supply_chain_without_stock__param__batch_size",
            type: "integer",
            name: "batch_size",
            default: 600,
          },
          {
            id: "scenario_supply_chain_without_stock__param__selling_price",
            type: "real",
            name: "selling_price",
            default: 37,
          },
          {
            id: "scenario_supply_chain_without_stock__param__expedite_fraction",
            type: "ratio",
            name: "expedite_fraction",
            default: 0.33,
          },
          {
            id: "scenario_supply_chain_without_stock__param__marketing_spend",
            type: "real",
            name: "marketing_spend",
            default: 32,
          },
          {
            id: "scenario_supply_chain_without_stock__param__demand_multiplier",
            type: "real",
            name: "demand_multiplier",
            default: 1,
          },
        ],
        parameterOverrides: {
          param_production_rate: "scenario.production_rate",
          param_replenishment_aggressiveness:
            "scenario.replenishment_aggressiveness",
          param_batch_size: "scenario.batch_size",
          param_selling_price: "scenario.selling_price",
          param_expedite_fraction: "scenario.expedite_fraction",
          param_marketing_spend: "scenario.marketing_spend",
          param_demand_multiplier: "scenario.demand_multiplier",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "production_rate",
                type: "real",
                expression: "300",
                exposed: true,
                optimize: null,
              },
              {
                name: "replenishment_aggressiveness",
                type: "integer",
                expression: "160",
                exposed: true,
                optimize: null,
              },
              {
                name: "batch_size",
                type: "integer",
                expression: "600",
                exposed: true,
                optimize: null,
              },
              {
                name: "selling_price",
                type: "real",
                expression: "37",
                exposed: true,
                optimize: null,
              },
              {
                name: "expedite_fraction",
                type: "ratio",
                expression: "0.33",
                exposed: true,
                optimize: null,
              },
              {
                name: "marketing_spend",
                type: "real",
                expression: "32",
                exposed: true,
                optimize: null,
              },
              {
                name: "demand_multiplier",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param_production_rate",
                expression: "scenario.production_rate",
                optimize: null,
              },
              {
                parameterId: "param_replenishment_aggressiveness",
                expression: "scenario.replenishment_aggressiveness",
                optimize: null,
              },
              {
                parameterId: "param_batch_size",
                expression: "scenario.batch_size",
                optimize: null,
              },
              {
                parameterId: "param_selling_price",
                expression: "scenario.selling_price",
                optimize: null,
              },
              {
                parameterId: "param_expedite_fraction",
                expression: "scenario.expedite_fraction",
                optimize: null,
              },
              {
                parameterId: "param_marketing_spend",
                expression: "scenario.marketing_spend",
                optimize: null,
              },
              {
                parameterId: "param_demand_multiplier",
                expression: "scenario.demand_multiplier",
                optimize: null,
              },
            ],
            places: {
              place_raw_inventory: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_finished_goods: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_customer_demand: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_sold_orders: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              place_lost_sales: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
    ],
  },
};
