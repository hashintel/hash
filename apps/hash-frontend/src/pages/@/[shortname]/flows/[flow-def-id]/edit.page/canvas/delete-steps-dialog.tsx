import { Button, Dialog } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

const dialogText = css({ textStyle: "sm" });

/** Asks to confirm deleting several steps at once. A for-each step counts as one, with the steps inside it. */
export const DeleteStepsDialog = ({
  stepCount,
  onDelete,
  onClose,
}: {
  stepCount: number;
  onDelete: () => void;
  onClose: () => void;
}) => (
  <Dialog size="xs" onClose={onClose}>
    <Dialog.Header title={`Delete ${stepCount} steps?`} />
    <Dialog.Body>
      <p className={dialogText}>Their connections go with them.</p>
    </Dialog.Body>
    <Dialog.Footer
      actions={
        <>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="error" onClick={onDelete}>
            Delete {stepCount} steps
          </Button>
        </>
      }
    />
  </Dialog>
);
