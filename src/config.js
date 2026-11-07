// Build-time configuration (see .env.example). Everything is optional in development.

// While the backend does not exist, the app runs against an in-browser mock and shows demo
// accounts and demo links. Set VITE_DEMO_MODE=false for any build real customers will see.
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE !== 'false';

// Where the real API lives once it exists. Unused while the mock is active.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';
