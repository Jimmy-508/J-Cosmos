import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudOff, Download } from 'lucide-react';
import type { OfflineStatusState } from '../types/cosmos';

interface OfflineToastProps {
  status: OfflineStatusState;
  hidden: boolean;
}

/**
 * Subtle, non-intrusive PWA offline download progress & readiness toast.
 * Displays during initial offline caching, shows a brief "已可離線使用" confirmation,
 * and fades out cleanly so the cosmic canvas stays undisturbed.
 */
export const OfflineToast: React.FC<OfflineToastProps> = ({ status, hidden }) => {
  const [dismissedReady, setDismissedReady] = useState(false);

  useEffect(() => {
    if (status.phase === 'downloading') {
      setDismissedReady(false);
      return;
    }
    if (status.phase === 'ready' || status.phase === 'offline') {
      const id = window.setTimeout(() => setDismissedReady(true), 4200);
      return () => window.clearTimeout(id);
    }
  }, [status.phase]);

  const shouldShow =
    !hidden &&
    (status.phase === 'downloading' ||
      (!dismissedReady && (status.phase === 'ready' || status.phase === 'offline')));

  if (!shouldShow) return null;

  return (
    <div className="offline-toast glass-surface" role="status" aria-live="polite">
      {status.phase === 'downloading' && (
        <>
          <Download size={13} className="offline-icon-pulse" />
          <span>離線資源下載中 {status.percent}%</span>
          <span className="offline-bar-track">
            <span className="offline-bar-fill" style={{ width: `${status.percent}%` }} />
          </span>
        </>
      )}
      {status.phase === 'ready' && (
        <>
          <CheckCircle2 size={13} style={{ color: '#9ee6c2' }} />
          <span>已可離線使用</span>
        </>
      )}
      {status.phase === 'offline' && (
        <>
          <CloudOff size={13} style={{ color: '#e8d4b0' }} />
          <span>離線模式運行中</span>
        </>
      )}
    </div>
  );
};
