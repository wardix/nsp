import React, { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { useToast } from '@astryxdesign/core/Toast';
import { Copy as DocumentDuplicateIcon, Check as CheckIcon } from 'lucide-react';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskAccountNumber, maskName } from '../utils/privacyMask';

export interface CopyableAccountNumberProps {
  bankName?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  showHolder?: boolean;
}

export function CopyableAccountNumber({
  bankName,
  accountNumber,
  accountHolder,
  showHolder = true,
}: CopyableAccountNumberProps) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const { isDemoMode } = useDemoMode();

  const effectiveAccount = isDemoMode && accountNumber
    ? maskAccountNumber(accountNumber, accountNumber, true)
    : accountNumber;
  const effectiveHolder = isDemoMode && accountHolder
    ? maskName(accountHolder, accountHolder, true)
    : accountHolder;

  if (!effectiveAccount && !bankName) {
    return <Text type="supporting" color="secondary">-</Text>;
  }

  const cleanNumber = (effectiveAccount || '').trim();

  const handleCopy = async (e: React.SyntheticEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!cleanNumber) return;

    // Only copy clean digits/account number
    const toCopy = cleanNumber.replace(/\s+/g, '');
    let success = false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(toCopy);
        success = true;
      }
    } catch {
      // Fallback below
    }

    if (!success) {
      try {
        const textArea = document.createElement('textarea');
        textArea.value = toCopy;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        textArea.style.left = '-9999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        success = document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch {
        success = false;
      }
    }

    if (success) {
      setCopied(true);
      try {
        toast({
          body: `Nomor rekening ${toCopy} disalin!`,
          type: 'info',
        });
      } catch {
        // toast context optional
      }
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <VStack gap={0}>
      <HStack vAlign="center" gap={1} wrap="nowrap">
        <span
          role={cleanNumber ? 'button' : undefined}
          tabIndex={cleanNumber ? 0 : undefined}
          onClick={handleCopy}
          onKeyDown={(e) => {
            if (cleanNumber && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              handleCopy(e);
            }
          }}
          title={cleanNumber ? 'Klik untuk salin nomor rekening' : undefined}
          style={{
            cursor: cleanNumber ? 'pointer' : 'default',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            userSelect: 'all',
          }}
        >
          <Text type="body" weight="medium">
            {bankName ? `${bankName} — ` : ''}{cleanNumber || '-'}
          </Text>
        </span>
        {cleanNumber && (
          <IconButton
            icon={<Icon icon={copied ? CheckIcon : DocumentDuplicateIcon} />}
            label="Salin nomor rekening"
            tooltip={copied ? 'Tersalin!' : 'Salin nomor rekening'}
            size="sm"
            variant={copied ? 'secondary' : 'ghost'}
            onClick={handleCopy}
          />
        )}
      </HStack>
      {showHolder && effectiveHolder && (
        <Text type="supporting" color="secondary">
          a.n. {effectiveHolder}
        </Text>
      )}
    </VStack>
  );
}
