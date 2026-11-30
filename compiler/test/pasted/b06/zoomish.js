// a stand-in for d3-zoom's behaviour (the benchmark's install does not hold d3): \`.on("zoom", f)\` keeps the listener,
// and \`zoomTo\` sends it an event, later, as d3 does on a wheel or a drag
export const zoomish = () => { const z = { listeners: {}, on(type, f) { z.listeners[type] = f; return z } }; return z }
export const zoomTo = (z, k) => { z.listeners.zoom?.({ transform: { k, x: -10 * k, y: 0 } }) }
