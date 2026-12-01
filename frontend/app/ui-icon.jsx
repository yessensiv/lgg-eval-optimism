const ICONS = {
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  scan: <><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4"/><path d="M7 12h3l1.6-4 2 8 1.5-4H17"/></>,
  upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></>,
  file: <><path d="M5 3h9l5 5v13H5z"/><path d="M14 3v6h5M8 15h8"/></>,
  play: <path d="m8 4 12 8-12 8z"/>,
  compare: <><rect x="2.5" y="5" width="8" height="14" rx="1.5"/><rect x="13.5" y="5" width="8" height="14" rx="1.5"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3"/></>,
  refresh: <><path d="M20 10a8 8 0 1 0-.6 6M20 4v6h-6"/></>,
  crosshair: <><circle cx="12" cy="12" r="6"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>,
  layers: <><path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  remove: <path d="m6 6 12 12M18 6 6 18"/>,
};

export default function Icon({ name, size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
