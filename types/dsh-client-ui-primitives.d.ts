/** Types for DSH's browser-provided virtual module; never bundled as an implementation. */
declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type {
    ButtonHTMLAttributes,
    ComponentType,
    InputHTMLAttributes,
    ReactElement,
    ReactNode,
    SVGProps,
  } from 'react';
  export const Button: ComponentType<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
      size?: 'md' | 'sm';
      icon?: ReactNode;
    }
  >;
  export const Tooltip: ComponentType<{
    label: string | (() => string);
    side?: 'right' | 'bottom' | 'top';
    align?: 'start' | 'center' | 'end';
    portal?: boolean;
    delayMs?: number;
    disabled?: boolean;
    maxWidth?: number;
    children: ReactElement;
  }>;
  export const Input: ComponentType<
    InputHTMLAttributes<HTMLInputElement> & {
      icon?: ReactNode;
      className?: string;
    }
  >;
  export const Switch: ComponentType<{
    checked: boolean;
    onChange: (next: boolean) => void;
    label: string;
    disabled?: boolean;
    title?: string;
    className?: string;
  }>;
  export const Modal: ComponentType<{
    open: boolean;
    onClose: () => void;
    title: string;
    closeLabel?: string;
    description?: string;
    children?: ReactNode;
    footer?: ReactNode;
    className?: string;
    contentClassName?: string;
  }>;
  export interface MenuItem {
    id: string;
    label: ReactNode;
    disabled?: boolean;
  }
  export const Menu: ComponentType<{
    open: boolean;
    anchor: ReactNode;
    items: readonly MenuItem[];
    selectedId?: string;
    onSelect: (id: string) => void;
    onClose: () => void;
    align?: 'start' | 'end';
    side?: 'bottom' | 'top';
    portal?: boolean;
  }>;
  export interface IconProps extends SVGProps<SVGSVGElement> {
    size?: number;
  }
  export const IconLinkOutline16: ComponentType<IconProps>;
  export const IconLinkOutlineRegular: ComponentType<IconProps>;
  export const IconPersonalizationOutlineMedium: ComponentType<IconProps>;
  export const IconRefreshOutlineRegular: ComponentType<IconProps>;
  export const IconPlayOutlineRegular: ComponentType<IconProps>;
  export const IconPauseOutlineRegular: ComponentType<IconProps>;
  export const IconDownloadOutlineRegular: ComponentType<IconProps>;
}
