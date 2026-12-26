export const SOURCES = {
  SCALSA: 'scalsa',
  CALENDAR: 'calendar',
  MANUAL: 'manual',
};

export const LOCAL_STATUS = {
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  DONE: 'done',
};

export const SUBMISSION_STATUS = {
  NOT_SUBMITTED: 'not_submitted',
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  LATE: 'late',
  GRADED: 'graded',
};

export const SUBMISSION_CONFIRMATION = {
  UNKNOWN: 'unknown',
  CONFIRMED_SUBMITTED: 'confirmed_submitted',
  CONFIRMED_NOT_SUBMITTED: 'confirmed_not_submitted',
};

export const PRIORITY = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
};

export const LOCAL_STATUS_LABELS = {
  [LOCAL_STATUS.NOT_STARTED]: 'Belum mulai',
  [LOCAL_STATUS.IN_PROGRESS]: 'Sedang dikerjakan',
  [LOCAL_STATUS.DONE]: 'Selesai dikerjakan',
};

export const SUBMISSION_STATUS_LABELS = {
  [SUBMISSION_STATUS.NOT_SUBMITTED]: 'Belum terkirim',
  [SUBMISSION_STATUS.DRAFT]: 'Draft',
  [SUBMISSION_STATUS.SUBMITTED]: 'Terkirim',
  [SUBMISSION_STATUS.LATE]: 'Terlambat',
  [SUBMISSION_STATUS.GRADED]: 'Dinilai',
};

export const PRIORITY_LABELS = {
  [PRIORITY.LOW]: 'Rendah',
  [PRIORITY.MEDIUM]: 'Sedang',
  [PRIORITY.HIGH]: 'Tinggi',
};

export const SOURCE_LABELS = {
  [SOURCES.SCALSA]: 'Scalsa',
  [SOURCES.CALENDAR]: 'Kalender',
  [SOURCES.MANUAL]: 'Manual',
};

export const PRIORITY_WEIGHT = {
  [PRIORITY.HIGH]: 3,
  [PRIORITY.MEDIUM]: 2,
  [PRIORITY.LOW]: 1,
};

export const ERROR_CODES = {
  INVALID_ICS_FILE: 'INVALID_ICS_FILE',
  EMPTY_FILE: 'EMPTY_FILE',
};

export class ScalsaConnectorError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'ScalsaConnectorError';
    this.code = code;
    this.details = details;
  }
}

export function isSubmittedStatus(submissionStatus) {
  return (
    submissionStatus === SUBMISSION_STATUS.SUBMITTED ||
    submissionStatus === SUBMISSION_STATUS.GRADED
  );
}

export function isDoneLocallyButUnsubmitted(assignment) {
  return (
    assignment?.localStatus === LOCAL_STATUS.DONE &&
    !isSubmittedStatus(assignment?.submissionStatus)
  );
}
