import { Button, Icon, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { writeWithAssistantLabel } from "../../../../monaco/code-assistant";
import { useCodeNavigation } from "../../../../monaco/code-navigation-context";
import { usePluginAssistantEdit } from "../../../../plugins/plugin-assistant";

const assistantItemStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[6px]",
});

/**
 * The "More options" menu in the header of a code section: it loads the
 * section's default template and, where the assistant the editor shows can
 * write code, opens the request line over the section's editor.
 */
export const CodeTemplateMenu: React.FC<{
  /** The code of the section, as code navigation names it. */
  path: string;
  onLoadDefault: () => void;
  disabled?: boolean;
}> = ({ path, onLoadDefault, disabled }) => {
  const canWrite = usePluginAssistantEdit() !== undefined;
  const { open } = useCodeNavigation();

  return (
    <Menu
      trigger={
        <Button
          disabled={disabled}
          aria-label="More options"
          tooltip="More options"
          variant="ghost"
          size="sm"
          iconName="ellipsisVertical"
        />
      }
      items={[
        {
          id: "load-default",
          text: "Load default template",
          onClick: onLoadDefault,
        },
        ...(canWrite
          ? [
              {
                id: "write-with-assistant",
                text: (
                  <div className={assistantItemStyle}>
                    <Icon name="sparkles" size="sm" />
                    {writeWithAssistantLabel}
                  </div>
                ),
                onClick: () => {
                  // The menu hands the keyboard back to its button as it
                  // closes. The request line opens after that, and keeps it.
                  setTimeout(() => open(path, { prompt: true }), 0);
                },
              },
            ]
          : []),
      ]}
    />
  );
};
