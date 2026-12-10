// The daemon evaluates `self.spaces.<call>(…)` here and installs `agentHost`, as it does in the Chrome extension.
self.spaces = new Proxy({}, { get: (_, fn) => (...args) => window.bridge.call(fn, args) });
window.bridge.onHost((msg) => {
  try {
    self.agentHost?.(JSON.stringify(msg));
  } catch {}
});
