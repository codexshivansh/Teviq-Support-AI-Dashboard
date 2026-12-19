// Keep one current read. The Team inbox aborts reads when hidden and cannot
// display a cached snapshot after authorization could not be verified.
export function startConversationPolling({
  load, onData, onInitialError, onReadError, onHide, onInitialComplete, getRevision = () => 0
}) {
  let active = true;
  let current;
  let deadline;
  let pending = false;
  let initial = true;

  function completeInitial() {
    if (!initial) return;
    initial = false;
    onInitialComplete();
  }

  function cancel() {
    clearTimeout(deadline);
    current?.abort();
    current = undefined;
  }

  async function refresh() {
    if (!active || (document.hidden && (onHide || !initial))) return;
    if (current) {
      pending = true;
      return;
    }

    const request = new AbortController();
    current = request;
    const revision = getRevision();
    if (onReadError) {
      deadline = setTimeout(() => {
        cancel();
        pending = false;
        onReadError();
        completeInitial();
      }, 10000);
    }

    try {
      const result = await load(request.signal);
      if (current !== request) return;
      if (revision === getRevision()) onData(result);
      else pending = true;
    } catch (error) {
      if (current !== request) return;
      if (onReadError) onReadError(error);
      else if (initial) onInitialError(error);
    } finally {
      if (current === request) {
        clearTimeout(deadline);
        current = undefined;
        completeInitial();
        if (pending) {
          pending = false;
          void refresh();
        }
      }
    }
  }

  function onVisibility() {
    if (!document.hidden) {
      void refresh();
    } else if (onHide) {
      cancel();
      pending = false;
      onHide();
    }
  }

  const interval = setInterval(refresh, 15000);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", onVisibility);
  void refresh();
  return () => {
    active = false;
    cancel();
    clearInterval(interval);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
