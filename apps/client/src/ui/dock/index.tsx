/**
 * The dock package: what stands at the bottom of the map (the dock with its deck), the toasts, the
 * mode line and the zoom control. The shell mounts exactly these four, without props, each in its
 * slot; none of them places itself against the window.
 */
export { Dock } from './Dock.tsx';
export { Messages } from './Messages.tsx';
export { Shortcuts } from './Shortcuts.tsx';
export { ModeLine } from './ModeLine.tsx';
export { Toasts } from './Toasts.tsx';
export { Zoom } from './Zoom.tsx';
