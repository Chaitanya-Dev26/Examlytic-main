import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { LuX } from 'react-icons/lu';
import { useFocusTrap } from './useFocusTrap.js';
import { IconButton } from './primitives.jsx';
import './ui.css';

/**
 * Dialog rendered into <body>. Traps Tab focus, closes on Escape and scrim
 * click (unless `dismissible` is false), and returns focus on close.
 * Put `data-autofocus` on the element that should get focus first.
 */
export default function Modal({
  open,
  onClose,
  title,
  description,
  footer,
  width = 520,
  dismissible = true,
  role = 'dialog',
  children,
}) {
  const panelRef = useRef(null);
  const titleId = useId();
  const descId = useId();
  useFocusTrap(panelRef, open, dismissible ? onClose : null);

  if (!open) return null;
  return createPortal(
    <div className="student st-modal-root">
      <div className="st-modal__scrim" onClick={dismissible ? onClose : undefined} aria-hidden="true" />
      <div
        ref={panelRef}
        className="st-modal__panel"
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        style={{ '--st-modal-w': `${width}px` }}
      >
        <header className="st-modal__head">
          <div>
            <h2 id={titleId} className="st-h3">
              {title}
            </h2>
            {description && (
              <p id={descId} className="st-modal__desc">
                {description}
              </p>
            )}
          </div>
          {dismissible && (
            <IconButton label="Close" onClick={onClose}>
              <LuX />
            </IconButton>
          )}
        </header>
        {children && <div className="st-modal__body">{children}</div>}
        {footer && <footer className="st-modal__foot">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}
