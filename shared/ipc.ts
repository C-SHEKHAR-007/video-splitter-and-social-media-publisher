/** IPC channel names shared by preload and main. */
export const IPC = {
  openFile: 'dialog:open-file',
  probe: 'media:probe',
  spikeExport: 'dev:spike-export',
  spikeProgress: 'dev:spike-progress',
  showInFolder: 'dev:show-in-folder',
} as const
