import React, { useEffect, useState, type ReactNode } from 'react';
import { X as XMarkIcon } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { Heading, Text } from '@astryxdesign/core/Text';
import { AppDialog } from './AppDialog';
import { FormField } from './FormField';

export interface PromptDialogProps {
  isOpen: boolean;
  title: string;
  message?: ReactNode;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  required?: boolean;
  isLoading?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Dialog input teks terstandar berbasis AppDialog untuk menggantikan window.prompt().
 */
export function PromptDialog({
  isOpen,
  title,
  message,
  label,
  placeholder,
  defaultValue = '',
  confirmLabel = 'Simpan',
  cancelLabel = 'Batal',
  required = true,
  isLoading = false,
  onConfirm,
  onCancel,
}: PromptDialogProps) {
  const [value, setValue] = useState(defaultValue);

  useEffect(() => {
    if (isOpen) {
      setValue(defaultValue);
    }
  }, [isOpen, defaultValue]);

  if (!isOpen) return null;

  const trimmed = value.trim();
  const isSubmitDisabled = isLoading || (required && !trimmed);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitDisabled) return;
    void onConfirm(trimmed);
  };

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

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {message &&
              (typeof message === 'string' ? (
                <Text type="body" style={{ margin: 0, whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                  {message}
                </Text>
              ) : (
                message
              ))}
            <FormField
              label={label}
              placeholder={placeholder}
              value={value}
              onChange={setValue}
              required={required}
              hasAutoFocus
            />
          </div>

          <div className="modal-footer">
            <Button
              variant="secondary"
              label={cancelLabel}
              isDisabled={isLoading}
              onClick={onCancel}
            />
            <Button
              type="submit"
              variant="primary"
              label={confirmLabel}
              isLoading={isLoading}
              isDisabled={isSubmitDisabled}
            />
          </div>
        </form>
      </div>
    </AppDialog>
  );
}
