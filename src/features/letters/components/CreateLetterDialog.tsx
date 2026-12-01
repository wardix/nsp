import React, { useState, useRef } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { Grid } from '@astryxdesign/core/Grid';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { apiFetch } from '../../../config';
import type { LetterCategory } from '../types';
import { AppDialog, FormField, TextareaField } from '../../../components/common';

interface CreateLetterDialogProps {
  isOpen: boolean;
  onClose: () => void;
  categories: LetterCategory[];
  onSuccess: () => void;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 12px',
  borderRadius: '6px',
  border: '1px solid var(--color-border-primary)',
  backgroundColor: 'var(--color-background-primary)',
  color: 'var(--color-text-primary)',
  fontSize: '14px',
  boxSizing: 'border-box',
};

export function CreateLetterDialog({
  isOpen,
  onClose,
  categories,
  onSuccess,
}: CreateLetterDialogProps) {
  const [formCategory, setFormCategory] = useState('PINJAMAN_ANGGOTA');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formPartyName, setFormPartyName] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formAttachmentUrl, setFormAttachmentUrl] = useState('');
  const [formAttachmentName, setFormAttachmentName] = useState('');
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [isManualNumber, setIsManualNumber] = useState(false);
  const [manualNumber, setManualNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Query preview number whenever category or date changes
  const { data: previewRes } = useApiQuery<{ nextSeq: number; letterNumber: string; categoryCode: string }>(
    `/api/letters/preview-next-number?category=${formCategory}&date=${formDate}`
  );

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('Ukuran file maksimal adalah 10 MB');
      return;
    }
    const allowedExts = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.heic'];
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!allowedExts.includes(ext)) {
      setUploadError('Hanya file PDF, JPG, PNG, dan WebP yang diizinkan');
      return;
    }

    setUploadingAttachment(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/v1/upload/loan-attachment', {
        method: 'POST',
        body: formData,
      }).then((r) => r.json());

      if (res.success && res.data?.url) {
        setFormAttachmentUrl(res.data.url);
        setFormAttachmentName(res.data.name || file.name);
      } else {
        setUploadError(res.message || 'Gagal mengunggah file lampiran');
      }
    } catch {
      setUploadError('Terjadi kesalahan jaringan saat mengunggah');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleCreateLetter = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    setSubmitting(true);

    try {
      const numericAmount = formAmount ? parseFloat(formAmount.replace(/\D/g, '')) : null;
      const res = await apiFetch('/api/v1/letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: formCategory,
          letterDate: formDate,
          partyName: formPartyName.trim(),
          subject: formSubject.trim(),
          description: formDescription.trim() || null,
          amount: numericAmount,
          attachmentUrl: formAttachmentUrl || null,
          attachmentName: formAttachmentName || null,
          manualLetterNumber: isManualNumber ? manualNumber.trim() : null,
        }),
      }).then((r) => r.json());

      if (res.success) {
        setFormSuccess(`Nomor surat '${res.data?.letterNumber}' berhasil diterbitkan!`);
        setTimeout(() => {
          onClose();
          setFormPartyName('');
          setFormSubject('');
          setFormDescription('');
          setFormAmount('');
          setFormAttachmentUrl('');
          setFormAttachmentName('');
          setIsManualNumber(false);
          setManualNumber('');
          setFormSuccess('');
          onSuccess();
        }, 1200);
      } else {
        setFormError(res.message || 'Gagal menerbitkan nomor surat');
      }
    } catch {
      setFormError('Terjadi kesalahan jaringan');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppDialog onClose={onClose} ariaLabel="Buat Surat Baru">
      <div
        style={{
          backgroundColor: 'var(--color-background-primary)',
          borderRadius: '12px',
          maxWidth: '650px',
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: 'var(--shadow-modal)',
          border: '1px solid var(--color-border-primary)',
        }}
      >
        <div
          style={{
            padding: '20px 24px',
            borderBottom: '1px solid var(--color-border-primary)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            width: '100%',
            boxSizing: 'border-box',
          }}
        >
          <Heading level={3} style={{ margin: 0 }}>
            Terbitkan Nomor Surat Resmi Baru
          </Heading>
          <IconButton
            icon={<Icon icon={XMarkIcon} />}
            label="Tutup Modal"
            variant="ghost"
            size="sm"
            onClick={onClose}
          />
        </div>

        <form onSubmit={handleCreateLetter} style={{ padding: '20px 24px' }}>
          <VStack gap={4}>
            {formError && (
              <Text type="supporting" style={{ color: 'var(--color-text-critical)', fontWeight: 600 }}>
                ⚠️ {formError}
              </Text>
            )}
            {formSuccess && (
              <Text type="supporting" style={{ fontWeight: 600, color: 'var(--color-text-success)' }}>
                ✅ {formSuccess}
              </Text>
            )}

            {/* Preview Nomor Surat Otomatis */}
            <Card style={{ padding: 16, backgroundColor: 'var(--color-background-secondary)', border: '1px solid var(--color-primary-500)' }}>
              <VStack gap={1}>
                <Text type="supporting" color="secondary">
                  {isManualNumber ? 'Nomor Surat (Input Manual):' : 'Pratinjau Nomor Surat Ter-Generate Otomatis:'}
                </Text>
                <Heading level={3} color="primary">
                  {isManualNumber ? (manualNumber || 'Contoh: 040/KOPNUTERA/SPP/IX/2026') : (previewRes?.letterNumber || 'Memuat nomor...')}
                </Heading>
                <HStack justify="between" vAlign="center" style={{ marginTop: 4 }}>
                  <Text type="supporting" size="sm" color="secondary">
                    Bebas duplikasi nomor, tersinkronisasi atomik dengan sequence database.
                  </Text>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setIsManualNumber(!isManualNumber)}
                    label={isManualNumber ? 'Gunakan Auto-Number' : 'Gunakan Nomor Manual / Lama'}
                  />
                </HStack>
              </VStack>
            </Card>

            {isManualNumber && (
              <FormField
                label="Nomor Surat Kustom / Manual"
                required
                placeholder="Masukkan nomor surat manual lengkap..."
                value={manualNumber}
                onChange={setManualNumber}
                width="100%"
              />
            )}

            <Grid gap={4}>
              <Selector
                label="Kategori Surat"
                value={formCategory}
                onChange={setFormCategory}
                options={categories.map((c) => ({ value: c.id, label: `${c.label} (${c.code})` }))}
                width="100%"
              />

              <VStack gap={2}>
                <Text type="supporting">Tanggal Terbit Surat</Text>
                <input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  style={inputStyle}
                  required
                />
              </VStack>
            </Grid>

            <Grid gap={4}>
              <FormField
                label="Pihak Terkait (Nama Anggota / Lembaga / Bank / Peminjam)"
                required
                placeholder="Contoh: Budi Santoso / PT Modal Bersama"
                value={formPartyName}
                onChange={setFormPartyName}
                width="100%"
              />

              <FormField
                label="Nilai Transaksi / Pokok Pinjaman (Opsional)"
                placeholder="Contoh: 10.000.000"
                value={formAmount}
                onChange={(val) => {
                  const digits = val.replace(/\D/g, '');
                  setFormAmount(digits ? Number(digits).toLocaleString('id-ID') : '');
                }}
                width="100%"
              />
            </Grid>

            <FormField
              label="Perihal Surat"
              required
              placeholder="Contoh: Surat Perjanjian Pinjaman Multiguna Anggota"
              value={formSubject}
              onChange={setFormSubject}
              width="100%"
            />

            <TextareaField
              label="Ringkasan / Catatan Tambahan (Opsional)"
              rows={2}
              placeholder="Keterangan jaminan, nomor rekening pencairan, atau klausul penting..."
              value={formDescription}
              onChange={setFormDescription}
              width="100%"
            />

            {/* Unggah Berkas Fisik / Scan */}
            <VStack gap={2}>
              <HStack justify="between" vAlign="center">
                <Text type="supporting">Unggah Berkas Fisik / Scan Surat Bertandatangan (Opsional)</Text>
                <Text type="supporting" size="sm" color="secondary">PDF / JPG / PNG (Maks 10 MB)</Text>
              </HStack>

              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.heic"
                onChange={handleFileUpload}
                style={{ display: 'none' }}
              />

              {!formAttachmentUrl ? (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    border: '2px dashed var(--color-border-primary)',
                    borderRadius: '8px',
                    padding: '14px',
                    textAlign: 'center',
                    cursor: uploadingAttachment ? 'wait' : 'pointer',
                    backgroundColor: 'var(--color-background-primary)',
                  }}
                >
                  <Text type="body" weight="semibold">
                    {uploadingAttachment ? '⏳ Sedang mengunggah berkas...' : '📎 Klik untuk Unggah Scan Surat / Perjanjian'}
                  </Text>
                </div>
              ) : (
                <Card style={{ padding: 12, backgroundColor: 'var(--color-background-secondary)' }}>
                  <HStack justify="between" vAlign="center">
                    <HStack vAlign="center" gap={2}>
                      <span>📄</span>
                      <Text type="body" weight="bold">{formAttachmentName}</Text>
                    </HStack>
                    <Button
                      label="Hapus Berkas"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setFormAttachmentUrl('');
                        setFormAttachmentName('');
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                    />
                  </HStack>
                </Card>
              )}

              {uploadError && (
                <Text type="supporting" style={{ color: 'var(--color-text-critical)' }}>⚠️ {uploadError}</Text>
              )}
            </VStack>

            <HStack justify="end" gap={3} style={{ marginTop: 12 }}>
              <Button
                label="Batal"
                variant="ghost"
                type="button"
                onClick={onClose}
                isDisabled={submitting}
              />
              <Button
                label={submitting ? 'Menerbitkan...' : 'Terbitkan Nomor Surat'}
                variant="primary"
                type="submit"
                isDisabled={submitting}
              />
            </HStack>
          </VStack>
        </form>
      </div>
    </AppDialog>
  );
}
