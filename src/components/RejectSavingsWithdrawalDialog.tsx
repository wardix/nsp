import React, { useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { formatRp } from '../utils/format';
import type { SavingsWithdrawalRow } from '@shared/types';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskName } from '../utils/privacyMask';
import { TextareaField } from './common';

interface Props {
  withdrawal: SavingsWithdrawalRow;
  onClose: () => void;
  onConfirm: (rejectionReason: string) => Promise<void> | void;
  isLoading?: boolean;
}

export function RejectSavingsWithdrawalDialogContent({
  withdrawal,
  onClose,
  onConfirm,
  isLoading = false,
}: Props) {
  const { isDemoMode } = useDemoMode();
  const displayName = isDemoMode
    ? maskName(withdrawal.memberId || withdrawal.memberName, withdrawal.memberName)
    : (withdrawal.memberName || 'Anggota Koperasi');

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

  return (
    <form onSubmit={handleSubmit}>
      <VStack padding={4} gap={4}>
        <VStack gap={1}>
          <Heading level={3}>Tolak Penarikan Simpanan Sukarela</Heading>
          <Text type="supporting" color="secondary">
            Pengajuan penarikan akan ditolak dan saldo simpanan anggota tidak akan dipotong. Alasan penolakan akan ditampilkan di portal anggota.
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
            <Text type="supporting" color="secondary">Nominal Penarikan:</Text>
            <Text type="body" weight="bold" style={{ color: 'var(--color-text-critical)' }}>{formatRp(withdrawal.amount)}</Text>
          </HStack>
        </VStack>

        <VStack gap={2}>
          <TextareaField
            label="Alasan Penolakan"
            required
            rows={3}
            placeholder="Contoh: Nomor rekening tujuan tidak valid / nama tidak sesuai dengan data anggota."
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
            label={isLoading ? 'Menolak...' : 'Tolak Permohonan'}
            variant="destructive"
            type="submit"
            isDisabled={isLoading}
          />
        </HStack>
      </VStack>
    </form>
  );
}
