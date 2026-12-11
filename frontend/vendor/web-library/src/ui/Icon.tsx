import type { SVGProps } from 'react'
import { ICON_PATHS } from './iconPaths'

/** Available icon names — every icon defined in iconPaths.ts. */
export type IconName = keyof typeof ICON_PATHS

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  /** Pixel size (width = height). Default 18. */
  size?: number
}

/**
 * Inline SVG icon set — the app-wide alternative to emoji glyphs. All strokes use `currentColor`,
 * so an icon takes the surrounding text color; size via the `size` prop or CSS `width/height`.
 * Geometry lives in `iconPaths.ts` (also emitted as standalone files under `library/svg/`).
 */
export function Icon({ name, size = 18, ...rest }: IconProps) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
      {...rest}
    />
  )
}
