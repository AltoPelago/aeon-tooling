// Vite selects the same target in the UI and its module worker.
export const local = import.meta.env?.MODE === 'header-prose'
export const grammar = local ? { target: 'header-prose' } : {}
