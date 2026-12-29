import { useId } from 'react';
import { usePasswordPrivacy } from './brand/IrisContext';

interface Props {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  /** Label of the first field ("Password", "New password", …). */
  label?: string;
  /** Shown under the first field. */
  hint?: string;
  /** Both may be left empty (the password is an extra). */
  optional?: boolean;
}

export const PASSWORDS_DIFFER = 'The two passwords are not the same.';

/**
 * A new password typed twice. Only the match is checked here; the hub decides what a valid
 * password is (ADR-0003) and the form shows its message.
 */
export function PasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  label = 'Password',
  hint,
  optional = false,
}: Props) {
  const hintId = useId();
  const privacy1 = usePasswordPrivacy();
  const privacy2 = usePasswordPrivacy();
  return (
    <>
      <label className="field">
        <span>{label}</span>
        <input
          type="password"
          autoComplete="new-password"
          required={!optional}
          maxLength={256}
          value={password}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => onPassword(e.target.value)}
          {...privacy1}
        />
      </label>
      {hint && (
        <small id={hintId} className="field__hint muted small">
          {hint}
        </small>
      )}
      <label className="field">
        <span>Confirm {label.toLowerCase()}</span>
        <input
          type="password"
          autoComplete="new-password"
          required={!optional}
          maxLength={256}
          value={confirm}
          onChange={(e) => onConfirm(e.target.value)}
          {...privacy2}
        />
      </label>
    </>
  );
}
