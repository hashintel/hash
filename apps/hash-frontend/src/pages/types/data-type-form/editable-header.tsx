import { Box } from "@mui/material";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

/**
 * The edit-mode drawer header: the type's name and description shown as a
 * full-width heading. There is no display/edit swap — each field is an
 * always-mounted bare textarea overlaid on a hidden mirror that sizes it to
 * its content, so focusing or typing cannot shift the layout. Each field's
 * text style sits on its cell, which the mirror and textarea both inherit.
 */
const titleText = css({ textStyle: "2xl", fontWeight: "semibold" });
const pluralText = css({ textStyle: "xs", fontWeight: "medium" });
const descriptionText = css({ textStyle: "sm", fontWeight: "normal" });
const pluralLabel = css({
  textStyle: "xxs",
  fontWeight: "semibold",
  letterSpacing: "smallCaps",
  textTransform: "uppercase",
});
const fieldError = css({ textStyle: "xs" });

const titleColor = "#262626";
const pluralColor = "#525252";
const descriptionColor = "#525252";

const rowSx = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  maxWidth: "100%",
  cursor: "text",
  "& .edit-icon": {
    opacity: 0,
    transition: "opacity 120ms",
    display: "inline-flex",
    color: "#8d8d8d",
    flexShrink: 0,
  },
  "&:hover .edit-icon": { opacity: 1 },
  "&:focus-within .edit-icon": { opacity: 0 },
} as const;

const cellSx = {
  display: "inline-grid",
  minWidth: 0,
  maxWidth: "100%",
} as const;

const mirrorSx = {
  gridArea: "1 / 1",
  visibility: "hidden",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  // Caret room when the caret sits at the end of the text
  paddingRight: "2px",
} as const;

// The ds scoped preflight restyles inputs with boosted specificity, hence the !important
const fieldResetSx = {
  gridArea: "1 / 1",
  width: "100%",
  minWidth: 0,
  height: "100%",
  display: "block",
  margin: "0 !important",
  padding: "0 !important",
  border: "none !important",
  outline: "none !important",
  background: "transparent !important",
  boxShadow: "none !important",
  borderRadius: 0,
  resize: "none !important",
  overflow: "hidden !important",
  wordBreak: "break-word",
  "&::placeholder": { color: "#a3a3a3 !important", opacity: "1 !important" },
} as const;

const fieldErrorSx = {
  marginTop: 0.5,
  color: "#d32f2f",
} as const;

const preventNewline = (event: React.KeyboardEvent) => {
  if (event.key === "Enter") {
    event.preventDefault();
  }
};

