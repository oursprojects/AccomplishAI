import { RouteLoadingStatus } from "./RouteLoadingStatus";

export function PageTransitionLoader({ label = "Loading workspace…" }: { label?: string }) {
  return (
    <div className="route-placeholder" aria-busy="true">
      <div className="route-progress" aria-hidden="true"><i /></div>
      <RouteLoadingStatus label={label} />
      <div className="route-placeholder-lines" aria-hidden="true">
        <span /><span /><span /><span />
      </div>
    </div>
  );
}
