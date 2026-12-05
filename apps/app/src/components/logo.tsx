/**
 * The main lockup from design/logo/final: ink in light mode, white in dark mode, always one colour.
 * Keep it at least 96 px wide.
 */
export function Logo({ width = 118 }: { width?: number }) {
  return (
    <picture className="block">
      <source srcSet="/basewyse-lockup-white.svg" media="(prefers-color-scheme: dark)" />
      <img
        src="/basewyse-lockup-ink.svg"
        alt="Basewyse"
        width={width}
        height={Math.round((width * 128.08) / 582.54)}
        className="block"
      />
    </picture>
  );
}
