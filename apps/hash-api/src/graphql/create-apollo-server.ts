import { performance } from "node:perf_hooks";

import { ApolloServer, type ApolloServerPlugin } from "@apollo/server";
import { ApolloServerPluginDrainHttpServer } from "@apollo/server/plugin/drainHttpServer";
import {
  ApolloServerPluginLandingPageLocalDefault,
  ApolloServerPluginLandingPageProductionDefault,
} from "@apollo/server/plugin/landingPage/default";
import { KeyvAdapter } from "@apollo/utils.keyvadapter";
import { expressMiddleware } from "@as-integrations/express5";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { context } from "@opentelemetry/api";
import { getRPCMetadata } from "@opentelemetry/core";
import * as Sentry from "@sentry/node";

import { createRunningFlowRunHistoryCache } from "@local/hash-backend-utils/flows/run-events/running-flow-run-history-cache";
import { schema } from "@local/hash-isomorphic-utils/graphql/type-defs/schema";
import {
  getHashClientTypeFromRequest,
  getUserAgentFromRequest,
  hashClientHeaderKey,
} from "@local/hash-isomorphic-utils/http-requests";

import { getActorIdFromRequest } from "../auth/get-actor-id";
import { extractKratosSessionCredentials } from "../graph/hashql-client";
import { isProdEnv } from "../lib/env-config";
import { resolvers } from "./resolvers";

import type { EmailTransporter } from "../email/create-email-transporter";
import type { GraphApi } from "../graph/context-types";
import type { GraphQLContext } from "./context";
import type { FileStorageProvider } from "@local/hash-backend-utils/file-storage";
import type { Logger } from "@local/hash-backend-utils/logger";
import type { TemporalClient } from "@local/hash-backend-utils/temporal";
import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { StatsD } from "hot-shots";
import type Keyv from "keyv";
import type { Server } from "node:http";

const statsPlugin = ({
  statsd,
}: {
  statsd?: StatsD;
}): ApolloServerPlugin<GraphQLContext> => ({
  requestDidStart: async () => {
    const startTimestamp = performance.now();

    return {
      didResolveOperation: async (didResolveOperationCtx) => {
        const operationName = didResolveOperationCtx.operationName;
        if (operationName) {
          statsd?.increment(operationName, ["graphql"]);
        }
      },

      executionDidStart: async ({ request }) => {
        const scope = Sentry.getCurrentScope();

        scope.setContext("graphql", {
          query: request.query,
          variables: request.variables,
        });
      },

      didEncounterErrors: async (ctx) => {
        for (const err of ctx.errors) {
          // Don't send ForbiddenErrors to Sentry – we can add more here as needed
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- this may be undefined
          if (err.extensions?.code === "FORBIDDEN") {
            continue;
          }

          if (err.path) {
            Sentry.getCurrentScope().addBreadcrumb({
              category: "query-path",
              message: err.path.join(" > "),
            });
          }

          Sentry.captureException(err);
        }
      },

      willSendResponse: async (ctx) => {
        if (ctx.operationName === "IntrospectionQuery") {
          // Ignore introspection queries from graphiql
          return;
        }
        const elapsed = performance.now() - startTimestamp;

        // take the first part of the UA to help identify browser vs server requests
        const userAgent = ctx.request.http?.headers
          .get("user-agent")
          ?.split(" ")[0];

        const msg = {
          operation: ctx.operationName,
          elapsed: `${elapsed.toFixed(2)}ms`,
          clientInfo: {
            clientName: ctx.request.http?.headers.get(hashClientHeaderKey),
          },
          userAgent,
        };
        const operationType = ctx.operation?.operation ?? "graphql";
        const operationLabel = `${operationType} ${ctx.operationName ?? "anonymous"}`;
        // Use the request-scoped logger so log lines correlate with the
        // rest of the request via the requestId set in the context.
        const reqLogger = ctx.contextValue.logger;
        if (ctx.errors) {
          if (ctx.errors[0]?.extensions.code !== "FORBIDDEN") {
            /** Log errors unrelated to auth failures */
            reqLogger.error(`${operationLabel} failed`, {
              ...msg,
              errors: ctx.errors,
              stack: ctx.errors.map((err) => err.stack),
            });
          }
        } else {
          reqLogger.info(operationLabel, msg);
          if (ctx.operationName) {
            statsd?.timing(ctx.operationName, elapsed, 1, ["graphql"]);
          }
        }
      },
    };
  },
});

