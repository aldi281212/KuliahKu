import React, { useMemo } from 'react';
import { LOCAL_STATUS, isSubmittedStatus } from '../connectors/types';
import { isAttendanceLikeTask } from '../utils/attendance';
import { isTaskInActiveCalendar } from '../utils/calendarGeneration';
import { getRelativeDeadlineInfo } from '../utils/date';
import {
  computeDashboardStats,
  getDashboardAttentionCard,
} from '../utils/taskViews';
import { AlertIcon, CheckCircleIcon, ClockIcon } from './Icons';
import { SyncSummaryBanner } from './SyncSummaryBanner';
import { TaskRow } from './TaskRow';

export function DashboardView({
  tasks,
  activeCalendarGenerationId,
  syncSummary,
  onDismissSummary,
  onSelectTask,
  onToggleDone,
  onNavigateWithFilter,
}) {
  const now = useMemo(() => new Date(), [tasks]);

  // Dashboard focuses strictly on the active calendar generation and non-hidden tasks
  const activeTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !isAttendanceLikeTask(t) &&
          !t.hidden &&
          isTaskInActiveCalendar(t, activeCalendarGenerationId)
      ),
    [tasks, activeCalendarGenerationId]
  );

  const stats = useMemo(
    () => computeDashboardStats(activeTasks, now),
    [activeTasks, now]
  );

  const attentionTasks = useMemo(() => {
    return activeTasks
      .filter((t) => {
        if (isSubmittedStatus(t.submissionStatus)) return false;
        const rel = getRelativeDeadlineInfo(t.dueAt, now);
        return rel.isOverdue || rel.isDueSoon24h;
      })
      .sort((a, b) => {
        const da = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
        const db = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
        return da - db;
      });
  }, [activeTasks, now]);

  const upcomingTasks = useMemo(() => {
    return activeTasks
      .filter((t) => {
        if (isSubmittedStatus(t.submissionStatus)) return false;
        if (!t.dueAt) return false;
        return getRelativeDeadlineInfo(t.dueAt, now).diffMs >= 0;
      })
      .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
      .slice(0, 6);
  }, [activeTasks, now]);

  const attentionCard = getDashboardAttentionCard(stats);
  const lastKpiCard = {
    label: attentionCard.label,
    value: attentionCard.value,
    hint: attentionCard.hint,
    variant: attentionCard.variant,
    onClick: () => onNavigateWithFilter({ range: attentionCard.range }),
  };

  const kpiCards = [
    {
      label: 'Deadline Hari Ini',
      value: stats.dueToday,
      hint: 'Tanggal hari ini (WIB)',
      variant: stats.dueToday > 0 ? 'kpi-warning' : '',
      onClick: () => onNavigateWithFilter({ range: 'today' }),
    },
    {
      label: '7 Hari ke Depan',
      value: stats.dueNext7Days,
      hint: 'Belum terkirim di Scalsa',
      variant: stats.dueNext7Days > 0 ? 'kpi-accent' : '',
      onClick: () => onNavigateWithFilter({ range: 'week' }),
    },
    {
      label: 'Belum Dikerjakan',
      value: stats.notStarted,
      hint: 'Status pribadi: Belum mulai',
      variant: '',
      onClick: () => onNavigateWithFilter({ localStatus: LOCAL_STATUS.NOT_STARTED }),
    },
    {
      label: 'Sedang Dikerjakan',
      value: stats.inProgress,
      hint: 'Status pribadi: Progres',
      variant: 'kpi-accent',
      onClick: () => onNavigateWithFilter({ localStatus: LOCAL_STATUS.IN_PROGRESS }),
    },
    {
      label: 'Sudah Terkirim',
      value: stats.submitted,
      hint: 'Terkirim / Dinilai di Scalsa',
      variant: 'kpi-success',
      onClick: () => onNavigateWithFilter({ range: 'submitted' }),
    },
    lastKpiCard,
  ];

  return (
    <div className="stack-md">
      {syncSummary && (
        <SyncSummaryBanner summary={syncSummary} onDismiss={onDismissSummary} />
      )}

      {stats.doneButUnsubmitted > 0 && (
        <div className="notice-banner notice-sample" role="status">
          <div className="notice-banner-left">
            <AlertIcon size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              Ada <strong>{stats.doneButUnsubmitted} tugas</strong> yang berstatus{' '}
              <strong>Selesai dikerjakan</strong> tetapi <strong>belum terkirim di Scalsa</strong>.
              Pastikan file sudah diunggah sebelum deadline.
            </span>
          </div>
          <div className="notice-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateWithFilter({ localStatus: LOCAL_STATUS.DONE })}
            >
              Periksa tugas
            </button>
          </div>
        </div>
      )}

      <section className="kpi-grid" aria-label="Ringkasan jumlah tugas">
        {kpiCards.map((card) => (
          <button
            key={card.label}
            type="button"
            className={`kpi-card ${card.variant}`}
            onClick={card.onClick}
          >
            <span className="kpi-label">{card.label}</span>
            <span className="kpi-value">{card.value}</span>
            <span className="kpi-hint">{card.hint}</span>
          </button>
        ))}
      </section>

      {activeTasks.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <CheckCircleIcon size={28} />
            <h3 className="empty-state-title">
              Belum ada tugas pada kalender aktif
            </h3>
            <p className="empty-state-desc">
              Bila ini awal semester, kondisi kalender kosong adalah hal wajar — tugas akan
              muncul setelah Anda terdaftar di mata kuliah dan dosen membuat aktivitas berdeadline.
              Anda juga dapat mengimpor file .ics atau menambahkan tugas manual.
            </p>
          </div>
        </div>
      ) : (
        <div className="dashboard-grid">
          <section className="card" aria-label="Perlu Perhatian">
            <div className="section-header">
              <div>
                <h3 className="section-title">
                  <AlertIcon size={16} />
                  Perlu Perhatian
                </h3>
                <p className="section-subtitle">
                  Deadline lewat atau kurang dari 24 jam. Konfirmasi status terkirim di Scalsa.
                </p>
              </div>
              <span
                className={`badge ${
                  stats.needsConfirmation > 0 && stats.overdueConfirmed === 0
                    ? 'badge-warning'
                    : 'badge-danger'
                }`}
              >
                {attentionTasks.length} tugas
              </span>
            </div>

            {attentionTasks.length === 0 ? (
              <div className="empty-state">
                <CheckCircleIcon size={24} />
                <p className="empty-state-title">Tidak ada tugas mendesak saat ini</p>
                <p className="empty-state-desc">
                  Semua tugas terlambat atau deadline kurang dari 24 jam sudah terkirim.
                </p>
              </div>
            ) : (
              <div className="task-list">
                {attentionTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    onSelect={onSelectTask}
                    onToggleDone={onToggleDone}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="card" aria-label="Deadline Terdekat">
            <div className="section-header">
              <div>
                <h3 className="section-title">
                  <ClockIcon size={16} />
                  Deadline Terdekat
                </h3>
                <p className="section-subtitle">
                  Diurutkan dari deadline paling dekat (zona waktu Asia/Jakarta)
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigateWithFilter({ sort: 'due_asc' })}
              >
                Lihat semua
              </button>
            </div>

            {upcomingTasks.length === 0 ? (
              <div className="empty-state">
                <ClockIcon size={24} />
                <p className="empty-state-title">Tidak ada deadline mendatang</p>
                <p className="empty-state-desc">
                  Tugas baru dari Scalsa, impor .ics, atau input manual akan muncul di sini.
                </p>
              </div>
            ) : (
              <div className="task-list">
                {upcomingTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    onSelect={onSelectTask}
                    onToggleDone={onToggleDone}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
