'use client';

import {useState, useEffect} from 'react';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {api} from '../services/api';
import {useApiQuery} from '../hooks/useApiQuery';
import {useAuth} from '../hooks/useAuth';
import {useApiAction} from '../hooks/useApiAction';
import {DataStateView} from '../components/DataStateView';
import type {SettingsData} from '@shared/types';
import {
  VStack,
  HStack,
  StackItem,
  Layout,
  LayoutContent,
  LayoutHeader,
  LayoutPanel,
} from '@astryxdesign/core/Layout';
import {Grid} from '@astryxdesign/core/Grid';
import {List, ListItem} from '@astryxdesign/core/List';
import {TabList, Tab} from '@astryxdesign/core/TabList';
import {Text, Heading} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Typeahead} from '@astryxdesign/core/Typeahead';
import {useToast} from '@astryxdesign/core/Toast';
import { Search as MagnifyingGlassIcon } from 'lucide-react';
import type {SearchableItem, SearchSource} from '@astryxdesign/core/Typeahead';
import {ConfirmDialog, PromptDialog} from '../components/common';
import {ProfileSettings} from '../components/settings/ProfileSettings';
import {ParameterSettings} from '../components/settings/ParameterSettings';
import {TwoFactorSettings} from '../components/settings/TwoFactorSettings';
import {WaNotificationSettings} from '../components/settings/WaNotificationSettings';
import {ShuSettings, type ShuSettingsValues} from '../components/settings/ShuSettings';

const NAV_ITEMS = [
  'Profil Koperasi',
  'Parameter Bunga',
  'Alokasi SHU',
  'Notifikasi WhatsApp',
  'Hak Akses',
  'Keamanan',
];

const SETTINGS_ITEMS: SearchableItem[] = [
  {id: '1', label: 'Nama Koperasi'},
  {id: '2', label: 'Alamat'},
  {id: '3', label: 'No. Telepon'},
  {id: '4', label: 'Email'},
  {id: '5', label: 'Bunga Pinjaman (% per Tahun)'},
  {id: '6', label: 'Bunga Simpanan (%)'},
  {id: '7', label: 'Denda Keterlambatan'},
  {id: '8', label: 'Penalti Pelunasan Dipercepat (%)'},
  {id: '9', label: 'Izinkan Anggota Melihat Laporan'},
  {id: '10', label: 'Notifikasi WhatsApp'},
  {id: '11', label: 'URL Webhook Gateway'},
  {id: '12', label: 'Nomor WhatsApp Pengurus'},
  {id: '13', label: 'Alokasi SHU (AD/ART)'},
  {id: '14', label: 'Persentase Cadangan & Pengurus SHU'},
  {id: '15', label: 'Porsi Jasa Simpanan & Pinjaman SHU'},
];

const settingsSearchSource: SearchSource<SearchableItem> = {
  search: (query: string) =>
    SETTINGS_ITEMS.filter(item =>
      item.label.toLowerCase().includes(query.toLowerCase()),
    ),
  bootstrap: () => SETTINGS_ITEMS,
};

