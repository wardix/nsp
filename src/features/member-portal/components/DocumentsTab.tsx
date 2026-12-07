import React, { useEffect, useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { StatusBadge } from '../../../components/common/StatusBadge';
import { getAuthenticatedFileUrl } from '../../../utils/fileUrl';
import { portalApi } from '../services/portalApi';
import type { LegalDocumentRow } from '@shared/types';

interface DocumentsTabProps {
  portalToken?: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  ad_art: 'AD & ART',
  sop: 'SOP',
  legalitas: 'Legalitas',
};

export const DocumentsTab: React.FC<DocumentsTabProps> = ({ portalToken }) => {
  const [docs, setDocs] = useState<LegalDocumentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'ad_art' | 'sop'>('all');

  useEffect(() => {
    let mounted = true;
    const loadDocs = async () => {
      setLoading(true);
      setError(null);
      try {
        const token =
          portalToken ||
          (typeof localStorage !== 'undefined' ? localStorage.getItem('memberToken') : null);
        const query = categoryFilter === 'all' ? '' : `?category=${categoryFilter}`;
        const res = await portalApi.get<LegalDocumentRow[]>(`/api/v1/portal/documents${query}`, {
          token,
          credentials: 'omit',
        });
        if (mounted) {
          if (res.success && Array.isArray(res.data)) {
            setDocs(res.data);
          } else {
            setError(res.message || 'Gagal memuat dokumen tata kelola');
          }
        }
      } catch (err: unknown) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Gagal memuat dokumen tata kelola');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadDocs();
    return () => {
      mounted = false;
    };
  }, [portalToken, categoryFilter]);

  const columns: TableColumn<LegalDocumentRow>[] = [
    {
      key: 'title',
      header: 'Dokumen',
      width: proportional(2.2),
      renderCell: (item) => (
        <VStack gap={0}>
          <Text type="body" weight="semibold">
            {item.title}
          </Text>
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
      key: 'category',
      header: 'Kategori',
      width: pixel(120),
      renderCell: (item) => (
        <StatusBadge status={item.status} />
      ),
    },
    {
      key: 'subType',
      header: 'Kelompok',
      width: pixel(120),
      renderCell: (item) => (
        <Text type="supporting">{CATEGORY_LABELS[item.category] ?? item.category}</Text>
      ),
    },
    {
      key: 'version',
      header: 'Versi',
      width: pixel(90),
      renderCell: (item) => <Text type="supporting">{item.version || '-'}</Text>,
    },
    {
      key: 'issuedDate',
      header: 'Tgl Terbit',
      width: pixel(120),
      renderCell: (item) => <Text type="supporting">{item.issuedDate || '-'}</Text>,
    },
    {
      key: 'fileUrl',
      header: 'Berkas',
      width: pixel(140),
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
          Lihat / Unduh ↗
        </a>
      ),
    },
  ];

  return (
    <VStack gap={4}>
      <HStack gap={2} wrap="wrap">
        <Button
          label="Semua Dokumen"
          size="sm"
          variant={categoryFilter === 'all' ? 'primary' : 'secondary'}
          onClick={() => setCategoryFilter('all')}
        />
        <Button
          label="AD & ART"
          size="sm"
          variant={categoryFilter === 'ad_art' ? 'primary' : 'secondary'}
          onClick={() => setCategoryFilter('ad_art')}
        />
        <Button
          label="SOP"
          size="sm"
          variant={categoryFilter === 'sop' ? 'primary' : 'secondary'}
          onClick={() => setCategoryFilter('sop')}
        />
      </HStack>

      {loading ? (
        <HStack gap={2} vAlign="center" style={{ padding: '16px 0' }}>
          <Spinner size="sm" />
          <Text type="supporting" color="secondary">
            Memuat dokumen tata kelola...
          </Text>
        </HStack>
      ) : error ? (
        <Text type="supporting" style={{ color: 'var(--color-text-critical)' }}>
          {error}
        </Text>
      ) : docs.length === 0 ? (
        <Card style={{ padding: 20, textAlign: 'center' }}>
          <Text type="supporting" color="secondary">
            Belum ada dokumen AD/ART atau SOP yang dipublikasikan.
          </Text>
        </Card>
      ) : (
        <Table data={docs} columns={columns} idKey="id" density="balanced" />
      )}
    </VStack>
  );
};
