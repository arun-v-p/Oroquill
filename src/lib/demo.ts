// A full page navigation fixes the storage and auth boundary for this document.
export const isDemo =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');
export const workspaceUrl = import.meta.env.BASE_URL;
export const demoUrl = workspaceUrl + '?demo';
