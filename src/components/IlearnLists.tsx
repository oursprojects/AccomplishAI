"use client";

import { useState } from "react";
import { courseIndex, schoolUpdates, type Changes } from "@/lib/ilearn-activity";
import { manilaDate, type HubData } from "@/lib/ilearn-hub";
import { AppIcon } from "./icons/AppIcon";

const searchField = "min-h-11 w-full min-w-0 rounded-ui border border-control bg-white px-3 text-base sm:max-w-60";
const action = "inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand hover:underline";

export function CourseList({ data, now, open }: { data: HubData; now: number; open: (course: string) => void }) {
  const [query, setQuery] = useState("");
  const courses = courseIndex(data, now).filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section aria-label="Course list">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          {data.source === "calendar" ? "Calendar groups" : "My courses"}{" "}
          <span className="text-base font-medium text-secondary-ink">{courses.length}</span>
        </h2>
        <input
          type="search"
          className={searchField}
          placeholder="Find a course"
          aria-label="Find a course"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {data.source === "calendar" && (
        <p className="mb-4 text-secondary-ink">
          Grouped by the course labels in your calendar. Courses without events in the shared dates won’t appear.
        </p>
      )}
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_10rem] gap-5 border-b border-control px-3 py-2 text-xs font-semibold text-secondary-ink md:grid">
        <span>Course</span>
        <span>Next activity</span>
        <span>Manila time</span>
      </div>
      {courses.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => open(c.id)}
          className="grid w-full gap-1.5 border-b border-line px-1 py-4 text-left hover:bg-inset focus-visible:bg-brand-soft md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_10rem] md:items-center md:gap-5 md:px-3"
        >
          <span className="flex items-center gap-3">
            <AppIcon name="folder" className="size-5 text-brand" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-brand-strong">{c.title}</span>
              <span className="text-xs text-secondary-ink">
                {c.upcoming} upcoming · {c.count} total
              </span>
            </span>
          </span>
          <span className="pl-8 font-medium md:pl-0">{c.next?.title ?? "No upcoming dates"}</span>
          <span className="pl-8 text-sm text-secondary-ink md:pl-0">
            {c.next ? manilaDate(c.next.due) : "View course"}
          </span>
        </button>
      ))}
      {!courses.length && (
        <div className="py-6">
          <p>
            {query
              ? "No course matches your search."
              : data.source === "calendar"
                ? "No events in this calendar range. Try exporting a longer range."
                : "iLearn returned no enrolled courses."}
          </p>
          {query && (
            <button className={action} onClick={() => setQuery("")}>
              Clear search
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function UpdateList({
  data,
  changes,
  open,
}: {
  data: HubData;
  changes: Changes;
  open: (course: string, title: string) => void;
}) {
  const updates = schoolUpdates(data, changes);
  return (
    <section aria-label="Latest updates">
      <h2 className="text-xl font-semibold">Latest updates</h2>
      <p className="mt-1 mb-3 text-secondary-ink">
        {data.source === "browser"
          ? "Recent notices shared by iLearn during this import."
          : data.source === "account"
            ? "School notices and assignment changes."
            : "Changes in your calendar while this page is open, plus any update dates shared by iLearn."}
      </p>
      {updates.map((n) => (
        <article key={n.id} className="grid gap-2 border-t border-line py-4 md:grid-cols-[11rem_minmax(0,1fr)]">
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs md:block">
            <span className="font-semibold text-positive">{n.reason}</span>
            <span className="block text-secondary-ink md:mt-1">{manilaDate(n.time)}</span>
          </div>
          <div>
            <h3 className="text-base font-semibold">{n.title}</h3>
            {n.summary && n.summary !== n.title && <p className="mt-1 text-secondary-ink">{n.summary}</p>}
            {n.activity && (
              <p className="mt-1 text-secondary-ink">
                {data.courses.find((c) => c.id === n.activity?.course)?.title}
                {n.activity.due > 0 && " · " + manilaDate(n.activity.due)}
              </p>
            )}
            {n.activity ? (
              <button className={action} onClick={() => open(n.activity.course, n.title)}>
                View in agenda
              </button>
            ) : (
              <a className={action} href={n.url} target="_blank" rel="noreferrer">
                Read on iLearn <AppIcon name="external-link" />
              </a>
            )}
          </div>
        </article>
      ))}
      {!updates.length && (
        <p className="border-t border-line py-5">No updates yet. Open Agenda to see upcoming dates.</p>
      )}
    </section>
  );
}
