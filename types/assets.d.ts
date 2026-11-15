declare module '*.svg?react' {
  import type { ComponentType, SVGProps } from 'react';
  const Icon: ComponentType<SVGProps<SVGSVGElement>>;
  export default Icon;
}

declare module '*.css' {
  const css: string;
  export default css;
}
