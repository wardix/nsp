'use client';

import React, { useState, useCallback, useMemo, useRef } from 'react';
import {
  Layout,
  LayoutHeader,
  LayoutContent,
  VStack,
  HStack,
} from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { Card } from '@astryxdesign/core/Card';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Plus as PlusIcon,
  Pencil as PencilIcon,
  Trash2 as TrashIcon,
  Copy as DocumentDuplicateIcon,
  ClipboardCheck as ClipboardDocumentCheckIcon,
} from 'lucide-react';
import { useApiQuery } from '../hooks/useApiQuery';
import { useA11yDialog } from '../hooks/useA11yDialog';
import { useAuth } from '../hooks/useAuth';
import { api } from '../services/api';
import { apiFetch } from '../config';
import { formatRp } from '../utils/format';
import { getAuthenticatedFileUrl } from '../utils/fileUrl';
import { DataStateView } from '../components/DataStateView';
import { StatusBadge, ConfirmDialog, FormField, TextareaField } from '../components/common';
import type { AgreementRow, AgreementStatus, AgreementType } from '@shared/types';

const AGREEMENT_TYPE_LABELS: Record<AgreementType, string> = {
  PINJAMAN_ANGGOTA: 'Akad Pinjaman Anggota',
  PINJAMAN_MODAL: 'Perjanjian Pinjaman Modal Masuk',
  PERJANJIAN_KERJASAMA: 'Perjanjian Kerjasama / SPK',
};

function buildAgreementTemplate(item: AgreementRow): string {
  const typeLabel = AGREEMENT_TYPE_LABELS[item.agreementType] ?? item.agreementType;
  const amountText = item.amount != null ? formatRp(item.amount) : '-';
  return [
    `${typeLabel.toUpperCase()}`,
    `Nomor: ${item.letterNumber || '(Belum bernomor)'}`,
    ``,
    `Judul Perjanjian : ${item.title}`,
    `Pihak Kedua      : ${item.partyName}`,
    `Tanggal Mulai    : ${item.startDate}`,
    `Tanggal Berakhir : ${item.endDate || 'Tidak dibatasi / Sampai lunas'}`,
    `Nilai / Plafon   : ${amountText}`,
    ``,
    `PASAL 1 — RUANG LINGKUP`,
    `Para pihak sepakat melaksanakan hak dan kewajiban sesuai ketentuan AD/ART Koperasi serta peraturan perundang-undangan yang berlaku.`,
    ``,
    `PASAL 2 — JANGKA WAKTU & PENYELESAIAN`,
    `Perjanjian ini berlaku sejak ${item.startDate}${item.endDate ? ` sampai dengan ${item.endDate}` : ''}.`,
    ``,
    `Catatan: ${item.notes || '-'}`,
  ].join('\n');
}

function TemplatePreviewDialog({
  agreement,
  onClose,
}: {
  agreement: AgreementRow;
  onClose: () => void;
}) {
  const toast = useToast();
  const content = buildAgreementTemplate(agreement);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      toast({ body: 'Draft teks akad berhasil disalin ke clipboard', type: 'info' });
    } catch {
      toast({ body: 'Gagal menyalin teks template', type: 'error' });
    }
  };

  return (
    <VStack padding={4} gap={4}>
      <VStack gap={1}>
        <Heading level={3}>Template Draft Akad — {agreement.letterNumber || agreement.title}</Heading>
        <Text type="supporting" color="secondary">
          Nomor surat otomatis terhubung dengan Buku Agenda Surat. Salin draft di bawah ini untuk dicetak &amp; ditandatangani.
        </Text>
      </VStack>
      <pre
        style={{
          margin: 0,
          padding: 14,
          borderRadius: 8,
          border: '1px solid var(--color-border-primary)',
          backgroundColor: 'var(--color-background-secondary)',
          color: 'var(--color-text-primary)',
          fontSize: 13,
          whiteSpace: 'pre-wrap',
          maxHeight: 360,
          overflowY: 'auto',
        }}
      >
        {content}
      </pre>
      <HStack justify="end" gap={2}>
        <Button label="Tutup" variant="ghost" onClick={onClose} />
        <Button
          label="Salin Draft Akad"
          icon={<Icon icon={DocumentDuplicateIcon} size="sm" />}
          variant="primary"
          onClick={handleCopy}
        />
      </HStack>
    </VStack>
  );
}

