export function ReportsSectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-6 py-4">
        <h2 className="text-lg font-semibold text-charcoal">{title}</h2>
      </div>
      {children}
    </div>
  );
}

export function ReportsSectionSkeleton({
  title,
  rows = 4,
  chart = false,
}: {
  title: string;
  rows?: number;
  chart?: boolean;
}) {
  return (
    <ReportsSectionCard title={title}>
      <div className="space-y-4 px-6 py-5 animate-pulse">
        {chart ? (
          <div className="flex h-56 items-end gap-3">
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="flex flex-1 flex-col items-center gap-2">
                <div
                  className="w-full rounded-t bg-gray-200"
                  style={{ height: `${30 + (index % 5) * 20}px` }}
                />
                <div className="h-3 w-10 rounded bg-gray-100" />
              </div>
            ))}
          </div>
        ) : (
          Array.from({ length: rows }).map((_, index) => (
            <div key={index} className="h-10 rounded bg-gray-100" />
          ))
        )}
      </div>
    </ReportsSectionCard>
  );
}

export function ReportsSectionEmpty({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <ReportsSectionCard title={title}>
      <div className="px-6 py-10 text-center text-sm text-gray-inst">{message}</div>
    </ReportsSectionCard>
  );
}

export function ReportsSectionError({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <ReportsSectionCard title={title}>
      <div className="px-6 py-10 text-center text-sm text-red-700">{message}</div>
    </ReportsSectionCard>
  );
}
