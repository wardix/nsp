'use client';

import {useState, useMemo, useEffect, useCallback} from 'react';
import {
  VStack,
  HStack,
  StackItem,
  Layout,
  LayoutContent,
  LayoutHeader,

} from '@astryxdesign/core/Layout';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Center} from '@astryxdesign/core/Center';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../services/api';
import {useApiQuery} from '../hooks/useApiQuery';
import {useAuth} from '../hooks/useAuth';
import {useApiAction} from '../hooks/useApiAction';
import {formatRp} from '../utils/format';
import {getAuthenticatedFileUrl} from '../utils/fileUrl';
import {exportToExcel, exportToPDF} from '../utils/exportUtils';
import {Pagination} from '../components/Pagination';
import {DataStateView} from '../components/DataStateView';
import {CopyableAccountNumber} from '../components/CopyableAccountNumber';
import {Text, Heading} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {MoreMenu} from '@astryxdesign/core/MoreMenu';
import type {DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import {Avatar} from '@astryxdesign/core/Avatar';
import {StatusBadge} from '../components/common/StatusBadge';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Selector} from '@astryxdesign/core/Selector';
import { useDemoMode } from '../contexts/DemoModeContextDef';
import { maskName } from '../utils/privacyMask';
import {Table, proportional, pixel} from '@astryxdesign/core/Table';
import type {TableColumn} from '@astryxdesign/core/Table';
import {
  Check as CheckIcon,
  X as XMarkIcon,
  Plus as PlusIcon,
  Eye as EyeIcon,
  Trash2 as TrashIcon,
  Download as ArrowDownTrayIcon,
} from 'lucide-react';
import {useA11yDialog} from '../hooks/useA11yDialog';
import { lazy, Suspense } from 'react';

const AddLoanDialogContent = lazy(() => import('../components/AddLoanDialog').then(m => ({ default: m.AddLoanDialogContent })));
const ApproveLoanDialogContent = lazy(() => import('../components/ApproveLoanDialog').then(m => ({ default: m.ApproveLoanDialogContent })));
const PreApproveLoanDialogContent = lazy(() => import('../components/PreApproveLoanDialog').then(m => ({ default: m.PreApproveLoanDialogContent })));
const RejectLoanDialogContent = lazy(() => import('../components/RejectLoanDialog').then(m => ({ default: m.RejectLoanDialogContent })));
const LoanDetailDialogContent = lazy(() => import('../components/LoanDetailDialog').then(m => ({ default: m.LoanDetailDialogContent })));
const ImportLoansDialogContent = lazy(() => import('../components/ImportLoansDialog').then(m => ({ default: m.ImportLoansDialogContent })));
const ImportSchedulesDialogContent = lazy(() => import('../components/ImportSchedulesDialog').then(m => ({ default: m.ImportSchedulesDialogContent })));
import { EarlySettlementRequestsTab } from '../components/loan/EarlySettlementRequestsTab';

import type {LoanRow, EarlySettlementRequestRow, PaginatedResponse} from '@shared/types';

const statusOptions = [
  {value: '', label: 'Semua Status'},
  {value: 'Menunggu', label: 'Menunggu Persetujuan'},
  {value: 'Menunggu Pencairan', label: 'Menunggu Pencairan'},
  {value: 'Disetujui', label: 'Disetujui'},
  {value: 'Ditolak', label: 'Ditolak'},
  {value: 'Lunas', label: 'Lunas'},
  {value: 'Macet', label: 'Macet'},
];

