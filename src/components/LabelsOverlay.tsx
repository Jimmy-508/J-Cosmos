import React from 'react';
import type { BodyId, ProjectedLabel } from '../types/cosmos';

interface LabelsOverlayProps {
  labels: ProjectedLabel[];
  visible: boolean;
  onSelectBody: (id: BodyId) => void;
}

export const LabelsOverlay: React.FC<LabelsOverlayProps> = ({
  labels,
  visible,
  onSelectBody,
}) => {
  if (!visible) return null;

  return (
    <div className="labels-layer">
      {labels.map((item) =>
        item.visible ? (
          <button
            key={item.id}
            type="button"
            className={`body-label ${item.isSelected ? 'selected' : ''}`}
            style={{ left: `${item.x}px`, top: `${item.y}px` }}
            onClick={() => onSelectBody(item.id)}
          >
            <span className="body-label-dot" />
            <span>{item.nameZh}</span>
          </button>
        ) : null,
      )}
    </div>
  );
};
