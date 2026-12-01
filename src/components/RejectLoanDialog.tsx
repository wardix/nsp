import React, { useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { formatRp } from '../utils/format';
import type { LoanRow } from '@shared/types';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskName } from '../utils/privacyMask';
import { TextareaField } from './common';

interface Props {
  loan: LoanRow;
  onClose: () => void;
  onConfirm: (rejectionReason: string) => Promise<void> | void;
  isLoading?: boolean;
}

const COMMON_REASONS = [
  'Kapasitas cicilan / rasio penghasilan belum mencukupi',
  'Riwayat pinjaman sebelumnya masih memiliki tunggakan',
  'Dokumen persyaratan / bukti pendukung tidak lengkap',
  'Plafon pinjaman melebihi batas maksimal yang diperbolehkan',
];

export function RejectLoanDialogContent({
  loan,
  onClose,
  onConfirm,
  isLoading = false,
}: Props) {
  const { isDemoMode } = useDemoMode();
  const displayName = isDemoMode ? maskName(loan.memberId || loan.id, loan.name) : (loan.name || 'Anggota Koperasi');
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
    <form onSubmit={handleSubmit} noValidate>
      <VStack padding={4} gap={4}>
        <VStack gap={1}>
          <Heading level={3}>Tolak Pengajuan Pinjaman</Heading>
          <Text type="supporting" color="secondary">
            Pengajuan pinjaman akan ditolak. Alasan penolakan akan dicatat dan disampaikan kepada peminjam melalui portal anggota dan notifikasi.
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
            <Text type="supporting" color="secondary">Nama Peminjam:</Text>
            <Text type="body" weight="semibold">{displayName}</Text>
          </HStack>
          <HStack justify="between" vAlign="center">
            <Text type="supporting" color="secondary">Nominal Pengajuan:</Text>
            <Text type="body" weight="bold" style={{ color: 'var(--color-text-critical)' }}>{formatRp(loan.amount)}</Text>
          </HStack>
          <HStack justify="between" vAlign="center">
            <Text type="supporting" color="secondary">Tenor:</Text>
            <Text type="body">{loan.tenor} Bulan</Text>
          </HStack>
          {loan.purpose && (
            <HStack justify="between" vAlign="center">
              <Text type="supporting" color="secondary">Keperluan:</Text>
              <Text type="body">{loan.purpose}</Text>
            </HStack>
          )}
        </VStack>

        <VStack gap={2}>
          <label htmlFor="rejection-reason" style={{ fontSize: 14, fontWeight: 600 }}>
            Alasan Penolakan <span style={{ color: 'var(--color-critical-500)' }}>*</span>
          </label>

          {/* Quick template suggestions */}
          <HStack gap={2} wrap="wrap">
            {COMMON_REASONS.map((common) => (
              <Button
                type="button"
                size="sm"
                key={common}
                variant={reason === common ? 'primary' : 'secondary'}
                onClick={() => {
                  setReason(common);
                  if (error) setError('');
                }}
                label={common}
              />
            ))}
          </HStack>

          <TextareaField
            label="Alasan Penolakan"
            hideLabel
            rows={3}
            placeholder="Pilih opsi di atas atau ketik alasan penolakan secara spesifik..."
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
            label={isLoading ? 'Menolak...' : 'Tolak Pinjaman'}
            variant="destructive"
            type="submit"
            isDisabled={isLoading}
          />
        </HStack>
      </VStack>
    </form>
  );
}
