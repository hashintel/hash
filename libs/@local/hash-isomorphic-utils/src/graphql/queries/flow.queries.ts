import { gql } from "@apollo/client";

export const getFlowRunsQuery = gql`
  query getFlowRuns($cursor: String, $limit: Int) {
    getFlowRuns(cursor: $cursor, limit: $limit) {
      totalCount
      nextCursor
      flowRuns {
        name
        flowDefinitionEntityId
        flowRunEntityId
        flowScheduleId
        webId
        status
        startedAt
        closedAt
        openInputRequests
      }
    }
  }
`;

export const getMyOpenInputRequestsQuery = gql`
  query getMyOpenInputRequests(
    $cursor: String
    $limit: Int
    $answered: [String!]
  ) {
    getMyOpenInputRequests(
      cursor: $cursor
      limit: $limit
      answered: $answered
    ) {
      pendingAnswerKeys
      totalCount
      nextCursor
      requests {
        executionId
        requestKey
        request
        flowRunEntityId
        flowDefinitionEntityId
        flowRunName
      }
    }
  }
`;

export const getFlowRunById = gql`
  query getFlowRunById($flowRunEntityId: EntityId!) {
    getFlowRunById(flowRunEntityId: $flowRunEntityId) {
      name
      flowDefinitionEntityId
      flowRunEntityId
      flowScheduleId
      webId
      status
      startedAt
      closedAt
      updatedAt
      flowInputs
      dataSources
      outputs {
        outputName
        payload
      }
      failure {
        message
      }
      openInputRequests
    }
  }
`;

export const getFlowRunEventsQuery = gql`
  query getFlowRunEvents(
    $flowRunEntityId: EntityId!
    $after: String
    $first: Int
  ) {
    getFlowRunById(flowRunEntityId: $flowRunEntityId) {
      flowRunEntityId
      events(after: $after, first: $first) {
        endCursor
        hasNextPage
        runId
        restarted
        keptUpTo
        events
      }
    }
  }
`;

export const submitExternalInputResponseMutation = gql`
  mutation submitExternalInputResponse(
    $flowRunEntityId: EntityId!
    $expectedExecutionId: String
    $response: ExternalInputResponseWithoutUser!
  ) {
    submitExternalInputResponse(
      flowRunEntityId: $flowRunEntityId
      expectedExecutionId: $expectedExecutionId
      response: $response
    )
  }
`;
