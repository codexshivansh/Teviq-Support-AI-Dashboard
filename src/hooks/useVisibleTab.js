import { useEffect, useState } from 'react';

export function useVisibleTab() {
  const [tab, setTab] = useState(() => ({ visible: document.visibilityState === 'visible', revision: 0 }));

  useEffect(() => {
    const onVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      setTab(current => ({ visible, revision: current.revision + 1 }));
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    const visible = document.visibilityState === 'visible';
    setTab(current => current.visible === visible ? current : { visible, revision: current.revision + 1 });
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  return tab.visible ? tab.revision : null;
}
