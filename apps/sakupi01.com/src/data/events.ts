export interface UpcomingEvent {
  name: string;
  place: string;
  /** Local date of the event, YYYY-MM-DD. Past events are not shown. */
  date: string;
  url: string;
}

/** Add the next talk here; the talks sheet shows only events not yet past. */
export const upcomingEvents: readonly UpcomingEvent[] = [
  {
    name: "Google I/O Extended Tokyo 2026",
    place: "Tokyo, Offline",
    date: "2026-07-11",
    url: "https://gdg-tokyo.connpass.com/event/394136/",
  },
];
