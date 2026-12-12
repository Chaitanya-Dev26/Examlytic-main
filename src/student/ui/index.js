/*
 * Student UI kit (Phase 0 of the student redesign). Import from here:
 *   import { Button, Card, Banner, StudentShell } from '../student/ui';
 * Styles: theme/tokens.css (the admin's 12 colors), theme/base.css, ui/ui.css,
 * all scoped under .student.
 */
export {
  Button,
  IconButton,
  Spinner,
  Card,
  StatusPill,
  Banner,
  Field,
  EmptyState,
  ErrorState,
} from './primitives.jsx';
export { default as Modal } from './Modal.jsx';
export { default as ConfirmDialog } from './ConfirmDialog.jsx';
export {
  default as StudentShell,
  StudentHeader,
  StudentFooter,
  AccountMenu,
  BrandBlock,
  ExamlyticMark,
} from './StudentShell.jsx';
export { useFocusTrap } from './useFocusTrap.js';
export { cx, toneOf, TONES } from './cx.js';
export { initials, displayName } from './format.js';
