// Public browser entry for the shared play page and the Web preview.
export * from 'qxqy-studio/play/renderer'
export { MAX_PLAYERS } from '../../server/index.js'
export { applyPageBrand } from '../../editor-ui/brand.js'
export { watchTheme, themeSelect } from '../../studio/theme.js'
export { mountCaseControls } from '../../studio/play/case-controls.js'
export { mountProfile } from '../../studio/play/profile-panel.js'
export { inspectionLabel, mountImageInspection } from '../../studio/play/image-inspection.js'
export { mountVideoControls } from '../../studio/play/video-controls.js'
