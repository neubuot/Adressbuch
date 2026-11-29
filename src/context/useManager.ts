import { useEffect, useState } from 'react';
import { getP2PManager, type P2PManager } from '../p2p/p2p-manager';

/** Der Verbindungsdienst steht kurz nach dem Start noch nicht bereit */
export function useManager(): P2PManager | null {
  const [manager, setManager] = useState<P2PManager | null>(() => getP2PManager());
  useEffect(() => {
    if (manager) return;
    const timer = window.setInterval(() => {
      const current = getP2PManager();
      if (current) {
        setManager(current);
        clearInterval(timer);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [manager]);
  return manager;
}
