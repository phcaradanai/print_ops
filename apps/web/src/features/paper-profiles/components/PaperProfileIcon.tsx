import type { SVGProps } from 'react';

export type PaperProfileIconName =
  | 'align-horizontal'
  | 'align-vertical'
  | 'arrow-left'
  | 'barcode'
  | 'bring-front'
  | 'calendar'
  | 'chevron'
  | 'close'
  | 'copy'
  | 'dimensions'
  | 'edit'
  | 'expand'
  | 'fields'
  | 'flip-horizontal'
  | 'flip-vertical'
  | 'grid'
  | 'guides'
  | 'hash'
  | 'horizontal-grid'
  | 'image'
  | 'info'
  | 'layers'
  | 'library'
  | 'lock'
  | 'margins'
  | 'minus'
  | 'more'
  | 'palette'
  | 'plus'
  | 'presets'
  | 'profile'
  | 'qrcode'
  | 'redo'
  | 'rotate-ccw'
  | 'rotate-cw'
  | 'ruler'
  | 'save'
  | 'search'
  | 'send-back'
  | 'spinner'
  | 'square'
  | 'trash'
  | 'type'
  | 'undo'
  | 'unlock'
  | 'vertical-grid'
  | 'warning';

export function PaperProfileIcon({
  name,
  className,
  ...props
}: { name: PaperProfileIconName } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  const path = {
    'align-horizontal': <><path d="M10 3v14" /><path d="m7 7-3 3 3 3M13 7l3 3-3 3" /></>,
    'align-vertical': <><path d="M3 10h14" /><path d="m7 7 3-3 3 3M7 13l3 3 3-3" /></>,
    'arrow-left': <><path d="M17 10H4" /><path d="m9 5-5 5 5 5" /></>,
    barcode: <><path d="M3 5v10M6 5v10M8.5 5v10M11.5 5v10M14 5v10M17 5v10" /></>,
    'bring-front': <><rect x="7" y="3" width="10" height="10" rx="1.5" /><path d="M7 13H4.5A1.5 1.5 0 0 1 3 11.5v-5A1.5 1.5 0 0 1 4.5 5H7M12 17v-7M9.5 12.5 12 10l2.5 2.5" /></>,
    calendar: <><rect x="3" y="4.5" width="14" height="12.5" rx="1.5" /><path d="M3 8.5h14M7 2.5v3M13 2.5v3" /></>,
    chevron: <path d="m7.5 4.5 5.5 5.5-5.5 5.5" />,
    close: <path d="m5 5 10 10M15 5 5 15" />,
    copy: <><rect x="7" y="7" width="9" height="9" rx="1.5" /><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" /></>,
    dimensions: <><path d="M3 10h14" /><path d="m6 7-3 3 3 3M14 7l3 3-3 3" /></>,
    edit: <><path d="m4 13.5-.5 3 3-.5L16 6.5 13.5 4 4 13.5Z" /><path d="m11.75 5.75 2.5 2.5" /></>,
    expand: <><path d="M8 3H3v5M3 3l5.5 5.5M12 17h5v-5m0 5-5.5-5.5" /></>,
    fields: <><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M6 8h8M6 12h5" /></>,
    'flip-horizontal': <><path d="M10 3v14" strokeDasharray="2 2" /><path d="M7 6 3 14h4V6ZM13 6l4 8h-4V6Z" /></>,
    'flip-vertical': <><path d="M3 10h14" strokeDasharray="2 2" /><path d="M6 7 14 3v4H6ZM6 13l8 4v-4H6Z" /></>,
    grid: <><rect x="3" y="3" width="14" height="14" rx="1.5" /><path d="M8 3v14M13 3v14M3 8h14M3 13h14" /></>,
    guides: <><circle cx="10" cy="10" r="3" /><path d="M10 2v4M10 14v4M2 10h4M14 10h4" /></>,
    hash: <><path d="M4 7.5h12M4 12.5h12M8.5 4l-2 12M13.5 4l-2 12" /></>,
    'horizontal-grid': <><rect x="3" y="3" width="14" height="14" rx="1.5" /><path d="M3 8h14M3 13h14" /></>,
    image: <><rect x="3" y="4" width="14" height="12" rx="1.5" /><circle cx="7.5" cy="8" r="1.25" /><path d="m17 13-3.5-3.5L6.5 16" /></>,
    info: <><circle cx="10" cy="10" r="7" /><path d="M10 9v5" /><path d="M10 6.25h.01" /></>,
    layers: <><path d="m10 3 7 3.5-7 3.5-7-3.5L10 3Z" /><path d="m3 10 7 3.5 7-3.5M3 13.5 10 17l7-3.5" /></>,
    library: <><path d="M3 4.5h14v12H3z" /><path d="M3 8h14M7 8v8" /></>,
    lock: <><rect x="4.5" y="9" width="11" height="8" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></>,
    margins: <><path d="M7 3H3v4M13 3h4v4M7 17H3v-4M13 17h4v-4" /><rect x="6.5" y="6.5" width="7" height="7" rx=".75" /></>,
    minus: <path d="M4 10h12" />,
    more: <><circle cx="4.5" cy="10" r="1.35" fill="currentColor" stroke="none" /><circle cx="10" cy="10" r="1.35" fill="currentColor" stroke="none" /><circle cx="15.5" cy="10" r="1.35" fill="currentColor" stroke="none" /></>,
    palette: <><path d="M10 3a7 7 0 1 0 0 14h1.25a1.75 1.75 0 0 0 0-3.5H10a1.5 1.5 0 0 1 0-3h2.5A4.5 4.5 0 0 0 17 6c0-2-3.1-3-7-3Z" /><path d="M6.5 7h.01M9 5.5h.01M5.5 10h.01" /></>,
    plus: <path d="M10 4v12M4 10h12" />,
    presets: <><rect x="4" y="4" width="12" height="13" rx="1.5" /><path d="M7 4V2.75h6V4M7 8h6M7 11h6M7 14h4" /></>,
    profile: <><path d="M5 2.75h6l4 4V17H5V2.75Z" /><path d="M11 2.75V7h4M7.5 10h5M7.5 13h5" /></>,
    qrcode: <><rect x="3" y="3" width="5.5" height="5.5" rx="0.75" /><rect x="11.5" y="3" width="5.5" height="5.5" rx="0.75" /><rect x="3" y="11.5" width="5.5" height="5.5" rx="0.75" /><path d="M11.5 11.5h2v2h-2zM15 11.5h2v2M11.5 15h2v2M15 15h2v2" /></>,
    redo: <><path d="M16 7H7.5a4.5 4.5 0 0 0 0 9H12" /><path d="m13 4 3 3-3 3" /></>,
    'rotate-ccw': <><path d="M4 8.5A6.5 6.5 0 1 1 5.5 14" /><path d="M4 4v4.5h4.5" /></>,
    'rotate-cw': <><path d="M16 8.5A6.5 6.5 0 1 0 14.5 14" /><path d="M16 4v4.5h-4.5" /></>,
    ruler: <><path d="m4 15.5 11.5-11.5 2.5 2.5L6.5 18 4 15.5Z" /><path d="m8 13-1.5-1.5M10.5 10.5 9 9M13 8l-1.5-1.5" /></>,
    save: <><path d="M4 3h10l3 3v11H3V4a1 1 0 0 1 1-1Z" /><path d="M6 3v5h7V3M6.5 17v-5h7v5" /></>,
    search: <><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></>,
    'send-back': <><rect x="3" y="7" width="10" height="10" rx="1.5" /><path d="M7 7V4.5A1.5 1.5 0 0 1 8.5 3h7A1.5 1.5 0 0 1 17 4.5v7A1.5 1.5 0 0 1 15.5 13H13M10 3v7M7.5 7.5 10 10l2.5-2.5" /></>,
    spinner: <><circle cx="10" cy="10" r="7" opacity=".3" /><path d="M10 3a7 7 0 0 1 7 7" /></>,
    square: <><rect x="3.5" y="4.5" width="13" height="11" rx="1.5" /></>,
    trash: <><path d="M4 6h12M8 6V4h4v2M6 6l.75 11h6.5L14 6M8.5 9v5M11.5 9v5" /></>,
    type: <><path d="M4 5.5V4h12v1.5M10 4v12M7.5 16h5" /></>,
    undo: <><path d="M4 7h8.5a4.5 4.5 0 0 1 0 9H8" /><path d="M7 4 4 7l3 3" /></>,
    unlock: <><rect x="4.5" y="9" width="11" height="8" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 5.7-1.3" /></>,
    'vertical-grid': <><rect x="3" y="3" width="14" height="14" rx="1.5" /><path d="M8 3v14M13 3v14" /></>,
    warning: <><path d="M10 3 18 17H2L10 3Z" /><path d="M10 8v4M10 14.5h.01" /></>,
  }[name];

  return (
    <svg
      aria-hidden="true"
      className={`pp-icon${className ? ` ${className}` : ''}`}
      fill="none"
      focusable="false"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      viewBox="0 0 20 20"
      {...props}
    >
      {path}
    </svg>
  );
}
