/** IPC channel names shared by preload and main. */
export const IPC = {
  openFile: 'dialog:open-file',
  probe: 'media:probe',
  thumbnail: 'media:thumbnail',
  pickFolder: 'dialog:pick-folder',
  exportExisting: 'export:existing',
  exportSubmit: 'export:submit',
  exportCancel: 'export:cancel',
  exportState: 'export:state',
  exportEvent: 'export:event',
  testFrame: 'export:test-frame',
  openFolder: 'shell:open-folder',
  spikeExport: 'dev:spike-export',
  spikeProgress: 'dev:spike-progress',
  showInFolder: 'dev:show-in-folder',
} as const
