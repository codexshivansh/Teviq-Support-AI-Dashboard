export function startWorkspaceAccessCheck(onTimeout, timeoutMs = 10000) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => {
    controller.abort();
    onTimeout();
  }, timeoutMs);

  const finish = () => window.clearTimeout(timeout);
  controller.signal.addEventListener("abort", finish, { once: true });
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    finish
  };
}
