import React, { useEffect, useRef, useState } from 'react';
import {
  CALENDAR_POLL_INTERVAL_OPTIONS,
  getExtensionPairingCode,
  rotateExtensionPairingCode,
} from '../connectors/scalsaConnector';
import { formatLastSyncText } from '../utils/date';
import {
  NOTIFICATION_REMINDERS,
  sanitizeNotificationSettings,
} from '../utils/deadlineNotifications';
import { requestNotificationTest } from '../utils/extensionBridge';
import {
  AlertIcon,
  BookIcon,
  CheckCircleIcon,
  ClockIcon,
  InfoIcon,
  LinkIcon,
  PlusIcon,
  SyncIcon,
  TrashIcon,
  UploadIcon,
} from './Icons';

export function ScalsaConnectionView({
  settings,
  calendarStatus,
  backendOnline,
  sampleCount,
  manualCount,
  calendarCount,
  onUpdateSettings,
  onRenameActiveTerm,
  onSyncCalendarUrl,
  onUpdateCalendarPrefs,
  onRequestDisconnectCalendar,
  pairingResetToken = 0,
  onImportIcsFile,
  onClearSampleData,
  onOpenAddManual,
  onStartNewSemester,
  importError,
  onClearImportError,
  syncing,
}) {
  const [selectedMethod, setSelectedMethod] = useState('calendar_url');
  const [isDragging, setIsDragging] = useState(false);
  const [importTerm, setImportTerm] = useState(settings.activeTerm);
  const [renameTermInput, setRenameTermInput] = useState(settings.activeTerm);

  const [pairingCode, setPairingCode] = useState('');
  const [pairingCreatedAt, setPairingCreatedAt] = useState(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState('');
  const [pairingMessage, setPairingMessage] = useState('');
  const [rotatingPairing, setRotatingPairing] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);
  const [notificationTestResult, setNotificationTestResult] = useState(null);

  const fileInputRef = useRef(null);

  useEffect(() => {
    setImportTerm(settings.activeTerm);
    setRenameTermInput(settings.activeTerm);
  }, [settings.activeTerm]);

  useEffect(() => {
    if (pairingResetToken === 0) return;
    setPairingCode('');
    setPairingCreatedAt(null);
    setPairingLoading(false);
    setPairingError('');
    setPairingMessage(
      'Koneksi sudah diputuskan sehingga kode pairing lama dihapus. Klik Tampilkan Kode Pairing untuk membuat kode baru.'
    );
  }, [pairingResetToken]);

  useEffect(() => {
    if (selectedMethod !== 'calendar_url' || !backendOnline) return undefined;
    if (pairingResetToken > 0 && pairingMessage.startsWith('Koneksi sudah diputuskan')) {
      return undefined;
    }
    let cancelled = false;
    setPairingLoading(true);
    setPairingError('');
    getExtensionPairingCode()
      .then((res) => {
        if (cancelled) return;
        setPairingCode(res?.pairingCode || '');
        setPairingCreatedAt(res?.createdAt || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setPairingError(
          err?.message || 'Gagal memuat kode pairing dari layanan KuliahKu di komputer ini.'
        );
      })
      .finally(() => {
        if (!cancelled) setPairingLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMethod, backendOnline]);

  const isExtensionConnected = Boolean(
    calendarStatus?.extensionEverConnected || calendarStatus?.connected
  );

  const handleLoadPairing = async () => {
    setPairingLoading(true);
    setPairingError('');
    setPairingMessage('');
    try {
      const res = await getExtensionPairingCode();
      setPairingCode(res?.pairingCode || '');
      setPairingCreatedAt(res?.createdAt || null);
    } catch (err) {
      setPairingError(
        err?.message || 'Gagal membuat kode pairing dari layanan KuliahKu di komputer ini.'
      );
    } finally {
      setPairingLoading(false);
    }
  };

  const handleRotatePairing = async () => {
    setRotatingPairing(true);
    setPairingError('');
    setPairingMessage('');
    try {
      const res = await rotateExtensionPairingCode();
      setPairingCode(res?.pairingCode || '');
      setPairingCreatedAt(res?.createdAt || null);
      setPairingMessage(
        'Kode pairing berhasil dirotasi. Salin kode baru ini ke pengaturan ekstensi Chrome karena kode lama tidak berlaku lagi.'
      );
    } catch (err) {
      setPairingError(err?.message || 'Gagal merotasi kode pairing.');
    } finally {
      setRotatingPairing(false);
    }
  };

  const handleCopyPairing = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setPairingMessage('Kode pairing disalin. Tempel di pengaturan ekstensi Chrome.');
    } catch {
      setPairingMessage(
        'Clipboard tidak tersedia. Salin kode pairing secara manual dari kotak di atas.'
      );
    }
  };

  const handlePollIntervalChange = async (mins) => {
    onUpdateSettings({ calendarPollIntervalMinutes: mins });
    if (backendOnline && onUpdateCalendarPrefs) {
      await onUpdateCalendarPrefs({ pollIntervalMinutes: mins });
    }
  };

  const notificationSettings = sanitizeNotificationSettings(settings.deadlineNotifications);

  const handleNotificationEnabledToggle = (checked) => {
    onUpdateSettings({
      deadlineNotifications: sanitizeNotificationSettings({
        ...notificationSettings,
        enabled: checked,
      }),
    });
  };

  const handleTaskChangesToggle = (checked) => {
    onUpdateSettings({
      deadlineNotifications: sanitizeNotificationSettings({
        ...notificationSettings,
        taskChanges: checked,
      }),
    });
  };

  const handleReminderToggle = (key, checked) => {
    onUpdateSettings({
      deadlineNotifications: sanitizeNotificationSettings({
        ...notificationSettings,
        reminders: {
          ...notificationSettings.reminders,
          [key]: checked,
        },
      }),
    });
  };

  const handleTestNotificationClick = async () => {
    setTestingNotification(true);
    setNotificationTestResult(null);
    try {
      const result = await requestNotificationTest({ timeoutMs: 8000 });
      setNotificationTestResult({
        ok: result?.ok === true,
        message:
          result?.message ||
          (result?.ok
            ? 'Notifikasi tes dikirim.'
            : 'Ekstensi Chrome KuliahKu tidak dapat dihubungi.'),
      });
    } catch {
      setNotificationTestResult({
        ok: false,
        message: 'Notifikasi tes gagal dikirim. Muat ulang ekstensi lalu coba lagi.',
      });
    } finally {
      setTestingNotification(false);
    }
  };

  const handleFileChosen = async (file) => {
    if (!file) return;
    await onImportIcsFile(file, {
      academicTerm: importTerm || settings.activeTerm,
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      handleFileChosen(file);
    }
  };

  const handleRenameActiveTerm = (e) => {
    e.preventDefault();
    const next = renameTermInput.trim();
    if (!next) return;
    if (onRenameActiveTerm) {
      onRenameActiveTerm(next);
    } else {
      onUpdateSettings({
        activeTerm: next,
        knownTerms: Array.from(new Set([next, ...settings.knownTerms])),
      });
    }
    setImportTerm(next);
  };

  const activeSyncMessage =
    syncing && backendOnline
      ? calendarStatus?.syncActivity?.active
        ? calendarStatus.syncActivity.message || 'Menyinkronkan kalender melalui Ekstensi Chrome...'
        : 'Meminta ekstensi Chrome mengambil kalender terbaru dari Scalsa...'
      : '';

  const lastSyncLabel = formatLastSyncText(
    calendarStatus?.extensionLastSyncedAt || calendarStatus?.lastSyncedAt
  );

  return (
    <div className="stack-md">
      <section
        className={`card connection-guide ${isExtensionConnected ? 'is-connected' : ''}`}
        aria-label="Panduan koneksi Scalsa"
      >
        <div className="section-body stack-sm">
          {isExtensionConnected ? (
            <>
              <h2 className="guide-title">
                <CheckCircleIcon size={18} />
                Sudah terhubung ke Scalsa.
              </h2>
              <p className="guide-text">
                Tugas diperbarui otomatis saat KuliahKu dibuka dan berkala selama Chrome aktif.
                Klik <strong>Sinkronkan Sekarang</strong> bila ingin memperbarui sekarang.
              </p>
            </>
          ) : (
            <>
              <h2 className="guide-title">
                <InfoIcon size={18} />
                Mulai dari sini
              </h2>
              <ol className="guide-steps">
                <li>Pasang ekstensi KuliahKu di Chrome.</li>
                <li>Isi Calendar URL dan kode pairing di pengaturan ekstensi.</li>
                <li>
                  Klik <strong>Sinkronkan Sekarang</strong>.
                </li>
                <li>
                  Kembali ke <strong>Dashboard</strong> untuk melihat tugas.
                </li>
              </ol>
            </>
          )}

          <div className="flex-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={syncing || !backendOnline}
              onClick={onSyncCalendarUrl}
            >
              <SyncIcon size={15} className={syncing ? 'spin' : ''} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
            </button>
            {isExtensionConnected && (
              <span className="text-sm muted">Terakhir diperbarui {lastSyncLabel}</span>
            )}
          </div>

          {!backendOnline && (
            <div className="notice-banner notice-sample" role="alert">
              <div className="notice-banner-left">
                <AlertIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  Layanan KuliahKu di komputer ini belum berjalan. Jalankan{' '}
                  <span className="code-inline">npm.cmd run dev</span> di terminal agar halaman
                  dan sinkronisasi dapat digunakan.
                </span>
              </div>
            </div>
          )}

          {syncing && backendOnline && (
            <div className="notice-banner notice-info" role="status" aria-live="polite">
              <div className="notice-banner-left">
                <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>{activeSyncMessage}</div>
              </div>
            </div>
          )}
        </div>
      </section>

      <section
        className="method-grid"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}
        aria-label="Pilih metode koneksi Scalsa"
      >
        <button
          type="button"
          className={`method-card ${selectedMethod === 'calendar_url' ? 'active' : ''}`}
          aria-pressed={selectedMethod === 'calendar_url'}
          onClick={() => setSelectedMethod('calendar_url')}
        >
          <div className="method-card-title">
            <span>1. Ekstensi Chrome</span>
            <span className={`badge ${isExtensionConnected ? 'badge-success' : 'badge-accent'}`}>
              {isExtensionConnected ? 'Terhubung' : 'Jalur utama'}
            </span>
          </div>
          <p className="method-card-desc">
            Chrome biasa mengambil kalender Scalsa secara lokal dan mengirimkannya ke KuliahKu.
          </p>
        </button>

        <button
          type="button"
          className={`method-card ${selectedMethod === 'ics' ? 'active' : ''}`}
          aria-pressed={selectedMethod === 'ics'}
          onClick={() => setSelectedMethod('ics')}
        >
          <div className="method-card-title">
            <span>2. Impor File (.ics)</span>
            <span className="badge badge-success">Cadangan</span>
          </div>
          <p className="method-card-desc">
            Unggah file ekspor kalender Scalsa secara lokal tanpa layanan tambahan.
          </p>
        </button>

        <button
          type="button"
          className={`method-card ${selectedMethod === 'manual' ? 'active' : ''}`}
          aria-pressed={selectedMethod === 'manual'}
          onClick={() => setSelectedMethod('manual')}
        >
          <div className="method-card-title">
            <span>3. Manual</span>
            <span className="badge badge-success">Siap dipakai</span>
          </div>
          <p className="method-card-desc">
            Tambah tugas mandiri atau pengingat non-Scalsa langsung di browser.
          </p>
        </button>
      </section>

      {selectedMethod === 'calendar_url' && (
        <section className="card" aria-label="Koneksi Ekstensi Chrome Scalsa">
          <div className="section-header">
            <div>
              <h3 className="section-title">
                <LinkIcon size={16} />
                Ekstensi Chrome Scalsa
              </h3>
              <p className="section-subtitle">
                {isExtensionConnected
                  ? `Terakhir diperbarui ${lastSyncLabel}`
                  : backendOnline
                    ? 'Ekstensi Chrome belum terhubung'
                    : 'Layanan KuliahKu belum berjalan'}
              </p>
            </div>
            <span
              className={`badge ${
                !backendOnline
                  ? 'badge-warning'
                  : isExtensionConnected
                    ? 'badge-success'
                    : 'badge-neutral'
              }`}
            >
              <span className="badge-dot" aria-hidden="true" />
              {!backendOnline
                ? 'Belum siap'
                : isExtensionConnected
                  ? 'Terhubung'
                  : 'Belum terhubung'}
            </span>
          </div>

          <div className="section-body stack-md">
            {isExtensionConnected ? (
              <div className="notice-banner notice-success" role="status">
                <div className="notice-banner-left">
                  <CheckCircleIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    Koneksi aktif. Tugas diperbarui otomatis saat KuliahKu dibuka dan berkala
                    selama Chrome aktif setiap{' '}
                    <strong>{settings.calendarPollIntervalMinutes} menit</strong>.
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="notice-banner notice-info">
                  <div className="notice-banner-left">
                    <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>
                      Ekstensi Chrome KuliahKu mengambil kalender terbaru dari tab Scalsa yang
                      terbuka di Chrome biasa. Calendar URL hanya diisi di pengaturan ekstensi,
                      bukan di halaman KuliahKu.
                    </span>
                  </div>
                </div>

                <div className="stack-sm">
                  <strong className="text-sm">Cara memasang ekstensi di Chrome</strong>
                  <ol className="info-list" style={{ margin: 0, paddingLeft: 20 }}>
                    <li>
                      Jalankan <span className="code-inline">npm.cmd run dev</span> di terminal
                      folder KuliahKu.
                    </li>
                    <li>
                      Buka <span className="code-inline">chrome://extensions</span> di Chrome biasa.
                    </li>
                    <li>
                      Aktifkan <strong>Developer mode</strong>.
                    </li>
                    <li>
                      Klik <strong>Load unpacked</strong>, lalu pilih folder{' '}
                      <span className="code-inline">extension</span> di folder proyek KuliahKu.
                    </li>
                    <li>
                      Buka pengaturan ekstensi, tempel <strong>Calendar URL</strong> dan{' '}
                      <strong>Kode Pairing KuliahKu</strong> dari halaman ini, lalu simpan.
                    </li>
                    <li>
                      Klik <strong>Sinkronkan Sekarang</strong> di halaman ini atau di popup
                      ekstensi.
                    </li>
                    <li>
                      Setelah memperbarui ekstensi, tekan <strong>Reload</strong> pada kartu
                      ekstensi di <span className="code-inline">chrome://extensions</span> lalu
                      muat ulang tab Scalsa dan tab KuliahKu bila perlu.
                    </li>
                  </ol>
                </div>
              </>
            )}

            <div className="divider" />

            <div className="stack-sm">
              <strong className="text-sm">Kode Pairing KuliahKu</strong>
              <p className="text-sm muted" style={{ margin: 0 }}>
                Salin kode pairing ini ke kolom <strong>Kode Pairing KuliahKu</strong> di pengaturan
                ekstensi Chrome. Kode ini tidak perlu dibagikan kepada siapa pun.
              </p>
              {pairingLoading ? (
                <span className="text-sm muted">Memuat kode pairing...</span>
              ) : pairingCode ? (
                <div className="flex-row" style={{ flexWrap: 'nowrap', maxWidth: 720 }}>
                  <input
                    type="text"
                    className="input mono"
                    readOnly
                    aria-label="Kode pairing KuliahKu"
                    value={pairingCode}
                    onFocus={(e) => e.currentTarget.select()}
                    style={{ fontFamily: 'Consolas, monospace' }}
                  />
                  <button type="button" className="btn btn-secondary" onClick={handleCopyPairing}>
                    Salin
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={rotatingPairing}
                    onClick={handleRotatePairing}
                  >
                    {rotatingPairing ? 'Merotasi...' : 'Rotasi Kode'}
                  </button>
                </div>
              ) : (
                <div className="flex-row">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!backendOnline || pairingLoading}
                    onClick={handleLoadPairing}
                  >
                    Tampilkan Kode Pairing
                  </button>
                </div>
              )}
              {pairingCreatedAt && pairingCode && (
                <span className="text-sm muted">Dibuat: {formatLastSyncText(pairingCreatedAt)}</span>
              )}
              {pairingMessage && (
                <div className="notice-banner notice-info" role="status">
                  <div className="notice-banner-left">
                    <InfoIcon size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{pairingMessage}</span>
                  </div>
                </div>
              )}
              {pairingError && (
                <div className="notice-banner notice-danger" role="alert">
                  <div className="notice-banner-left">
                    <AlertIcon size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{pairingError}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="divider" />

            <div className="field" style={{ maxWidth: 540 }}>
              <label htmlFor="poll-interval" className="field-label">
                Perbarui tugas otomatis setiap
              </label>
              <select
                id="poll-interval"
                className="select"
                value={settings.calendarPollIntervalMinutes}
                onChange={(e) => handlePollIntervalChange(Number(e.target.value))}
              >
                {CALENDAR_POLL_INTERVAL_OPTIONS.map((mins) => (
                  <option key={mins} value={mins}>
                    Setiap {mins} menit{mins === 30 ? ' (Bawaan)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-row">
              <button
                type="button"
                className="btn btn-danger-outline"
                disabled={!backendOnline}
                onClick={onRequestDisconnectCalendar}
              >
                Putuskan Koneksi
              </button>
            </div>
          </div>
        </section>
      )}

      {selectedMethod === 'ics' && (
        <section className="card" aria-label="Impor kalender file ICS">
          <div className="section-header">
            <div>
              <h3 className="section-title">
                <UploadIcon size={16} />
                Impor File Kalender Scalsa (.ics)
              </h3>
              <p className="section-subtitle">
                {settings.lastImportAt
                  ? `Terakhir impor ${settings.lastImportFileName || 'file .ics'} (${formatLastSyncText(settings.lastImportAt)})`
                  : 'Belum ada file kalender yang diimpor · cadangan bila ekstensi belum siap'}
              </p>
            </div>
            <span className="badge badge-info">Sumber: Kalender</span>
          </div>

          <div className="section-body stack-md">
            <div className="field" style={{ maxWidth: 540 }}>
              <label htmlFor="ics-target-term" className="field-label">
                Label semester untuk hasil impor baru
              </label>
              <input
                id="ics-target-term"
                type="text"
                className="input"
                value={importTerm}
                onChange={(e) => setImportTerm(e.target.value)}
                placeholder="Mis. 2026/2027 Ganjil"
              />
            </div>

            <div
              className={`dropzone ${isDragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <UploadIcon size={24} />
              <strong>Pilih atau tarik file ekspor kalender .ics ke sini</strong>
              <span className="text-sm muted">
                File dibaca sepenuhnya di browser Anda dan tidak dikirim ke server mana pun.
              </span>
              <input
                ref={fileInputRef}
                id="ics-file-input"
                type="file"
                accept=".ics,text/calendar"
                className="sr-only"
                onChange={(e) => handleFileChosen(e.target.files?.[0])}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Pilih File .ics
              </button>
              <span className="text-sm muted">
                Contoh tanpa data pribadi tersedia di{' '}
                <span className="code-inline">examples/contoh-kalender-scalsa.ics</span>.
              </span>
            </div>

            {importError && (
              <div className="notice-banner notice-danger" role="alert">
                <div className="notice-banner-left">
                  <AlertIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{importError}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onClearImportError}
                >
                  Tutup
                </button>
              </div>
            )}

            <div className="notice-banner notice-info">
              <div className="notice-banner-left">
                <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>Catatan format ekspor Scalsa yang didukung:</strong>
                  <ul className="info-list">
                    <li>
                      <span className="code-inline">SUMMARY</span> menjadi judul tugas (akhiran{' '}
                      <span className="code-inline">is due</span> dirapikan otomatis).
                    </li>
                    <li>
                      <span className="code-inline">CATEGORIES</span> menjadi nama mata kuliah
                      (mendukung koma yang di-escape <span className="code-inline">\,</span>).
                    </li>
                    <li>
                      <span className="code-inline">DTSTART</span> menjadi deadline utama event{' '}
                      <span className="code-inline">is due</span> (fallback ke{' '}
                      <span className="code-inline">DTEND</span> bila tidak ada), dikonversi dari
                      UTC ke zona waktu <strong>Asia/Jakarta (WIB)</strong>.
                    </li>
                    <li>
                      Tautan tidak dikarang bila file tidak memuat field{' '}
                      <span className="code-inline">URL</span> atau link di deskripsi.
                    </li>
                    <li>
                      Identitas bawaan tiap event dipakai ulang sehingga mengimpor ulang file yang
                      sama tidak membuat duplikat.
                    </li>
                    <li>
                      Event lama yang tidak muncul di file terbaru ditandai{' '}
                      <em>tidak terlihat pada sinkronisasi terakhir</em> dan tidak dihapus.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {selectedMethod === 'manual' && (
        <section className="card" aria-label="Tambah tugas manual">
          <div className="section-header">
            <div>
              <h3 className="section-title">
                <PlusIcon size={16} />
                Pengelolaan Tugas Manual
              </h3>
              <p className="section-subtitle">
                Saat ini terdapat {manualCount} tugas manual tersimpan di browser ini
              </p>
            </div>
          </div>
          <div className="section-body stack-md">
            <p className="text-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Gunakan metode manual untuk tugas yang belum tampil di kalender Scalsa, kerja
              kelompok, atau pengingat mandiri. Tugas manual tidak akan tertimpa maupun dihapus
              oleh sinkronisasi Scalsa atau impor kalender.
            </p>
            <div>
              <button type="button" className="btn btn-primary" onClick={onOpenAddManual}>
                <PlusIcon size={15} />
                Tambah Tugas Manual
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="card" aria-label="Pengaturan notifikasi deadline">
        <div className="section-header">
          <div>
            <h3 className="section-title">
              <ClockIcon size={16} />
              Notifikasi deadline
            </h3>
            <p className="section-subtitle">
              Pengingat otomatis sebelum deadline, dikirim lewat ekstensi Chrome.
            </p>
          </div>
        </div>
        <div className="section-body stack-sm">
          <label className="checkbox-label" style={{ marginBottom: 0 }}>
            <input
              type="checkbox"
              checked={notificationSettings.enabled}
              onChange={(e) => handleNotificationEnabledToggle(e.target.checked)}
            />
            Notifikasi deadline
          </label>
          <label className="checkbox-label" style={{ marginBottom: 0 }}>
            <input
              type="checkbox"
              checked={notificationSettings.taskChanges}
              disabled={!notificationSettings.enabled}
              onChange={(e) => handleTaskChangesToggle(e.target.checked)}
            />
            Tugas baru dan deadline berubah
          </label>
          <div className="flex-row" role="group" aria-label="Pilihan pengingat deadline">
            {NOTIFICATION_REMINDERS.map((reminder) => (
              <label key={reminder.key} className="checkbox-label" style={{ marginBottom: 0 }}>
                <input
                  type="checkbox"
                  checked={Boolean(notificationSettings.reminders[reminder.key])}
                  disabled={!notificationSettings.enabled}
                  onChange={(e) => handleReminderToggle(reminder.key, e.target.checked)}
                />
                {reminder.label}
              </label>
            ))}
          </div>
          <div className="flex-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={testingNotification}
              onClick={handleTestNotificationClick}
            >
              {testingNotification ? 'Mengirim tes...' : 'Tes notifikasi'}
            </button>
          </div>
          <span className="text-sm muted">
            Notifikasi bekerja selama Chrome berjalan. Tab KuliahKu boleh ditutup.
          </span>
          {notificationTestResult && (
            <div
              className={`notice-banner ${
                notificationTestResult.ok ? 'notice-success' : 'notice-danger'
              }`}
              role="status"
            >
              <div className="notice-banner-left">
                <span>{notificationTestResult.message}</span>
              </div>
            </div>
          )}
        </div>
      </section>

      <details className="card advanced-settings">
        <summary className="advanced-settings-summary">
          <span>Pengaturan lanjutan</span>
          <span className="advanced-settings-hint">Semester, label, dan data contoh</span>
        </summary>
        <div className="advanced-settings-content">
          <div className="section-header">
            <div>
              <h3 className="section-title">
                <BookIcon size={16} />
                Semester & Data Lokal
              </h3>
              <p className="section-subtitle">
                Perubahan lokal disimpan di browser ini (tanpa kredensial atau token).
              </p>
            </div>
          </div>

          <div className="section-body stack-md">
            <div className="summary-grid">
              <div className="summary-stat">
                <div className="summary-stat-val">{sampleCount}</div>
                <div className="summary-stat-label">Tugas Data Contoh</div>
              </div>
              <div className="summary-stat">
                <div className="summary-stat-val">{calendarCount}</div>
                <div className="summary-stat-label">Tugas Kalender</div>
              </div>
              <div className="summary-stat">
                <div className="summary-stat-val">{manualCount}</div>
                <div className="summary-stat-label">Tugas Manual</div>
              </div>
              <div className="summary-stat">
                <div className="summary-stat-val">{settings.knownTerms.length}</div>
                <div className="summary-stat-label">Periode Semester</div>
              </div>
            </div>

            <form
              onSubmit={handleRenameActiveTerm}
              className="two-col-form"
              style={{ alignItems: 'end' }}
            >
              <div className="field">
                <label htmlFor="active-term-input" className="field-label">
                  Label semester aktif
                </label>
                <input
                  id="active-term-input"
                  type="text"
                  className="input"
                  value={renameTermInput}
                  onChange={(e) => setRenameTermInput(e.target.value)}
                  placeholder="Mis. 2026/2027 Ganjil"
                />
              </div>
              <div className="flex-row">
                <button type="submit" className="btn btn-secondary">
                  Simpan Label Aktif
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onStartNewSemester}
                >
                  Mulai Semester Baru
                </button>
              </div>
            </form>

            <div className="divider" />

            <div className="flex-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong className="text-sm">Kosongkan Data Contoh</strong>
                <p className="text-sm muted" style={{ margin: '2px 0 0' }}>
                  Menghapus seluruh tugas berlabel Data contoh tanpa menghapus tugas manual atau
                  hasil sinkronisasi/impor kalender Anda.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-danger-outline"
                disabled={sampleCount === 0}
                onClick={onClearSampleData}
              >
                <TrashIcon size={15} />
                Kosongkan Data Contoh ({sampleCount})
              </button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