export default function LoansTemplate() {
  const dialog = useA11yDialog({purpose: 'form', width: 520, maxHeight: '85vh'});
  const toast = useToast();
  const { hasPermission } = useAuth();
  const { isDemoMode } = useDemoMode();
  const apiAction = useApiAction();
  
  const [activeTab, setActiveTab] = useState<'loans' | 'early-settlement'>('loans');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [page, setPage] = useState(1);
  const [limit] = useState(20);

  // Debounce search query (500ms agar tidak terinterupsi saat mengetik)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter]);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  if (statusFilter) queryParams.set('status', statusFilter);

  const { data: loansResponse, isLoading, error, refetch: fetchLoans } = useApiQuery<PaginatedResponse<LoanRow>>(`/api/loans?${queryParams.toString()}`);
  const loans = loansResponse?.data || [];

  const {
    data: pendingEarlySettlementRes,
    refetch: fetchPendingEarlySettlementCount,
  } = useApiQuery<PaginatedResponse<EarlySettlementRequestRow>>(
    '/api/v1/loans/early-settlement-requests?status=Menunggu&limit=1'
  );
  const pendingEarlySettlementCount = pendingEarlySettlementRes?.total ?? 0;

  const handleUpdateStatus = useCallback(
    (
      id: string,
      status: string,
      options?: {
        approvedDate?: string;
        interestRate?: number;
        paymentSourceAccountId?: string;
        firstInstallmentDate?: string;
        rejectionReason?: string;
        approvalNotes?: string;
      }
    ) => {
      apiAction.execute(
        () =>
          api.put(`/api/loans/${id}/status`, {
            status,
            ...(options?.approvedDate ? { approvedDate: options.approvedDate } : {}),
            ...(options?.interestRate != null ? { interestRate: options.interestRate } : {}),
            ...(options?.paymentSourceAccountId ? { paymentSourceAccountId: options.paymentSourceAccountId } : {}),
            ...(options?.firstInstallmentDate ? { firstInstallmentDate: options.firstInstallmentDate } : {}),
            ...(options?.rejectionReason ? { rejectionReason: options.rejectionReason } : {}),
            ...(options?.approvalNotes ? { approvalNotes: options.approvalNotes } : {}),
          }),
        {
          successMsg:
            status === 'Ditolak'
              ? 'Pengajuan pinjaman berhasil ditolak'
              : status === 'Menunggu Pencairan'
              ? 'Pengajuan disetujui awal — menunggu pencairan dana'
              : 'Status pinjaman berhasil diperbarui',
          errorMsg: 'Terjadi kesalahan sistem',
          onSuccess: () => {
            fetchLoans();
          },
        }
      );
    },
    [apiAction, fetchLoans]
  );

  const handlePreApproveLoan = useCallback(
    (loan: LoanRow) => {
      dialog.show(
        <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
          <PreApproveLoanDialogContent
            loan={loan}
            onClose={() => dialog.hide()}
            onConfirm={(approvalNotes) => {
              handleUpdateStatus(loan.id, 'Menunggu Pencairan', { approvalNotes });
              dialog.hide();
            }}
          />
        </Suspense>
      );
    },
    [dialog, handleUpdateStatus]
  );

  const handleApproveLoan = useCallback(
    (loan: LoanRow) => {
      dialog.show(
        <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
          <ApproveLoanDialogContent
            loan={loan}
            onClose={() => dialog.hide()}
            onConfirm={({ approvedDate, interestRate, paymentSourceAccountId, firstInstallmentDate }) => {
              handleUpdateStatus(loan.id, 'Disetujui', { approvedDate, interestRate, paymentSourceAccountId, firstInstallmentDate });
              dialog.hide();
            }}
          />
        </Suspense>
      );
    },
    [dialog, handleUpdateStatus]
  );

  const handleRejectLoan = useCallback(
    (loan: LoanRow) => {
      dialog.show(
        <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
          <RejectLoanDialogContent
            loan={loan}
            onClose={() => dialog.hide()}
            onConfirm={(rejectionReason) => {
              handleUpdateStatus(loan.id, 'Ditolak', { rejectionReason });
              dialog.hide();
            }}
          />
        </Suspense>
      );
    },
    [dialog, handleUpdateStatus]
  );

  const handleAddLoan = useCallback(() => {
    dialog.show(
      <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
        <AddLoanDialogContent
          onClose={() => dialog.hide()}
          onAdd={(newLoan) => {
            apiAction.execute(
              () => api.post('/api/loans', newLoan),
              {
                successMsg: 'Pinjaman berhasil diajukan',
                errorMsg: 'Terjadi kesalahan sistem',
                onSuccess: () => fetchLoans(),
                onFinally: () => dialog.hide()
              }
            );
          }}
        />
      </Suspense>
    );
  }, [dialog, apiAction, fetchLoans]);

  const handleImportLoans = useCallback(() => {
    dialog.show(
      <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
        <ImportLoansDialogContent
          onClose={() => dialog.hide()}
          onSuccess={() => fetchLoans()}
        />
      </Suspense>
    );
  }, [dialog, fetchLoans]);

  const handleImportSchedules = useCallback(() => {
    dialog.show(
      <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
        <ImportSchedulesDialogContent
          onClose={() => dialog.hide()}
          onSuccess={() => fetchLoans()}
        />
      </Suspense>
    );
  }, [dialog, fetchLoans]);

  const handleDeleteLoan = useCallback((loan: LoanRow) => {
    dialog.show(
      <Card style={{ padding: '24px', width: '100%', boxSizing: 'border-box' }}>
        <VStack gap={4}>
          <Heading level={4}>Konfirmasi Hapus</Heading>
          <Text type="body">Apakah Anda yakin ingin menghapus data pengajuan pinjaman untuk {isDemoMode ? maskName(loan.memberId || loan.id, loan.name) : loan.name} senilai {formatRp(loan.amount)}?</Text>
          <HStack gap={2} hAlign="end">
            <Button variant="ghost" label="Batal" onClick={() => dialog.hide()} />
            <Button variant="destructive" label="Hapus" onClick={() => {
              apiAction.execute(
                () => api.delete(`/api/loans/${loan.id}`),
                {
                  successMsg: 'Pengajuan pinjaman berhasil dihapus',
                  errorMsg: 'Gagal menghapus pengajuan pinjaman',
                  onSuccess: () => {
                    dialog.hide();
                    setTimeout(() => {
                      fetchLoans();
                    }, 100);
                  },
                  onFinally: () => dialog.hide()
                }
              );
            }} />
          </HStack>
        </VStack>
      </Card>
    );
  }, [isDemoMode, dialog, apiAction, fetchLoans]);

  const columns: TableColumn<LoanRow>[] = useMemo(() => [
    {
      key: 'name',
      header: 'Nama Peminjam',
      width: proportional(2),
      renderCell: (item: LoanRow) => {
        const displayName = isDemoMode ? maskName(item.memberId || item.id, item.name) : item.name;
        return (
          <HStack gap={3} vAlign="center">
            <Avatar name={displayName} size="small" />
            <VStack gap={0}>
              <HStack vAlign="center" gap={2}>
                <Text type="body" weight="semibold">{displayName}</Text>
                {item.attachmentUrl && (
                  <a
                    href={getAuthenticatedFileUrl(item.attachmentUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title={`Lampiran: ${item.attachmentName || 'Dokumen'}`}
                    style={{
                      fontSize: '11px',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      backgroundColor: 'var(--color-background-secondary)',
                      border: '1px solid var(--color-border-primary)',
                      color: 'var(--color-primary-500)',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '2px',
                    }}
                  >
                    📎 {item.attachmentName?.toLowerCase().endsWith('.pdf') ? 'PDF' : 'Lampiran'}
                  </a>
                )}
              </HStack>
              <Text type="supporting" color="secondary">
                {item.purpose}
              </Text>
            </VStack>
          </HStack>
        );
      },
    },
    {
      key: 'amount',
      header: 'Jumlah Pinjaman',
      width: proportional(1),
      renderCell: (item: LoanRow) => (
        <VStack gap={1}>
          <Text type="body">{formatRp(item.amount)}</Text>
          {item.status === 'Disetujui' && (
            <Text
              type="supporting"
              style={{
                fontSize: '12px',
                color: (item.totalAmount ?? item.amount) - (item.paidAmount || 0) > 0 ? 'var(--color-text-critical)' : 'var(--color-text-success)',
              }}
            >
              Sisa: {formatRp(Math.max(0, (item.totalAmount ?? item.amount) - (item.paidAmount || 0)))}
            </Text>
          )}
        </VStack>
      ),
    },
    {
      key: 'tenor',
      header: 'Tenor',
      width: pixel(100),
      renderCell: (item: LoanRow) => <Text type="body">{item.tenor} Bulan</Text>,
    },
    {
      key: 'bank',
      header: 'Rekening Tujuan',
      width: proportional(1.5),
      renderCell: (item: LoanRow) => (
        <CopyableAccountNumber
          bankName={item.destinationBank}
          accountNumber={item.destinationAccount}
          accountHolder={item.destinationName || item.name}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: pixel(140),
      renderCell: (item: LoanRow) => {
        return (
          <VStack gap={1}>
            <StatusBadge status={item.status} />
            {item.status === 'Ditolak' && (item.rejectionReason || (item as LoanRow & { rejection_reason?: string }).rejection_reason) && (
              <Text
                type="supporting"
                style={{ color: 'var(--color-text-critical)',  fontSize: 11, wordBreak: 'break-word', maxWidth: 160  }}
              >
                Alasan: {item.rejectionReason || (item as LoanRow & { rejection_reason?: string }).rejection_reason}
              </Text>
            )}
          </VStack>
        );
      },
    },
    {
      key: 'actions',
      header: 'Aksi',
      width: pixel(180),
      renderCell: (item: LoanRow) => {
        const canApprove = hasPermission('approve:loans');
        const canDelete = hasPermission('delete:loans');
        const openDetail = () => {
          dialog.show(
            <Suspense fallback={<Center style={{ padding: 40 }}><Spinner /></Center>}>
              <LoanDetailDialogContent
                loan={item}
                onClose={() => dialog.hide()}
                onUpdate={() => fetchLoans()}
              />
            </Suspense>
          );
        };

        const moreMenuItems: DropdownMenuOption[] = [];

        if (item.status === 'Menunggu') {
          if (canApprove) {
            moreMenuItems.push({
              label: 'Cairkan Langsung',
              icon: <Icon icon={CheckIcon} size="sm" />,
              onClick: () => handleApproveLoan(item),
            });
            moreMenuItems.push({
              label: 'Tolak',
              icon: <Icon icon={XMarkIcon} size="sm" />,
              onClick: () => handleRejectLoan(item),
            });
          }
        } else if (item.status === 'Menunggu Pencairan') {
          moreMenuItems.push({
            label: 'Detail',
            icon: <Icon icon={EyeIcon} size="sm" />,
            onClick: openDetail,
          });
          if (canApprove) {
            moreMenuItems.push({
              label: 'Tolak / Batalkan',
              icon: <Icon icon={XMarkIcon} size="sm" />,
              onClick: () => handleRejectLoan(item),
            });
          }
        }

        if (canDelete) {
          if (moreMenuItems.length > 0) {
            moreMenuItems.push({ type: 'divider' });
          }
          moreMenuItems.push({
            label: 'Hapus',
            icon: <Icon icon={TrashIcon} size="sm" />,
            onClick: () => handleDeleteLoan(item),
          });
        }

        return (
          <HStack gap={1} vAlign="center">
            {canApprove && item.status === 'Menunggu' && (
              <Button label="Setujui Awal" variant="secondary" size="sm" onClick={() => handlePreApproveLoan(item)} />
            )}
            {canApprove && item.status === 'Menunggu Pencairan' && (
              <Button label="Cairkan Dana" variant="primary" size="sm" onClick={() => handleApproveLoan(item)} />
            )}
            {(item.status === 'Disetujui' || item.status === 'Lunas' || item.status === 'Ditolak') && (
              <IconButton
                icon={<Icon icon={EyeIcon} />}
                label="Detail"
                variant="ghost"
                size="sm"
                onClick={openDetail}
              />
            )}
            {moreMenuItems.length > 0 && (
              <MoreMenu
                items={moreMenuItems}
                label="Opsi pinjaman"
                variant="ghost"
                size="sm"
              />
            )}
          </HStack>
        );
      },
    },
  ], [isDemoMode, hasPermission, handlePreApproveLoan, handleApproveLoan, handleRejectLoan, dialog, fetchLoans, handleDeleteLoan]);

  return (
    <>
    <Layout
      height="auto"
      header={
        <LayoutHeader hasDivider padding={3}>
          <HStack gap={2} vAlign="center">
            <StackItem size="fill">
              <Heading level={1}>Persetujuan Pinjaman</Heading>
            </StackItem>
            {hasPermission('export:reports') && (
              <>
                <Button
                  label="Ekspor Excel"
                  icon={<Icon icon={ArrowDownTrayIcon} size="sm" />}
                  variant="secondary"
                  onClick={async () => {
                    if (loans.length === 0) {
                      toast({ type: 'error', body: 'Data kosong' });
                      return;
                    }
                    try {
                      const exportParams = new URLSearchParams({ all: 'true' });
                      if (debouncedSearch) exportParams.set('search', debouncedSearch);
                      if (statusFilter) exportParams.set('status', statusFilter);
                      const res = await api.get<{ data: LoanRow[] }>(`/api/loans?${exportParams.toString()}`);
                      const dataToExport = res?.data || loans;
                      const columns = [
                        { header: 'Nama Peminjam', key: 'name' },
                        { header: 'Keperluan', key: 'purpose' },
                        { header: 'Status', key: 'status' },
                        { header: 'Tenor (Bulan)', key: 'tenor' },
                        { header: 'Jumlah Pinjaman', key: 'amount', render: (item: LoanRow) => formatRp(item.amount) },
                        { header: 'Total Tagihan', key: 'totalAmount', render: (item: LoanRow) => formatRp(item.totalAmount || item.amount) },
                        { header: 'Telah Dibayar', key: 'paidAmount', render: (item: LoanRow) => formatRp(item.paidAmount || 0) },
                        { header: 'Sisa Pinjaman', key: 'remainingAmount', render: (item: LoanRow) => formatRp(Math.max(0, (item.totalAmount ?? item.amount) - (item.paidAmount || 0))) }
                      ];
                      exportToExcel(dataToExport, columns, `Data_Pinjaman_${new Date().toISOString().slice(0,10)}`);
                    } catch {
                      toast({ type: 'error', body: 'Gagal mengekspor data' });
                    }
                  }}
                />
                <Button
                  label="Cetak PDF"
                  icon={<Icon icon={ArrowDownTrayIcon} size="sm" />}
                  variant="secondary"
                  onClick={async () => {
                    if (loans.length === 0) {
                      toast({ type: 'error', body: 'Data kosong' });
                      return;
                    }
                    try {
                      const exportParams = new URLSearchParams({ all: 'true' });
                      if (debouncedSearch) exportParams.set('search', debouncedSearch);
                      if (statusFilter) exportParams.set('status', statusFilter);
                      const res = await api.get<{ data: LoanRow[] }>(`/api/loans?${exportParams.toString()}`);
                      const dataToExport = res?.data || loans;
                      const columns = [
                        { header: 'Nama Peminjam', key: 'name' },
                        { header: 'Status', key: 'status' },
                        { header: 'Tenor', key: 'tenor', render: (item: LoanRow) => `${item.tenor} Bln` },
                        { header: 'Pinjaman', key: 'amount', render: (item: LoanRow) => formatRp(item.amount) },
                        { header: 'Sisa', key: 'remainingAmount', render: (item: LoanRow) => formatRp(Math.max(0, (item.totalAmount ?? item.amount) - (item.paidAmount || 0))) }
                      ];
                      exportToPDF(dataToExport, columns, `Laporan_Pinjaman_${new Date().toISOString().slice(0,10)}`, 'DAFTAR PINJAMAN KOPERASI');
                    } catch {
                      toast({ type: 'error', body: 'Gagal mengekspor PDF' });
                    }
                  }}
                />
              </>
            )}
            {hasPermission('approve:loans') && (
              <Button
                label="Import Jadwal (CSV)"
                icon={<Icon icon={ArrowDownTrayIcon} size="sm" />}
                variant="secondary"
                onClick={handleImportSchedules}
              />
            )}
            {hasPermission('create:loans') && (
              <Button
                label="Import Pinjaman (CSV)"
                icon={<Icon icon={ArrowDownTrayIcon} size="sm" />}
                variant="secondary"
                onClick={handleImportLoans}
              />
            )}
            {hasPermission('create:loans') && (
              <Button
                label="Tambah Pengajuan"
                icon={<Icon icon={PlusIcon} size="sm" />}
                onClick={handleAddLoan}
              />
            )}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={3}>
          <VStack gap={4} style={{ paddingBottom: '80px' }}>
            {/* Tab Navigation */}
            <HStack gap={2} style={{ borderBottom: '1px solid var(--color-border-primary)', paddingBottom: 8 }}>
              <Button
                variant={activeTab === 'loans' ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setActiveTab('loans')}
                label="Daftar Pinjaman"
              />
              <Button
                variant={activeTab === 'early-settlement' ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setActiveTab('early-settlement')}
                label="Konfirmasi Pelunasan Dipercepat"
                endContent={
                  pendingEarlySettlementCount > 0 ? (
                    <Badge variant="warning" label={String(pendingEarlySettlementCount)} />
                  ) : undefined
                }
              />
            </HStack>

            {activeTab === 'loans' ? (
              <>
                <HStack gap={3} vAlign="center" style={{ width: '100%' }}>
                  <StackItem size="fill">
                    <TextInput
                      label="Cari Pinjaman"
                      isLabelHidden
                      placeholder="Cari nama peminjam atau keperluan pinjaman..."
                      value={searchQuery}
                      onChange={setSearchQuery}
                      onEnter={() => setDebouncedSearch(searchQuery)}
                      hasClear
                    />
                  </StackItem>
                  <StackItem style={{ width: '220px' }}>
                    <Selector
                      label="Filter Status"
                      isLabelHidden
                      value={statusFilter}
                      onChange={setStatusFilter}
                      options={statusOptions}
                    />
                  </StackItem>
                </HStack>

                <DataStateView isLoading={isLoading} error={error} onRetry={fetchLoans} errorTitle="Gagal Memuat Data Pinjaman">
                  <VStack gap={4}>
                    <Table<LoanRow>
                      data={loans}
                      columns={columns}
                      idKey="id"
                      density="balanced"
                      dividers="rows"
                      hasHover
                    />
                    <Pagination
                      page={loansResponse?.page || 1}
                      limit={loansResponse?.limit || limit}
                      total={loansResponse?.total || 0}
                      onPageChange={setPage}
                    />
                  </VStack>
                </DataStateView>
              </>
            ) : (
              <EarlySettlementRequestsTab
                onMutationSuccess={() => {
                  fetchPendingEarlySettlementCount();
                  fetchLoans();
                }}
              />
            )}
          </VStack>
        </LayoutContent>
      }
    />
    {dialog.element}
    </>
  );
}