export const EditableHeader = ({
  title,
  titlePlural,
  description,
  onTitleChange,
  onTitlePluralChange,
  onDescriptionChange,
  titleError,
  descriptionError,
  readonly,
  actions,
}: {
  title: string;
  titlePlural: string;
  description: string;
  onTitleChange: (title: string) => void;
  onTitlePluralChange: (titlePlural: string) => void;
  onDescriptionChange: (description: string) => void;
  titleError?: string;
  descriptionError?: string;
  readonly?: boolean;
  /** Rendered beside the description, at the row's far edge */
  actions?: React.ReactNode;
}) => (
  // 1px + the drawer header's own 14px puts the content 16px off the bottom
  // border, mirroring the 16px between the breadcrumb row and the title
  <Box sx={{ padding: "2px 0 1px" }}>
    {readonly ? (
      // Plain text: a read-only textarea still takes a caret on click
      <Box
        component="h2"
        className={titleText}
        sx={{
          margin: "0 !important",
          marginTop: "14px !important",
          color: titleColor,
          overflowWrap: "break-word",
        }}
      >
        {title}
      </Box>
    ) : (
      <Box component="label" sx={{ ...rowSx, marginTop: "14px" }}>
        <Box className={titleText} sx={{ ...cellSx, color: titleColor }}>
          <Box component="span" aria-hidden sx={mirrorSx}>
            {/* The trailing space keeps the mirror one step ahead of the caret */}
            {`${title || "Data type name"} `}
          </Box>
          <Box
            component="textarea"
            value={title}
            onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
              onTitleChange(event.target.value.replace(/\n/g, ""))
            }
            onKeyDown={preventNewline}
            placeholder="Data type name"
            aria-label="Data type name"
            rows={1}
            cols={1}
            data-no-autofocus=""
            sx={fieldResetSx}
          />
        </Box>
        <Box className="edit-icon">
          <Icon name="pencil" size="sm" />
        </Box>
      </Box>
    )}
    {titleError ? (
      <Box component="p" className={fieldError} sx={fieldErrorSx}>
        {titleError}
      </Box>
    ) : null}

    {/* Always shown: an unset plural displays the singular as its stand-in */}
    <Box
      component={readonly ? "div" : "label"}
      sx={{
        ...rowSx,
        // Baseline keeps the small-caps label level with the larger value
        alignItems: "baseline",
        "& .edit-icon": { ...rowSx["& .edit-icon"], alignSelf: "center" },
        gap: 0.75,
        marginTop: "2px",
        ...(readonly ? { cursor: "default" } : {}),
      }}
    >
      <Box
        component="span"
        className={pluralLabel}
        sx={{ color: "#8d8d8d", flexShrink: 0 }}
      >
        Plural
      </Box>
      {readonly ? (
        <Box
          component="span"
          className={pluralText}
          sx={{
            // The singular stand-in keeps placeholder styling, so a set
            // plural stays tellable from the fallback
            color: titlePlural.trim() ? pluralColor : "#a3a3a3",
          }}
        >
          {titlePlural.trim() || title}
        </Box>
      ) : (
        <>
          <Box className={pluralText} sx={{ ...cellSx, color: pluralColor }}>
            <Box component="span" aria-hidden sx={mirrorSx}>
              {/* Unset falls back to the singular name, shown as the placeholder */}
              {`${titlePlural || title || "The plural form"} `}
            </Box>
            <Box
              component="textarea"
              value={titlePlural}
              onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
                onTitlePluralChange(event.target.value.replace(/\n/g, ""))
              }
              onKeyDown={preventNewline}
              placeholder={title || "The plural form"}
              aria-label="Plural name"
              rows={1}
              cols={1}
              data-no-autofocus=""
              sx={fieldResetSx}
            />
          </Box>
          <Box className="edit-icon">
            <Icon name="pencil" size="xs" />
          </Box>
        </>
      )}
    </Box>

    {!readonly || description || actions ? (
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          gap: 2,
          // A step up from the title + plural cluster's 2px, so the
          // description reads as its own block
          marginTop: "14px",
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {readonly ? (
            description ? (
              <Box
                component="p"
                className={descriptionText}
                sx={{
                  margin: "0 !important",
                  color: descriptionColor,
                  overflowWrap: "break-word",
                }}
              >
                {description}
              </Box>
            ) : null
          ) : (
            <Box component="label" sx={rowSx}>
              <Box
                className={descriptionText}
                sx={{ ...cellSx, color: descriptionColor }}
              >
                <Box component="span" aria-hidden sx={mirrorSx}>
                  {`${description || "Add a description…"} `}
                </Box>
                <Box
                  component="textarea"
                  value={description}
                  onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
                    onDescriptionChange(event.target.value)
                  }
                  placeholder="Add a description…"
                  aria-label="Description"
                  rows={1}
                  cols={1}
                  data-no-autofocus=""
                  sx={fieldResetSx}
                />
              </Box>
              <Box className="edit-icon">
                <Icon name="pencil" size="xs" />
              </Box>
            </Box>
          )}
        </Box>
        {actions ? (
          // Bottom-aligned, centred on the last description line; the
          // negative margins keep the ghost button's 28px box from
          // stretching the row past an 18px text line, so edit and readonly
          // headers match heights
          <Box
            sx={{
              flexShrink: 0,
              alignSelf: "flex-end",
              marginTop: "-5px",
              marginBottom: "-5px",
            }}
          >
            {actions}
          </Box>
        ) : null}
      </Box>
    ) : null}
    {descriptionError ? (
      <Box component="p" className={fieldError} sx={fieldErrorSx}>
        {descriptionError}
      </Box>
    ) : null}
  </Box>
);
