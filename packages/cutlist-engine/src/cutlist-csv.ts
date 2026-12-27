// Keep factory dimensions and labels identical across browser and Android.
// Spreadsheet applications may interpret even quoted cells as formulas.
export function cutlistCsv(rows: string[][]) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const cell =
            /^\s*[=+@-]/u.test(value) && !/^-\d+(?:\.\d+)?$/.test(value)
              ? "'" + value
              : value;
          return `"${cell.replaceAll('"', '""')}"`;
        })
        .join(','),
    )
    .join('\r\n');
}
