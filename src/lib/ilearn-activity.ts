import type { Activity, HubData } from "./ilearn-hub";

export type Change = { reason: "Added" | "Deadline changed" | "Updated"; time: number };
export type Changes = Record<string, Change>;

export function changesSince(previous: HubData, current: HubData, changes: Changes, time: number) {
  const before = new Map(previous.items.map((item) => [item.id, item]));
  const next: Changes = {};
  for (const item of current.items) {
    const old = before.get(item.id);
    if (!old && !previous.warnings.some((w) => w.includes("assignment")))
      next[item.id] = { reason: "Added", time };
    else if (old && item.due !== old.due) next[item.id] = { reason: "Deadline changed", time };
    else if (old && (item.title !== old.title || item.course !== old.course || item.modified !== old.modified))
      next[item.id] = { reason: "Updated", time };
    else if (changes[item.id]) next[item.id] = changes[item.id];
  }
  return next;
}

export function courseIndex(data: HubData, now: number) {
  const groups = new Map<string, Activity[]>();
  for (const item of data.items) {
    const group = groups.get(item.course) ?? [];
    group.push(item);
    groups.set(item.course, group);
  }
  return data.courses
    .map((course) => {
      const items = groups.get(course.id) ?? [];
      const upcoming = items.filter((a) => a.due >= now).sort((a, b) => a.due - b.due);
      return { ...course, count: items.length, next: upcoming[0], upcoming: upcoming.length };
    })
    .sort((a, b) => (a.next?.due ?? Infinity) - (b.next?.due ?? Infinity) || a.title.localeCompare(b.title));
}

export function schoolUpdates(data: HubData, changes: Changes) {
  const events = data.items.flatMap((item) => {
    const change = changes[item.id];
    const time = change?.time ?? item.modified;
    if (!time) return [];
    return [
      {
        id: "event-" + item.id,
        title: item.title,
        time,
        summary: "",
        url: item.url,
        reason: change?.reason ?? "Updated",
        activity: item,
      },
    ];
  });
  const notices = data.news.map((n) => ({
    ...n,
    id: "notice-" + n.id,
    reason: "School notice",
    activity: undefined,
  }));
  return [...notices, ...events].sort((a, b) => b.time - a.time);
}
