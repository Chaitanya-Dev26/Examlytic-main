import Modal from './Modal.jsx';
import { Button } from './primitives.jsx';

/**
 * In-page replacement for window.confirm(). Unlike the browser's dialog it
 * doesn't take the page out of fullscreen, so it can be used during an exam.
 * The safe choice (Cancel) gets focus first.
 */
export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onCancel}
      dismissible={!busy}
      title={title}
      role="alertdialog"
      width={460}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy} data-autofocus>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
