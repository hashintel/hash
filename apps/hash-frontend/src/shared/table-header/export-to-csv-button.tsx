import { Tooltip } from "@mui/material";
import { unparse } from "papaparse";
import { useCallback } from "react";

import { CreateButton as ListActionButton } from "../../pages/shared/create-button";
import { FileExportRegularIcon } from "../icons/file-export-regular-icon";
import { TableHeaderButton } from "./table-header-button";

import type { CsvFile } from "./generate-csv-file";
import type { SxProps, Theme } from "@mui/material";
import type { FunctionComponent } from "react";

export type GenerateCsvFileFunction = () => CsvFile | null;

export const ExportToCsvButton: FunctionComponent<{
  generateCsvFile: GenerateCsvFileFunction;
  listAction?: boolean;
  sx?: SxProps<Theme>;
}> = ({ generateCsvFile, listAction = false, sx }) => {
  const handleExportToCsv = useCallback(() => {
    const generatedCsvFile = generateCsvFile();

    if (!generatedCsvFile) {
      return;
    }

    const { title, content } = generatedCsvFile;

    const stringifiedContent = unparse(content);

    // Create a blob with the CSV content
    const blob = new Blob([stringifiedContent], {
      type: "text/csv;charset=utf-8;",
    });

    // Create a temporary anchor element to trigger the download
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.setAttribute("download", `${title}.csv`);
    document.body.appendChild(link);

    // Trigger the download
    link.click();

    // Clean up the temporary anchor element
    document.body.removeChild(link);
  }, [generateCsvFile]);

  return (
    <Tooltip title="Export the visible rows to CSV" placement="top">
      {listAction ? (
        <ListActionButton
          variant="tertiary_quiet"
          sx={{ minWidth: "unset" }}
          endIcon={<FileExportRegularIcon />}
          onClick={handleExportToCsv}
        >
          Export
        </ListActionButton>
      ) : (
        <TableHeaderButton onClick={handleExportToCsv} sx={sx}>
          Export
        </TableHeaderButton>
      )}
    </Tooltip>
  );
};
