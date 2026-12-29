/** Keep room to scroll past frozen columns, including after a column resize. */
export const getFreezeLimit = (
  columns: readonly { width: number }[],
  availableWidth: number,
) => {
  const minScrollableWidth = 120;
  let width = 0;
  let count = 0;
  for (const column of columns) {
    width += column.width;
    if (
      width + minScrollableWidth > availableWidth ||
      count === columns.length - 1
    ) {
      break;
    }
    count++;
  }
  return count;
};
