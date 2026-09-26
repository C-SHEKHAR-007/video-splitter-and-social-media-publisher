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
  encoders: 'export:encoders',
  outputInfo: 'export:output-info',
  openFolder: 'shell:open-folder',
} as const
