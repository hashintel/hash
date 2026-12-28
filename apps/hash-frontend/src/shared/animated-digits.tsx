import { AnimatePresence, motion } from "framer-motion";

const enterDigit = { y: 7, scale: 0.7, opacity: 0, filter: "blur(1px)" };
const exitDigit = {
  y: -7,
  scale: 0.7,
  opacity: 0,
  filter: "blur(1px)",
  transition: { duration: 0.155 },
};

/** The parent reserves one tabular digit (1ch) per character and supplies the line height. */
export const AnimatedDigits = ({
  digits,
  reducedMotion,
  animateOnMount = false,
}: {
  digits: string;
  reducedMotion: boolean;
  animateOnMount?: boolean;
}) => {
  if (reducedMotion) {
    return digits;
  }

  return (
    <AnimatePresence initial={animateOnMount}>
      {Array.from(digits, (digit, index) => {
        // Key by place so changing 12 to 11 leaves the tens digit still.
        const place = digits.length - index - 1;
        const delay = 0.05 + Math.min(index, 3) * 0.04;
        return (
          <motion.span
            key={`${place}-${digit}`}
            style={{
              position: "absolute",
              top: 0,
              right: `${place}ch`,
              width: "1ch",
            }}
            initial={enterDigit}
            animate={{
              y: [7, 0, -1, 0.25, 0],
              scale: [0.7, 1, 1.04, 0.99, 1],
              opacity: 1,
              filter: "blur(0px)",
            }}
            exit={exitDigit}
            transition={{
              delay,
              duration: 0.6,
              times: [0, 0.28, 0.4, 0.65, 1],
              opacity: { duration: 0.15, delay },
              filter: { duration: 0.18, delay },
            }}
          >
            {digit}
          </motion.span>
        );
      })}
    </AnimatePresence>
  );
};
