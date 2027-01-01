import {useCallback,useRef} from 'react';

/** Arrangement names from widest to narrowest; the last one has no minimum. */
export type PaneLayout = {name: string; minWidth: number};

/**
 * Returns a ref that labels a pane with `data-layout` from the width it really has.
 *
 * WebKitGTK compares `@container` and `@media` widths in unzoomed pixels, while the
 * content is laid out in zoomed ones. At 140% a 640px pane therefore never matches a
 * 700px rule. `offsetWidth` is in layout pixels, so these thresholds hold at any zoom.
 * The attribute is written directly: resizing a window must not re-render the page.
 * `onWidthChange` runs after the pane is laid out at a new width; keep it stable.
 */
export function usePaneLayout(layouts: readonly PaneLayout[], onWidthChange?: () => void) {
  const observer = useRef<ResizeObserver>();
  return useCallback((pane: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    if (!pane) return;
    let previous = 0;
    const label = () => {
      const width = pane.offsetWidth;
      if (!width) return; // Hidden pages keep their last arrangement.
      const name = (layouts.find(layout => width >= layout.minWidth) || layouts[layouts.length - 1]).name;
      if (pane.dataset.layout !== name) pane.dataset.layout = name;
      if (previous && previous !== width) onWidthChange?.();
      previous = width;
    };
    label();
    observer.current = new ResizeObserver(label);
    observer.current.observe(pane);
  }, [layouts, onWidthChange]);
}

export const mailLayouts: readonly PaneLayout[] = [
  {name: 'wide', minWidth: 840}, {name: 'medium', minWidth: 460}, {name: 'narrow', minWidth: 0},
];
export const splitLayouts: readonly PaneLayout[] = [
  {name: 'wide', minWidth: 700}, {name: 'narrow', minWidth: 0},
];
