import type { ButtonHTMLAttributes } from "react";
import progress from "../assets/fold/67575.svg";
import secondaryProgress from "../assets/fold/f6028.svg";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger";
  loading?: boolean;
}

export function Button({
  variant = "primary",
  loading = false,
  className = "",
  disabled,
  children,
  type = "button",
  ...props
}: Props) {
  return (
    <button
      {...props}
      // The type prop defaults to button. Submit call sites pass type="submit".
      // oxlint-disable-next-line react/button-has-type
      type={type}
      className={`fold-button fold-button-${variant} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading}
    >
      {loading && (
        <img
          className="button-progress"
          src={variant === "primary" ? progress : secondaryProgress}
          alt=""
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  );
}
