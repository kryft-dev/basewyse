// Line icons on a 24-unit grid with round caps and joins, as in the approved mockup.
const paths = {
  inbox: "M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z",
  check: "M5 12l4 4 10-10",
  pipeline: "M4 6h16M7 12h10M10 18h4",
  projects: "M3 7h7l2 2h9v10H3z",
  channels: "M4 5h16v11H9l-5 4z",
  money: "M4 7h16v10H4zM12 9v6",
  plus: "M12 5v14M5 12h14",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  signOut: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  more: "M5 12h.01M12 12h.01M19 12h.01",
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  size = 17,
  color = "currentColor",
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="block flex-none"
    >
      <path
        d={paths[name]}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
