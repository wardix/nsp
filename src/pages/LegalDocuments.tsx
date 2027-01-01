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
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Plus as PlusIcon,
  Pencil as PencilIcon,
  Trash2 as TrashIcon,
  Archive as ArchiveBoxIcon,
  RefreshCw as ArrowPathIcon,
  ShieldCheck as ShieldCheckIcon,
} from 'lucide-react';
import { useApiQuery } from '../hooks/useApiQuery';
import { useA11yDialog } from '../hooks/useA11yDialog';
import { useAuth } from '../hooks/useAuth';
import { api } from '../services/api';
import { apiFetch } from '../config';
import { getAuthenticatedFileUrl } from '../utils/fileUrl';
import { DataStateView } from '../components/DataStateView';
import { StatusBadge, ConfirmDialog, FormField, TextareaField } from '../components/common';
import type {
  LegalDocumentCategory,
  LegalDocumentRow,
  LegalDocumentStatus,
  LegalDocumentSubType,
} from '@shared/types';

const CATEGORY_TABS: Array<{ id: LegalDocumentCategory; label: string; description: string }> = [
  {
    id: 'legalitas',
    label: 'Legalitas Badan Hukum',
    description: 'Akta Pendirian & Perubahan, SK Pengesahan, NPWP, NIB, dan Izin Simpan Pinjam.',
  },
  {
    id: 'ad_art',
    label: 'AD & ART',
    description: 'Anggaran Dasar & Anggaran Rumah Tangga koperasi beserta riwayat versinya.',
  },
  {
    id: 'sop',
    label: 'SOP',
    description: 'Standar Operasional Prosedur simpanan, pinjaman, EWA, dan tata kelola koperasi.',
  },
];

const SUB_TYPE_LABELS: Record<LegalDocumentSubType, string> = {
  akta_pendirian: 'Akta Pendirian',
  akta_perubahan: 'Akta Perubahan',
  sk_pengesahan: 'SK Pengesahan',
  npwp: 'NPWP Koperasi',
  nib: 'NIB / Izin Usaha',
  izin_simpan_pinjam: 'Izin Simpan Pinjam',
  ad_art: 'AD & ART',
  sop: 'SOP Operasional',
  lainnya: 'Lainnya',
};

function getSubTypeOptions(category: LegalDocumentCategory): Array<{ value: LegalDocumentSubType; label: string }> {
  if (category === 'legalitas') {
    return [
      { value: 'akta_pendirian', label: 'Akta Pendirian' },
      { value: 'akta_perubahan', label: 'Akta Perubahan' },
      { value: 'sk_pengesahan', label: 'SK Pengesahan' },
      { value: 'npwp', label: 'NPWP Koperasi' },
      { value: 'nib', label: 'NIB / Izin Usaha' },
      { value: 'izin_simpan_pinjam', label: 'Izin Simpan Pinjam' },
      { value: 'lainnya', label: 'Lainnya' },
    ];
  }
  if (category === 'ad_art') {
    return [
      { value: 'ad_art', label: 'AD & ART' },
      { value: 'lainnya', label: 'Lainnya' },
    ];
  }
  return [
    { value: 'sop', label: 'SOP Operasional' },
    { value: 'lainnya', label: 'Lainnya' },
  ];
}

function getDefaultSubType(category: LegalDocumentCategory): LegalDocumentSubType {
  if (category === 'ad_art') return 'ad_art';
  if (category === 'sop') return 'sop';
  return 'akta_pendirian';
}

