import React from 'react';
import { ChevronDown as ChevronDownIcon, ChevronUp as ChevronUpIcon } from 'lucide-react';

interface FeedbackMetadataSectionProps {
  showMetadata: boolean;
  onToggle: () => void;
  currentUrl: string;
  currentResolution: string;
  currentUserAgent: string;
}

export const FeedbackMetadataSection: React.FC<FeedbackMetadataSectionProps> = ({
  showMetadata,
  onToggle,
  currentUrl,
  currentResolution,
  currentUserAgent,
}) => (
  <div
    style={{
      borderTop: '1px solid var(--color-border-primary)',
      paddingTop: 'var(--spacing-2)',
    }}
  >
    <button
      type="button"
      onClick={onToggle}
      className="text-sm text-secondary"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%',
        background: 'none',
        border: 'none',
        padding: 'var(--spacing-1) 0',
        cursor: 'pointer',
      }}
    >
      <span>Info Teknis Otomatis (URL, Browser, Resolusi)</span>
      {showMetadata ? (
        <ChevronUpIcon style={{ width: '14px', height: '14px' }} />
      ) : (
        <ChevronDownIcon style={{ width: '14px', height: '14px' }} />
      )}
    </button>

    {showMetadata && (
      <div className="report-note-box">
        <div>
          <strong>Halaman:</strong> {currentUrl}
        </div>
        <div>
          <strong>Resolusi:</strong> {currentResolution}
        </div>
        <div style={{ wordBreak: 'break-all' }}>
          <strong>User Agent:</strong> {currentUserAgent}
        </div>
      </div>
    )}
  </div>
);
