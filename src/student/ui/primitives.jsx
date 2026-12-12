import { useId } from 'react';
import { LuCircleAlert, LuCircleCheck, LuInfo, LuTriangleAlert } from 'react-icons/lu';
import { cx, toneOf } from './cx.js';
import './ui.css';

/**
 * Button. variant: primary | secondary | outline | ghost | danger.
 * size: sm | md | lg. `loading` shows a spinner and disables the button.
 * Pass `as="a"` (with href) for a link styled as a button.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  block = false,
  loading = false,
  as = 'button',
  type,
  className,
  children,
  disabled,
  ...rest
}) {
  const classes = cx(
    'st-btn',
    `st-btn--${variant}`,
    size !== 'md' && `st-btn--${size}`,
    block && 'st-btn--block',
    className
  );
  const body = (
    <>
      {loading && <span className="st-spinner" aria-hidden="true" />}
      {children}
    </>
  );
  if (as === 'a') {
    return (
      <a className={classes} aria-disabled={disabled || loading || undefined} {...rest}>
        {body}
      </a>
    );
  }
  return (
    <button
      type={type || 'button'}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {body}
    </button>
  );
}

/** Square icon-only button; `label` is required (screen readers and tooltip). */
export function IconButton({ label, className, children, ...rest }) {
  return (
    <button type="button" className={cx('st-icon-btn', className)} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Spinner({ label = 'Loading' }) {
  return <span className="st-spinner" role="status" aria-label={label} />;
}

/** White surface with border. `title`/`subtitle`/`actions` render a header row. */
export function Card({ title, subtitle, actions, flush = false, as = 'section', className, children, ...rest }) {
  const Tag = as;
  return (
    <Tag className={cx('st-card', flush && 'st-card--flush', className)} {...rest}>
      {(title || actions) && (
        <div className="st-card__head">
          <div>
            {title && <h2 className="st-h3">{title}</h2>}
            {subtitle && <p className="st-card__sub">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </Tag>
  );
}

/** Small rounded label. tone: neutral | primary | success | warning | danger. */
export function StatusPill({ tone = 'neutral', dot = false, className, children }) {
  return (
    <span className={cx('st-pill', `st-pill--${toneOf(tone)}`, className)}>
      {dot && <span className="st-pill__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

const BANNER_ICONS = {
  neutral: LuInfo,
  primary: LuInfo,
  success: LuCircleCheck,
  warning: LuTriangleAlert,
  danger: LuCircleAlert,
};

/**
 * Inline message. Warnings and errors are announced at once (role="alert"),
 * the rest politely (role="status").
 */
export function Banner({ tone = 'neutral', title, action, className, children }) {
  const t = toneOf(tone);
  const Icon = BANNER_ICONS[t];
  const urgent = t === 'warning' || t === 'danger';
  return (
    <div className={cx('st-banner', `st-banner--${t}`, className)} role={urgent ? 'alert' : 'status'}>
      <Icon aria-hidden="true" />
      <div className="st-banner__body">
        {title && <strong className="st-banner__title">{title}</strong>}
        {children}
      </div>
      {action && <div className="st-banner__action">{action}</div>}
    </div>
  );
}

/**
 * Label + input (or textarea with `multiline`) + hint + error, wired with
 * aria-describedby / aria-invalid so screen readers read the hint and error.
 */
export function Field({ label, hint, error, multiline = false, id, className, ...inputProps }) {
  const autoId = useId();
  const inputId = id || autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const Input = multiline ? 'textarea' : 'input';
  return (
    <div className={cx('st-field', className)}>
      {label && (
        <label className="st-field__label" htmlFor={inputId}>
          {label}
        </label>
      )}
      <Input
        id={inputId}
        className="st-input"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={cx(hintId, errorId) || undefined}
        {...inputProps}
      />
      {hint && (
        <span id={hintId} className="st-field__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="st-field__error">
          {error}
        </span>
      )}
    </div>
  );
}

/** Nothing to show yet: icon, title, text and optional actions. */
export function EmptyState({ icon, title, children, actions, className }) {
  const Icon = icon || LuInfo;
  return (
    <div className={cx('st-state', className)}>
      <span className="st-state__icon" aria-hidden="true">
        <Icon />
      </span>
      {title && <h2 className="st-h3">{title}</h2>}
      {children && <p className="st-state__text">{children}</p>}
      {actions && <div className="st-state__actions">{actions}</div>}
    </div>
  );
}

/** Something failed: same layout as EmptyState in the danger tone, with an optional retry. */
export function ErrorState({ title = 'Something went wrong', children, onRetry, retryLabel = 'Try again', actions, className }) {
  return (
    <div className={cx('st-state', 'st-state--danger', className)} role="alert">
      <span className="st-state__icon" aria-hidden="true">
        <LuCircleAlert />
      </span>
      <h2 className="st-h3">{title}</h2>
      {children && <p className="st-state__text">{children}</p>}
      {(onRetry || actions) && (
        <div className="st-state__actions">
          {onRetry && (
            <Button variant="outline" onClick={onRetry}>
              {retryLabel}
            </Button>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}
