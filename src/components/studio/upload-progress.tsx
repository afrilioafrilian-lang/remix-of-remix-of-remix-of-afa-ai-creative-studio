import { useStudio } from "./store";
import { useI18n } from "@/lib/i18n";

// Covers a file's thumbnail while it uploads; renders nothing once the file is ready. The parent must be positioned.
export function UploadProgress({ id }: { id: string }) {
  const { uploads } = useStudio();
  const { t, n } = useI18n();
  const state = uploads[id];
  if (state === undefined) return null;
  if (state === "failed") return <div role="alert" className="absolute inset-0 grid place-items-center bg-background/85 p-1 text-center text-[11px] font-medium text-destructive">{t("upload_failed")}</div>;
  return (
    <div role="progressbar" aria-label={t("uploading")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={state} className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-background/75 px-2">
      <span dir="ltr" className="text-xs font-semibold tabular-nums">{n(state)}%</span>
      <span className="h-1 w-full max-w-24 overflow-hidden rounded-full bg-secondary"><span className="block h-full bg-primary transition-[width]" style={{ width: `${state}%` }} /></span>
    </div>
  );
}
