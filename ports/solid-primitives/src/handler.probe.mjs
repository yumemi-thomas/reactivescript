// Invoke the returned continuations outside the mounting computation.
const deferred = { args: () => [() => {}], act: run => run() }
export const probes = { handler: deferred, recurring: deferred }
