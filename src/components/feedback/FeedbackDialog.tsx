import { getAdminToken, getMemberToken } from '../../lib/tokenStore';
import React, { useState, useEffect } from 'react';
import {
  X as XMarkIcon,
  Bug as BugAntIcon,
  Lightbulb as LightBulbIcon,
  MessageSquareText as ChatBubbleBottomCenterTextIcon,
  Camera as CameraIcon,
  CheckCircle2 as CheckCircleIcon,
} from 'lucide-react';
import { api } from '../../services/api';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { AppDialog, FormField, FormLabel, TextareaField } from '../common';
import { FeedbackScreenshotSection } from './FeedbackScreenshotSection';
import { FeedbackMetadataSection } from './FeedbackMetadataSection';

export type FeedbackType = 'bug' | 'feature' | 'general';

export interface FeedbackDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialScreenshot?: string | null;
  onRetakeScreenshot?: () => Promise<string | null | void> | string | null | void;
  isRetaking?: boolean;
}

const FEEDBACK_TYPE_OPTIONS: Array<{
  value: FeedbackType;
  label: string;
  IconComponent: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  borderColor: string;
  bgColor: string;
  iconColor: string;
}> = [
  {
    value: 'bug',
    label: 'Kendala / Bug',
    IconComponent: BugAntIcon,
    borderColor: 'var(--color-critical-500)',
    bgColor: 'var(--color-background-critical-subtle)',
    iconColor: 'var(--color-text-critical)',
  },
  {
    value: 'feature',
    label: 'Usulan Fitur',
    IconComponent: LightBulbIcon,
    borderColor: 'var(--color-primary-500)',
    bgColor: 'var(--color-background-primary-subtle)',
    iconColor: 'var(--color-primary-500)',
  },
  {
    value: 'general',
    label: 'Masukan Umum',
    IconComponent: ChatBubbleBottomCenterTextIcon,
    borderColor: 'var(--color-success-500)',
    bgColor: 'var(--color-background-success-subtle)',
    iconColor: 'var(--color-text-success)',
  },
];

