// Copyright (c) Meta Platforms, Inc. and affiliates.

'use client';

import {
  VStack,
  HStack,
  Layout,
  LayoutHeader,
  LayoutContent,
  StackItem,
} from '@astryxdesign/core/Layout';
import {Text, Heading} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Badge} from '@astryxdesign/core/Badge';
import React, {useState, useEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {useApiQuery} from './hooks/useApiQuery';
import {DataStateView} from './components/DataStateView';
import {formatCompactRp} from './utils/format';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {Grid} from '@astryxdesign/core/Grid';
import {Icon} from '@astryxdesign/core/Icon';

// ============= ICONS =============

import {
  RefreshCw as ArrowPathIcon,
  ArrowUp as ArrowUpIcon,
  ArrowDown as ArrowDownIcon,
  CheckCircle2 as CheckCircleIcon,
  AlertTriangle as ExclamationTriangleIcon,
  ClipboardCheck as ClipboardDocumentCheckIcon,
  Banknote as BanknotesIcon,
  Download as ArrowDownTrayIcon,
  Upload as ArrowUpTrayIcon,
  MessagesSquare as ChatBubbleLeftRightIcon,
  ArrowRight as ArrowRightIcon,
} from 'lucide-react';
import { Square as StopIcon } from 'lucide-react';

// ============= DATA & INTERFACES =============

import type {DashboardData, PendingActionsData} from '@shared/types';
import { chartColors, getThemedGridProps, getThemedAxisProps, getThemedTooltipProps } from './design/chartTheme';

// ============= CHART COMPONENTS =============

function ChartLegendItem({color, label}: {color: string; label: string}) {
  return (
    <HStack gap={2} vAlign="center">
      <Icon icon={StopIcon} size="xsm" style={{color}} />
      <Text type="supporting" color="secondary">
        {label}
      </Text>
    </HStack>
  );
}

function MonthlyChart({ data }: { data: DashboardData['monthlyData'] }) {
  return (
    <VStack gap={3}>
      <ResponsiveContainer width="100%" height={300}>
        <LineChart
          data={data}
          accessibilityLayer
          margin={{top: 5, right: 10, left: 0, bottom: 5}}>
          <CartesianGrid
            horizontal
            vertical={false}
            {...getThemedGridProps()}
          />
          <XAxis
            dataKey="label"
            tick={{
              fontSize: 'var(--font-size-sm, 12px)',
              ...getThemedAxisProps().tick,
            }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tickFormatter={(v) => formatCompactRp(v)}
            tick={{
              fontSize: 'var(--font-size-sm, 12px)',
              ...getThemedAxisProps().tick,
            }}
            axisLine={false}
            tickLine={false}
            width={72}
          />
          <Tooltip
            formatter={(value: any) => [formatCompactRp(value), '']}
            cursor={{stroke: chartColors.grid}}
            {...getThemedTooltipProps()}
          />
          <Line
            type="monotone"
            dataKey="simpanan"
            name="Saldo Simpanan"
            stroke={chartColors.simpanan}
            strokeWidth={2}
            dot={false}
          />
          <Line
            type="monotone"
            dataKey="pinjaman"
            name="Sisa Pinjaman"
            stroke={chartColors.pinjaman}
            strokeWidth={2}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
      <HStack gap={6} vAlign="center">
        <ChartLegendItem color={chartColors.simpanan} label="Saldo Simpanan" />
        <ChartLegendItem color={chartColors.pinjaman} label="Sisa Pinjaman" />
      </HStack>
    </VStack>
  );
}

// ============= CARD COMPONENTS =============

const MetricCard = React.memo(function MetricCard({
  label,
  value,
  change,
  positive,
  changeCaption,
}: {
  label: string;
  value: string;
  change?: string;
  positive?: boolean;
  /** When set, used instead of default "Bulan Terakhir vs Sebelumnya" under change */
  changeCaption?: string;
}) {
  return (
    <Card className="hover-card">
      <VStack gap={2}>
        <Heading level={4}>{label}</Heading>
        <HStack gap={2} vAlign="center">
          <Heading level={2}>{value}</Heading>
          {change && positive !== undefined && (
            <HStack gap={1} vAlign="center">
              {positive ? (
                <Icon icon={ArrowUpIcon} size="xsm" color="success" />
              ) : (
                <Icon icon={ArrowDownIcon} size="xsm" color="error" />
              )}
              <Text type="body" color="secondary">
                {change}
              </Text>
            </HStack>
          )}
        </HStack>
        {change && positive === undefined && (
          <Text type="supporting" color="secondary">
            {change}
          </Text>
        )}
        {change && positive !== undefined && (
          <Text type="supporting" color="secondary">
            {changeCaption ?? 'Bulan Terakhir vs Sebelumnya'}
          </Text>
        )}
      </VStack>
    </Card>
  );
});

// ============= SKELETON COMPONENT =============

function DashboardSkeleton() {
  return (
    <VStack gap={6}>
      <VStack gap={6}>
        <HStack hAlign="between" vAlign="center">
          <div className="skeleton" style={{ width: '250px', height: '28px' }}></div>
          <div className="skeleton" style={{ width: '120px', height: '36px', borderRadius: '6px' }}></div>
        </HStack>
        <div className="skeleton" style={{ width: '100%', height: '300px', borderRadius: '8px' }}></div>
      </VStack>

      <Grid columns={{minWidth: 240, repeat: 'fit'}} gap={4}>
        {[1, 2, 3, 4, 5].map((i) => (
          <Card key={i} className="hover-card">
            <VStack gap={2}>
              <div className="skeleton" style={{ width: '60%', height: '20px' }}></div>
              <div className="skeleton" style={{ width: '80%', height: '32px' }}></div>
              <div className="skeleton" style={{ width: '40%', height: '16px' }}></div>
            </VStack>
          </Card>
        ))}
      </Grid>
    </VStack>
  );
}

// ============= PENDING ACTIONS COMPONENT =============

function PendingActionsWidget({
  data,
  onNavigate,
}: {
  data: PendingActionsData;
  onNavigate: (path: string) => void;
}) {
  const items = [
    {
      id: 'loans',
      title: 'Persetujuan Pinjaman',
      count: data.pendingLoans,
      badgeLabel: `${data.pendingLoans} Permohonan`,
      badgeVariant: 'warning' as const,
      description: 'Permohonan pinjaman baru menunggu verifikasi & persetujuan pengurus.',
      path: '/loans',
      buttonLabel: 'Tinjau Pinjaman',
      icon: ClipboardDocumentCheckIcon,
    },
    {
      id: 'ewa',
      title: 'Pencairan Gaji Awal (EWA)',
      count: data.pendingEwa,
      badgeLabel: `${data.pendingEwa} Antrean`,
      badgeVariant: 'warning' as const,
      description: 'Permohonan pencairan gaji awal (EWA) siap ditransfer dan diverifikasi.',
      path: '/ewa',
      buttonLabel: 'Buka EWA',
      icon: BanknotesIcon,
    },
    {
      id: 'savings-deposits',
      title: 'Setoran Simpanan Sukarela',
      count: data.pendingSavingsDeposits,
      badgeLabel: `${data.pendingSavingsDeposits} Setoran`,
      badgeVariant: 'warning' as const,
      description: 'Setoran simpanan masuk menunggu verifikasi bukti transfer.',
      path: '/savings',
      buttonLabel: 'Verifikasi Setoran',
      icon: ArrowDownTrayIcon,
    },
    {
      id: 'savings-withdrawals',
      title: 'Penarikan Simpanan Sukarela',
      count: data.pendingSavingsWithdrawals,
      badgeLabel: `${data.pendingSavingsWithdrawals} Penarikan`,
      badgeVariant: 'warning' as const,
      description: 'Permohonan penarikan simpanan menunggu transfer & persetujuan.',
      path: '/savings',
      buttonLabel: 'Proses Penarikan',
      icon: ArrowUpTrayIcon,
    },
    {
      id: 'feedbacks',
      title: 'Kotak Masukan & Bug',
      count: data.openFeedbacks,
      badgeLabel: `${data.openFeedbacks} Masukan Baru`,
      badgeVariant: 'info' as const,
      description: 'Laporan kendala, bug, atau masukan baru dari anggota koperasi.',
      path: '/feedbacks',
      buttonLabel: 'Lihat Masukan',
      icon: ChatBubbleLeftRightIcon,
    },
    {
      id: 'npl',
      title: 'Kredit Macet / Jatuh Tempo',
      count: data.overdueLoansCount,
      badgeLabel: `${data.overdueLoansCount} Terlambat`,
      badgeVariant: 'error' as const,
      description: 'Cicilan pinjaman yang telah melewati tanggal jatuh tempo pembayaran.',
      path: '/npl',
      buttonLabel: 'Tinjau NPL',
      icon: ExclamationTriangleIcon,
    },
  ];

  const activeItems = items.filter((item) => item.count > 0);
  const totalCount = data.totalPending + data.overdueLoansCount;

  if (totalCount === 0) {
    return (
      <Card style={{ borderLeft: '4px solid var(--color-success-500)', padding: '16px 20px' }}>
        <HStack gap={3} vAlign="center">
          <Icon icon={CheckCircleIcon} size="md" color="success" />
          <VStack gap={1}>
            <HStack gap={2} vAlign="center">
              <Heading level={4}>Semua Antrean Bersih</Heading>
              <Badge variant="success" label="Semua Tertangani" />
            </HStack>
            <Text type="supporting" color="secondary">
              Tidak ada permohonan tertunda atau cicilan jatuh tempo yang memerlukan perhatian pengurus saat ini.
            </Text>
          </VStack>
        </HStack>
      </Card>
    );
  }

  return (
    <Card
      style={{
        borderLeft: '4px solid var(--color-warning-500)',
        backgroundColor: 'var(--color-background-secondary)',
        padding: '20px',
      }}
    >
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <HStack gap={3} vAlign="center">
            <Icon icon={ExclamationTriangleIcon} size="md" color="warning" />
            <VStack gap={1}>
              <HStack gap={2} vAlign="center">
                <Heading level={3}>Tindakan yang Memerlukan Perhatian</Heading>
                <Badge
                  variant={data.overdueLoansCount > 0 ? 'error' : 'warning'}
                  label={`${totalCount} Perlu Ditindaklanjuti`}
                />
              </HStack>
              <Text type="supporting" color="secondary">
                Tinjau dan tindak lanjuti permohonan anggota serta tugas operasional koperasi di bawah ini:
              </Text>
            </VStack>
          </HStack>
        </HStack>

        <Grid columns={{ minWidth: 260, repeat: 'fit' }} gap={3}>
          {activeItems.map((item) => (
            <Card
              key={item.id}
              className="hover-card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: '16px',
                backgroundColor: 'var(--color-background-primary)',
                border: '1px solid var(--color-border-primary)',
              }}
            >
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="start" gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Icon icon={item.icon} size="sm" />
                    <Heading level={4}>{item.title}</Heading>
                  </HStack>
                  <Badge variant={item.badgeVariant} label={item.badgeLabel} />
                </HStack>
                <Text type="supporting" color="secondary">
                  {item.description}
                </Text>
              </VStack>
              <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  label={item.buttonLabel}
                  size="sm"
                  variant="secondary"
                  endContent={<Icon icon={ArrowRightIcon} size="xsm" />}
                  onClick={() => onNavigate(item.path)}
                />
              </div>
            </Card>
          ))}
        </Grid>
      </VStack>
    </Card>
  );
}

