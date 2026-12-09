/** Small accessibility helpers for hand-built admin markup (Polaris components handle their own). */
import type { CSSProperties, ReactNode } from "react";

/** Hides content visually but keeps it for screen readers. */
export const srOnly: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
  border: 0,
};

export const SrOnly = ({ children }: { children: ReactNode }) => <span style={srOnly}>{children}</span>;

/** An empty table cell: a dash on screen, "No data" for screen readers. */
export const NoData = () => (
  <>
    <span aria-hidden="true">—</span>
    <SrOnly>No data</SrOnly>
  </>
);

/** Horizontally scrollable wrapper that keyboard users can focus and scroll. */
export function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div role="region" aria-label={label} tabIndex={0} style={{ overflowX: "auto" }}>
      {children}
    </div>
  );
}
