import type { ReactNode } from 'react';
import { X as XMarkIcon } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { Heading, Text } from '@astryxdesign/core/Text';
import { AppDialog } from './AppDialog';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  hideCancel?: boolean;
  variant?: 'primary' | 'destructive';
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Dialog konfirmasi terstandar berbasis AppDialog untuk menggantikan window.confirm()
 * atau notifikasi penting yang memerlukan perhatian penuh pengguna.
 */
export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  hideCancel = false,
  variant = 'primary',
  isLoading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!isOpen) return null;

  return (
    <AppDialog
      isOpen={isOpen}
      onClose={isLoading ? undefined : onCancel}
      closeOnEscape={!isLoading}
      ariaLabel={title}
      layer="elevated"
      blurBackdrop
    >
      <div className="modal-shell" style={{ maxWidth: '460px' }}>
        <div className="modal-header">
          <Heading level={4} style={{ margin: 0 }}>
            {title}
          </Heading>
          <IconButton
            icon={<Icon icon={XMarkIcon} />}
            label="Tutup dialog"
            variant="ghost"
            size="sm"
            isDisabled={isLoading}
            onClick={onCancel}
          />
        </div>

        <div className="modal-body">
          {typeof message === 'string' ? (
            <Text type="body" style={{ margin: 0, whiteSpace: 'pre-line', lineHeight: 1.5 }}>
              {message}
            </Text>
          ) : (
            message
          )}
        </div>

        <div className="modal-footer">
          {!hideCancel && (
            <Button
              variant="secondary"
              label={cancelLabel}
              isDisabled={isLoading}
              onClick={onCancel}
            />
          )}
          <Button
            variant={variant}
            label={confirmLabel}
            isLoading={isLoading}
            isDisabled={isLoading}
            onClick={onConfirm}
          />
        </div>
      </div>
    </AppDialog>
  );
}
