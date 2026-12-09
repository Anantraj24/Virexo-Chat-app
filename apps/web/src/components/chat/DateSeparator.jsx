export function DateSeparator({ date, formatDate }) {
  return <div className="vx-date-divider"><time dateTime={date}>{formatDate(date)}</time></div>;
}
