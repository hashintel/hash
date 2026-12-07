import { gql } from "@apollo/client";

export const connectClayIntegrationMutation = gql`
  mutation connectClayIntegration($apiKey: String!) {
    connectClayIntegration(apiKey: $apiKey)
  }
`;

export const disconnectClayIntegrationMutation = gql`
  mutation disconnectClayIntegration {
    disconnectClayIntegration
  }
`;
