// Build-time configuration (see .env.example).
// Demo/mock mode is strictly opt-in (set VITE_DEMO_MODE=true for local E2E/demo only).
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

// Optional API origin override for decoupled deployments; leave empty for same-origin.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';