function getExpiryState(expiresAt?: string | null): 'expired' | 'expiring_soon' | null {
  if (!expiresAt) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(`${expiresAt.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return null;
  const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= 60) return 'expiring_soon';
  return null;
}

interface DocumentFormDialogProps {
  initialCategory: LegalDocumentCategory;
  editingDoc?: LegalDocumentRow | null;
  onClose: () => void;
  onSaved: () => void;
}

function DocumentFormDialogContent({
  initialCategory,
  editingDoc = null,
  onClose,
  onSaved,
}: DocumentFormDialogProps) {
  const toast = useToast();
  const isEdit = Boolean(editingDoc);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [category, setCategory] = useState<LegalDocumentCategory>(
    editingDoc?.category ?? initialCategory
  );
  const [subType, setSubType] = useState<LegalDocumentSubType>(
    editingDoc?.subType ?? getDefaultSubType(editingDoc?.category ?? initialCategory)
  );
  const [title, setTitle] = useState(editingDoc?.title ?? '');
  const [documentNumber, setDocumentNumber] = useState(editingDoc?.documentNumber ?? '');
  const [version, setVersion] = useState(editingDoc?.version ?? '');
  const [issuedDate, setIssuedDate] = useState(editingDoc?.issuedDate ?? '');
  const [expiresAt, setExpiresAt] = useState(editingDoc?.expiresAt ?? '');
  const [status, setStatus] = useState<LegalDocumentStatus>(editingDoc?.status ?? 'Aktif');
  const [isMemberVisible, setIsMemberVisible] = useState(
    editingDoc ? Boolean(editingDoc.isMemberVisible) : initialCategory === 'ad_art' || initialCategory === 'sop'
  );
  const [fileUrl, setFileUrl] = useState(editingDoc?.fileUrl ?? '');
  const [fileName, setFileName] = useState(editingDoc?.fileName ?? '');
  const [notes, setNotes] = useState(editingDoc?.notes ?? '');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleCategoryChange = (nextCat: string) => {
    const typed = nextCat as LegalDocumentCategory;
    setCategory(typed);
    const validSubTypes = getSubTypeOptions(typed).map((o) => o.value);
    if (!validSubTypes.includes(subType)) {
      setSubType(getDefaultSubType(typed));
    }
    if (!isEdit) {
      setIsMemberVisible(typed === 'ad_art' || typed === 'sop');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast({ body: 'Ukuran file maksimal 10 MB', type: 'error' });
      return;
    }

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
        setFileUrl(json.data.url);
        setFileName(json.data.name);
        toast({ body: 'Berkas dokumen berhasil diunggah', type: 'info' });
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
    if (!title.trim()) {
      toast({ body: 'Judul dokumen wajib diisi', type: 'error' });
      return;
    }
    if (!fileUrl) {
      toast({ body: 'Berkas dokumen wajib diunggah', type: 'error' });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        category,
        subType,
        title: title.trim(),
        documentNumber: documentNumber.trim() || null,
        version: version.trim() || null,
        issuedDate: issuedDate || null,
        expiresAt: expiresAt || null,
        status,
        isMemberVisible,
        fileUrl,
        fileName: fileName || 'dokumen.pdf',
        notes: notes.trim() || null,
      };

      if (isEdit && editingDoc) {
        await api.put(`/api/v1/documents/${editingDoc.id}`, payload);
        toast({ body: 'Dokumen legalitas berhasil diperbarui', type: 'info' });
      } else {
        await api.post('/api/v1/documents', payload);
        toast({ body: 'Dokumen legalitas berhasil ditambahkan', type: 'info' });
      }
      onSaved();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan dokumen';
      toast({ body: msg, type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <VStack padding={4} gap={4}>
        <Heading level={3}>
          {isEdit ? 'Ubah Dokumen Legalitas & Tata Kelola' : 'Unggah Dokumen Legalitas & Tata Kelola'}
        </Heading>

        <HStack gap={3} wrap="wrap">
          <div style={{ flex: 1, minWidth: 200 }}>
            <Selector
              label="Kategori"
              value={category}
              onChange={handleCategoryChange}
              options={CATEGORY_TABS.map((t) => ({ value: t.id, label: t.label }))}
              width="100%"
            />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <Selector
              label="Jenis Dokumen"
              value={subType}
              onChange={(val) => setSubType(val as LegalDocumentSubType)}
              options={getSubTypeOptions(category)}
              width="100%"
            />
          </div>
        </HStack>

        <FormField
          label="Judul Dokumen"
          required
          placeholder="Contoh: Akta Pendirian Koperasi Tahun 2024"
          value={title}
          onChange={setTitle}
        />

        <HStack gap={3} wrap="wrap">
          <div style={{ flex: 1, minWidth: 180 }}>
            <FormField
              label="Nomor Dokumen"
              placeholder="Contoh: AHU-0012345.AH.01.29"
              value={documentNumber}
              onChange={setDocumentNumber}
            />
          </div>
          <div style={{ flex: 1, minWidth: 140 }}>
            <FormField
              label="Versi"
              placeholder="Contoh: v1.0 / 2026"
              value={version}
              onChange={setVersion}
            />
          </div>
        </HStack>

        <HStack gap={3} wrap="wrap">
          <div style={{ flex: 1, minWidth: 180 }}>
            <DateInput
              label="Tanggal Terbit"
              value={issuedDate ? (issuedDate as ISODateString) : undefined}
              onChange={(val) => setIssuedDate(val ?? '')}
              hasClear
            />
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <DateInput
              label="Masa Berlaku (Opsional)"
              value={expiresAt ? (expiresAt as ISODateString) : undefined}
              onChange={(val) => setExpiresAt(val ?? '')}
              hasClear
            />
          </div>
        </HStack>

        <HStack gap={3} vAlign="center" wrap="wrap">
          <div style={{ flex: 1, minWidth: 160 }}>
            <Selector
              label="Status"
              value={status}
              onChange={(val) => setStatus(val as LegalDocumentStatus)}
              options={[
                { value: 'Aktif', label: 'Aktif' },
                { value: 'Arsip', label: 'Arsip' },
              ]}
              width="100%"
            />
          </div>
          <div style={{ flex: 1, minWidth: 200, paddingTop: 18 }}>
            <CheckboxInput
              label="Tampilkan di Portal Anggota"
              size="sm"
              value={isMemberVisible}
              onChange={(checked) => setIsMemberVisible(checked)}
            />
          </div>
        </HStack>

        <VStack gap={2}>
          <Text type="supporting" weight="semibold">
            Berkas Dokumen (PDF, JPG, PNG, WebP — Maks. 10 MB)
          </Text>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.heic"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Button
              label={uploading ? 'Mengunggah...' : fileUrl ? 'Ganti Berkas' : 'Pilih & Unggah Berkas'}
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              isDisabled={uploading}
            />
            {fileName && (
              <Text type="supporting" style={{ color: 'var(--color-text-success)' }}>
                ✓ {fileName}
              </Text>
            )}
          </HStack>
        </VStack>

        <TextareaField
          label="Catatan (Opsional)"
          placeholder="Catatan tambahan atau ringkasan perubahan versi..."
          rows={2}
          value={notes}
          onChange={setNotes}
        />

        <HStack justify="end" gap={2}>
          <Button label="Batal" variant="ghost" onClick={onClose} isDisabled={submitting || uploading} />
          <Button
            label={submitting ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan Dokumen'}
            variant="primary"
            type="submit"
            isDisabled={submitting || uploading}
          />
        </HStack>
      </VStack>
    </form>
  );
}

export default function LegalDocuments() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const dialog = useA11yDialog({ purpose: 'form', width: 580, maxHeight: '90vh' });
  const canManage = hasPermission('manage:documents');

  const [activeTab, setActiveTab] = useState<LegalDocumentCategory>('legalitas');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingDoc, setDeletingDoc] = useState<LegalDocumentRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('category', activeTab);
    if (statusFilter) params.set('status', statusFilter);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    return `/api/v1/documents?${params.toString()}`;
  }, [activeTab, statusFilter, searchQuery]);

  const { data: documents, isLoading, error, refetch } = useApiQuery<LegalDocumentRow[]>(queryString);

  const handleOpenCreate = useCallback(() => {
    dialog.show(
      <DocumentFormDialogContent
        initialCategory={activeTab}
        onClose={() => dialog.hide()}
        onSaved={() => {
          dialog.hide();
          refetch();
        }}
      />
    );
  }, [activeTab, dialog, refetch]);

  const handleOpenEdit = useCallback(
    (doc: LegalDocumentRow) => {
      dialog.show(
        <DocumentFormDialogContent
          initialCategory={doc.category}
          editingDoc={doc}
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

  const handleToggleArchive = useCallback(
    async (doc: LegalDocumentRow) => {
      const nextStatus: LegalDocumentStatus = doc.status === 'Aktif' ? 'Arsip' : 'Aktif';
      try {
        await api.put(`/api/v1/documents/${doc.id}`, { status: nextStatus });
        toast({
          body: `Dokumen diubah menjadi status ${nextStatus}`,
          type: 'info',
        });
        refetch();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Gagal memperbarui status dokumen';
        toast({ body: msg, type: 'error' });
      }
    },
    [refetch, toast]
  );

  const handleConfirmDelete = async () => {
    if (!deletingDoc) return;
    setIsDeleting(true);
    try {
      await api.delete(`/api/v1/documents/${deletingDoc.id}`);
      toast({ body: 'Dokumen legalitas berhasil dihapus', type: 'info' });
      setDeletingDoc(null);
      refetch();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus dokumen';
      toast({ body: msg, type: 'error' });
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: TableColumn<LegalDocumentRow>[] = useMemo(() => {
    const cols: TableColumn<LegalDocumentRow>[] = [
      {
        key: 'title',
        header: 'Dokumen',
        width: proportional(2.2),
        renderCell: (item) => (
          <VStack gap={0}>
            <Text type="body" weight="semibold">{item.title}</Text>
            {item.documentNumber && (
              <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>
                No: {item.documentNumber}
              </Text>
            )}
            {item.notes && (
              <Text type="supporting" color="secondary" style={{ fontSize: 11 }}>
                {item.notes}
              </Text>
            )}
          </VStack>
        ),
      },
      {
        key: 'subType',
        header: 'Jenis',
        width: pixel(150),
        renderCell: (item) => (
          <Text type="supporting">{SUB_TYPE_LABELS[item.subType] ?? item.subType}</Text>
        ),
      },
      {
        key: 'version',
        header: 'Versi',
        width: pixel(90),
        renderCell: (item) => <Text type="supporting">{item.version || '-'}</Text>,
      },
      {
        key: 'expiresAt',
        header: 'Terbit / Berlaku',
        width: pixel(170),
        renderCell: (item) => {
          const expiryState = item.status === 'Aktif' ? getExpiryState(item.expiresAt) : null;
          return (
            <VStack gap={1}>
              <Text type="supporting" style={{ fontSize: 12 }}>
                Terbit: {item.issuedDate || '-'}
              </Text>
              <Text type="supporting" color="secondary" style={{ fontSize: 12 }}>
                Berlaku s/d: {item.expiresAt || 'Permanen'}
              </Text>
              {expiryState === 'expired' && <StatusBadge status="Kedaluwarsa" />}
              {expiryState === 'expiring_soon' && <StatusBadge status="Segera Habis" />}
            </VStack>
          );
        },
      },
      {
        key: 'status',
        header: 'Status',
        width: pixel(110),
        renderCell: (item) => <StatusBadge status={item.status} />,
      },
      {
        key: 'fileUrl',
        header: 'Berkas',
        width: pixel(130),
        renderCell: (item) => (
          <a
            href={getAuthenticatedFileUrl(item.fileUrl)}
            target="_blank"
            rel="noreferrer"
            style={{
              color: 'var(--color-text-accent)',
              textDecoration: 'underline',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            Lihat Berkas ↗
          </a>
        ),
      },
    ];

    if (canManage) {
      cols.push({
        key: 'actions',
        header: 'Aksi',
        width: pixel(150),
        renderCell: (item) => (
          <HStack gap={1}>
            <IconButton
              icon={<Icon icon={PencilIcon} size="sm" />}
              label="Ubah"
              tooltip="Ubah metadata"
              variant="ghost"
              size="sm"
              onClick={() => handleOpenEdit(item)}
            />
            <IconButton
              icon={<Icon icon={item.status === 'Aktif' ? ArchiveBoxIcon : ArrowPathIcon} size="sm" />}
              label={item.status === 'Aktif' ? 'Arsipkan' : 'Aktifkan'}
              tooltip={item.status === 'Aktif' ? 'Arsipkan' : 'Aktifkan kembali'}
              variant="ghost"
              size="sm"
              onClick={() => handleToggleArchive(item)}
            />
            <IconButton
              icon={<Icon icon={TrashIcon} size="sm" />}
              label="Hapus"
              tooltip="Hapus dokumen"
              variant="ghost"
              size="sm"
              onClick={() => setDeletingDoc(item)}
            />
          </HStack>
        ),
      });
    }

    return cols;
  }, [canManage, handleOpenEdit, handleToggleArchive]);

  const activeTabInfo = CATEGORY_TABS.find((t) => t.id === activeTab)!;

  return (
    <Layout>
      <LayoutHeader>
        <HStack justify="between" vAlign="center" wrap="wrap" gap={3}>
          <HStack gap={2} vAlign="center">
            <Icon icon={ShieldCheckIcon} size="lg" />
            <VStack gap={0}>
              <Heading level={2}>Legalitas &amp; Tata Kelola</Heading>
              <Text type="supporting" color="secondary">
                Arsip resmi badan hukum, AD/ART, dan Standar Operasional Prosedur koperasi
              </Text>
            </VStack>
          </HStack>
          {canManage && (
            <Button
              label="Unggah Dokumen"
              icon={<Icon icon={PlusIcon} size="sm" />}
              variant="primary"
              onClick={handleOpenCreate}
            />
          )}
        </HStack>
      </LayoutHeader>

      <LayoutContent padding={3}>
        <VStack gap={4}>
          {/* Tab Switcher */}
          <HStack gap={2} wrap="wrap">
            {CATEGORY_TABS.map((tab) => (
              <Button
                key={tab.id}
                label={tab.label}
                variant={activeTab === tab.id ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setActiveTab(tab.id)}
              />
            ))}
          </HStack>

          <Card style={{ padding: 16 }}>
            <VStack gap={3}>
              <Text type="supporting" color="secondary">
                {activeTabInfo.description}
              </Text>
              <HStack gap={3} wrap="wrap" vAlign="end">
                <div style={{ flex: 1, minWidth: 220 }}>
                  <TextInput
                    label="Cari Dokumen"
                    placeholder="Cari judul, nomor dokumen, atau catatan..."
                    value={searchQuery}
                    onChange={setSearchQuery}
                    size="sm"
                  />
                </div>
                <div style={{ width: 180 }}>
                  <Selector
                    label="Status"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[
                      { value: '', label: 'Semua Status' },
                      { value: 'Aktif', label: 'Aktif' },
                      { value: 'Arsip', label: 'Arsip' },
                    ]}
                    size="sm"
                    width="100%"
                  />
                </div>
              </HStack>
            </VStack>
          </Card>

          <DataStateView
            isLoading={isLoading}
            error={error}
            onRetry={refetch}
          >
            {documents && documents.length > 0 ? (
              <Table data={documents} columns={columns} idKey="id" density="balanced" />
            ) : (
              <Card style={{ padding: 24, textAlign: 'center' }}>
                <Text type="supporting" color="secondary">
                  Belum ada dokumen pada kategori ini
                </Text>
              </Card>
            )}
          </DataStateView>
        </VStack>
      </LayoutContent>

      <ConfirmDialog
        isOpen={deletingDoc !== null}
        title="Hapus Dokumen Legalitas?"
        message={
          deletingDoc
            ? `Apakah Anda yakin ingin menghapus dokumen "${deletingDoc.title}"?`
            : ''
        }
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="destructive"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingDoc(null)}
      />

      {dialog.element}
    </Layout>
  );
}
