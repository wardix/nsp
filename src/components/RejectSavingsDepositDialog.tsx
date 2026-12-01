import React, { useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { formatRp } from '../utils/format';
import type { SavingsDepositRow } from '@shared/types';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskName } from '../utils/privacyMask';
import { TextareaField } from './common';

interface Props {
  deposit: SavingsDepositRow;
  onClose: () => void;
  onConfirm: (rejectionReason: string) => Promise<void> | void;
  isLoading?: boolean;
}

export function RejectSavingsDepositDialogContent({
  deposit,
  onClose,
  onConfirm,
  isLoading = false,
}: Props) {
  const { isDemoMode } = useDemoMode();
  const displayName = isDemoMode
    ? maskName(deposit.memberId || deposit.memberName, deposit.memberName)
    : (deposit.memberName || 'Anggota Koperasi');

  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Alasan penolakan wajib diisi');
      return;
    }
    setError('');
    onConfirm(reason.trim());
  };

  const getSavingsTypeLabel = (type: string) => {
    switch (type) {
      case 'pokok':
        return 'Simpanan Pokok';
      case 'wajib':
        return 'Simpanan Wajib';
      case 'sukarela':
        return 'Simpanan Sukarela';
      default:
        return type;
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <VStack padding={4} gap={4}>
        <VStack gap={1}>
          <Heading level={3}>Tolak Konfirmasi Setoran Simpanan</Heading>
          <Text type="supporting" color="secondary">
            Konfirmasi setoran akan ditolak dan saldo simpanan anggota tidak akan bertambah. Alasan penolakan akan ditampilkan di portal anggota.
          </Text>
        </VStack>

        <VStack
          gap={2}
          style={{
            padding: '12px 16px',
            backgroundColor: 'var(--color-background-secondary)',
            borderRadius: 8,
            border: '1px solid var(--color-border-primary)',
          }}
        >
          <HStack justify="between" vAlign="center">
            <Text type="supporting" color="secondary">Anggota:</Text>
            <Text type="body" weight="semibold">{displayName}</Text>
          </HStack>
          <HStack justify="between" vAlign="center">
            <Text type="supporting" color="secondary">Jenis Simpanan:</Text>
            <Text type="body" weight="semibold">{getSavingsTypeLabel(deposit.savingsType)}</Text>
          </HStack>
          <HStack justify="between" vAlign="center">
            <Text type="supporting" color="secondary">Nominal Setoran:</Text>
            <Text type="body" weight="bold" style={{ color: 'var(--color-text-critical)' }}>{formatRp(deposit.amount)}</Text>
          </HStack>
        </VStack>

        <VStack gap={2}>
          <TextareaField
            label="Alasan Penolakan"
            required
            rows={3}
            placeholder="Contoh: Dana belum masuk pada rekening koran Bank Mandiri Koperasi / Bukti transfer tidak valid."
            value={reason}
            onChange={(val) => {
              setReason(val);
              if (error) setError('');
            }}
            error={error || undefined}
            width="100%"
          />
          {error && (
            <Text type="supporting" style={{ color: 'var(--color-text-critical)',  fontSize: 12  }}>
              {error}
            </Text>
          )}
        </VStack>

        <HStack justify="end" gap={2} style={{ marginTop: 8 }}>
          <Button label="Batal" variant="ghost" onClick={onClose} isDisabled={isLoading} />
          <Button
            label={isLoading ? 'Menolak...' : 'Tolak Setoran'}
            variant="destructive"
            type="submit"
            isDisabled={isLoading}
          />
        </HStack>
      </VStack>
    </form>
  );
}
