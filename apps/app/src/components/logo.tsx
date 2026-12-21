/** The main lockup, in ink or white, from design/logo/final. Keep it at least 96 px wide. */
export function Logo({ width = 118 }: { width?: number }) {
  return (
    <img
      src="/basewyse-lockup-ink.svg"
      alt="Basewyse"
      width={width}
      height={Math.round((width * 128.08) / 582.54)}
      className="block bw-lockup"
    />
  );
}
