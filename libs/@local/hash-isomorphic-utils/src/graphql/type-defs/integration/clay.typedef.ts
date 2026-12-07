import { gql } from "graphql-tag";

export const clayTypedef = gql`
  extend type Mutation {
    """
    Connects the authenticated user to Clay with an API key of theirs, or
    replaces the key of their existing connection. The key is stored as a
    secret and cannot be retrieved again.
    """
    connectClayIntegration(apiKey: String!): Boolean!

    """
    Removes the authenticated user's connection to Clay and erases their API
    key.
    """
    disconnectClayIntegration: Boolean!
  }
`;
