const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function timezoneOf({ timezone, env = process.env } = {}) {
  const value = timezone || env.TOKOUNT_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); }
  catch { throw new Error(`Invalid IANA timezone: ${value}`); }
  return value;
}

export function civilDate(instant, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(instant);
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(date, count) {
  if (!DATE.test(date)) throw new Error(`Invalid civil date: ${date}`);
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

export function mondayWeek(asOfDate) {
  if (!DATE.test(asOfDate)) throw new Error(`Invalid civil date: ${asOfDate}`);
  const day = new Date(`${asOfDate}T12:00:00Z`).getUTCDay();
  const startDate = addDays(asOfDate, -(day === 0 ? 6 : day - 1));
  return { startDate, endDateExclusive: addDays(startDate, 7) };
}

export function reportPeriods({ now = new Date(), timezone }) {
  const asOfDate = civilDate(now, timezone);
  const currentWeek = mondayWeek(asOfDate);
  const previousWeek = { startDate: addDays(currentWeek.startDate, -7), endDateExclusive: currentWeek.startDate };
  return { asOfDate, currentWeek, previousWeek };
}

export const inPeriod = (date, period) => date >= period.startDate && date < period.endDateExclusive;