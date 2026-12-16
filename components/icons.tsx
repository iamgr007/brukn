// Small hand-drawn line icons (no icon library, no emoji).
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const line = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

export function ArrowRight(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" strokeWidth={2.2} {...line} {...props}>
      <path d="M4 10h12M11 5l5 5-5 5" />
    </svg>
  );
}

export function ArrowDown(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" strokeWidth={2.2} {...line} {...props}>
      <path d="M10 4v12M5 11l5 5 5-5" />
    </svg>
  );
}

export function Cross(props: IconProps) {
  return (
    <svg viewBox="0 0 26 26" strokeWidth={2} {...line} {...props}>
      <circle cx="13" cy="13" r="11" strokeDasharray="3.2 3.2" />
      <path d="M9 9l8 8M17 9l-8 8" />
    </svg>
  );
}

export function Check(props: IconProps) {
  return (
    <svg viewBox="0 0 28 28" strokeWidth={3} {...line} {...props}>
      <path d="M6 14.5l5.5 5.5L22 8.5" />
    </svg>
  );
}

export function Chat(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" strokeWidth={1.8} {...line} {...props}>
      <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.5-4.3A8.5 8.5 0 1 1 20.5 11.6z" />
      <path
        d="M9.2 8.3c-.3 1 .2 2.6 1.6 4s3 1.9 4 1.6l.9-.9c.2-.2.2-.5 0-.7l-1.1-1.1c-.2-.2-.5-.2-.7 0l-.5.5c-.6-.2-1.6-1.2-1.8-1.8l.5-.5c.2-.2.2-.5 0-.7L10.9 7.3c-.2-.2-.5-.2-.7 0z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function Mail(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" strokeWidth={1.8} {...line} {...props}>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M4 7.5l8 6 8-6" />
    </svg>
  );
}

export function Camera(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" strokeWidth={1.8} {...line} {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="3.8" />
      <circle cx="16.8" cy="7.2" r=".6" fill="currentColor" />
    </svg>
  );
}
