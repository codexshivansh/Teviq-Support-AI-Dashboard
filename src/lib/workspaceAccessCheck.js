export function startWorkspaceAccessCheck(onTimeout) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => {
    controller.abort();
    onTimeout();
  }, 10000);

  const finish = () => window.clearTimeout(timeout);
  controller.signal.addEventListener("abort", finish, { once: true });
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    finish
  };
}
