import { RequestDetail, type DetailTarget } from "./RequestDetail";

export function DetailDrawer({
  target,
  onClose
}: {
  target: DetailTarget | null;
  onClose: () => void;
}) {
  if (!target) return null;
  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="fixed right-0 top-0 z-50 h-full w-[390px] max-w-[94vw] border-l border-white/[0.08] bg-ink-900/95 shadow-2xl backdrop-blur-2xl animate-slide-in-right">
        <RequestDetail target={target} onClose={onClose} />
      </aside>
    </>
  );
}
