import { useId, type InputHTMLAttributes } from "react";

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}

export function TextField({ label, hint, error, id, ...props }: Props) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const detail = error ?? hint;
  return (
    <div className="fold-field">
      <label htmlFor={fieldId}>{label}</label>
      <input
        {...props}
        id={fieldId}
        aria-invalid={!!error}
        aria-describedby={detail ? `${fieldId}-detail` : undefined}
      />
      {detail && (
        <p id={`${fieldId}-detail`} className={error ? "field-error" : "field-hint"}>
          {detail}
        </p>
      )}
    </div>
  );
}
