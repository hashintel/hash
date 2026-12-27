import { createFileRoute } from "@tanstack/react-router";

import { DslPage } from "../main/app/dsl/dsl-page";

export const Route = createFileRoute("/dsl")({
  component: DslPage,
});
