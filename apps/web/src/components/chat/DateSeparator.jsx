export function DateSeparator({ date, formatDate }) {
  return (
    <div className="flex items-center justify-center py-3">
      <time dateTime={date} className="vx-date">{formatDate ? formatDate(date) : new Date(date).toLocaleDateString()}</time>
    </div>
  );
}
