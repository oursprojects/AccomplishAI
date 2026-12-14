"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Save } from "@/components/icons/UiIcons";
import { updateCalendarDay, type CalendarDay } from "@/lib/internship-calendar";
import { parseJsonResponse } from "@/lib/client-json";
import type { Profile } from "@/lib/supabase/database.types";
import { AppIcon } from "@/components/icons/AppIcon";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { Button } from "@/components/ui/button";
import { PageHeading } from "@/components/ui/page-heading";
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
    <form onSubmit={handleSubmit} className="workspace-page profile-journal">
      <PageHeading
        title="Profile & Calendar"
        description="Set your report defaults and internship schedule."
        actions={
        <Button type="submit" variant="accent" size="lg" disabled={saving || !hasChanges || !online} className="self-start sm:self-center shrink-0">
          <Save className="size-4" />
          <span>{saving ? "Saving…" : hasChanges ? "Save Profile" : "Saved"}</span>
        </Button>
        }
      />

      {saving && <RequestProgress label="Saving profile…" slowLabel="The server is taking longer than usual to save your profile." />}
      {sessionExpired && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-line bg-warning-soft p-4">
          <p className="text-sm text-warning">Your session expired. Keep this tab open, sign in again, then select Save Profile.</p>
          <Button asChild variant="outline">
            <Link href="/login?next=%2Fprofile" target="_blank" rel="noopener">Sign in again</Link>
          </Button>
        </div>
      )}

      <div className="profile-spread grid grid-cols-1 xl:grid-cols-12 gap-7 items-start">
        <section className="workspace-section xl:col-span-5 space-y-4">
          <div>
            <h2 className="workspace-section-heading"><AppIcon name="profile" /> Identity &amp; signatories</h2>
            <p className="text-xs text-secondary-ink">Prefills report headers and verified-by fields on new weeks</p>
          </div>

          <div>
            <label htmlFor="profile-name-last-first" className="block text-xs font-medium text-secondary-ink mb-1">
              Header name (<span className="font-mono text-muted-ink">LASTNAME, FIRSTNAME MI.</span>)
            </label>
            <Input
              id="profile-name-last-first"
              type="text"
              value={form.name_last_first}
              onChange={(e) => setForm({ ...form, name_last_first: e.target.value.toUpperCase() })}
              placeholder="DELA CRUZ, JUAN A."
              className="field-name uppercase"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
              <label htmlFor="profile-name-first-last" className="block text-xs font-medium text-secondary-ink">
                Signature name (<span className="font-mono text-muted-ink">FIRSTNAME MI. LASTNAME</span>)
              </label>
              {form.name_last_first.includes(",") && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const formatted = deriveSignatureName(form.name_last_first).toUpperCase();
                    if (formatted) setForm({ ...form, name_first_last: formatted });
                  }}
                  className="h-6 px-2 text-xs text-brand-strong"
                >
                  <AppIcon name="pencil" className="size-3.5" />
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
              className="field-name uppercase"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-office" className="block text-xs font-medium text-secondary-ink mb-1">
                Default office or company
              </label>
              <Input
                id="profile-office"
                type="text"
                value={form.office}
                onChange={(e) => setForm({ ...form, office: e.target.value })}
                placeholder="DNX"
                className="field-compact"
              />
            </div>

            <div>
              <label htmlFor="profile-daily-hours" className="block text-xs font-medium text-secondary-ink mb-1">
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
                className="field-number"
              />
            </div>
          </div>

          <div>
            <label htmlFor="profile-default-verifier" className="block text-xs font-medium text-secondary-ink mb-1">
              Default verified by / supervisor
            </label>
            <Input
              id="profile-default-verifier"
              type="text"
              value={form.default_verifier}
              onChange={(e) => setForm({ ...form, default_verifier: e.target.value.toUpperCase() })}
              placeholder="Optional"
              className="field-name uppercase"
            />
            <p className="mt-1 text-xs text-secondary-ink">Leave blank for handwritten initials.</p>
          </div>

          <div>
            <div className="space-y-2 mb-2">
              <label htmlFor="profile-target-ojt-hours" className="block text-xs font-medium text-secondary-ink">
                Required OJT hours target
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {[240, 300, 400, 486, 500].map((hrs) => (
                  <button
                    key={hrs}
                    type="button"
                    disabled={saving}
                    onClick={() => setForm({ ...form, target_ojt_hours: hrs })}
                    aria-pressed={form.target_ojt_hours === hrs}
                    className={`min-h-11 border-b-2 px-2.5 text-sm font-medium cursor-pointer transition-colors disabled:pointer-events-none disabled:opacity-50 tabular-nums ${
                      form.target_ojt_hours === hrs
                        ? "border-brand text-brand-strong"
                        : "border-transparent text-secondary-ink hover:text-brand-strong"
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
              required
              value={form.target_ojt_hours || ""}
              onChange={(e) => setForm({ ...form, target_ojt_hours: Number(e.target.value) })}
              className="field-number"
            />
          </div>
        </section>

        {/* Internship Start Date Calendar */}
        <section className="workspace-section xl:col-span-7 space-y-4">
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <div>
              <h2 className="workspace-section-heading"><AppIcon name="calendar" /> Internship schedule</h2>
              <p className="text-xs text-secondary-ink">Set the first Monday, then open Holidays &amp; events to edit individual dates.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="profile-start-date" className="mb-1 block text-sm font-medium text-secondary-ink">Week 1 start</label>
              <Input
                id="profile-start-date"
                type="date"
                value={form.internship_start_date ?? ""}
                onChange={(e) => setForm({ ...form, internship_start_date: e.target.value || null })}
                className="field-compact"
              />
            </div>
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

          <div className="border-t border-line pt-3.5">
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

          <div className="profile-save pt-1 flex flex-wrap items-center justify-end gap-3" data-dirty={hasChanges}>
            {hasChanges && <span className="text-sm text-warning" role="status">Unsaved changes</span>}
            <Button type="submit" variant="accent" disabled={saving || !hasChanges || !online}>
              <Save className="size-4" />
              <span>{saving ? "Saving…" : hasChanges ? "Save Profile" : "Saved"}</span>
            </Button>
          </div>
        </section>
      </div>
    </form>
  );
}
