/** Types for DSH's browser-provided virtual module; never bundled as an implementation. */
declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ComponentType, SVGProps } from 'react';
  export interface IconProps extends SVGProps<SVGSVGElement> {
    size?: number;
  }
  export const IconLinkOutlineRegular: ComponentType<IconProps>;
  export const IconPersonalizationOutlineMedium: ComponentType<IconProps>;
  export const IconRefreshOutlineRegular: ComponentType<IconProps>;
  export const IconPlayOutlineRegular: ComponentType<IconProps>;
  export const IconPauseOutlineRegular: ComponentType<IconProps>;
  export const IconDownloadOutlineRegular: ComponentType<IconProps>;
}
