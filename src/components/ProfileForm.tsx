"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Save } from "lucide-react";
import { updateCalendarDay, type CalendarDay } from "@/lib/internship-calendar";
import { parseJsonResponse } from "@/lib/client-json";
import type { Profile } from "@/lib/supabase/database.types";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { InternshipCalendar } from "./InternshipCalendar";

type EditableProfile = Pick<
  Profile,
  | "name_last_first"
  | "name_first_last"
  | "office"
  | "default_verifier"
  | "default_daily_hours"
  | "internship_start_date"
  | "target_ojt_hours"
> & {
  holiday_mondays: string[];
  calendar_days: CalendarDay[];
};

function deriveSignatureName(lastFirst: string): string {
  const parts = lastFirst
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return "";
  return `${parts.slice(1).join(" ")} ${parts[0]}`.replace(/\s+/g, " ").trim();
}

export function ProfileForm({ initial }: { initial: EditableProfile }) {
  const [form, setForm] = useState<EditableProfile>(initial);
  const [savedBaseline, setSavedBaseline] = useState<EditableProfile>(initial);
  const [saving, setSaving] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const online = useOnline();

  const hasChanges = JSON.stringify(form) !== JSON.stringify(savedBaseline);

  useEffect(() => {
    if (!hasChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasChanges]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasChanges || saving || !online) return;
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await parseJsonResponse<{ profile?: EditableProfile; error?: string }>(res);
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (!res.ok || !json?.profile) {
        throw new Error(json?.error ?? `Failed to save profile (HTTP ${res.status}).`);
      }
      setForm(json.profile);
      setSavedBaseline(json.profile);
      setSessionExpired(false);
      toast.success("Profile and calendar saved. New reports will use these defaults.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-6xl space-y-6 pb-8">
      <div className="workspace-surface flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 sm:p-6">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1F1B16]">
            Profile &amp; Calendar
          </h1>
          <p className="mt-1 text-sm text-[#5E554A]">
            Set your report defaults, internship start date, and calendar.
          </p>
        </div>

        <Button type="submit" variant="accent" size="lg" disabled={saving || !hasChanges || !online} className="self-start sm:self-center shrink-0">
          <Save className="size-4" />
          <span>{saving ? "Saving…" : hasChanges ? "Save Profile" : "Saved"}</span>
        </Button>
      </div>

      {saving && <RequestProgress label="Saving profile…" slowLabel="The server is taking longer than usual to save your profile." />}
      {sessionExpired && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAD39C] bg-[#FDF7E8] p-4">
          <p className="text-sm text-[#6B4E16]">Your session expired. Keep this tab open, sign in again, then select Save Profile.</p>
          <Button asChild variant="outline">
            <Link href="/login?next=%2Fprofile" target="_blank" rel="noopener">Sign in again</Link>
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-5 p-5 sm:p-6 space-y-4">
          <div className="border-b border-[#E6DFD3] pb-3">
            <h2 className="text-sm font-medium text-[#1F1B16]">Intern Identity &amp; Signatories</h2>
            <p className="text-xs text-[#5E554A]">Prefills report headers and verified-by fields on new weeks</p>
          </div>

          <div>
            <label htmlFor="profile-name-last-first" className="block text-xs font-medium text-[#5E554A] mb-1">
              Header name (<span className="font-mono text-[#7B7266]">LASTNAME, FIRSTNAME MI.</span>)
            </label>
            <Input
              id="profile-name-last-first"
              type="text"
              value={form.name_last_first}
              onChange={(e) => setForm({ ...form, name_last_first: e.target.value.toUpperCase() })}
              placeholder="DELA CRUZ, JUAN A."
              className="uppercase"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="profile-name-first-last" className="block text-xs font-medium text-[#5E554A]">
                Signature name (<span className="font-mono text-[#7B7266]">FIRSTNAME MI. LASTNAME</span>)
              </label>
              {form.name_last_first.includes(",") && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const formatted = deriveSignatureName(form.name_last_first).toUpperCase();
                    if (formatted) setForm({ ...form, name_first_last: formatted });
                  }}
                  className="h-6 px-2 text-xs text-[#1E40AF]"
                >
                  <Icons8Icon name="pencil" className="size-3.5" />
                  <span>Auto-fill</span>
                </Button>
              )}
            </div>
            <Input
              id="profile-name-first-last"
              type="text"
              value={form.name_first_last}
              onChange={(e) => setForm({ ...form, name_first_last: e.target.value.toUpperCase() })}
              placeholder="JUAN A. DELA CRUZ"
              className="uppercase"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-office" className="block text-xs font-medium text-[#5E554A] mb-1">
                Default office or company
              </label>
              <Input
                id="profile-office"
                type="text"
                value={form.office}
                onChange={(e) => setForm({ ...form, office: e.target.value })}
                placeholder="DNX"
              />
            </div>

            <div>
              <label htmlFor="profile-daily-hours" className="block text-xs font-medium text-[#5E554A] mb-1">
                Default hours per day
              </label>
              <Input
                id="profile-daily-hours"
                type="number"
                step="0.5"
                min="0"
                max="24"
                value={form.default_daily_hours}
                onChange={(e) => setForm({ ...form, default_daily_hours: Number(e.target.value) })}
                className="tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="profile-default-verifier" className="block text-xs font-medium text-[#5E554A] mb-1">
              Default verified by / supervisor
            </label>
            <Input
              id="profile-default-verifier"
              type="text"
              value={form.default_verifier}
              onChange={(e) => setForm({ ...form, default_verifier: e.target.value.toUpperCase() })}
              placeholder="Optional — leave blank for wet-ink initials"
              className="uppercase"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label htmlFor="profile-target-ojt-hours" className="block text-xs font-medium text-[#5E554A]">
                Required OJT hours target
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {[240, 300, 400, 486, 500].map((hrs) => (
                  <button
                    key={hrs}
                    type="button"
                    disabled={saving}
                    onClick={() => setForm({ ...form, target_ojt_hours: hrs })}
                    className={`rounded-md border px-2 py-0.5 font-mono text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors disabled:pointer-events-none disabled:opacity-50 tabular-nums ${
                      form.target_ojt_hours === hrs
                        ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1E40AF]"
                        : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF]"
                    }`}
                  >
                    {hrs}h
                  </button>
                ))}
              </div>
            </div>
            <Input
              id="profile-target-ojt-hours"
              type="number"
              min={40}
              max={5000}
              value={form.target_ojt_hours}
              onChange={(e) => setForm({ ...form, target_ojt_hours: Number(e.target.value) || 486 })}
              className="tabular-nums"
            />
          </div>
        </Card>

        {/* Internship Start Date Calendar */}
        <Card className="lg:col-span-7 p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DFD3] pb-3">
            <div>
              <label htmlFor="profile-start-date" className="text-sm font-medium text-[#1F1B16] flex items-center gap-2">
                <Icons8Icon name="calendar" className="size-4.5" />
                <span>Internship Start Date (Week 1) &amp; Holidays</span>
              </label>
              <p className="text-xs text-[#5E554A]">
                Set Week 1 Monday and click any week bar to toggle holiday breaks
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Input
                id="profile-start-date"
                type="date"
                value={form.internship_start_date ?? ""}
                onChange={(e) => setForm({ ...form, internship_start_date: e.target.value || null })}
                className="h-9 sm:h-8 w-40 bg-[#F7F4EE] focus:bg-white text-sm sm:text-xs"
              />
              {form.internship_start_date && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => setForm({ ...form, internship_start_date: null })}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-3.5 sm:p-4">
            <InternshipCalendar
              mode="anchor"
              startDateIso={form.internship_start_date}
              holidayMondays={form.holiday_mondays}
              calendarDays={form.calendar_days}
              saving={saving}
              onChangeDay={(date, entry) => {
                setForm((prev) => ({ ...prev, calendar_days: updateCalendarDay(prev.calendar_days, date, entry) }));
                return true;
              }}
              onSaveHolidayWeek={(mondayIso) => {
                setForm((prev) => ({ ...prev, holiday_mondays: [...new Set([...prev.holiday_mondays, mondayIso])].sort() }));
                return true;
              }}
              onRemoveHolidayWeek={(mondayIso) => setForm((prev) => ({
                ...prev,
                holiday_mondays: prev.holiday_mondays.filter((day) => day !== mondayIso),
              }))}
              onSelectAnchor={(iso) => setForm({ ...form, internship_start_date: iso })}
            />
          </div>

          <div className="pt-1 flex justify-end lg:hidden">
            <Button type="submit" variant="accent" size="lg" disabled={saving || !hasChanges || !online} className="w-full sm:w-auto">
              <Save className="size-4" />
              <span>{saving ? "Saving…" : hasChanges ? "Save Profile" : "Saved"}</span>
            </Button>
          </div>
        </Card>
      </div>
    </form>
  );
}
