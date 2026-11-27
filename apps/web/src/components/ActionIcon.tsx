import type { ReactNode } from 'react';

export type ActionIconName =
  | 'back'
  | 'calendar'
  | 'check'
  | 'chevron'
  | 'close'
  | 'copy'
  | 'delete'
  | 'edit'
  | 'eye'
  | 'eyeOff'
  | 'link'
  | 'logout'
  | 'pause'
  | 'play'
  | 'plus'
  | 'refresh'
  | 'search';

const paths: Record<ActionIconName, ReactNode> = {
  back: <><path d="m7 3-5 5 5 5" /><path d="M2 8h12" /></>,
  calendar: <><rect x="2" y="3.25" width="12" height="10.75" rx="1.75" /><path d="M2 6.75h12" /><path d="M5.25 2v2.5m5.5-2.5v2.5" /></>,
  check: <path d="m3 8 3.25 3.25L13 4.5" />,
  chevron: <path d="m6 3.5 5 4.5-5 4.5" />,
  close: <path d="m3.5 3.5 9 9m0-9-9 9" />,
  copy: <><rect x="5" y="5" width="8" height="8" rx="1" /><path d="M3 11H2.5A1.5 1.5 0 0 1 1 9.5v-7A1.5 1.5 0 0 1 2.5 1h7A1.5 1.5 0 0 1 11 2.5V3" /></>,
  delete: <path d="M3 4.5h10M6 4.5v-2h4v2m2 0-.65 9H4.65L4 4.5m3 2.25v4.5m2-4.5v4.5" />,
  edit: <><path d="m3 11.5-.5 2 2-.5 7.75-7.75-1.5-1.5L3 11.5Z" /><path d="m9.75 4.75 1.5 1.5" /></>,
  eye: <><path d="M1.5 8s2.25-4 6.5-4 6.5 4 6.5 4-2.25 4-6.5 4-6.5-4-6.5-4Z" /><circle cx="8" cy="8" r="2" /></>,
  eyeOff: <><path d="M2 2l12 12" /><path d="M6.15 4.28A7.2 7.2 0 0 1 8 4c4.25 0 6.5 4 6.5 4s-2.25 4-6.5 4a7.2 7.2 0 0 1-1.85-.28M9.72 11.72A7.2 7.2 0 0 1 8 12c-4.25 0-6.5-4-6.5-4a9.7 9.7 0 0 1 1.56-2.02M6.6 6.6a2 2 0 0 0 2.8 2.8" /></>,
  link: <><path d="M6.5 9.5 9.5 6.5" /><path d="M5.5 11.5H4a3 3 0 0 1 0-6h2.5M10.5 4.5H12a3 3 0 0 1 0 6H9.5" /></>,
  logout: <><path d="M6.5 14h-3A1.5 1.5 0 0 1 2 12.5v-9A1.5 1.5 0 0 1 3.5 2h3" /><path d="m11 11.5 3-3.5-3-3.5" /><path d="M14 8H6" /></>,
  pause: <><path d="M5.25 3.5v9" /><path d="M10.75 3.5v9" /></>,
  play: <path d="m5 3 7 5-7 5V3Z" />,
  plus: <><path d="M8 3v10" /><path d="M3 8h10" /></>,
  refresh: <><path d="M13 5.5A5.5 5.5 0 1 0 13 10" /><path d="M13 2.5v3h-3" /></>,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></>,
};

export function ActionIcon({ name }: { name: ActionIconName }) {
  return (
    <svg
      className="action-icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
