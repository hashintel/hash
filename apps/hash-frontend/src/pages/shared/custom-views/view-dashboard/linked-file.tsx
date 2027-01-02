import dynamic from "next/dynamic";
import { useState } from "react";

import { Button, LoadingSpinner, Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useSlideStack } from "../../slide-stack";
import { heading, hint, row, stack } from "../styles";
import { fileLookup, fileSource } from "./file-source";
import { useLookupPage } from "./use-lookup-page";

import type { FilePreview } from "../model";
import type { EntityId } from "@blockprotocol/type-system";

const Pdf = dynamic(
  () => import("../../pdf-preview").then((module) => module.PdfPreview),
  {
    ssr: false,
    loading: () => <LoadingSpinner />,
  },
);
const Word = dynamic(
  () => import("../../docx-preview").then((module) => module.DocxPreview),
  {
    ssr: false,
    loading: () => <LoadingSpinner />,
  },
);

const Preview = ({
  source,
  title,
}: {
  source: ReturnType<typeof fileSource>;
  title: string;
}) => {
  const [failed, setFailed] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const { url, format, directUrl } = source;
  if (!url || failed || format === "other") {
    return (
      <p className={hint}>
        No inline preview available. Open the file for details.
      </p>
    );
  }
  const onUnavailable = () => setFailed(true);
  if (format === "image") {
    return (
      <img
        src={url}
        alt={source.description ?? title}
        referrerPolicy="no-referrer"
        onError={onUnavailable}
        className={css({
          display: "block",
          mx: "auto",
          maxWidth: "full",
          maxHeight: "[520px]",
          objectFit: "contain",
          borderRadius: "md",
        })}
      />
    );
  }
  const props = { url, directUrl, showSearch, setShowSearch, onUnavailable };
  return (
    <div className={css({ position: "relative", width: "full" })}>
      <Button
        size="xs"
        variant="ghost"
        tone="neutral"
        iconName="search"
        aria-label="Search in document"
        onClick={() => setShowSearch(!showSearch)}
      />
      {format === "pdf" ? (
        <Pdf {...props} showThumbnails={false} />
      ) : (
        <Word {...props} />
      )}
    </div>
  );
};

export const LinkedFile = ({
  entityId,
  preview,
}: {
  entityId: EntityId;
  preview: FilePreview;
}) => {
  const { pushToSlideStack } = useSlideStack();
  const page = useLookupPage(fileLookup(preview), entityId, undefined, false);
  const [selected, setSelected] = useState<EntityId>();
  const files = page.results.flatMap(({ item, label }) => {
    const source = fileSource(item.properties);
    return !preview.format || preview.format === source.format
      ? [{ value: item.entityId, text: source.name ?? label, source }]
      : [];
  });
  const file = files.find(({ value }) => value === selected) ?? files[0];
  return (
    <div className={stack}>
      {file ? (
        <>
          <div className={row}>
            {files.length > 1 ? (
              <div className={css({ minWidth: "0", flex: "1" })}>
                <Select<EntityId>
                  aria-label="Linked file"
                  size="sm"
                  width="fullWidth"
                  items={files}
                  required
                  value={file.value}
                  searchable={files.length > 8}
                  onChange={setSelected}
                />
              </div>
            ) : (
              <span
                className={cx(
                  heading,
                  css({ overflowWrap: "anywhere", textStyle: "sm" }),
                )}
              >
                {file.text}
              </span>
            )}
            <Button
              size="sm"
              variant="ghost"
              tone="neutral"
              iconName="arrowUpRight"
              onClick={() =>
                pushToSlideStack({
                  kind: "entity",
                  itemId: file.value,
                  onEntityDbChange: page.refresh,
                })
              }
            >
              Open file
            </Button>
          </div>
          <Preview
            key={file.value + file.source.url}
            source={file.source}
            title={file.text}
          />
        </>
      ) : (
        !page.loading &&
        !page.error && (
          <p role="status" className={hint}>
            {page.hasMore
              ? "No matching files in these results."
              : "No matching files are visible for this entity."}
          </p>
        )
      )}
      {page.loading ? (
        <span role="status" aria-label="Loading linked files">
          <LoadingSpinner />
        </span>
      ) : page.error ? (
        <div role="alert" className={row}>
          <span className={hint}>Couldn’t load linked files.</span>
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            onClick={file ? page.loadMore : page.refresh}
          >
            Retry
          </Button>
        </div>
      ) : (
        page.hasMore && (
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            onClick={page.loadMore}
          >
            Load more files
          </Button>
        )
      )}
    </div>
  );
};
