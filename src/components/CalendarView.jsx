import React, { useMemo, useState } from 'react';
import {
  SUBMISSION_STATUS,
  isSubmittedStatus,
} from '../connectors/types';
import { isAttendanceLikeTask } from '../utils/attendance';
import {
  dateKeyToReadableHeader,
  formatWIBMonthYear,
  getCurrentWIBYearMonth,
  getRelativeDeadlineInfo,
  getWIBDateKey,
  getWIBTimeLabel,
} from '../utils/date';
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from './Icons';
import { TaskRow } from './TaskRow';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function buildMonthGridDays(year, monthIndex) {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  // Monday=0 ... Sunday=6
  const startOffset = (firstDay.getUTCDay() + 6) % 7;

  const cells = [];
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  for (let i = 0; i < totalCells; i += 1) {
    const dayNum = i - startOffset + 1;
    const d = new Date(Date.UTC(year, monthIndex, dayNum, 5, 0, 0));
    const dateKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
      2,
      '0'
    )}-${String(d.getUTCDate()).padStart(2, '0')}`;
    cells.push({
      dateKey,
      dayNumber: d.getUTCDate(),
      inCurrentMonth: dayNum >= 1 && dayNum <= daysInMonth,
    });
  }
  return cells;
}

function getPillClass(task) {
  if (isSubmittedStatus(task.submissionStatus)) return 'submitted';
  if (task.submissionStatus === SUBMISSION_STATUS.DRAFT) return 'draft';
  if (getRelativeDeadlineInfo(task.dueAt).isOverdue) return 'overdue';
  return '';
}

export function CalendarView({ tasks, activeTerm, onSelectTask, onToggleDone }) {
  const initialYM = useMemo(() => getCurrentWIBYearMonth(), []);
  const todayKey = useMemo(() => getWIBDateKey(new Date()), []);

  const [viewMode, setViewMode] = useState('month'); // 'month' | 'agenda'
  const [cursor, setCursor] = useState(initialYM);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [includeArchived, setIncludeArchived] = useState(false);

  const visibleTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (isAttendanceLikeTask(t)) return false;
      if (t.hidden) return false;
      if (!includeArchived && (t.archived || t.academicTerm !== activeTerm)) return false;
      return true;
    });
  }, [tasks, activeTerm, includeArchived]);

  const tasksByDateKey = useMemo(() => {
    const map = new Map();
    for (const task of visibleTasks) {
      const key = task.dueAt ? getWIBDateKey(task.dueAt) : 'no-deadline';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(task);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const ta = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
        const tb = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
        return ta - tb;
      });
    }
    return map;
  }, [visibleTasks]);

  const gridCells = useMemo(
    () => buildMonthGridDays(cursor.year, cursor.monthIndex),
    [cursor]
  );

  const selectedDayTasks = tasksByDateKey.get(selectedDateKey) || [];
  const noDeadlineTasks = tasksByDateKey.get('no-deadline') || [];

  const agendaKeys = useMemo(() => {
    return Array.from(tasksByDateKey.keys())
      .filter((k) => k !== 'no-deadline')
      .sort((a, b) => a.localeCompare(b));
  }, [tasksByDateKey]);

  const handlePrevMonth = () => {
    setCursor((prev) =>
      prev.monthIndex === 0
        ? { year: prev.year - 1, monthIndex: 11 }
        : { year: prev.year, monthIndex: prev.monthIndex - 1 }
    );
  };

  const handleNextMonth = () => {
    setCursor((prev) =>
      prev.monthIndex === 11
        ? { year: prev.year + 1, monthIndex: 0 }
        : { year: prev.year, monthIndex: prev.monthIndex + 1 }
    );
  };

  const handleToday = () => {
    setCursor(getCurrentWIBYearMonth());
    setSelectedDateKey(todayKey);
  };

  return (
    <div className="stack-md">
      <div className="card">
        <div className="calendar-toolbar">
          <div className="calendar-nav">
            {viewMode === 'month' && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={handlePrevMonth}
                  aria-label="Bulan sebelumnya"
                >
                  <ChevronLeftIcon size={16} />
                </button>
                <span className="calendar-month-label">
                  {formatWIBMonthYear(cursor.year, cursor.monthIndex)}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={handleNextMonth}
                  aria-label="Bulan berikutnya"
                >
                  <ChevronRightIcon size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleToday}
                >
                  Hari ini
                </button>
              </>
            )}
            {viewMode === 'agenda' && (
              <span className="section-title">
                <CalendarIcon size={16} />
                Daftar Deadline per Tanggal (WIB)
              </span>
            )}
          </div>

          <div className="flex-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
              />
              Sertakan arsip
            </label>

            <div className="segmented" role="tablist" aria-label="Mode tampilan kalender">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'month'}
                className={viewMode === 'month' ? 'active' : ''}
                onClick={() => setViewMode('month')}
              >
                Bulanan
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'agenda'}
                className={viewMode === 'agenda' ? 'active' : ''}
                onClick={() => setViewMode('agenda')}
              >
                Daftar Tanggal
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'month' ? (
          <>
            <div className="calendar-grid" role="grid" aria-label="Kalender deadline bulanan">
              {WEEKDAYS.map((day) => (
                <div key={day} className="calendar-weekday" role="columnheader">
                  {day}
                </div>
              ))}

              {gridCells.map((cell) => {
                const dayTasks = tasksByDateKey.get(cell.dateKey) || [];
                const isToday = cell.dateKey === todayKey;
                const isSelected = cell.dateKey === selectedDateKey;
                return (
                  <div
                    key={cell.dateKey}
                    role="gridcell"
                    tabIndex={0}
                    aria-label={`${cell.dateKey}, ${dayTasks.length} tugas`}
                    aria-selected={isSelected}
                    className={`calendar-cell ${!cell.inCurrentMonth ? 'outside' : ''} ${
                      isToday ? 'today' : ''
                    } ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedDateKey(cell.dateKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedDateKey(cell.dateKey);
                      }
                    }}
                  >
                    <div className="calendar-day-num">
                      <span>{cell.dayNumber}</span>
                      {dayTasks.length > 0 && (
                        <span className="calendar-day-badge">{dayTasks.length}</span>
                      )}
                    </div>

                    {dayTasks.slice(0, 2).map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        className={`calendar-event-pill ${getPillClass(task)}`}
                        title={`${task.title} (${getWIBTimeLabel(task.dueAt)})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTask(task);
                        }}
                      >
                        {task.title}
                      </button>
                    ))}
                    {dayTasks.length > 2 && (
                      <span className="calendar-more">+{dayTasks.length - 2} lagi</span>
                    )}

                    {dayTasks.length > 0 && (
                      <div className="calendar-mobile-dots" aria-hidden="true">
                        {dayTasks.slice(0, 5).map((task) => (
                          <span
                            key={task.id}
                            className={`calendar-dot ${getPillClass(task)}`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="section-header">
              <div>
                <h3 className="section-title">
                  {dateKeyToReadableHeader(selectedDateKey)}
                </h3>
                <p className="section-subtitle">
                  {selectedDayTasks.length} tugas jatuh tempo pada tanggal ini
                </p>
              </div>
            </div>

            {selectedDayTasks.length === 0 ? (
              <div className="empty-state">
                <p className="empty-state-title">Tidak ada deadline pada tanggal ini</p>
                <p className="empty-state-desc">
                  Pilih tanggal lain yang memiliki penanda tugas atau ganti ke tampilan Daftar
                  Tanggal.
                </p>
              </div>
            ) : (
              <div className="task-list">
                {selectedDayTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    onSelect={onSelectTask}
                    onToggleDone={onToggleDone}
                  />
                ))}
              </div>
            )}
          </>
        ) : (
          <div>
            {agendaKeys.length === 0 ? (
              <div className="empty-state">
                <CalendarIcon size={28} />
                <h3 className="empty-state-title">Belum ada deadline terjadwal</h3>
                <p className="empty-state-desc">
                  Tugas dengan tanggal deadline akan otomatis dikelompokkan berdasarkan hari
                  dalam zona waktu Asia/Jakarta.
                </p>
              </div>
            ) : (
              agendaKeys.map((dateKey) => {
                const list = tasksByDateKey.get(dateKey) || [];
                return (
                  <div key={dateKey} className="agenda-group">
                    <div className="agenda-date-header">
                      <span>{dateKeyToReadableHeader(dateKey)}</span>
                      <span className="badge badge-neutral">{list.length} tugas</span>
                    </div>
                    <div className="task-list">
                      {list.map((task) => (
                        <TaskRow
                          key={task.id}
                          task={task}
                          onSelect={onSelectTask}
                          onToggleDone={onToggleDone}
                        />
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {noDeadlineTasks.length > 0 && (
        <div className="card">
          <div className="section-header">
            <div>
              <h3 className="section-title">Tugas Tanpa Deadline</h3>
              <p className="section-subtitle">
                Periksa kembali apakah tugas berikut memiliki tenggat waktu di Scalsa
              </p>
            </div>
            <span className="badge badge-warning">{noDeadlineTasks.length} tugas</span>
          </div>
          <div className="task-list">
            {noDeadlineTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onSelect={onSelectTask}
                onToggleDone={onToggleDone}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
