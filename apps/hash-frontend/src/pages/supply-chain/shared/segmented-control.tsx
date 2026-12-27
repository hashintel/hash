import { SegmentedControl as DsSegmentedControl } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  size?: "xs" | "sm";
  className?: string;
}

const control = css({ flexShrink: "0" });

export const SegmentedControl = <T extends string>({
  value,
  onChange,
  options,
  size = "xs",
  className,
}: SegmentedControlProps<T>) => {
  return (
    <DsSegmentedControl<T>
      size={size}
      value={value}
      onChange={onChange}
      items={options}
      className={cx(control, className)}
    />
  );
};