export const FeedbackDialog: React.FC<FeedbackDialogProps> = ({
  isOpen,
  onClose,
  initialScreenshot = null,
  onRetakeScreenshot,
  isRetaking = false,
}) => {
  const [type, setType] = useState<FeedbackType>('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [screenshotData, setScreenshotData] = useState<string | null>(initialScreenshot);
  const [showFullImage, setShowFullImage] = useState(false);
  const [showMetadata, setShowMetadata] = useState(false);
  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  const handleTriggerRetake = async () => {
    if (!onRetakeScreenshot) return;
    try {
      const res = await onRetakeScreenshot();
      if (typeof res === 'string') {
        setScreenshotData(res);
        setIncludeScreenshot(true);
      }
    } catch (err) {
      console.error('[Feedback] Retake screenshot error:', err);
    }
  };

  const processImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg('File yang dipilih harus berupa gambar (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Ukuran file gambar maksimal 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotData(reader.result);
        setIncludeScreenshot(true);
        setErrorMsg('');
      }
    };
    reader.onerror = () => {
      setErrorMsg('Gagal membaca file gambar.');
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    setScreenshotData(initialScreenshot);
    if (initialScreenshot) {
      setIncludeScreenshot(true);
    }
  }, [initialScreenshot]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) {
            processImageFile(file);
          }
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('paste', handlePaste);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setIsSuccess(false);
      setErrorMsg('');
      setShowFullImage(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
  const currentResolution =
    typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'Unknown';
  const currentUserAgent = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown';

  const adminToken = getAdminToken();
  const memberToken = getMemberToken();
  const effectiveToken = adminToken || memberToken;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || description.trim().length < 5) {
      setErrorMsg('Mohon isi deskripsi masukan minimal 5 karakter');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const headers: Record<string, string> = {};
      if (effectiveToken) {
        headers['Authorization'] = `Bearer ${effectiveToken}`;
      }

      const payload = {
        type,
        title: title.trim() || undefined,
        description: description.trim(),
        screenshot: includeScreenshot && screenshotData ? screenshotData : undefined,
        pageUrl: window.location.pathname + window.location.search,
        userAgent: currentUserAgent,
        screenResolution: currentResolution,
        userName: userName.trim() || undefined,
        userEmail: userEmail.trim() || undefined,
      };

      await api.post('/api/feedbacks', payload, { headers });

      setIsSuccess(true);
      setTimeout(() => {
        setIsSuccess(false);
        setTitle('');
        setDescription('');
        onClose();
      }, 1600);
    } catch (err: unknown) {
      console.error('Error submitting feedback:', err);
      const message = err instanceof Error ? err.message : 'Gagal mengirim masukan. Silakan coba lagi.';
      setErrorMsg(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AppDialog
      onClose={onClose}
      closeOnEscape={!showFullImage}
      ariaLabelledBy="feedback-dialog-title"
      layer="elevated"
      blurBackdrop
      dataAttributes={{
        'data-feedback-ignore': 'true',
        'data-html2canvas-ignore': 'true',
      }}
    >
      <div
        className="modal-shell"
        style={{ maxWidth: '560px', animation: 'fadeIn 0.15s ease-out' }}
      >
        <div className="modal-header">
          <HStack gap={3} vAlign="center">
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-lg)',
                backgroundColor: 'var(--color-background-primary-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-primary-500)',
              }}
            >
              <CameraIcon style={{ width: '20px', height: '20px' }} />
            </div>
            <div>
              <Heading id="feedback-dialog-title" level={3} style={{ margin: 0 }}>
                Kirim Masukan & Laporan
              </Heading>
              <Text type="supporting" color="secondary" className="text-sm" style={{ margin: 0 }}>
                Bantu kami menyempurnakan aplikasi koperasi ini
              </Text>
            </div>
          </HStack>
          <IconButton
            icon={<Icon icon={XMarkIcon} />}
            label="Tutup dialog"
            variant="ghost"
            size="sm"
            onClick={onClose}
          />
        </div>

        <div className="modal-body">
          {isSuccess ? (
            <VStack
              gap={3}
              hAlign="center"
              className="text-center"
              style={{ padding: 'var(--spacing-8) var(--spacing-4)' }}
            >
              <CheckCircleIcon
                style={{ width: '56px', height: '56px', color: 'var(--color-text-success)' }}
              />
              <Heading level={3} style={{ margin: 0 }}>
                Terima Kasih atas Masukan Anda!
              </Heading>
              <Text type="body" color="secondary" style={{ margin: 0, maxWidth: '360px' }}>
                Laporan Anda telah kami terima dan akan segera ditindaklanjuti oleh tim pengembang
                koperasi.
              </Text>
            </VStack>
          ) : (
            <form
              onSubmit={handleSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-4)' }}
            >
              {errorMsg && (
                <div className="alert-banner alert-banner-critical">{errorMsg}</div>
              )}

              <div>
                <FormLabel>Kategori Masukan</FormLabel>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 'var(--spacing-2)',
                    marginTop: 'var(--spacing-2)',
                  }}
                >
                  {FEEDBACK_TYPE_OPTIONS.map((opt) => {
                    const isSelected = type === opt.value;
                    const OptionIcon = opt.IconComponent;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setType(opt.value)}
                        className="feedback-type-option"
                        style={
                          isSelected
                            ? {
                                border: `2px solid ${opt.borderColor}`,
                                backgroundColor: opt.bgColor,
                              }
                            : undefined
                        }
                      >
                        <OptionIcon
                          style={{
                            width: '20px',
                            height: '20px',
                            color: isSelected ? opt.iconColor : 'inherit',
                          }}
                        />
                        <Text
                          type="supporting"
                          className="text-sm"
                          style={{ fontWeight: isSelected ? 600 : 500 }}
                        >
                          {opt.label}
                        </Text>
                      </button>
                    );
                  })}
                </div>
              </div>

              <FormField
                label="Judul Ringkas (opsional)"
                placeholder={
                  type === 'bug'
                    ? 'Contoh: Tombol simpan tidak merespons'
                    : type === 'feature'
                    ? 'Contoh: Tambah fitur cetak kartu anggota'
                    : 'Contoh: Tampilan aplikasi di ponsel'
                }
                value={title}
                onChange={setTitle}
              />

              <TextareaField
                label="Deskripsi"
                required
                rows={4}
                placeholder={
                  type === 'bug'
                    ? 'Jelaskan kendala yang dialami, urutan langkah sebelum kendala muncul, atau pesan error yang tertera...'
                    : type === 'feature'
                    ? 'Jelaskan ide fitur baru yang Anda butuhkan dan bagaimana fitur tersebut dapat mempermudah pekerjaan Anda...'
                    : 'Tuliskan saran, pertanyaan, atau masukan umum Anda...'
                }
                value={description}
                onChange={setDescription}
              />

              <FeedbackScreenshotSection
                screenshotData={screenshotData}
                includeScreenshot={includeScreenshot}
                showFullImage={showFullImage}
                isRetaking={isRetaking}
                onToggleInclude={setIncludeScreenshot}
                onRetake={onRetakeScreenshot ? handleTriggerRetake : undefined}
                onSelectFile={processImageFile}
                onRemoveScreenshot={() => {
                  setScreenshotData(null);
                  setIncludeScreenshot(false);
                }}
                onSetShowFullImage={setShowFullImage}
              />

              <FeedbackMetadataSection
                showMetadata={showMetadata}
                onToggle={() => setShowMetadata(!showMetadata)}
                currentUrl={currentUrl}
                currentResolution={currentResolution}
                currentUserAgent={currentUserAgent}
              />

              {!effectiveToken && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 'var(--spacing-2)',
                    paddingTop: 'var(--spacing-1)',
                  }}
                >
                  <FormField
                    label="Nama Anda (opsional)"
                    placeholder="Nama lengkap"
                    value={userName}
                    onChange={setUserName}
                    size="sm"
                  />
                  <FormField
                    label="Email Anda (opsional)"
                    type="email"
                    placeholder="email@contoh.com"
                    value={userEmail}
                    onChange={setUserEmail}
                    size="sm"
                  />
                </div>
              )}

              <HStack hAlign="end" gap={2} style={{ marginTop: 'var(--spacing-2)' }}>
                <Button
                  variant="secondary"
                  onClick={onClose}
                  isDisabled={isSubmitting}
                  label="Batal"
                />
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={isSubmitting}
                  isDisabled={isSubmitting || description.trim().length < 5}
                  label="Kirim Masukan"
                />
              </HStack>
            </form>
          )}
        </div>
      </div>
    </AppDialog>
  );
};