// ============= MAIN COMPONENT =============

export default function DashboardTemplate() {
  const navigate = useNavigate();
  const [metrics, setMetrics] = useState<
    Array<{ label: string; value: string; change?: string; positive?: boolean }>
  >([]);
  const { data: dashboardData, isLoading, error, refetch: fetchStats } = useApiQuery<DashboardData>('/api/stats');
  const { data: pendingActions, refetch: fetchPending } = useApiQuery<PendingActionsData>('/api/v1/stats/pending-actions');

  const handleRefresh = () => {
    fetchStats();
    fetchPending();
  };

  useEffect(() => {
    if (dashboardData && (dashboardData.activeMembers !== undefined || dashboardData.totalSavings !== undefined)) {
      const approvedCount = dashboardData.approvedLoansCount ?? 0;
      setMetrics([
        { label: 'Total Anggota Aktif', value: String(dashboardData.activeMembers) },
        { label: 'Total Simpanan', value: formatCompactRp(dashboardData.totalSavings) },
        {
          label: 'Total Pinjaman Disetujui',
          value: formatCompactRp(dashboardData.approvedLoansAmount ?? 0),
          change: approvedCount > 0 ? `${approvedCount} pinjaman` : '0 pinjaman',
        },
        { label: 'Pinjaman Berjalan (Sisa)', value: formatCompactRp(dashboardData.totalLoans) },
        { label: 'Kredit Macet (NPL)', value: String(dashboardData.npl) },
      ]);
    } else {
      setMetrics([]);
    }
  }, [dashboardData]);

  return (
    <Layout
      height="auto"
      header={
        <LayoutHeader hasDivider padding={4}>
          <HStack gap={2} vAlign="center">
            <StackItem size="fill">
              <Heading level={1}>Dasbor Utama</Heading>
            </StackItem>
            <IconButton
              label="Muat Ulang"
              variant="ghost"
              icon={<Icon icon={ArrowPathIcon} size="sm" />}
              onClick={handleRefresh}
            />
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={4}>
          <DataStateView isLoading={isLoading} error={error} onRetry={handleRefresh} errorTitle="Gagal Memuat Dasbor" loadingComponent={<DashboardSkeleton />}>
          <VStack gap={6}>
            {/* Pending Actions / Action Items */}
            {pendingActions && (
              <PendingActionsWidget data={pendingActions} onNavigate={navigate} />
            )}

            {/* Trend Chart */}
            <VStack gap={4}>
              <Heading level={3}>Tren Pertumbuhan Koperasi</Heading>
              {dashboardData?.monthlyData && dashboardData.monthlyData.length > 0 ? (
                <MonthlyChart data={dashboardData.monthlyData} />
              ) : (
                <Text type="supporting" color="secondary">Belum ada data tren</Text>
              )}
            </VStack>

            {/* Metric Cards */}
            {metrics.length > 0 ? (
              <Grid columns={{ minWidth: 240, repeat: 'fit' }} gap={4}>
                {metrics.map((m) => (
                  <MetricCard key={m.label} {...m} />
                ))}
              </Grid>
            ) : (
              <Text type="supporting" color="secondary">Memuat metrik...</Text>
            )}
          </VStack>
          </DataStateView>
        </LayoutContent>
      }
    />
  );
}
