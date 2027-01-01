"use client";

export function SkeletonBlock({ className = "", lines = 3, variant = "card" }) {
  return (
    <div className={`sfaSkeleton ${className}`.trim()} data-variant={variant} aria-hidden="true">
      {Array.from({ length: lines }).map((_, index) => (
        <span key={`skel-${index}`} className="sfaSkeletonLine" style={{ width: `${92 - index * 12}%` }} />
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6, columns = 5 }) {
  return (
    <div className="sfaSkeletonTable" aria-hidden="true">
      <div className="sfaSkeletonTableHead">
        {Array.from({ length: columns }).map((_, index) => (
          <span key={`head-${index}`} className="sfaSkeletonLine" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={`row-${rowIndex}`} className="sfaSkeletonTableRow">
          {Array.from({ length: columns }).map((_, colIndex) => (
            <span key={`cell-${rowIndex}-${colIndex}`} className="sfaSkeletonLine" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardListSkeleton({ cards = 3 }) {
  return (
    <div className="sfaSkeletonCards" aria-hidden="true">
      {Array.from({ length: cards }).map((_, index) => (
        <SkeletonBlock key={`card-${index}`} variant="card" lines={3} />
      ))}
    </div>
  );
}

export default function SkeletonHandoff({
  loading = false,
  skeleton = null,
  children,
  label = "Loading",
}) {
  return (
    <div className="sfaSkeletonHandoff" data-loading={loading ? "true" : "false"}>
      <div className="sfaSkeletonLayer" aria-hidden={!loading} role={loading ? "status" : undefined} aria-label={loading ? label : undefined}>
        {skeleton}
      </div>
      <div className="sfaContentLayer" aria-hidden={loading}>
        {children}
      </div>
    </div>
  );
}
