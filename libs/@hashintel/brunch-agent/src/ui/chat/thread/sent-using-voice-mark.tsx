import { css } from "@hashintel/ds-helpers/css";
import { useHashIconPackEnabled, VoiceIcon } from "@hashintel/ds-icons";

/** Voice's mark, as its start control drew it. */
const VoiceMarkIcon = ({ size }: { size: number }) => {
  const experimentalIcons = useHashIconPackEnabled();
  if (experimentalIcons) {
    return <VoiceIcon size={size} />;
  }
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      viewBox="0 0 20 20"
      width={size}
    >
      <path
        d="M3 8.5v3M6.5 5.5v9M10 3v14M13.5 6v8M17 8.5v3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
    </svg>
  );
};

export const SentUsingVoiceMark = () => (
  <span
    role="img"
    aria-label="Sent using voice"
    title="Sent using voice"
    className={css({
      display: "inline-flex",
      flexShrink: 0,
      marginTop: "[4px]",
      color: "neutral.s80",
    })}
  >
    <VoiceMarkIcon size={12} />
  </span>
);
