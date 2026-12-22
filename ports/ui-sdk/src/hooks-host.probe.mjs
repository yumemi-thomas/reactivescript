// Exercise the initial snapshot race and a later notification independently.
function subscription(wrap) {
  let listener
  const subscription = {
    subscribe(fn) {
      listener = fn
      return () => { listener = undefined }
    },
    getState: () => ({}),
  }
  return {
    args: () => [wrap(subscription), () => {}],
    act(stop) {
      listener()
      stop()
      if (listener) throw new Error("listener remained registered")
    },
  }
}

export const probes = {
  watchOptions: subscription(helper => ({ helper, initial: {} })),
  observePreference: subscription(preference => preference),
}
