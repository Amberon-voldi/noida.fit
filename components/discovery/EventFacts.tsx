import { CalendarDays, Clock3, Gauge, Ticket } from "lucide-react";

/** An event's key facts in one compact strip: two by two on a phone, one row from 640px. */
export function EventFacts({ date, time, cost, level }: { date: string; time: string; cost: string; level: string }) {
  const facts = [
    { label: "Date", value: date, Icon: CalendarDays },
    { label: "Time · IST", value: time, Icon: Clock3 },
    { label: "Cost", value: cost, Icon: Ticket },
    { label: "Level", value: level, Icon: Gauge },
  ];
  return (
    <dl className="event-facts">
      {facts.map(({ label, value, Icon }) => (
        <div key={label} className="event-fact">
          <Icon className="event-fact-icon" aria-hidden="true" />
          <div className="min-w-0">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}
