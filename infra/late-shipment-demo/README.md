# Late shipment demo

Custom views from #10946 on synthetic SAP data. A sugar delivery to a drinks manufacturer, shipment S-184, moves from 08:00 to 15:00 and puts 35 customer orders at risk.

This branch is for local demos and is not meant to be merged. All companies, orders and quantities are made up.

## Start

You need Docker with at least 8 GB of memory, Python 3.10 or later, and the tools from the repository README (`mise trust && mise install`, with `mise` activated in your shell). Ports 3300 and 5301 must be free. No API keys are needed.

1. Start the backend. The first run downloads the container images and restores the data.

   ```sh
   python3 infra/late-shipment-demo/demo.py up
   ```

2. Install and build what the frontend needs.

   ```sh
   yarn install
   turbo run codegen --filter=@apps/hash-frontend
   ```

3. Start the frontend and leave it running.

   ```sh
   cd apps/hash-frontend
   API_ORIGIN=http://localhost:5301 FRONTEND_URL=http://localhost:3300 yarn dev -p 3300
   ```

4. Sign in at <http://localhost:3300> with `alice@example.com` and `password`. The first load of each page is slow because Next.js compiles it.

## Pages

| Page | Shows |
| --- | --- |
| [Shipments](http://localhost:3300/@h/types/entity-type/shipment) | 7 open shipments, 1 delayed, 2 arriving today |
| [S-184](http://localhost:3300/@alice/entities/dc842d8b-d426-5215-bf07-f5f0b42efde8) | Planned and latest arrival, 35 orders and 44,784 units at risk |
| [Materials](http://localhost:3300/@h/types/entity-type/material) | Units ordered and safety stock per product |
| [Customers](http://localhost:3300/@h/types/entity-type/customer) | Orders and units per customer |

Open an order from the S-184 page to see its line items. 1 unit is 1 bottle.

## About the data

- The orders, order lines and recipes come from the synthetic SAP generator. Names, dates and quantities were changed to fit a drinks manufacturer.
- The generator makes outbound shipments only, so the 10 inbound shipments were built from its purchase orders.
- The demo day is fixed at 18 December 2026. "Arriving today" does not follow the real date.
- An order is at risk when it is due on the late shipment's arrival day, is not blocked, and contains a product whose recipe uses the late material. Finished stock is not considered.
- Status, the counts and the at-risk figures are stored values. Editing a shipment does not recalculate them.

## Limits

- The backend uses published images from commit `022def1801`, with the files in `api-overrides/` mounted for custom views. The Rust graph changes in #10946 are not running.
- The frontend logs a 400 for `getMyOpenInputRequests` because the API image is older than the frontend. The demo pages are not affected.
- There is no AI worker and no graph visualisation.
- Imported records are read-only in the app.
- Opening an inbox notification logs "Could not update store". The page still opens.

## Stop, check or reset

```sh
python3 infra/late-shipment-demo/demo.py verify
python3 infra/late-shipment-demo/demo.py stop
python3 infra/late-shipment-demo/demo.py reset --confirm-reset   # deletes this demo's data
```
