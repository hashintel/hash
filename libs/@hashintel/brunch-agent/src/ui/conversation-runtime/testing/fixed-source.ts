import type {
  ConversationActions,
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";

/**
 * A source that shows one view and never changes it. Create it once, outside
 * any component: the provider takes one source for its life. The actions
 * only record that they were asked for; nothing they do reaches the view.
 */
export const fixedSource = (
  view: ConversationView,
  actions: ConversationActions,
): ConversationSource => ({
  subscribe: () => () => {},
  getView: () => view,
  actions,
});
