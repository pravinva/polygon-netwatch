import type { SVGProps } from 'react';

/** Site logo: a hexagon containing a smaller hexagon rotated 30°, each inner vertex on an outer side's midpoint. Single stroke, currentColor. */
export function NestedHexLogo({ size = 28, ...rest }: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth={5} strokeLinejoin="round" aria-hidden {...rest}>
      <polygon points="50,6 88.1,28 88.1,72 50,94 11.9,72 11.9,28" />
      <polygon points="69.05,17 88.1,50 69.05,83 30.95,83 11.9,50 30.95,17" />
    </svg>
  );
}

/** HUMANITARIAN: an open hand holding a heart. Simple single-stroke line art in currentColor. */
export function HandHeartIcon({ size = 18, strokeWidth = 2, ...rest }: { size?: number; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {/* heart resting above the palm */}
      <path d="M12 11.2c-1.9-1.5-3.6-2.9-3.6-4.7 0-1.2.9-2.1 2-2.1.7 0 1.3.4 1.6.9.3-.5.9-.9 1.6-.9 1.1 0 2 .9 2 2.1 0 1.8-1.7 3.2-3.6 4.7z" />
      {/* open palm cupped beneath, thumb rising on the right */}
      <path d="M2.5 14.5h3.2l2.6 1.6h4.1c.8 0 1.4.6 1.4 1.3s-.6 1.3-1.4 1.3H9.6" />
      <path d="M13.8 17.3l4.6-2.6c.7-.4 1.6-.2 2 .5.4.6.2 1.4-.4 1.8l-6.2 4.2c-.5.3-1.1.5-1.7.5H7.8L5.7 20.5H2.5" />
    </svg>
  );
}
