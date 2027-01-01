'use client';

import React, { useState } from 'react';
import {
  VStack,
  HStack,
  Layout,
  LayoutContent,
  LayoutHeader,
  StackItem,
} from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';
import { useApiAction } from '../hooks/useApiAction';
import { useA11yDialog } from '../hooks/useA11yDialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Selector } from '@astryxdesign/core/Selector';
import type { AccountRow, JournalEntryRow } from '@shared/types';
import { useApiQuery } from '../hooks/useApiQuery';
import { api } from '../services/api';
import { formatRp } from '../utils/format';
import { DataStateView } from '../components/DataStateView';
import { ConfirmDialog } from '../components/common';
import { Trash2 as TrashIcon, Plus as PlusIcon, RefreshCw as ArrowPathIcon } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskJournalDescription, maskName } from '../utils/privacyMask';

// We just borrow some UI styles from expenses or loans.

function todayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function JournalDialog({ 
  onClose, 
  onAdd, 
  accounts 
}: { 
  onClose: () => void, 
  onAdd: (data: any) => void,
  accounts: AccountRow[] 
}) {
  const [date, setDate] = useState(todayIsoDate());
  const [description, setDescription] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  const [lines, setLines] = useState([{ account_id: '', debit: '', credit: '' }, { account_id: '', debit: '', credit: '' }]);

  const accountOptions = accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }));

  const totalDebit = lines.reduce((acc, line) => acc + (parseFloat(line.debit) || 0), 0);
  const totalCredit = lines.reduce((acc, line) => acc + (parseFloat(line.credit) || 0), 0);
  const isBalance = totalDebit === totalCredit;
  const isZero = totalDebit === 0;

  const handleSave = () => {
    setErrorMsg(null);
    if (!description || lines.some(l => !l.account_id)) {
      setErrorMsg("Harap lengkapi semua field yang wajib");
      return;
    }
    if (!isBalance) {
      setErrorMsg("Total Debit harus sama dengan Kredit");
      return;
    }
    if (isZero) {
      setErrorMsg("Nilai tidak boleh 0");
      return;
    }
    
    onAdd({
      transaction_date: date,
      description,
      lines: lines.map(l => ({
        account_id: l.account_id,
        debit: parseFloat(l.debit) || 0,
        credit: parseFloat(l.credit) || 0,
      })).filter(l => l.debit > 0 || l.credit > 0)
    });
  };

  return (
    <VStack gap={4} style={{ padding: '24px' }}>
      <Heading level={3}>Tambah Jurnal Manual</Heading>
      <Text type="supporting">Catat transaksi manual seperti bunga bank atau setoran modal.</Text>
      
      <DateInput
        label="Tanggal"
        value={date as any}
        onChange={(v) => setDate(v || '')}
      />
      <TextInput
        label="Deskripsi/Keterangan"
        value={description}
        onChange={setDescription}
      />

      {errorMsg && (
        <div className="alert-banner alert-banner-critical" role="alert">
          {errorMsg}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <HStack hAlign="between" vAlign="center" style={{ marginBottom: 8 }}>
          <Text style={{ fontWeight: 600 }}>Baris Jurnal</Text>
          <Button label="Tambah Baris" icon={<PlusIcon width={16} />} variant="secondary" onClick={() => setLines([...lines, { account_id: '', debit: '', credit: '' }])} style={{ padding: '4px 8px' }} />
        </HStack>
        
        {lines.map((line, idx) => (
          <HStack gap={2} key={idx} style={{ marginBottom: 8 }} vAlign="center">
            <div style={{ flex: 2 }}>
              <Selector
                options={accountOptions}
                value={line.account_id}
                onChange={(v) => {
                  const newLines = [...lines];
                  newLines[idx].account_id = v;
                  setLines(newLines);
                }}
                label={idx === 0 ? "Akun" : "Akun"}
                isLabelHidden={idx !== 0}
              />
            </div>
            <div style={{ flex: 1 }}>
              <TextInput
                value={line.debit}
                onChange={(v) => {
                  const newLines = [...lines];
                  newLines[idx].debit = v;
                  setLines(newLines);
                }}
                label={idx === 0 ? "Debit" : "Debit"}
                isLabelHidden={idx !== 0}
              />
            </div>
            <div style={{ flex: 1 }}>
              <TextInput
                value={line.credit}
                onChange={(v) => {
                  const newLines = [...lines];
                  newLines[idx].credit = v;
                  setLines(newLines);
                }}
                label={idx === 0 ? "Kredit" : "Kredit"}
                isLabelHidden={idx !== 0}
              />
            </div>
            <div style={{ flex: 0.2, marginTop: idx === 0 ? 24 : 0 }}>
               {lines.length > 2 && (
                 <IconButton
                   icon={<TrashIcon width={20} />}
                   label="Hapus Baris"
                   variant="secondary"
                   onClick={() => {
                     const newLines = [...lines];
                     newLines.splice(idx, 1);
                     setLines(newLines);
                   }}
                 />
               )}
            </div>
          </HStack>
        ))}
        
        <HStack gap={4} hAlign="end" style={{ marginTop: 16, padding: '8px 32px', backgroundColor: isBalance ? 'var(--color-background-success-subtle)' : 'var(--color-background-critical-subtle)', borderRadius: 'var(--radius-md, 8px)', border: `1px solid ${isBalance ? 'var(--color-success-500)' : 'var(--color-critical-500)'}` }}>
          <Text>Total Debit: <b>{formatRp(totalDebit)}</b></Text>
          <Text>Total Kredit: <b>{formatRp(totalCredit)}</b></Text>
        </HStack>
        {!isBalance && <Text type="supporting" style={{ color: 'var(--color-text-critical)',  textAlign: 'right', marginTop: 4  }}>Jurnal belum balance (selisih {formatRp(Math.abs(totalDebit - totalCredit))})</Text>}
      </div>

      <HStack gap={2} hAlign="end" style={{ marginTop: 16 }}>
        <Button label="Batal" variant="secondary" onClick={onClose} />
        <Button label="Simpan Jurnal" variant="primary" onClick={handleSave} isDisabled={!isBalance || isZero} />
      </HStack>
    </VStack>
  )
}

export default function Accounting() {
  const { isSuperAdmin } = useAuth();
  const { isDemoMode } = useDemoMode();
  const dialog = useA11yDialog();
  const apiAction = useApiAction();
  const [journalConfirm, setJournalConfirm] = useState<{
    type: 'reverse' | 'delete';
    id: string;
    description: string;
  } | null>(null);

  const {
    items: journalRows,
    isLoading,
    isFetchingMore,
    hasMore,
    error,
    sentinelRef,
    refetch,
  } = useInfiniteScroll<JournalEntryRow & { creator_name: string; total_amount: number }>(
    '/api/accounting/journals',
    { limit: 20 }
  );

  const { data: accountsData } = useApiQuery<AccountRow[]>('/api/accounting/accounts');
  const accounts = Array.isArray(accountsData) ? accountsData : [];
  const handleAdd = () => {
    dialog.show(
      <JournalDialog
        onClose={() => dialog.hide()}
        accounts={accounts}
        onAdd={(data) => {
          apiAction.execute(() => api.post('/api/accounting/journals', data), {
            successMsg: 'Jurnal berhasil ditambahkan',
            errorMsg: 'Gagal menambahkan jurnal',
            onSuccess: () => {
              refetch();
              dialog.hide();
            }
          });
        }}
      />,
      { width: 640 }
    );
  };

  return (
    <>
      {dialog.element}
      <Layout
        header={
          <LayoutHeader hasDivider padding={3}>
            <HStack gap={2} vAlign="center">
              <StackItem size="fill">
                <VStack gap={1}>
                  <Heading level={1}>Jurnal Umum & Akuntansi</Heading>
                  <Text type="supporting">Catat dan pantau transaksi keuangan secara double-entry.</Text>
                </VStack>
              </StackItem>
              <Button label="Tambah Jurnal" icon={<Icon icon={PlusIcon} size="sm" />} onClick={handleAdd} />
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={3}>
            <DataStateView
              isLoading={isLoading}
              error={error}
              onRetry={refetch}
            >
              <VStack gap={4}>
            <div style={{ backgroundColor: 'var(--color-background-surface)', border: '1px solid var(--color-border-primary)', borderRadius: 8, overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
              <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}>
                <thead style={{ backgroundColor: 'var(--color-background-secondary)', borderBottom: '1px solid var(--color-border-primary)' }}>
                  <tr>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--color-text-secondary)', width: 110, whiteSpace: 'nowrap' }}>Tanggal</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--color-text-secondary)', minWidth: 260 }}>Akun / Keterangan</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--color-text-secondary)', textAlign: 'right', width: 120, whiteSpace: 'nowrap' }}>Debit</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--color-text-secondary)', textAlign: 'right', width: 120, whiteSpace: 'nowrap' }}>Kredit</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--color-text-secondary)', textAlign: 'center', width: 130, whiteSpace: 'nowrap' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {journalRows.map((entry: any) => {
                    const displayDescription = maskJournalDescription(entry.description, isDemoMode);
                    const creatorDisplay = !entry.creator_name || entry.creator_name.toLowerCase() === 'sistem'
                      ? (entry.creator_name || 'Sistem')
                      : maskName(entry.created_by || entry.creator_name, entry.creator_name, isDemoMode);

                    return (
                      <React.Fragment key={entry.id}>
                        <tr style={{ borderTop: '1px solid var(--color-border-primary)', backgroundColor: 'var(--color-background-secondary)' }}>
                          <td style={{ padding: '16px 16px 4px', verticalAlign: 'top', width: 110, whiteSpace: 'nowrap' }}>
                             <Text type="supporting" color="secondary" style={{ fontWeight: 500 }}>
                               {new Date(entry.transaction_date).toLocaleDateString('id-ID', {
                                 day: '2-digit', month: 'short', year: 'numeric',
                               })}
                             </Text>
                          </td>
                          <td colSpan={3} style={{ padding: '16px 16px 4px', verticalAlign: 'top', wordBreak: 'break-word' }}>
                             <VStack gap={0}>
                               <Text style={{ fontWeight: 600, wordBreak: 'break-word', overflowWrap: 'break-word' }}>{displayDescription}</Text>
                               {entry.reference_type && <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>Ref: {entry.reference_type}</Text>}
                             </VStack>
                          </td>
                          <td style={{ padding: '16px 16px 4px', verticalAlign: 'top', textAlign: 'center' }}>
                            <HStack gap={1} hAlign="center">
                              {entry.reference_type !== 'reversal_of' && (
                                <Button
                                  label="Koreksi"
                                  icon={<ArrowPathIcon width={14} />}
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    setJournalConfirm({
                                      type: 'reverse',
                                      id: entry.id,
                                      description: displayDescription,
                                    })
                                  }
                                />
                              )}
                              {isSuperAdmin && (
                                <Button
                                  label="Hapus"
                                  icon={<TrashIcon width={14} />}
                                  size="sm"
                                  variant="destructive"
                                  onClick={() =>
                                    setJournalConfirm({
                                      type: 'delete',
                                      id: entry.id,
                                      description: displayDescription,
                                    })
                                  }
                                />
                              )}
                            </HStack>
                          </td>
                        </tr>
                        {entry.lines?.map((line: any) => (
                           <tr key={line.id} style={{ backgroundColor: 'var(--color-background-surface)' }}>
                             <td style={{ padding: '6px 16px' }}></td>
                             <td style={{ padding: '6px 16px', paddingLeft: line.debit > 0 ? 16 : 48, wordBreak: 'break-word' }}>
                               <Text style={{ fontFamily: 'monospace', fontSize: 13, marginRight: 8, color: 'var(--color-text-secondary)' }}>{line.account_code}</Text>
                               <Text style={{ fontWeight: line.debit > 0 ? 500 : 400, wordBreak: 'break-word', overflowWrap: 'break-word' }}>{line.account_name}</Text>
                               {line.description && <Text type="supporting" color="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2, wordBreak: 'break-word', overflowWrap: 'break-word' }}>{maskJournalDescription(line.description, isDemoMode)}</Text>}
                             </td>
                             <td style={{ padding: '6px 16px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                               <Text>{line.debit > 0 ? formatRp(line.debit) : ''}</Text>
                             </td>
                             <td style={{ padding: '6px 16px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                               <Text>{line.credit > 0 ? formatRp(line.credit) : ''}</Text>
                             </td>
                             <td style={{ padding: '6px 16px' }}></td>
                           </tr>
                        ))}
                        <tr>
                          <td></td>
                          <td colSpan={4} style={{ padding: '4px 16px 16px 16px' }}>
                             <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>Dicatat oleh: {creatorDisplay}</Text>
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Sentinel element — when visible, triggers next page load */}
            {hasMore && (
              <div
                ref={sentinelRef as React.RefCallback<HTMLDivElement>}
                style={{ height: 1 }}
              />
            )}
            {isFetchingMore && (
              <div style={{ textAlign: 'center', padding: '16px 0' }}>
                <Text type="supporting" color="secondary">Memuat lebih banyak...</Text>
              </div>
            )}
            {!hasMore && journalRows.length > 0 && (
              <div style={{ textAlign: 'center', padding: '16px 0' }}>
                <Text type="supporting" color="secondary">Semua jurnal sudah ditampilkan ({journalRows.length} entri)</Text>
              </div>
            )}
          </VStack>
        </DataStateView>
      </LayoutContent>
        }
      />
      <ConfirmDialog
        isOpen={Boolean(journalConfirm)}
        title={journalConfirm?.type === 'delete' ? 'Hapus Permanen Jurnal' : 'Buat Jurnal Koreksi'}
        message={
          journalConfirm?.type === 'delete'
            ? `HAPUS PERMANEN jurnal "${journalConfirm.description}"?\n\nData tidak dapat dipulihkan. Yakin?`
            : journalConfirm
            ? `Buat jurnal koreksi (reversal) untuk "${journalConfirm.description}"?\n\nIni akan membuat entri baru yang membalik semua Debit dan Kredit jurnal ini.`
            : ''
        }
        confirmLabel={journalConfirm?.type === 'delete' ? 'Hapus Permanen' : 'Buat Koreksi'}
        variant={journalConfirm?.type === 'delete' ? 'destructive' : 'primary'}
        onConfirm={() => {
          if (!journalConfirm) return;
          const target = journalConfirm;
          setJournalConfirm(null);
          if (target.type === 'reverse') {
            apiAction.execute(
              () => api.post(`/api/accounting/journals/${target.id}/reverse`, {}),
              {
                successMsg: 'Jurnal koreksi berhasil dibuat',
                errorMsg: 'Gagal membuat koreksi',
                onSuccess: () => refetch(),
              }
            );
          } else {
            apiAction.execute(
              () => api.delete(`/api/accounting/journals/${target.id}`),
              {
                successMsg: 'Jurnal berhasil dihapus',
                errorMsg: 'Gagal menghapus jurnal',
                onSuccess: () => refetch(),
              }
            );
          }
        }}
        onCancel={() => setJournalConfirm(null)}
      />
    </>
  );
}
