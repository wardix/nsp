import React, { useRef } from 'react';
import {
  Camera as CameraIcon,
  Maximize2 as ArrowsPointingOutIcon,
  Trash2 as TrashIcon,
  RefreshCw as ArrowPathIcon,
  Upload as ArrowUpTrayIcon,
  X as XMarkIcon,
} from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { AppDialog } from '../common';

interface FeedbackScreenshotSectionProps {
  screenshotData: string | null;
  includeScreenshot: boolean;
  showFullImage: boolean;
  isRetaking: boolean;
  onToggleInclude: (checked: boolean) => void;
  onRetake?: () => void;
  onSelectFile: (file: File) => void;
  onRemoveScreenshot: () => void;
  onSetShowFullImage: (show: boolean) => void;
}

export const FeedbackScreenshotSection: React.FC<FeedbackScreenshotSectionProps> = ({
  screenshotData,
  includeScreenshot,
  showFullImage,
  isRetaking,
  onToggleInclude,
  onRetake,
  onSelectFile,
  onRemoveScreenshot,
  onSetShowFullImage,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = '';
  };

  return (
    <>
      <div
        className="surface-card-subtle"
        style={{
          padding: 'var(--spacing-3)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--spacing-2)',
        }}
      >
        <HStack justify="between" vAlign="center">
          <CheckboxInput
            label="Sertakan tangkapan layar tampilan saat ini"
            value={includeScreenshot && !!screenshotData}
            isDisabled={!screenshotData}
            onChange={(checked) => onToggleInclude(checked)}
            size="sm"
          />

          {onRetake && (
            <Button
              label={isRetaking ? 'Mengambil...' : 'Ambil Ulang'}
              icon={
                <Icon
                  icon={ArrowPathIcon}
                  size="sm"
                />
              }
              variant="ghost"
              size="sm"
              onClick={onRetake}
              isDisabled={isRetaking}
            />
          )}
        </HStack>

        {screenshotData && includeScreenshot ? (
          <div
            className="surface-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--spacing-3)',
              padding: 'var(--spacing-2)',
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100px',
                height: '60px',
                borderRadius: 'var(--radius-md)',
                overflow: 'hidden',
                border: '1px solid var(--color-border-primary)',
                flexShrink: 0,
              }}
            >
              <img
                src={screenshotData}
                alt="Tangkapan layar"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <Text type="supporting" className="text-sm" style={{ margin: 0, fontWeight: 500 }}>
                Tangkapan Layar Halaman
              </Text>
              <Text
                type="supporting"
                color="secondary"
                className="text-sm"
                style={{ margin: '2px 0 0 0', display: 'block' }}
              >
                Membantu tim melihat tampilan persis saat laporan dibuat
              </Text>
            </div>

            <HStack gap={1}>
              <IconButton
                icon={<Icon icon={ArrowsPointingOutIcon} size="sm" />}
                label="Lihat ukuran penuh"
                tooltip="Lihat ukuran penuh"
                variant="ghost"
                size="sm"
                onClick={() => onSetShowFullImage(true)}
              />
              <IconButton
                icon={<Icon icon={ArrowUpTrayIcon} size="sm" />}
                label="Ganti dengan unggah gambar"
                tooltip="Ganti dengan unggah gambar"
                variant="ghost"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              />
              <IconButton
                icon={<Icon icon={TrashIcon} size="sm" />}
                label="Hapus tangkapan layar"
                tooltip="Hapus tangkapan layar"
                variant="ghost"
                size="sm"
                onClick={onRemoveScreenshot}
              />
            </HStack>
          </div>
        ) : (
          <VStack gap={2}>
            <Text
              type="supporting"
              color="secondary"
              className="text-sm"
              style={{ margin: 0, fontStyle: 'italic' }}
            >
              {!screenshotData
                ? 'Tangkapan layar tidak tersedia atau dihapus.'
                : 'Tangkapan layar dinonaktifkan untuk laporan ini.'}
            </Text>
            {!screenshotData && (
              <HStack wrap="wrap" gap={2} vAlign="center">
                {onRetake && (
                  <Button
                    label={isRetaking ? 'Mengambil Layar...' : 'Ambil Layar'}
                    icon={<Icon icon={CameraIcon} size="sm" />}
                    variant="secondary"
                    size="sm"
                    onClick={onRetake}
                    isDisabled={isRetaking}
                  />
                )}
                <Button
                  label="Unggah Gambar"
                  icon={<Icon icon={ArrowUpTrayIcon} size="sm" />}
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                />
                <Text type="supporting" color="secondary" className="text-sm">
                  atau tempel gambar dengan{' '}
                  <kbd
                    style={{
                      padding: '1px 5px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-background-secondary)',
                      border: '1px solid var(--color-border-primary)',
                    }}
                  >
                    Ctrl+V
                  </kbd>
                </Text>
              </HStack>
            )}
          </VStack>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleFileChange}
          style={{ display: 'none' }}
          aria-label="Pilih gambar tangkapan layar"
        />
      </div>

      {showFullImage && screenshotData && (
        <AppDialog
          variant="lightbox"
          onClose={() => onSetShowFullImage(false)}
          ariaLabel="Pratinjau Tangkapan Layar"
        >
          <div className="lightbox-frame" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-close-btn">
              <IconButton
                icon={<Icon icon={XMarkIcon} />}
                label="Tutup preview"
                variant="secondary"
                size="sm"
                onClick={() => onSetShowFullImage(false)}
              />
            </div>
            <img src={screenshotData} alt="Pratinjau Layar Penuh" className="lightbox-image" />
          </div>
        </AppDialog>
      )}
    </>
  );
};
