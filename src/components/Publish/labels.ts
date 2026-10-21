/** How publishing states read in the app. */
export const STATE_LABEL: Record<string, string> = {
  NEW: 'Not planned',
  READY: 'Ready',
  HELD: 'Held',
  UPLOADING: 'Uploading',
  FINISHING: 'Finishing',
  UPLOADED: 'Prepared',
  PUBLISHING: 'Posting',
  PROCESSING: 'Processing',
  SCHEDULED: 'Scheduled',
  PUBLISHED: 'Live',
  DRAFT: 'Draft',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
}