export default function SettingsTemplate() {
  const isNarrow = useMediaQuery('(max-width: 768px)');
  const [activeNav, setActiveNav] = useState('Profil Koperasi');
  const { hasPermission } = useAuth();
  const apiAction = useApiAction();
  
  const [koperasiName, setKoperasiName] = useState('Koperasi Maju Bersama');
  const [alamat, setAlamat] = useState('Jl. Jend. Sudirman No. 123, Jakarta');
  const [telepon, setTelepon] = useState('021-555-0192');
  const [email, setEmail] = useState('info@majubersama.co.id');
  const [coopBankName, setCoopBankName] = useState('Bank Mandiri');
  const [coopBankAccountNumber, setCoopBankAccountNumber] = useState('1060022716008');
  const [coopBankAccountName, setCoopBankAccountName] = useState('Koperasi Jasa Nusa Sejahtera Prima');
  
  const [bungaPinjaman, setBungaPinjaman] = useState('1.5');
  const [bungaSimpanan, setBungaSimpanan] = useState('4.0');
  const [denda, setDenda] = useState('0.5');
  const [earlySettlementPenaltyPct, setEarlySettlementPenaltyPct] = useState('0');
  
  const [viewReports, setViewReports] = useState(false);
  const [viewMemberShu, setViewMemberShu] = useState(true);
  const [selfRegister, setSelfRegister] = useState(true);
  const [ssoAutoRegister, setSsoAutoRegister] = useState(true);

  // WhatsApp notification settings
  const [waNotificationEnabled, setWaNotificationEnabled] = useState(false);
  const [waWebhookUrl, setWaWebhookUrl] = useState('');
  const [waWebhookToken, setWaWebhookToken] = useState('');
  const [waNotificationTarget, setWaNotificationTarget] = useState('');

  // 2FA state (per-user, not org-wide)
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [_totpSecret, setTotpSecret] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [showEnableModal, setShowEnableModal] = useState(false);
  const [verifyToken, setVerifyToken] = useState('');
  const [step, setStep] = useState<'setup' | 'verify'>('setup');
  const [twoFaPrompt, setTwoFaPrompt] = useState<'disable' | 'regenerate' | null>(null);
  const [twoFaPromptLoading, setTwoFaPromptLoading] = useState(false);
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[] | null>(null);
  const toast = useToast();

  const [searchValue, setSearchValue] = useState<SearchableItem | null>(null);

  const { data: settingsData, isLoading, error, refetch: fetchSettings } = useApiQuery<SettingsData>('/api/settings');
  const { data: totpStatus, refetch: fetchTotpStatus } = useApiQuery<{ twoFactorEnabled: boolean }>('/api/auth/totp/status');

  useEffect(() => {
    if (settingsData) {
      if (settingsData.koperasiName) setKoperasiName(settingsData.koperasiName);
      if (settingsData.alamat) setAlamat(settingsData.alamat);
      if (settingsData.telepon) setTelepon(settingsData.telepon);
      if (settingsData.email) setEmail(settingsData.email);
      if (settingsData.coopBankName) setCoopBankName(settingsData.coopBankName);
      if (settingsData.coopBankAccountNumber) setCoopBankAccountNumber(settingsData.coopBankAccountNumber);
      if (settingsData.coopBankAccountName) setCoopBankAccountName(settingsData.coopBankAccountName);
      if (settingsData.bungaPinjaman) setBungaPinjaman(settingsData.bungaPinjaman);
      if (settingsData.bungaSimpanan) setBungaSimpanan(settingsData.bungaSimpanan);
      if (settingsData.denda) setDenda(settingsData.denda);
      if (settingsData.earlySettlementPenaltyPct !== undefined) setEarlySettlementPenaltyPct(settingsData.earlySettlementPenaltyPct);
      if (settingsData.viewReports !== undefined) setViewReports(settingsData.viewReports === 'true' || settingsData.viewReports === true);
      if (settingsData.viewMemberShu !== undefined) setViewMemberShu(settingsData.viewMemberShu === 'true' || settingsData.viewMemberShu === true);
      if (settingsData.selfRegister !== undefined) setSelfRegister(settingsData.selfRegister === 'true' || settingsData.selfRegister === true);
      if (settingsData.ssoAutoRegister !== undefined) setSsoAutoRegister(settingsData.ssoAutoRegister === 'true' || settingsData.ssoAutoRegister === true);
      if (settingsData.waNotificationEnabled !== undefined) {
        setWaNotificationEnabled(settingsData.waNotificationEnabled === 'true' || settingsData.waNotificationEnabled === true);
      }
      if (settingsData.waWebhookUrl) setWaWebhookUrl(settingsData.waWebhookUrl);
      if (settingsData.waWebhookToken) setWaWebhookToken(settingsData.waWebhookToken);
      if (settingsData.waNotificationTarget) setWaNotificationTarget(settingsData.waNotificationTarget);
    }
  }, [settingsData]);

  // Update 2FA status when fetched
  useEffect(() => {
    if (totpStatus?.twoFactorEnabled !== undefined) {
      setTwoFactorEnabled(totpStatus.twoFactorEnabled);
    }
  }, [totpStatus]);

  const saveSettings = () => {
    apiAction.execute(
      () => api.put('/api/settings', {
        koperasiName, alamat, telepon, email,
        coopBankName, coopBankAccountNumber, coopBankAccountName,
        bungaPinjaman, bungaSimpanan, denda, earlySettlementPenaltyPct,
        viewReports: String(viewReports),
        viewMemberShu: String(viewMemberShu),
        selfRegister: String(selfRegister),
        ssoAutoRegister: String(ssoAutoRegister),
        waNotificationEnabled: String(waNotificationEnabled),
        waWebhookUrl,
        waWebhookToken,
        waNotificationTarget,
      }),
      {
        successMsg: 'Pengaturan berhasil disimpan!',
        errorMsg: 'Terjadi kesalahan saat menyimpan pengaturan',
        onSuccess: () => {
          fetchSettings();
          // Notify shell/header to refresh brand name without full reload
          window.dispatchEvent(new Event('app-settings-changed'));
        }
      }
    );
  };

  const handleSaveShu = (values: ShuSettingsValues) => {
    apiAction.execute(
      () => api.put('/api/v1/shu/config', {
        anggotaPct: parseFloat(values.anggotaPct),
        cadanganPct: parseFloat(values.cadanganPct),
        pengurusPct: parseFloat(values.pengurusPct),
        sosialPct: parseFloat(values.sosialPct),
        pembangunanPct: parseFloat(values.pembangunanPct),
        jasaSimpananPct: parseFloat(values.jasaSimpananPct),
        jasaPinjamanPct: parseFloat(values.jasaPinjamanPct),
        includeInactiveMembers: values.includeInactiveMembers ?? true,
      }),
      {
        successMsg: 'Alokasi SHU (AD/ART) berhasil disimpan!',
        errorMsg: 'Terjadi kesalahan saat menyimpan alokasi SHU',
        onSuccess: () => {
          fetchSettings();
        },
      }
    );
  };

  // ---------------------------------------------------------------------------
  // 2FA handlers
  // ---------------------------------------------------------------------------
  const handleEnable2Fa = async () => {
    try {
      const data = await api.get<{ uri: string; secret: string; recoveryCodes: string[] }>('/api/auth/totp/setup');
      setTotpUri(data.uri);
      setTotpSecret(data.secret);
      setRecoveryCodes(data.recoveryCodes);
      setStep('setup');
      setShowEnableModal(true);
    } catch (e: any) {
      console.error('Failed to setup 2FA:', e);
      toast({ body: e.message || 'Gagal menyiapkan 2FA', type: 'error' });
    }
  };

  const handleVerify2Fa = async () => {
    try {
      await api.post('/api/auth/totp/verify', { token: verifyToken });
      setShowEnableModal(false);
      setVerifyToken('');
      fetchTotpStatus();
      toast({ body: '2FA berhasil diaktifkan', type: 'info' });
    } catch (e: any) {
      console.error('Failed to verify 2FA:', e);
      toast({ body: e.message || 'Verifikasi gagal', type: 'error' });
    }
  };

  const handleDisable2Fa = () => {
    setTwoFaPrompt('disable');
  };

  const handleRegenerateRecoveryCodes = () => {
    setTwoFaPrompt('regenerate');
  };

  const handleTwoFaPromptConfirm = async (value: string) => {
    if (!twoFaPrompt) return;
    setTwoFaPromptLoading(true);
    try {
      if (twoFaPrompt === 'disable') {
        await api.post('/api/auth/totp/disable', { recoveryCode: value });
        setTwoFaPrompt(null);
        fetchTotpStatus();
        toast({ body: '2FA berhasil dinonaktifkan', type: 'info' });
      } else {
        const data = await api.post<{ recoveryCodes: string[] }>('/api/auth/totp/recovery-codes', { token: value });
        setTwoFaPrompt(null);
        setNewRecoveryCodes(data.recoveryCodes);
      }
    } catch (e: any) {
      console.error('Failed 2FA action:', e);
      toast({
        body: e.message || (twoFaPrompt === 'disable' ? 'Penonaktifan gagal' : 'Regenerasi gagal'),
        type: 'error',
      });
    } finally {
      setTwoFaPromptLoading(false);
    }
  };

  return (
    <Layout
      height="auto"
      contentWidth={1440}
      header={
        <LayoutHeader hasDivider padding={4}>
          <HStack vAlign="center">
            <StackItem size="fill">
              <Heading level={1}>Konfigurasi Koperasi</Heading>
            </StackItem>
            <Typeahead
              label="Pencarian"
              isLabelHidden
              placeholder="Cari pengaturan..."
              searchSource={settingsSearchSource}
              value={searchValue}
              onChange={setSearchValue}
              hasEntriesOnFocus
              startIcon={MagnifyingGlassIcon}
            />
          </HStack>
        </LayoutHeader>
      }
      start={
        isNarrow ? undefined : (
          <LayoutPanel hasDivider={false} width={260} padding={2}>
            <List density="balanced">
              {NAV_ITEMS.map(item => (
                <ListItem
                  key={item}
                  label={item}
                  isSelected={activeNav === item}
                  onClick={() => setActiveNav(item)}
                />
              ))}
            </List>
          </LayoutPanel>
        )
      }
      content={
        <LayoutContent padding={4}>
          <DataStateView isLoading={isLoading} error={error} onRetry={fetchSettings} errorTitle="Gagal Memuat Pengaturan">
          <VStack gap={4}>
            {isNarrow && (
              <VStack hAlign="center">
                <TabList value={activeNav} onChange={setActiveNav}>
                  {NAV_ITEMS.map(item => (
                    <Tab key={item} value={item} label={item} />
                  ))}
                </TabList>
              </VStack>
            )}
            
            <ProfileSettings
                  koperasiName={koperasiName}
                  alamat={alamat}
                  telepon={telepon}
                  email={email}
                  coopBankName={coopBankName}
                  coopBankAccountNumber={coopBankAccountNumber}
                  coopBankAccountName={coopBankAccountName}
                  canUpdate={hasPermission('update:settings')}
                  onKoperasiNameChange={setKoperasiName}
                  onAlamatChange={setAlamat}
                  onTeleponChange={setTelepon}
                  onEmailChange={setEmail}
                  onCoopBankNameChange={setCoopBankName}
                  onCoopBankAccountNumberChange={setCoopBankAccountNumber}
                  onCoopBankAccountNameChange={setCoopBankAccountName}
                  onSave={saveSettings}
                />

                <Divider />

                <ParameterSettings
                  bungaPinjaman={bungaPinjaman}
                  bungaSimpanan={bungaSimpanan}
                  denda={denda}
                  earlySettlementPenaltyPct={earlySettlementPenaltyPct}
                  canUpdate={hasPermission('update:settings')}
                  onBungaPinjamanChange={setBungaPinjaman}
                  onBungaSimpananChange={setBungaSimpanan}
                  onDendaChange={setDenda}
                  onEarlySettlementPenaltyPctChange={setEarlySettlementPenaltyPct}
                  onSave={saveSettings}
                />

                <Divider />

                <ShuSettings
                  initialValues={{
                    anggotaPct: settingsData?.shu_anggota_pct,
                    cadanganPct: settingsData?.shu_cadangan_pct,
                    pengurusPct: settingsData?.shu_pengurus_pct,
                    sosialPct: settingsData?.shu_sosial_pct,
                    pembangunanPct: settingsData?.shu_pembangunan_pct,
                    jasaSimpananPct: settingsData?.shu_jasa_simpanan_pct,
                    jasaPinjamanPct: settingsData?.shu_jasa_pinjaman_pct,
                    includeInactiveMembers: settingsData?.shu_include_inactive_members !== undefined
                      ? (settingsData.shu_include_inactive_members === 'true' || settingsData.shu_include_inactive_members === true)
                      : true,
                  }}
                  canUpdate={hasPermission('update:settings')}
                  onSave={handleSaveShu}
                />

                <Divider />

                <WaNotificationSettings
                  waNotificationEnabled={waNotificationEnabled}
                  waWebhookUrl={waWebhookUrl}
                  waWebhookToken={waWebhookToken}
                  waNotificationTarget={waNotificationTarget}
                  canUpdate={hasPermission('update:settings')}
                  onWaNotificationEnabledChange={setWaNotificationEnabled}
                  onWaWebhookUrlChange={setWaWebhookUrl}
                  onWaWebhookTokenChange={setWaWebhookToken}
                  onWaNotificationTargetChange={setWaNotificationTarget}
                  onSave={saveSettings}
                />

                <Divider />

                <Grid columns={{minWidth: 320}} gap={10}>
                  <VStack gap={1}>
                    <Heading level={3}>Hak Akses & Keamanan</Heading>
                    <Text type="supporting" color="secondary">
                      Konfigurasikan preferensi sistem dan kebijakan anggota.
                    </Text>
                  </VStack>
                  <VStack gap={5}>
                    <CheckboxInput
                      label="Izinkan Anggota Melihat Laporan"
                      description="Anggota biasa dapat mengunduh laporan neraca tahunan."
                      value={viewReports}
                      onChange={setViewReports} isDisabled={!hasPermission('update:settings')}
                    />
                    <CheckboxInput
                      label="Izinkan Anggota Melihat Info & Proyeksi SHU"
                      description="Anggota dapat melihat estimasi realisasi dan proyeksi SHU akhir tahun pribadi di portal."
                      value={viewMemberShu}
                      onChange={setViewMemberShu} isDisabled={!hasPermission('update:settings')}
                    />
                    <CheckboxInput
                      label="Aktifkan Pendaftaran Mandiri"
                      description="Calon anggota dapat mendaftar sendiri melalui aplikasi web."
                      value={selfRegister}
                      onChange={setSelfRegister} isDisabled={!hasPermission('update:settings')}
                    />
                    <TwoFactorSettings
                      twoFactorEnabled={twoFactorEnabled}
                      showEnableModal={showEnableModal}
                      step={step}
                      totpUri={totpUri}
                      recoveryCodes={recoveryCodes}
                      verifyToken={verifyToken}
                      onEnable={handleEnable2Fa}
                      onDisable={handleDisable2Fa}
                      onRegenerateCodes={handleRegenerateRecoveryCodes}
                      onVerify={handleVerify2Fa}
                      onSetStep={setStep}
                      onVerifyTokenChange={setVerifyToken}
                      onCloseModal={() => { setShowEnableModal(false); setStep('setup'); }}
                    />
                    <CheckboxInput
                      label="Registrasi Otomatis via Google SSO"
                      description="Mendaftarkan secara otomatis akun Google baru dengan role Viewer."
                      value={ssoAutoRegister}
                      onChange={setSsoAutoRegister} isDisabled={!hasPermission('update:settings')}
                    />
                    {hasPermission('update:settings') && (
                      <HStack>
                        <Button label="Simpan Hak Akses" variant="primary" onClick={saveSettings} />
                      </HStack>
                    )}
                  </VStack>
                </Grid>
          </VStack>
          </DataStateView>

          <PromptDialog
            isOpen={twoFaPrompt !== null}
            title={twoFaPrompt === 'disable' ? 'Nonaktifkan 2FA' : 'Buat Ulang Kode Pemulihan'}
            message={
              twoFaPrompt === 'disable'
                ? 'Masukkan kode pemulihan atau token TOTP untuk menonaktifkan 2FA:'
                : 'Masukkan token TOTP Anda untuk verifikasi:'
            }
            label={twoFaPrompt === 'disable' ? 'Kode Pemulihan / Token TOTP' : 'Token TOTP'}
            placeholder="Contoh: 123456"
            confirmLabel={twoFaPrompt === 'disable' ? 'Nonaktifkan' : 'Buat Ulang'}
            isLoading={twoFaPromptLoading}
            onConfirm={handleTwoFaPromptConfirm}
            onCancel={() => setTwoFaPrompt(null)}
          />

          <ConfirmDialog
            isOpen={Boolean(newRecoveryCodes)}
            title="Kode Pemulihan Baru"
            message={
              newRecoveryCodes ? (
                <VStack gap={2}>
                  <Text type="body" style={{ margin: 0 }}>
                    Simpan kode pemulihan berikut di tempat yang aman:
                  </Text>
                  <div className="surface-card-subtle font-mono text-sm" style={{ whiteSpace: 'pre-line' }}>
                    {newRecoveryCodes.join('\n')}
                  </div>
                </VStack>
              ) : null
            }
            confirmLabel="Tutup"
            hideCancel
            onConfirm={() => setNewRecoveryCodes(null)}
            onCancel={() => setNewRecoveryCodes(null)}
          />
        </LayoutContent>
      }
    />
  );
}
