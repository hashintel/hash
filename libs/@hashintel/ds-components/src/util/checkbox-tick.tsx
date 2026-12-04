/** The tick drawn inside a checked checkbox, or the dash of the indeterminate state */
export const CheckboxTick = ({
  indeterminate,
  title,
  ...props
}: {
  indeterminate?: boolean;
  /** Names the mark for assistive technology; omit where the mark is decorative */
  title?: string;
} & React.ComponentProps<"svg">) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3px"
    strokeLinecap="round"
    strokeLinejoin="round"
    {...props}
  >
    {title ? <title>{title}</title> : null}
    {indeterminate ? <path d="M5 12h14" /> : <path d="M20 6 9 17l-5-5" />}
  </svg>
);
