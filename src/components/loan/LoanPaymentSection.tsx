'use client';

import { useState, useMemo, useCallback } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Center } from '@astryxdesign/core/Center';
import { Dialog } from '@astryxdesign/core/Dialog';
import { SquarePen as PencilSquareIcon, Trash2 as TrashIcon } from 'lucide-react';
import { useToast } from '@astryxdesign/core/Toast';
import { api, ApiError } from '../../services/api';
import { formatAmountInput, formatRp, parseAmountInput } from '../../utils/format';
import { EarlySettlementDialog } from './EarlySettlementDialog';
import { ConfirmDialog } from '../common';
import { semanticColors } from '../../design/tokens';

interface Payment extends Record<string, unknown> {
  id: string;
  loanId: string;
  amount: number;
  paymentDate: string;
  method: string;
  paymentType?: string | null;
}

function todayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}

function toIsoDateInput(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return todayIsoDate();
  return d.toISOString().split('T')[0];
}

function errMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.message) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

interface LoanPaymentSectionProps {
  loanId: string;
  totalHutang: number;
  angsuranPerBulan: number;
  payments: Payment[] | undefined;
  isLoadingPayments: boolean;
  canManagePayments: boolean;
  onSaved: () => void;
  loanStatus?: string;
  earlySettledAt?: string | null;
  waivedInterestAmount?: number;
  earlySettlementPenalty?: number;
}

/**
 * Payment form + payment history table.
 */
