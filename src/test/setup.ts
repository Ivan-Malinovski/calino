// Logic-only specs opt into Node with @vitest-environment node. They need
// neither a DOM nor the app, backend pool and locale imports it brings in.
if (typeof window !== 'undefined') await import('./setupBrowser')
export {}
