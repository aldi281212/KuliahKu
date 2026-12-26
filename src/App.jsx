import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeAssignment } from './connectors/normalizer';
import {
  disconnectCalendarUrl,
  fetchExtensionSnapshot,
  getCalendarConnectionStatus,
  importCalendarFile,
  syncFromExtensionSnapshot,
  syncScalsa,
  updateCalendarPreferences,
} from './connectors/scalsaConnector';
import { SOURCES, isSubmittedStatus } from './connectors/types';
import { isAttendanceLikeTask } from './utils/attendance';
import { formatLastSyncText, getRelativeDeadlineInfo } from './utils/date';
import { buildDeadlineNotificationSchedule } from './utils/deadlineNotifications';
import {
  EXTENSION_UNRESPONSIVE_MESSAGE,
  requestExtensionSync,
  requestNotificationScheduleUpdate,
} from './utils/extensionBridge';
import { toggleTaskDone } from './utils/taskStatus';
import { loadState, sanitizeSettingsForStorage, saveState } from './utils/storage';
import { CalendarView } from './components/CalendarView';
import { ConfirmModal } from './components/ConfirmModal';
import { DashboardView } from './components/DashboardView';
import {
  CalendarIcon,
  ClockIcon,
  CloseIcon,
  DashboardIcon,
  InfoIcon,
  LinkIcon,
  PlusIcon,
  SparkleTermIcon,
  SyncIcon,
  TasksIcon,
} from './components/Icons';
import { ManualTaskModal } from './components/ManualTaskModal';
import { NewSemesterModal } from './components/NewSemesterModal';
import { ScalsaConnectionView } from './components/ScalsaConnectionView';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { TasksView } from './components/TasksView';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: DashboardIcon },
  { id: 'tasks', label: 'Semua Tugas', icon: TasksIcon },
  { id: 'calendar', label: 'Kalender', icon: CalendarIcon },
  { id: 'connection', label: 'Koneksi Scalsa', icon: LinkIcon },
];

const PAGE_TITLES = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Ringkasan tugas aktif, deadline terdekat (WIB), dan status pengumpulan',
  },
  tasks: {
    title: 'Semua Tugas',
    subtitle: 'Kelola, cari, filter, dan urutkan seluruh tugas lintas sumber',
  },
  calendar: {
    title: 'Kalender Deadline',
    subtitle: 'Jadwal deadline tugas dalam zona waktu Asia/Jakarta',
  },
  connection: {
    title: 'Koneksi Scalsa',
    subtitle: 'Panduan koneksi, impor kalender (.ics), dan notifikasi deadline',
  },
};