export function LoanPaymentSection({
  loanId,
  totalHutang,
  angsuranPerBulan,
  payments,
  isLoadingPayments,
  canManagePayments,
  onSaved,
  loanStatus,
  earlySettledAt,
  waivedInterestAmount,
  earlySettlementPenalty,
}: LoanPaymentSectionProps) {
  const toast = useToast();
  const [payAmount, setPayAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIsoDate());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editing, setEditing] = useState<Payment | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState(todayIsoDate());
  const [showEarlySettlement, setShowEarlySettlement] = useState(false);

  const isEarlySettled = Boolean(earlySettledAt);
  const canMutate = canManagePayments && !isEarlySettled && loanStatus !== 'Lunas';

  const totalPaid = useMemo(
    () => payments?.reduce((sum, p) => sum + Number(p.amount), 0) ?? 0,
    [payments]
  );
  const remainingDebt = totalHutang - totalPaid;

  const startEdit = useCallback((payment: Payment) => {
    setEditing(payment);
    setEditAmount(formatAmountInput(String(Math.round(Number(payment.amount)))));
    setEditDate(toIsoDateInput(payment.paymentDate));
  }, []);

  const cancelEdit = useCallback(() => {
    setEditing(null);
    setEditAmount('');
    setEditDate(todayIsoDate());
  }, []);

  const handlePay = async () => {
    const amount = parseAmountInput(payAmount);
    if (!amount || amount <= 0 || amount > remainingDebt || !paymentDate) return;
    setIsSubmitting(true);
    try {
      await api.post(`/api/loans/${loanId}/payments`, {
        amount,
        method: 'Transfer',
        paymentDate,
      });
      toast({ body: 'Pembayaran berhasil', type: 'info' });
      setPayAmount('');
      setPaymentDate(todayIsoDate());
      onSaved();
    } catch (err) {
      toast({ body: errMessage(err, 'Gagal melakukan pembayaran'), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const amount = parseAmountInput(editAmount);
    const maxAllowed = remainingDebt + Number(editing.amount);
    if (!amount || amount <= 0 || amount > maxAllowed || !editDate) return;
    setIsSubmitting(true);
    try {
      await api.put(`/api/loans/${loanId}/payments/${editing.id}`, {
        amount,
        paymentDate: editDate,
        method: editing.method || 'Transfer',
      });
      toast({ body: 'Pembayaran berhasil diubah', type: 'info' });
      cancelEdit();
      onSaved();
    } catch (err) {
      toast({ body: errMessage(err, 'Gagal mengubah pembayaran'), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<Payment | null>(null);

  const handleDelete = useCallback((payment: Payment) => {
    setDeleteTarget(payment);
  }, []);

  const confirmDeletePayment = useCallback(async () => {
    if (!deleteTarget) return;
    setIsSubmitting(true);
    try {
      await api.delete(`/api/loans/${loanId}/payments/${deleteTarget.id}`);
      toast({ body: 'Pembayaran dihapus', type: 'info' });
      if (editing?.id === deleteTarget.id) cancelEdit();
      setDeleteTarget(null);
      onSaved();
    } catch (err) {
      toast({ body: errMessage(err, 'Gagal menghapus pembayaran'), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  }, [cancelEdit, deleteTarget, editing?.id, loanId, onSaved, toast]);

  const columns: TableColumn<Payment>[] = useMemo(() => {
    const cols: TableColumn<Payment>[] = [
      {
        key: 'paymentDate',
        header: 'Tanggal',
        width: proportional(1),
        renderCell: (item: Payment) => (
          <Text type="body">
            {new Date(item.paymentDate).toLocaleDateString('id-ID', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })}
          </Text>
        ),
      },
      {
        key: 'method',
        header: 'Metode',
        width: pixel(130),
        renderCell: (item: Payment) => (
          <VStack gap={0}>
            <Text type="body">{item.method || 'Transfer'}</Text>
            {item.paymentType === 'early_settlement' && (
              <Text type="supporting" size="sm" weight="bold" style={{ color: semanticColors.textSuccess }}>
                Pelunasan Dipercepat
              </Text>
            )}
          </VStack>
        ),
      },
      {
        key: 'amount',
        header: 'Nominal',
        width: proportional(1),
        renderCell: (item: Payment) => (
          <Text type="body" color="accent">
            + {formatRp(item.amount)}
          </Text>
        ),
      },
    ];

    if (canMutate) {
      cols.push({
        key: 'actions',
        header: 'Aksi',
        width: pixel(100),
        renderCell: (item: Payment) => (
          <HStack gap={1}>
            <IconButton
              icon={<Icon icon={PencilSquareIcon} />}
              label="Ubah"
              variant="ghost"
              size="sm"
              onClick={() => startEdit(item)}
              isDisabled={isSubmitting}
            />
            <IconButton
              icon={<Icon icon={TrashIcon} />}
              label="Hapus"
              variant="ghost"
              size="sm"
              onClick={() => handleDelete(item)}
              isDisabled={isSubmitting}
            />
          </HStack>
        ),
      });
    }
    return cols;
  }, [canMutate, handleDelete, isSubmitting, startEdit]);

  return (
    <VStack gap={4}>
      {/* Early Settlement Notice if already settled */}
      {isEarlySettled && (
        <div
          style={{
            padding: '14px 16px',
            borderRadius: '8px',
            backgroundColor: semanticColors.bgSuccessSubtle,
            border: `1px solid ${semanticColors.borderSuccess}`,
          }}
        >
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <VStack gap={1}>
              <Text type="body" weight="bold" style={{ color: semanticColors.textSuccess }}>
                Pinjaman Telah Dilunasi Dipercepat
              </Text>
              <Text type="supporting" color="secondary" size="sm">
                Dilunasi pada {new Date(earlySettledAt!).toLocaleDateString('id-ID', {
                  day: '2-digit',
                  month: 'long',
                  year: 'numeric',
                })}
              </Text>
            </VStack>
            <HStack gap={4} wrap="wrap">
              {Boolean(waivedInterestAmount && waivedInterestAmount > 0) && (
                <VStack gap={0} hAlign="end">
                  <Text type="supporting" size="sm" color="secondary">Bunga Dihapuskan</Text>
                  <Text type="body" weight="semibold" style={{ color: semanticColors.textSuccess }}>
                    {formatRp(waivedInterestAmount!)}
                  </Text>
                </VStack>
              )}
              {Boolean(earlySettlementPenalty && earlySettlementPenalty > 0) && (
                <VStack gap={0} hAlign="end">
                  <Text type="supporting" size="sm" color="secondary">Penalti</Text>
                  <Text type="body" weight="semibold">
                    {formatRp(earlySettlementPenalty!)}
                  </Text>
                </VStack>
              )}
            </HStack>
          </HStack>
        </div>
      )}

      {/* Payment / Early Settlement Action Section */}
      {remainingDebt > 0 && canManagePayments && !isEarlySettled && (
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={0}>
              <Heading level={4}>Bayar Angsuran</Heading>
              <Text type="supporting" color="secondary">
                Angsuran per bulan yang disarankan: {formatRp(angsuranPerBulan)}
              </Text>
            </VStack>
            <Button
              label="Pelunasan Dipercepat"
              variant="secondary"
              onClick={() => setShowEarlySettlement(true)}
            />
          </HStack>

          <VStack gap={3}>
            <TextInput
              label="Nominal Pembayaran (Rp)"
              value={payAmount}
              onChange={(raw) => setPayAmount(formatAmountInput(raw))}
              type="text"
              placeholder={`Saran: ${formatAmountInput(String(angsuranPerBulan))}`}
              description="Pemisah ribuan ditambahkan otomatis"
            />
            <DateInput
              label="Tanggal Pembayaran"
              description="Bisa diisi mundur untuk angsuran historis"
              value={paymentDate as any}
              onChange={(val) => setPaymentDate(val ?? todayIsoDate())}
              max={todayIsoDate() as any}
              isRequired
            />
            <HStack hAlign="end">
              <Button
                label="Bayar"
                onClick={handlePay}
                isDisabled={
                  !payAmount ||
                  parseAmountInput(payAmount) <= 0 ||
                  !paymentDate ||
                  isSubmitting
                }
              />
            </HStack>
          </VStack>
        </VStack>
      )}

      {/* Early Settlement Dialog */}
      <Dialog
        isOpen={showEarlySettlement}
        onOpenChange={(open) => setShowEarlySettlement(open)}
        purpose="form"
        width={540}
        maxHeight="85vh"
        padding={0}
      >
        <EarlySettlementDialog
          loanId={loanId}
          onClose={() => setShowEarlySettlement(false)}
          onSuccess={() => {
            setShowEarlySettlement(false);
            onSaved();
          }}
        />
      </Dialog>

      {editing && (
        <VStack
          gap={3}
          style={{
            padding: 'var(--spacing-4)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-border-primary)',
            backgroundColor: 'var(--color-background-secondary)',
          }}
        >
          <Heading level={4}>Ubah Angsuran</Heading>
          <Text type="supporting" color="secondary">
            Ubah nominal atau tanggal. Alokasi jadwal dan sisa hutang dihitung ulang otomatis.
          </Text>
          <TextInput
            label="Nominal (Rp)"
            value={editAmount}
            onChange={(raw) => setEditAmount(formatAmountInput(raw))}
            type="text"
          />
          <DateInput
            label="Tanggal Pembayaran"
            value={editDate as any}
            onChange={(val) => setEditDate(val ?? todayIsoDate())}
            max={todayIsoDate() as any}
            isRequired
          />
          <HStack gap={2} hAlign="end">
            <Button
              label="Batal"
              variant="secondary"
              onClick={cancelEdit}
              isDisabled={isSubmitting}
            />
            <Button
              label="Simpan Perubahan"
              variant="primary"
              onClick={handleSaveEdit}
              isDisabled={
                isSubmitting || !editAmount || parseAmountInput(editAmount) <= 0 || !editDate
              }
            />
          </HStack>
        </VStack>
      )}

      <VStack gap={4}>
        <Heading level={4}>Riwayat Pembayaran</Heading>
        {isLoadingPayments ? (
          <Center style={{ height: 100 }}>
            <Spinner size="lg" />
          </Center>
        ) : payments && payments.length > 0 ? (
          <Table<Payment>
            data={payments}
            columns={columns}
            idKey="id"
            density="balanced"
            dividers="rows"
          />
        ) : (
          <Text type="supporting" color="secondary">
            Belum ada riwayat pembayaran.
          </Text>
        )}
      </VStack>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Hapus Riwayat Pembayaran"
        message={
          deleteTarget
            ? `Hapus angsuran ${formatRp(deleteTarget.amount)}? Jadwal dan sisa hutang akan dihitung ulang.`
            : ''
        }
        confirmLabel="Hapus"
        variant="destructive"
        isLoading={isSubmitting}
        onConfirm={confirmDeletePayment}
        onCancel={() => setDeleteTarget(null)}
      />
    </VStack>
  );
}
