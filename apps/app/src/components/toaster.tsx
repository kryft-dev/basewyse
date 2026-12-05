import { Toast, ToastAction, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/react/toast";

export { toast } from "@ui-sdk/react/toast";

/**
 * Where toasts show: a glass card at the foot of the page, with its action as a pill. `toast()`
 * from this module adds one from anywhere. The shell places this once.
 */
export function Toaster() {
  return (
    <ToastRegion
      side="bottom"
      align="center"
      maxVisible={3}
      aria-label="Notifications"
      className="toast-region"
    >
      {() => (
        <Toast className="glass glass-card flex items-center gap-3 !bg-[var(--bw-glass-solid)] py-2.5 pr-2.5 pl-4">
          <div className="min-w-0 flex-1">
            <ToastTitle className="m-0 text-[14px] font-semibold" />
            <ToastDescription className="m-0 truncate text-[13px] text-muted" />
          </div>
          <ToastAction className="btn btn-glass btn-small" />
        </Toast>
      )}
    </ToastRegion>
  );
}