/** Same keys `@opentelemetry/instrumentation-graphql` uses on its own spans. */
const graphqlOperationNameAttribute = "graphql.operation.name";
const graphqlOperationTypeAttribute = "graphql.operation.type";

const maxOperationNameLength = 128;

/**
 * Record the GraphQL operation on the HTTP server span, which carries the same
 * name for every GraphQL request and is what Tempo's processors read.
 *
 * An attribute rather than the span name, because operation names come from the
 * client and a name would let a caller mint a metric series per request.
 * `getRPCMetadata` yields the server span rather than whichever span is
 * innermost here.
 */
const tracingPlugin = (): ApolloServerPlugin<GraphQLContext> => ({
  requestDidStart: async () => ({
    didResolveOperation: async ({ operationName, operation }) => {
      const span = getRPCMetadata(context.active())?.span;
      if (!span) {
        return;
      }
      const operationType = operation?.operation;
      if (operationType) {
        span.setAttribute(graphqlOperationTypeAttribute, operationType);
      }
      if (operationName) {
        // Length is otherwise bounded only by the request body limit, and
        // `/graphql` answers unauthenticated requests.
        span.setAttribute(
          graphqlOperationNameAttribute,
          operationName.slice(0, maxOperationNameLength),
        );
      }
    },
  }),
});

export interface CreateApolloServerParams {
  graphApi: GraphApi;
  cache: Keyv;
  uploadProvider: FileStorageProvider;
  temporalClient: TemporalClient;
  vaultClient?: VaultClient;
  emailTransporter: EmailTransporter;
  logger: Logger;
  statsd?: StatsD;
  httpServer: Server;
}

export const createApolloServer = async ({
  graphApi,
  cache,
  emailTransporter,
  uploadProvider,
  temporalClient,
  vaultClient,
  logger,
  statsd,
  httpServer,
}: CreateApolloServerParams) => {
  // go via makeExecutableSchema to set inheritResolversFromInterfaces
  const combinedSchema = makeExecutableSchema({
    typeDefs: schema,
    resolvers,
    inheritResolversFromInterfaces: true,
  });

  const dataSources: GraphQLContext["dataSources"] = {
    graphApi,
    uploadProvider,
  };

  const runningFlowRunHistories = createRunningFlowRunHistoryCache();

  const server = new ApolloServer<GraphQLContext>({
    schema: combinedSchema,
    cache: new KeyvAdapter(cache),
    logger: logger.child({ service: "graphql" }),
    introspection: !isProdEnv,
    includeStacktraceInErrorResponses: !isProdEnv,
    plugins: [
      isProdEnv
        ? ApolloServerPluginLandingPageProductionDefault({ footer: false })
        : ApolloServerPluginLandingPageLocalDefault({
            embed: {
              endpointIsEditable: false,
              initialState: {
                pollForSchemaUpdates: false,
              },
              runTelemetry: false,
            },
            document: `{
  me {
    subgraph {
      vertices
    }
  }
}`,
          }),
      statsPlugin({ statsd }),
      tracingPlugin(),
      ApolloServerPluginDrainHttpServer({ httpServer }),
    ],
  });

  // Note: the server must be started before the middleware can be applied
  await server.start();

  const middleware = expressMiddleware(server, {
    context: async ({ req, res }): Promise<GraphQLContext> => ({
      dataSources,
      authentication: { actorId: getActorIdFromRequest(req) },
      kratosSession: extractKratosSessionCredentials(req),
      provenance: {
        actorType: "user",
        origin: {
          type: getHashClientTypeFromRequest(req) ?? "api",
          userAgent: getUserAgentFromRequest(req),
        },
      },
      user: req.user,
      emailTransporter,
      logger: logger.child({
        requestId: res.get("x-hash-request-id") ?? "",
      }),
      temporal: temporalClient,
      flowRunRecords: new Map(),
      runningFlowRunHistories,
      vault: vaultClient,
    }),
  });

  return [server, middleware] as const;
};
