import { useEffect, useId, useRef, type ReactNode } from "react";

/** Text input with its label above, hint and error below, and ARIA wired up. */
export function TextField(props: {
  name: string;
  label: string;
  value: string;
  onChange?: (value: string) => void;
  onBlur?: () => void;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  optionalNote?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  type?: "text" | "email" | "tel";
  inputMode?: "text" | "numeric" | "tel" | "email";
  autoComplete?: string;
  maxLength?: number;
  placeholder?: string;
  /** Identifiers (codes, numbers, emails) should not be autocorrected. */
  identifier?: boolean;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [props.hint ? hintId : "", props.error ? errorId : ""].filter(Boolean).join(" ") || undefined;

  return (
    <div className={`field ${props.className ?? ""}`}>
      <label htmlFor={id}>
        {props.label}
        {props.optionalNote && <span className="optional"> (optional)</span>}
      </label>
      <input
        id={id}
        name={props.name}
        type={props.type ?? "text"}
        inputMode={props.inputMode}
        value={props.value}
        onChange={(event) => props.onChange?.(event.target.value)}
        onBlur={props.onBlur}
        required={props.required}
        readOnly={props.readOnly}
        disabled={props.disabled}
        autoComplete={props.autoComplete}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy}
        {...(props.identifier
          ? { autoCorrect: "off", autoCapitalize: "none", spellCheck: false }
          : {})}
      />
      {props.hint && (
        <p id={hintId} className="hint">
          {props.hint}
        </p>
      )}
      <FieldError id={errorId} message={props.error} />
    </div>
  );
}

export function SelectField(props: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  autoComplete?: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [props.hint ? hintId : "", props.error ? errorId : ""].filter(Boolean).join(" ") || undefined;

  return (
    <div className={`field ${props.className ?? ""}`}>
      <label htmlFor={id}>{props.label}</label>
      <select
        id={id}
        name={props.name}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={props.onBlur}
        required={props.required}
        autoComplete={props.autoComplete}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy}
      >
        {props.children}
      </select>
      {props.hint && (
        <p id={hintId} className="hint">
          {props.hint}
        </p>
      )}
      <FieldError id={errorId} message={props.error} />
    </div>
  );
}

/** Checkbox with its label to the right. */
export function CheckField(props: {
  name: string;
  label: ReactNode;
  checked: boolean;
  onChange?: (checked: boolean) => void;
  error?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="check">
      <input
        id={id}
        name={props.name}
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange?.(event.target.checked)}
        disabled={props.disabled}
        required={props.required}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? errorId : undefined}
      />
      <label htmlFor={id}>{props.label}</label>
      <FieldError id={errorId} message={props.error} />
    </div>
  );
}

export function FieldError(props: { id: string; message?: string }) {
  if (!props.message) return null;
  return (
    <p id={props.id} className="error">
      <span aria-hidden="true">! </span>
      {props.message}
    </p>
  );
}

/** A page-level message. `alert` interrupts a screen reader; `status` waits. */
export function Notice(props: {
  tone: "info" | "error" | "success";
  role?: "alert" | "status";
  children: ReactNode;
}) {
  return (
    <div className={`notice notice-${props.tone}`} role={props.role}>
      {props.children}
    </div>
  );
}

/** Native modal dialog: focus trap, Escape to close, and backdrop for free. */
export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (props.open && !dialog.open) dialog.showModal();
    if (!props.open && dialog.open) dialog.close();
  }, [props.open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        props.onCancel();
      }}
    >
      <h2 id={titleId}>{props.title}</h2>
      <div className="dialog-body">{props.children}</div>
      <div className="dialog-actions">
        <button type="button" className="button button-quiet" onClick={props.onCancel}>
          {props.cancelLabel}
        </button>
        <button
          type="button"
          className={`button ${props.danger ? "button-danger" : "button-primary"}`}
          onClick={props.onConfirm}
          disabled={props.busy}
        >
          {props.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
