// Charts with no rows render bare axes, which reads as "zero" rather than
// "nothing to show". Say what is missing and what would bring data back.
export function ChartEmptyState({ height, message }: { height: number; message: string }) {
  return (
    <div
      className="flex items-center justify-center text-center text-sm text-muted-foreground px-4"
      style={{ height }}
    >
      {message}
    </div>
  );
}