export default function App() {
  const [appState, setAppState] = useState(() => loadState());
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingManualTask, setEditingManualTask] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmClearSampleOpen, setConfirmClearSampleOpen] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [newSemesterModalOpen, setNewSemesterModalOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [importError, setImportError] = useState('');
  const [showSummaryBanner, setShowSummaryBanner] = useState(true);
  const [toast, setToast] = useState(null);
  const [backendOnline, setBackendOnline] = useState(false);
  const [calendarStatus, setCalendarStatus] = useState({
    connected: false,
    extensionEverConnected: false,
    extensionLastSyncedAt: null,
    pairingAvailable: false,
    hostLabel: null,
    pollIntervalMinutes: 30,
    lastSyncedAt: null,
    lastSyncStatus: 'never',
    lastSyncRoute: null,
    lastSyncRouteLabel: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastSummary: null,
    syncActivity: null,
  });
  const [syncFailureBanner, setSyncFailureBanner] = useState(null);
  const [pairingResetToken, setPairingResetToken] = useState(0);

  const [taskFilters, setTaskFilters] = useState(() => ({
    search: '',
    term: appState.settings.activeTerm,
    course: 'all',
    localStatus: 'all',
    submissionStatus: 'all',
    range: 'all',
    sort: 'due_asc',
    showHidden: false,
  }));

  const { assignments, settings } = appState;
  const visibleAssignments = useMemo(
    () => assignments.filter((task) => !isAttendanceLikeTask(task)),
    [assignments]
  );
  const assignmentsRef = useRef(assignments);
  const settingsRef = useRef(settings);
  const isSyncingRef = useRef(false);

  useEffect(() => {
    assignmentsRef.current = assignments;
  }, [assignments]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    saveState(appState);
  }, [appState]);

  const deadlineNotificationSchedule = useMemo(
    () =>
      buildDeadlineNotificationSchedule({
        assignments: visibleAssignments,
        settings,
        now: new Date(),
      }),
    [visibleAssignments, settings]
  );

  // Keep the extension's local reminder schedule in sync whenever assignments
  // or relevant settings change, including on app open and after sync finishes.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      requestNotificationScheduleUpdate(deadlineNotificationSchedule).catch(() => {
        // Extension may not be installed; background scheduling stays best-effort.
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [deadlineNotificationSchedule]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message, type = 'info') => {
    setToast({ message, type });
  }, []);

  const applyExtensionSnapshot = useCallback(
    (snapshot, { academicTerm }) => {
      const result = syncFromExtensionSnapshot(snapshot, {
        existingAssignments: assignmentsRef.current,
        academicTerm,
      });
      assignmentsRef.current = result.assignments;
      setAppState((prev) => ({
        ...prev,
        assignments: result.assignments,
        settings: sanitizeSettingsForStorage({
          ...prev.settings,
          lastSyncedAt: result.syncedAt,
          lastSyncMode: 'extension',
          lastSyncSummary: result.summary,
        }),
      }));
      setShowSummaryBanner(true);
      return result;
    },
    []
  );

  const runExtensionSync = useCallback(
    async ({
      academicTerm,
      silent = false,
      bridgeTimeoutMs = 30000,
    } = {}) => {
      if (isSyncingRef.current) return null;
      isSyncingRef.current = true;
      setSyncing(true);
      try {
        const currentSettings = settingsRef.current;
        const targetTerm = academicTerm || currentSettings.activeTerm;

        const bridgeResult = await requestExtensionSync({
          pollIntervalMinutes: currentSettings.calendarPollIntervalMinutes,
          timeoutMs: bridgeTimeoutMs,
        });

        let snapshot = null;
        let backendError = null;
        try {
          snapshot = await fetchExtensionSnapshot();
          setBackendOnline(true);
        } catch (err) {
          backendError = err;
          if (err?.code === 'BACKEND_UNAVAILABLE') {
            setBackendOnline(false);
          }
        }

        if (bridgeResult?.ok && !backendError) {
          if (!snapshot) {
            const msg =
              'Sinkronisasi ekstensi selesai, tetapi snapshot belum tersedia di backend lokal.';
            setSyncFailureBanner(msg);
            if (!silent) notify(msg, 'error');
            return null;
          }
          const result = applyExtensionSnapshot(snapshot, {
            academicTerm: targetTerm,
          });
          try {
            const status = await getCalendarConnectionStatus();
            setBackendOnline(true);
            setCalendarStatus((prev) => ({ ...prev, ...status }));
          } catch {
            // Keep previous status metadata if refresh fails
          }
          setSyncFailureBanner(null);
          if (!silent) {
            notify(result.message, 'success');
          }
          return result;
        }

        const reason = backendError
          ? backendError.message || 'Backend lokal KuliahKu tidak dapat dihubungi.'
          : bridgeResult?.message || EXTENSION_UNRESPONSIVE_MESSAGE;

        if (snapshot) {
          const result = applyExtensionSnapshot(snapshot, {
            academicTerm: targetTerm,
          });
          const msg = `${reason} Snapshot ekstensi terakhir tetap ditampilkan.`;
          setSyncFailureBanner(msg);
          if (!silent) notify(msg, 'error');
          return { ...result, warning: msg };
        }

        const msg = `${reason} Data terakhir yang berhasil tetap ditampilkan.`;
        setSyncFailureBanner(msg);
        if (!silent) notify(msg, 'error');
        return null;
      } finally {
        isSyncingRef.current = false;
        setSyncing(false);
      }
    },
    [applyExtensionSnapshot, notify]
  );

  // Check local backend status on app open, load latest snapshot, and ask extension to sync when stale/missing
  useEffect(() => {
    let cancelled = false;
    async function initCalendarConnection() {
      try {
        const status = await getCalendarConnectionStatus();
        if (cancelled) return;
        setBackendOnline(true);
        setCalendarStatus(status);
        if (status.pollIntervalMinutes) {
          setAppState((prev) => ({
            ...prev,
            settings: sanitizeSettingsForStorage({
              ...prev.settings,
              calendarPollIntervalMinutes:
                status.pollIntervalMinutes || prev.settings.calendarPollIntervalMinutes,
            }),
          }));
        }

        let snapshot = null;
        try {
          snapshot = await fetchExtensionSnapshot();
        } catch {
          snapshot = null;
        }
        if (cancelled) return;

        if (snapshot) {
          const currentSettings = settingsRef.current;
          const result = syncFromExtensionSnapshot(snapshot, {
            existingAssignments: assignmentsRef.current,
            academicTerm: currentSettings.activeTerm,
          });
          assignmentsRef.current = result.assignments;
          setAppState((prev) => ({
            ...prev,
            assignments: result.assignments,
            settings: sanitizeSettingsForStorage({
              ...prev.settings,
              lastSyncedAt: result.syncedAt,
              lastSyncMode: 'extension',
              lastSyncSummary: result.summary,
            }),
          }));
          setShowSummaryBanner(true);
        }

        const mins = [15, 30, 60].includes(Number(status.pollIntervalMinutes))
          ? Number(status.pollIntervalMinutes)
          : 30;
        const snapshotTime = snapshot?.receivedAt ? new Date(snapshot.receivedAt).getTime() : NaN;
        const stale =
          !snapshot ||
          !Number.isFinite(snapshotTime) ||
          Date.now() - snapshotTime >= mins * 60 * 1000;

        if (stale) {
          try {
            await runExtensionSync({
              silent: true,
              bridgeTimeoutMs: 10000,
            });
          } catch {
            // Warning banner already populated; keep showing last data
          }
        }
      } catch {
        if (cancelled) return;
        setBackendOnline(false);
      }
    }

    initCalendarConnection();
    return () => {
      cancelled = true;
    };
  }, [runExtensionSync]);

  // Periodic sync while KuliahKu and Chrome stay active (extension alarm also runs independently)
  useEffect(() => {
    if (!backendOnline) return undefined;
    const mins = [15, 30, 60].includes(Number(settings.calendarPollIntervalMinutes))
      ? Number(settings.calendarPollIntervalMinutes)
      : 30;
    const timer = window.setInterval(() => {
      runExtensionSync({ silent: true, bridgeTimeoutMs: 15000 }).catch(() => {
        // Keep last successful data and honest warning banner
      });
    }, mins * 60 * 1000);

    return () => window.clearInterval(timer);
  }, [backendOnline, settings.calendarPollIntervalMinutes, runExtensionSync]);

  const sampleCount = useMemo(
    () => visibleAssignments.filter((t) => t.isSample).length,
    [visibleAssignments]
  );
  const manualCount = useMemo(
    () => visibleAssignments.filter((t) => t.source === SOURCES.MANUAL).length,
    [visibleAssignments]
  );
  const calendarCount = useMemo(
    () => visibleAssignments.filter((t) => t.source === SOURCES.CALENDAR).length,
    [visibleAssignments]
  );

  const urgentCount = useMemo(() => {
    return visibleAssignments.filter((t) => {
      if (t.hidden || t.archived || t.academicTerm !== settings.activeTerm) return false;
      if (isSubmittedStatus(t.submissionStatus)) return false;
      const rel = getRelativeDeadlineInfo(t.dueAt);
      return rel.isOverdue || rel.isDueSoon24h;
    }).length;
  }, [visibleAssignments, settings.activeTerm]);

  const courseSuggestions = useMemo(() => {
    const set = new Set(visibleAssignments.map((t) => t.courseName).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [visibleAssignments]);

  const selectedTask = useMemo(
    () => visibleAssignments.find((t) => t.id === selectedTaskId) || null,
    [visibleAssignments, selectedTaskId]
  );

  const handleUpdateSettings = (patch) => {
    setAppState((prev) => {
      const nextSettings = sanitizeSettingsForStorage({
        ...prev.settings,
        ...patch,
      });
      return { ...prev, settings: nextSettings };
    });
    if (patch.activeTerm && taskFilters.term === settings.activeTerm) {
      setTaskFilters((prev) => ({ ...prev, term: patch.activeTerm }));
    }
  };

  const handleRenameActiveTerm = (nextTermRaw) => {
    const nextTerm = (nextTermRaw || '').trim();
    if (!nextTerm) return;
    const oldTerm = settings.activeTerm;
    if (nextTerm === oldTerm) return;

    const nowIso = new Date().toISOString();
    setAppState((prev) => {
      const currentOld = prev.settings.activeTerm;
      // Migrate every task carrying the old active term label; leave other archived terms untouched
      const nextAssignments = prev.assignments.map((task) =>
        task.academicTerm === currentOld
          ? { ...task, academicTerm: nextTerm, updatedAt: nowIso }
          : task
      );

      const remainingOldTerms = prev.settings.knownTerms.filter((t) => t !== currentOld);
      const nextKnownTerms = Array.from(new Set([nextTerm, ...remainingOldTerms]));

      return {
        ...prev,
        assignments: nextAssignments,
        settings: sanitizeSettingsForStorage({
          ...prev.settings,
          activeTerm: nextTerm,
          knownTerms: nextKnownTerms,
        }),
      };
    });

    setTaskFilters((prev) =>
      prev.term === oldTerm ? { ...prev, term: nextTerm } : prev
    );
    notify(`Label semester aktif diperbarui menjadi "${nextTerm}".`, 'success');
  };

  const handleUpdateCalendarPrefs = async (patch) => {
    try {
      const res = await updateCalendarPreferences(patch);
      if (res?.status) {
        setCalendarStatus((prev) => ({ ...prev, ...res.status }));
      }
      if (backendOnline && res?.ok) {
        requestExtensionSync({
          pollIntervalMinutes:
            patch.pollIntervalMinutes ?? settingsRef.current.calendarPollIntervalMinutes,
          timeoutMs: 8000,
        })
          .then(async (result) => {
            if (!result?.ok) return;
            try {
              const snapshot = await fetchExtensionSnapshot();
              if (!snapshot) return;
              applyExtensionSnapshot(snapshot, {
                academicTerm: settingsRef.current.activeTerm,
              });
            } catch {
              // Non-blocking preference propagation only
            }
          })
          .catch(() => {});
      }
    } catch {
      // Preference still persisted locally
    }
  };

  const handleConfirmDisconnectCalendar = async () => {
    try {
      const res = await disconnectCalendarUrl();
      setCalendarStatus((prev) => ({
        ...prev,
        ...(res?.status || {
          connected: false,
          extensionEverConnected: false,
          extensionLastSyncedAt: null,
          pairingAvailable: false,
          hostLabel: null,
          pollIntervalMinutes: settings.calendarPollIntervalMinutes,
          lastSyncedAt: null,
          lastSyncStatus: 'never',
          lastSyncRoute: null,
          lastSyncRouteLabel: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastSummary: null,
          syncActivity: null,
        }),
      }));
      setPairingResetToken((v) => v + 1);
      setSyncFailureBanner(null);
      notify(
        'Koneksi diputuskan. Konfigurasi lama, kode pairing, snapshot ekstensi, dan artefak browser lama dihapus dari backend lokal. Tugas dan status lokal tetap tersimpan. Calendar URL di opsi ekstensi Chrome juga perlu dihapus dari halaman opsi ekstensi.',
        'info'
      );
    } catch (err) {
      notify(err?.message || 'Gagal memutuskan koneksi backend lokal.', 'error');
    } finally {
      setConfirmDisconnectOpen(false);
    }
  };

  const handlePrimarySyncClick = async () => {
    if (backendOnline) {
      try {
        await runExtensionSync({ silent: false, bridgeTimeoutMs: 30000 });
      } catch {
        // Error banner & toast already displayed
      }
      return;
    }
    await handleSyncSample();
  };

  const handleSyncSample = async () => {
    setSyncing(true);
    try {
      const result = await syncScalsa({
        existingAssignments: assignments,
        academicTerm: settings.activeTerm,
      });
      setAppState((prev) => {
        const discoveredTerms = Array.from(
          new Set([
            prev.settings.activeTerm,
            ...prev.settings.knownTerms,
            ...result.assignments.map((t) => t.academicTerm).filter(Boolean),
          ])
        );
        return {
          ...prev,
          assignments: result.assignments,
          settings: sanitizeSettingsForStorage({
            ...prev.settings,
            knownTerms: discoveredTerms,
            lastSyncedAt: result.syncedAt,
            lastSyncMode: result.mode,
            sampleDismissed: false,
            lastSyncSummary: result.summary,
          }),
        };
      });
      setShowSummaryBanner(true);
      notify(result.message, 'info');
    } catch (err) {
      notify(err?.message || 'Sinkronisasi gagal dijalankan.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleImportIcsFile = async (file, options = {}) => {
    setImportError('');
    try {
      const result = await importCalendarFile(file, {
        existingAssignments: assignments,
        academicTerm: options.academicTerm || settings.activeTerm,
      });

      setAppState((prev) => {
        const targetTerm = options.academicTerm || prev.settings.activeTerm;
        const discoveredTerms = Array.from(
          new Set([targetTerm, ...prev.settings.knownTerms])
        );
        return {
          ...prev,
          assignments: result.assignments,
          settings: sanitizeSettingsForStorage({
            ...prev.settings,
            knownTerms: discoveredTerms,
            lastSyncedAt: result.syncedAt,
            lastSyncMode: 'calendar_file',
            lastImportAt: result.syncedAt,
            lastImportFileName: result.fileName,
            lastSyncSummary: result.summary,
          }),
        };
      });
      setShowSummaryBanner(true);
      notify(result.message, 'success');
      return result;
    } catch (err) {
      const msg = err?.message || 'Gagal membaca file kalender (.ics).';
      setImportError(msg);
      notify(msg, 'error');
      throw err;
    }
  };

  const handleUpdateTask = (taskId, patch) => {
    const nowIso = new Date().toISOString();
    setAppState((prev) => {
      const nextAssignments = prev.assignments.map((task) =>
        task.id === taskId ? { ...task, ...patch, updatedAt: nowIso } : task
      );
      const nextTerms = patch.academicTerm
        ? Array.from(new Set([...prev.settings.knownTerms, patch.academicTerm]))
        : prev.settings.knownTerms;
      return {
        ...prev,
        assignments: nextAssignments,
        settings: sanitizeSettingsForStorage({
          ...prev.settings,
          knownTerms: nextTerms,
        }),
      };
    });
  };

  const handleQuickToggleDone = (task, checked) => {
    const patch = toggleTaskDone(task, checked);
    if (patch) {
      handleUpdateTask(task.id, patch);
    }
  };

  const handleSaveManualTask = (formData) => {
    const nowIso = new Date().toISOString();
    setAppState((prev) => {
      let nextAssignments;
      if (formData.id) {
        nextAssignments = prev.assignments.map((t) =>
          t.id === formData.id
            ? {
                ...t,
                courseName: formData.courseName,
                title: formData.title,
                description: formData.description,
                academicTerm: formData.academicTerm,
                openAt: formData.openAt,
                dueAt: formData.dueAt,
                url: formData.url,
                localStatus: formData.localStatus,
                submissionStatus: formData.submissionStatus,
                priority: formData.priority,
                notes: formData.notes,
                updatedAt: nowIso,
              }
            : t
        );
      } else {
        const created = normalizeAssignment(
          {
            source: SOURCES.MANUAL,
            externalId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            courseName: formData.courseName,
            academicTerm: formData.academicTerm,
            archived: false,
            isSample: false,
            title: formData.title,
            description: formData.description,
            openAt: formData.openAt,
            dueAt: formData.dueAt,
            url: formData.url,
            submissionStatus: formData.submissionStatus,
            localStatus: formData.localStatus,
            priority: formData.priority,
            notes: formData.notes,
            checklist: [],
            updatedAt: nowIso,
            lastSyncedAt: null,
          },
          { syncedAt: nowIso, isSample: false }
        );
        nextAssignments = [created, ...prev.assignments];
      }

      const nextTerms = Array.from(
        new Set([...prev.settings.knownTerms, formData.academicTerm].filter(Boolean))
      );

      return {
        ...prev,
        assignments: nextAssignments,
        settings: sanitizeSettingsForStorage({
          ...prev.settings,
          knownTerms: nextTerms,
        }),
      };
    });

    setManualModalOpen(false);
    setEditingManualTask(null);
    notify(
      formData.id ? 'Tugas manual berhasil diperbarui.' : 'Tugas manual berhasil ditambahkan.',
      'success'
    );
  };

  const handleConfirmDeleteManual = () => {
    if (!deleteTarget) return;
    setAppState((prev) => ({
      ...prev,
      assignments: prev.assignments.filter((t) => t.id !== deleteTarget.id),
    }));
    if (selectedTaskId === deleteTarget.id) setSelectedTaskId(null);
    notify(`Tugas manual "${deleteTarget.title}" dihapus.`, 'info');
    setDeleteTarget(null);
  };

  const handleConfirmClearSample = () => {
    setAppState((prev) => ({
      ...prev,
      assignments: prev.assignments.filter((t) => !t.isSample),
      settings: sanitizeSettingsForStorage({
        ...prev.settings,
        sampleDismissed: true,
        lastSyncSummary: null,
      }),
    }));
    setSelectedTaskId(null);
    setConfirmClearSampleOpen(false);
    notify(
      'Data contoh dikosongkan. Tugas manual dan hasil impor kalender tetap tersimpan.',
      'success'
    );
  };

  const handleArchiveAndSwitchTerm = ({ previousTerm, newTerm, archivePrevious }) => {
    const nowIso = new Date().toISOString();
    setAppState((prev) => {
      const nextAssignments = archivePrevious
        ? prev.assignments.map((t) =>
            t.academicTerm === previousTerm
              ? { ...t, archived: true, updatedAt: nowIso }
              : t
          )
        : prev.assignments;

      return {
        ...prev,
        assignments: nextAssignments,
        settings: sanitizeSettingsForStorage({
          ...prev.settings,
          activeTerm: newTerm,
          knownTerms: Array.from(new Set([newTerm, ...prev.settings.knownTerms])),
        }),
      };
    });
    setTaskFilters((prev) => ({ ...prev, term: newTerm, course: 'all' }));
    notify(`Semester aktif diganti ke "${newTerm}".`, 'success');
  };

  const handleNavigateWithFilter = (partial) => {
    setTaskFilters({
      search: '',
      term: settings.activeTerm,
      course: 'all',
      localStatus: 'all',
      submissionStatus: 'all',
      range: 'all',
      sort: 'due_asc',
      showHidden: false,
      ...partial,
    });
    setActiveTab('tasks');
  };

  const handleResetFilters = () => {
    setTaskFilters({
      search: '',
      term: settings.activeTerm,
      course: 'all',
      localStatus: 'all',
      submissionStatus: 'all',
      range: 'all',
      sort: 'due_asc',
      showHidden: false,
    });
  };

  const pageMeta = PAGE_TITLES[activeTab] || PAGE_TITLES.dashboard;

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="Navigasi utama">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            K
          </div>
          <div>
            <p className="brand-title">KuliahKu</p>
            <p className="brand-subtitle">Dashboard Tugas Scalsa</p>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Menu aplikasi">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.id === 'dashboard' && urgentCount > 0 && (
                  <span className="nav-badge" aria-label={`${urgentCount} tugas perlu perhatian`}>
                    {urgentCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-meta">
            <span className="sidebar-term-label">Semester Aktif</span>
            <span className="sidebar-term-name">{settings.activeTerm}</span>
            <span className="sidebar-sync-text">
              <ClockIcon size={12} />
              {formatLastSyncText(settings.lastSyncedAt)}
            </span>
            {sampleCount > 0 && (
              <span className="badge badge-sample" style={{ alignSelf: 'flex-start', marginTop: 4 }}>
                Data contoh
              </span>
            )}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setNewSemesterModalOpen(true)}
          >
            <SparkleTermIcon size={14} />
            Mulai Semester Baru
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <div className="topbar-title-row">
              <h1 className="page-title">{pageMeta.title}</h1>
              <span className="badge badge-neutral">{settings.activeTerm}</span>
              {sampleCount > 0 && (
                <span className="badge badge-sample">Data contoh</span>
              )}
            </div>
            <p className="topbar-subtitle">
              {pageMeta.subtitle} · {formatLastSyncText(settings.lastSyncedAt)}
            </p>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setEditingManualTask(null);
                setManualModalOpen(true);
              }}
            >
              <PlusIcon size={15} />
              Tugas Manual
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handlePrimarySyncClick}
              disabled={syncing}
              title={
                backendOnline
                  ? 'Minta ekstensi Chrome mengambil kalender terbaru Scalsa lalu sinkronkan snapshot dari backend lokal'
                  : 'Backend lokal belum aktif — tombol ini menjalankan sinkronisasi data contoh'
              }
            >
              <SyncIcon size={15} className={syncing ? 'spin' : ''} />
              {syncing
                ? 'Menyinkronkan...'
                : backendOnline
                  ? 'Sinkronkan'
                  : 'Sinkronisasi Contoh'}
            </button>
          </div>
        </header>

        <main className="content-container">
          {syncFailureBanner && (
            <div className="notice-banner notice-danger" role="alert">
              <div className="notice-banner-left">
                <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>Sinkronisasi terakhir gagal:</strong> {syncFailureBanner}{' '}
                  Data terakhir yang berhasil tetap ditampilkan (mungkin belum terbaru).
                </span>
              </div>
              <div className="notice-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => runExtensionSync({ silent: false }).catch(() => {})}
                  disabled={syncing || !backendOnline}
                >
                  Coba lagi
                </button>
              </div>
            </div>
          )}

          {sampleCount > 0 && (
            <div className="notice-banner notice-sample" role="status">
              <div className="notice-banner-left">
                <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>Data contoh aktif.</strong> Sinkronisasi Scalsa asli memakai
                  ekstensi Chrome lokal di Chrome biasa melalui halaman Koneksi Scalsa; data
                  berlabel <em>Data contoh</em> bukan berasal dari akun Anda.
                </span>
              </div>
              <div className="notice-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmClearSampleOpen(true)}
                >
                  Kosongkan data contoh
                </button>
              </div>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              tasks={visibleAssignments}
              activeTerm={settings.activeTerm}
              syncSummary={showSummaryBanner ? settings.lastSyncSummary : null}
              onDismissSummary={() => setShowSummaryBanner(false)}
              onSelectTask={(task) => setSelectedTaskId(task.id)}
              onToggleDone={handleQuickToggleDone}
              onNavigateWithFilter={handleNavigateWithFilter}
              onStartNewSemester={() => setNewSemesterModalOpen(true)}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksView
              tasks={visibleAssignments}
              activeTerm={settings.activeTerm}
              knownTerms={settings.knownTerms}
              filters={taskFilters}
              onFiltersChange={(patch) =>
                setTaskFilters((prev) => ({ ...prev, ...patch }))
              }
              onResetFilters={handleResetFilters}
              onSelectTask={(task) => setSelectedTaskId(task.id)}
              onToggleDone={handleQuickToggleDone}
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarView
              tasks={visibleAssignments}
              activeTerm={settings.activeTerm}
              onSelectTask={(task) => setSelectedTaskId(task.id)}
              onToggleDone={handleQuickToggleDone}
            />
          )}

          {activeTab === 'connection' && (
            <ScalsaConnectionView
              settings={settings}
              calendarStatus={calendarStatus}
              backendOnline={backendOnline}
              sampleCount={sampleCount}
              manualCount={manualCount}
              calendarCount={calendarCount}
              onUpdateSettings={handleUpdateSettings}
              onRenameActiveTerm={handleRenameActiveTerm}
              onSyncCalendarUrl={() => runExtensionSync({ silent: false }).catch(() => {})}
              onUpdateCalendarPrefs={handleUpdateCalendarPrefs}
              onRequestDisconnectCalendar={() => setConfirmDisconnectOpen(true)}
              pairingResetToken={pairingResetToken}
              onImportIcsFile={handleImportIcsFile}
              onClearSampleData={() => setConfirmClearSampleOpen(true)}
              onOpenAddManual={() => {
                setEditingManualTask(null);
                setManualModalOpen(true);
              }}
              onStartNewSemester={() => setNewSemesterModalOpen(true)}
              importError={importError}
              onClearImportError={() => setImportError('')}
              syncing={syncing}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Navigasi seluler">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-btn ${active ? 'active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={18} />
              <span>{item.id === 'connection' ? 'Koneksi' : item.label === 'Semua Tugas' ? 'Tugas' : item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modals & Drawers */}
      <TaskDetailDrawer
        task={selectedTask}
        knownTerms={settings.knownTerms}
        onClose={() => setSelectedTaskId(null)}
        onUpdateTask={handleUpdateTask}
        onEditManual={(task) => {
          setEditingManualTask(task);
          setManualModalOpen(true);
        }}
        onRequestDeleteManual={(task) => setDeleteTarget(task)}
      />

      <ManualTaskModal
        isOpen={manualModalOpen}
        initialTask={editingManualTask}
        activeTerm={settings.activeTerm}
        courseSuggestions={courseSuggestions}
        knownTerms={settings.knownTerms}
        onClose={() => {
          setManualModalOpen(false);
          setEditingManualTask(null);
        }}
        onSave={handleSaveManualTask}
      />

      <NewSemesterModal
        isOpen={newSemesterModalOpen}
        currentActiveTerm={settings.activeTerm}
        tasks={visibleAssignments}
        calendarConnected={backendOnline && calendarStatus.connected}
        onSyncCalendarForTerm={({ academicTerm }) =>
          runExtensionSync({ academicTerm, silent: false })
        }
        onClose={() => setNewSemesterModalOpen(false)}
        onArchiveAndSwitchTerm={handleArchiveAndSwitchTerm}
        onImportForTerm={handleImportIcsFile}
        onSelectTask={(task) => setSelectedTaskId(task.id)}
      />

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Hapus Tugas Manual?"
        message={
          deleteTarget
            ? `Tugas "${deleteTarget.title}" (${deleteTarget.courseName}) akan dihapus permanen dari browser ini.`
            : ''
        }
        confirmLabel="Hapus Tugas"
        onConfirm={handleConfirmDeleteManual}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        isOpen={confirmClearSampleOpen}
        title="Kosongkan Data Contoh?"
        message={`Sebanyak ${sampleCount} tugas berlabel Data contoh akan dihapus. Tugas manual dan hasil impor kalender Anda tidak akan terhapus.`}
        confirmLabel="Kosongkan"
        onConfirm={handleConfirmClearSample}
        onCancel={() => setConfirmClearSampleOpen(false)}
      />

      <ConfirmModal
        isOpen={confirmDisconnectOpen}
        title="Putuskan Koneksi Scalsa?"
        message="Backend lokal akan menghapus konfigurasi calendar lama, kode pairing, snapshot ekstensi Chrome, profile browser lama, dan unduhan sementara. Tugas, catatan, checklist, dan status lokal Anda tetap tersimpan. Calendar URL yang tersimpan di opsi ekstensi Chrome juga perlu Anda hapus dari halaman opsi ekstensi."
        confirmLabel="Putuskan Koneksi"
        onConfirm={handleConfirmDisconnectCalendar}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />

      {toast && (
        <div
          className={`toast ${toast.type === 'error' ? 'error' : toast.type === 'success' ? 'success' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span>{toast.message}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Tutup notifikasi"
            onClick={() => setToast(null)}
          >
            <CloseIcon size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