function AgreementFormDialogContent({
  editingItem = null,
  onClose,
  onSaved,
}: {
  editingItem?: AgreementRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const isEdit = Boolean(editingItem);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [agreementType, setAgreementType] = useState<AgreementType>(
    editingItem?.agreementType ?? 'PERJANJIAN_KERJASAMA'
  );
  const [title, setTitle] = useState(editingItem?.title ?? '');
  const [partyName, setPartyName] = useState(editingItem?.partyName ?? '');
  const [startDate, setStartDate] = useState(
    editingItem?.startDate ?? new Date().toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(editingItem?.endDate ?? '');
  const [amountInput, setAmountInput] = useState(
    editingItem?.amount != null ? String(editingItem.amount) : ''
  );
  const [status, setStatus] = useState<AgreementStatus>(editingItem?.status ?? 'Aktif');
  const [signedFileUrl, setSignedFileUrl] = useState(editingItem?.signedFileUrl ?? '');
  const [signedFileName, setSignedFileName] = useState(editingItem?.signedFileName ?? '');
  const [notes, setNotes] = useState(editingItem?.notes ?? '');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/v1/upload/legal-document', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json()) as {
        success?: boolean;
        message?: string;
        data?: { url: string; name: string };
      };
      if (json.success && json.data) {
        setSignedFileUrl(json.data.url);
        setSignedFileName(json.data.name);
        toast({ body: 'Berkas perjanjian berhasil diunggah', type: 'info' });
      } else {
        toast({ body: json.message || 'Gagal mengunggah berkas', type: 'error' });
      }
    } catch {
      toast({ body: 'Terjadi kesalahan saat mengunggah berkas', type: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !partyName.trim()) {
      toast({ body: 'Judul perjanjian dan nama pihak terkait wajib diisi', type: 'error' });
      return;
    }

    setSubmitting(true);
    try {
      const numericAmount = amountInput.trim() ? Number(amountInput.replace(/\D/g, '')) : null;
      const payload = {
        agreementType,
        title: title.trim(),
        partyName: partyName.trim(),
        startDate,
        endDate: endDate || null,
        amount: numericAmount,
        status,
        signedFileUrl: signedFileUrl || null,
        signedFileName: signedFileName || null,
        notes: notes.trim() || null,
      };

      if (isEdit && editingItem) {
        await api.put(`/api/v1/agreements/${editingItem.id}`, payload);
        toast({ body: 'Surat perjanjian berhasil diperbarui', type: 'info' });
      } else {
        await api.post('/api/v1/agreements', payload);
        toast({
          body: 'Surat perjanjian dibuat & nomor otomatis tercatat di Buku Agenda Surat',
          type: 'info',
        });
      }
      onSaved();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan surat perjanjian';
      toast({ body: msg, type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <VStack padding={4} gap={4}>
        <VStack gap={1}>
          <Heading level={3}>
            {isEdit ? 'Ubah Surat Perjanjian' : 'Buat Surat Perjanjian Baru'}
          </Heading>
          {!isEdit && (
            <Text type="supporting" color="secondary">
              Nomor surat resmi akan dibuat otomatis dan tertaut ke Buku Agenda Surat tanpa duplikasi.
            </Text>
          )}
        </VStack>

        <Selector
          label="Jenis Perjanjian / Template Akad"
          value={agreementType}
          onChange={(val) => setAgreementType(val as AgreementType)}
          options={[
            { value: 'PINJAMAN_ANGGOTA', label: 'Akad Pinjaman Anggota' },
            { value: 'PINJAMAN_MODAL', label: 'Perjanjian Pinjaman Modal Masuk' },
            { value: 'PERJANJIAN_KERJASAMA', label: 'Perjanjian Kerjasama / SPK' },
          ]}
          width="100%"
        />

        <FormField
          label="Judul / Perihal Perjanjian"
          required
          placeholder="Contoh: Perjanjian Kerjasama Payroll dengan PT Nusa"
          value={title}
          onChange={setTitle}
        />

        <FormField
          label="Pihak Terkait (Anggota / Mitra / Perusahaan)"
          required
          placeholder="Contoh: PT Media Antar Nusa"
          value={partyName}
          onChange={setPartyName}
        />

        <HStack gap={3} wrap="wrap">
          <div style={{ flex: 1, minWidth: 180 }}>
            <DateInput
              label="Tanggal Mulai"
              value={startDate as ISODateString}
              onChange={(val) => setStartDate(val ?? new Date().toISOString().slice(0, 10))}
              isRequired
            />
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <DateInput
              label="Tanggal Berakhir (Opsional)"
              value={endDate ? (endDate as ISODateString) : undefined}
              onChange={(val) => setEndDate(val ?? '')}
              hasClear
            />
          </div>
        </HStack>

        <HStack gap={3} wrap="wrap">
          <div style={{ flex: 1, minWidth: 180 }}>
            <FormField
              label="Nilai Kontrak / Nominal (Rp, Opsional)"
              placeholder="Contoh: 50000000"
              value={amountInput}
              onChange={(val) => setAmountInput(val.replace(/\D/g, ''))}
            />
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <Selector
              label="Status Kontrak"
              value={status}
              onChange={(val) => setStatus(val as AgreementStatus)}
              options={[
                { value: 'Aktif', label: 'Aktif' },
                { value: 'Draft', label: 'Draft' },
                { value: 'Berakhir', label: 'Berakhir' },
              ]}
              width="100%"
            />
          </div>
        </HStack>

        <VStack gap={2}>
          <Text type="supporting" weight="semibold">
            Lampiran PDF Bertanda Tangan (Opsional)
          </Text>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Button
              label={uploading ? 'Mengunggah...' : signedFileUrl ? 'Ganti Lampiran' : 'Unggah PDF Bertanda Tangan'}
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              isDisabled={uploading}
            />
            {signedFileName && (
              <Text type="supporting" style={{ color: 'var(--color-text-success)' }}>
                ✓ {signedFileName}
              </Text>
            )}
          </HStack>
        </VStack>

        <TextareaField
          label="Catatan / Klausul Tambahan"
          rows={2}
          value={notes}
          onChange={setNotes}
        />

        <HStack justify="end" gap={2}>
          <Button label="Batal" variant="ghost" onClick={onClose} isDisabled={submitting || uploading} />
          <Button
            label={submitting ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan & Generate Nomor'}
            variant="primary"
            type="submit"
            isDisabled={submitting || uploading}
          />
        </HStack>
      </VStack>
    </form>
  );
}

export default function Agreements() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const dialog = useA11yDialog({ purpose: 'form', width: 580, maxHeight: '90vh' });
  const canManage = hasPermission('manage:documents');

  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingItem, setDeletingItem] = useState<AgreementRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (typeFilter) params.set('agreementType', typeFilter);
    if (statusFilter) params.set('status', statusFilter);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    const qs = params.toString();
    return qs ? `/api/v1/agreements?${qs}` : '/api/v1/agreements';
  }, [typeFilter, statusFilter, searchQuery]);

  const { data: agreements, isLoading, error, refetch } = useApiQuery<AgreementRow[]>(queryString);

  const handleOpenCreate = useCallback(() => {
    dialog.show(
      <AgreementFormDialogContent
        onClose={() => dialog.hide()}
        onSaved={() => {
          dialog.hide();
          refetch();
        }}
      />
    );
  }, [dialog, refetch]);

  const handleOpenEdit = useCallback(
    (item: AgreementRow) => {
      dialog.show(
        <AgreementFormDialogContent
          editingItem={item}
          onClose={() => dialog.hide()}
          onSaved={() => {
            dialog.hide();
            refetch();
          }}
        />
      );
    },
    [dialog, refetch]
  );

  const handleOpenTemplate = useCallback(
    (item: AgreementRow) => {
      dialog.show(<TemplatePreviewDialog agreement={item} onClose={() => dialog.hide()} />);
    },
    [dialog]
  );

  const handleConfirmDelete = async () => {
    if (!deletingItem) return;
    setIsDeleting(true);
    try {
      await api.delete(`/api/v1/agreements/${deletingItem.id}`);
      toast({ body: 'Surat perjanjian berhasil dihapus', type: 'info' });
      setDeletingItem(null);
      refetch();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus surat perjanjian';
      toast({ body: msg, type: 'error' });
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: TableColumn<AgreementRow>[] = useMemo(() => {
    const cols: TableColumn<AgreementRow>[] = [
      {
        key: 'letterNumber',
        header: 'Nomor & Judul',
        width: proportional(2.2),
        renderCell: (item) => (
          <VStack gap={0}>
            <Text type="body" weight="semibold">{item.title}</Text>
            <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>
              {item.letterNumber || '-'} • {AGREEMENT_TYPE_LABELS[item.agreementType] ?? item.agreementType}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'partyName',
        header: 'Pihak Terkait',
        width: proportional(1.4),
        renderCell: (item) => <Text type="body">{item.partyName}</Text>,
      },
      {
        key: 'startDate',
        header: 'Masa Berlaku',
        width: pixel(170),
        renderCell: (item) => (
          <VStack gap={0}>
            <Text type="supporting" style={{ fontSize: 12 }}>Mulai: {item.startDate}</Text>
            <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>
              Selesai: {item.endDate || 'Tidak dibatasi'}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'amount',
        header: 'Nilai',
        width: pixel(130),
        renderCell: (item) => (
          <Text type="body" weight="medium">
            {item.amount != null ? formatRp(item.amount) : '-'}
          </Text>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        width: pixel(100),
        renderCell: (item) => <StatusBadge status={item.status} />,
      },
      {
        key: 'signedFileUrl',
        header: 'Lampiran',
        width: pixel(120),
        renderCell: (item) =>
          item.signedFileUrl ? (
            <a
              href={getAuthenticatedFileUrl(item.signedFileUrl)}
              target="_blank"
              rel="noreferrer"
              style={{
                color: 'var(--color-text-accent)',
                textDecoration: 'underline',
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              Lihat PDF ↗
            </a>
          ) : (
            <Text type="supporting" color="secondary">Belum ada</Text>
          ),
      },
      {
        key: 'actions',
        header: 'Aksi',
        width: pixel(160),
        renderCell: (item) => (
          <HStack gap={1}>
            <IconButton
              icon={<Icon icon={DocumentDuplicateIcon} size="sm" />}
              label="Template Akad"
              tooltip="Lihat / salin draft akad"
              variant="ghost"
              size="sm"
              onClick={() => handleOpenTemplate(item)}
            />
            {canManage && (
              <>
                <IconButton
                  icon={<Icon icon={PencilIcon} size="sm" />}
                  label="Ubah"
                  tooltip="Ubah perjanjian"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleOpenEdit(item)}
                />
                <IconButton
                  icon={<Icon icon={TrashIcon} size="sm" />}
                  label="Hapus"
                  tooltip="Hapus perjanjian"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeletingItem(item)}
                />
              </>
            )}
          </HStack>
        ),
      },
    ];
    return cols;
  }, [canManage, handleOpenEdit, handleOpenTemplate]);

  return (
    <Layout>
      <LayoutHeader>
        <HStack justify="between" vAlign="center" wrap="wrap" gap={3}>
          <HStack gap={2} vAlign="center">
            <Icon icon={ClipboardDocumentCheckIcon} size="lg" />
            <VStack gap={0}>
              <Heading level={2}>Surat Perjanjian</Heading>
              <Text type="supporting" color="secondary">
                Template akad, pelacakan masa berlaku kontrak, dan penomoran terintegrasi ke Buku Agenda Surat
              </Text>
            </VStack>
          </HStack>
          {canManage && (
            <Button
              label="Buat Perjanjian"
              icon={<Icon icon={PlusIcon} size="sm" />}
              variant="primary"
              onClick={handleOpenCreate}
            />
          )}
        </HStack>
      </LayoutHeader>

      <LayoutContent padding={3}>
        <VStack gap={4}>
          <Card style={{ padding: 16 }}>
            <HStack gap={3} wrap="wrap" vAlign="end">
              <div style={{ flex: 1, minWidth: 220 }}>
                <TextInput
                  label="Cari Perjanjian"
                  placeholder="Cari judul, pihak terkait, atau nomor surat..."
                  value={searchQuery}
                  onChange={setSearchQuery}
                  size="sm"
                />
              </div>
              <div style={{ width: 220 }}>
                <Selector
                  label="Jenis Perjanjian"
                  value={typeFilter}
                  onChange={setTypeFilter}
                  options={[
                    { value: '', label: 'Semua Jenis' },
                    { value: 'PINJAMAN_ANGGOTA', label: 'Akad Pinjaman Anggota' },
                    { value: 'PINJAMAN_MODAL', label: 'Pinjaman Modal Masuk' },
                    { value: 'PERJANJIAN_KERJASAMA', label: 'Perjanjian Kerjasama / SPK' },
                  ]}
                  size="sm"
                  width="100%"
                />
              </div>
              <div style={{ width: 160 }}>
                <Selector
                  label="Status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: '', label: 'Semua Status' },
                    { value: 'Aktif', label: 'Aktif' },
                    { value: 'Draft', label: 'Draft' },
                    { value: 'Berakhir', label: 'Berakhir' },
                  ]}
                  size="sm"
                  width="100%"
                />
              </div>
            </HStack>
          </Card>

          <DataStateView isLoading={isLoading} error={error} onRetry={refetch}>
            {agreements && agreements.length > 0 ? (
              <Table data={agreements} columns={columns} idKey="id" density="balanced" />
            ) : (
              <Card style={{ padding: 24, textAlign: 'center' }}>
                <Text type="supporting" color="secondary">
                  Belum ada surat perjanjian tercatat
                </Text>
              </Card>
            )}
          </DataStateView>
        </VStack>
      </LayoutContent>

      <ConfirmDialog
        isOpen={deletingItem !== null}
        title="Hapus Surat Perjanjian?"
        message={
          deletingItem
            ? `Apakah Anda yakin ingin menghapus surat perjanjian "${deletingItem.title}"?`
            : ''
        }
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="destructive"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingItem(null)}
      />

      {dialog.element}
    </Layout>
  );
}
