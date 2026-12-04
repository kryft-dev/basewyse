import { Button } from "@ui-sdk/react/button";
import type { ReactNode } from "react";

/**
 * Submits through the form, so the fields show their errors, and stays pending while the
 * action runs. An invalid form submits natively, where the form's own handler stops it.
 */
export function SubmitButton({
  children,
  onSubmit,
  className = "btn btn-accent mt-6 w-full",
  disabled = false,
}: {
  children: ReactNode;
  onSubmit: (form: HTMLFormElement) => Promise<void>;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Button
      type="submit"
      className={className}
      disabled={disabled}
      pendingAnnouncement="Working"
      onClick={(event) => {
        const form = event.currentTarget.closest("form");
        if (!form?.checkValidity()) {
          return;
        }
        event.preventDefault();
        return onSubmit(form);
      }}
    >
      <span data-show="pending" className="spinner" aria-hidden="true" />
      {children}
    </Button>
  );
}
