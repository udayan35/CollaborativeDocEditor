const backendApiUrl = import.meta.env.VITE_APP_BACKEND_URL || '/api/v1';

export const API = backendApiUrl.replace(/\/+$/, '');