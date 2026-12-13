"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { AppIcon } from "./icons/AppIcon";
import { Sticker } from "./Sticker";

const tabs = ["Text", "Shift", "Weekdays", "Dictionary", "Currency"] as const;
const control = "block w-full min-w-0 mt-1 rounded-md border border-control bg-white px-2.5 py-2 text-base text-foreground";
const row = "grid grid-cols-2 gap-3 [&>label]:min-w-0";
const summary = "mt-3 border-t border-line pt-3 text-sm text-secondary-ink";

function TextTools() {
  const [value, set] = useState("");
  const [notice, notify] = useState("");
  function change(next: string) { set(next); notify(""); }
  const lines = value.split("\n").map(l => l.trim().replace(/[ \t]+/g, " ")).filter(Boolean);
  async function copy() {
    try { await navigator.clipboard.writeText(value); notify("Copied"); }
    catch { notify("Select the text and copy it manually."); }
  }
  return <>
    <label>Working notes
      <textarea className={control} rows={5} value={value} onChange={e => change(e.target.value)}
        placeholder="Paste rough notes or a list of tasks…" />
    </label>
    <p className="my-2 text-xs text-secondary-ink">{value.match(/\S+/g)?.length ?? 0} words · {value.length} characters · {lines.length} nonempty lines</p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={!value} variant="outline" onClick={() => change(lines.join("\n"))}>Clean spacing</Button>
      <Button disabled={!value} variant="outline" onClick={() => change([...new Set(lines)].join("\n"))}>Remove repeats</Button>
      <Button disabled={!value} variant="accent" onClick={copy}><AppIcon name="copy" /> Copy</Button>
    </div>
    <p role="status" className={summary}>{notice || "Notes stay here until you close Tools."}</p>
  </>;
}

function Shift() {
  const [start, from] = useState("08:00");
  const [end, to] = useState("17:00");
  const [rest, pause] = useState("60");
  function minutes(t: string) { const [h, m] = t.split(":").map(Number); return h * 60 + m; }
  const overnight = end < start;
  const net = minutes(end) - minutes(start) + (overnight ? 1440 : 0) - Number(rest);
  return <>
    <div className={row}>
      <label>Clock in<input className={control} type="time" value={start} onChange={e => from(e.target.value)} /></label>
      <label>Clock out<input className={control} type="time" value={end} onChange={e => to(e.target.value)} /></label>
      <label>Break in minutes<input className={control} type="number" min="0" value={rest} onChange={e => pause(e.target.value)} /></label>
    </div>
    <p role="status" className={summary}>{!start || !end || start === end ? "Choose different start and end times."
      : !rest || !Number.isInteger(net) || net < 0 || Number(rest) < 0 ? "Use whole minutes within your shift."
      : `${Math.floor(net/60)}h ${net%60}m worked · ${(net/60).toFixed(2)} hours${overnight ? " · overnight" : ""}`}</p>
  </>;
}

function Weekdays() {
  const [start, from] = useState("");
  const [end, to] = useState("");
  const first = Date.parse(start);
  const days = (Date.parse(end) - first) / 86400000 + 1;
  let count = Math.floor(days / 7) * 5;
  for (let i = 0; i < days % 7; i++) {
    const day = (new Date(first).getUTCDay() + i) % 7;
    if (day > 0 && day < 6) count++;
  }
  return <>
    <div className={row}>
      <label>Start date<input className={control} type="date" value={start} onChange={e => from(e.target.value)} /></label>
      <label>End date<input className={control} type="date" min={start} value={end} onChange={e => to(e.target.value)} /></label>
    </div>
    <p role="status" className={summary}>{!Number.isFinite(days) ? "Select both dates to count weekdays."
      : days < 1 ? "Choose an end date on or after the start."
      : `${count} weekdays · ${days - count} weekend days. Both dates included. Holidays count as regular days.`}</p>
  </>;
}

function useLookup<T>() {
  const request = useRef<AbortController | null>(null);
  const [state, set] = useState<{result?: T; message?: string; pending?: boolean}>({});
  useEffect(() => () => request.current?.abort(), []);
  function reset() { request.current?.abort(); request.current = null; set({}); }
  async function run(url: string, parse: (data: unknown) => T | undefined) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    set({pending: true, message:"Looking up…"});
    try {
      const response = await fetch(url, {signal:controller.signal, referrerPolicy:"no-referrer"});
      if (!response.ok && response.status !== 404) throw new Error();
      const result = response.ok ? parse(await response.json()) : undefined;
      if (request.current === controller) set(result ? { result } : { message:"No match. Try a different entry." });
    } catch {
      if (request.current === controller) set({message: navigator.onLine ? "Lookup unavailable. Try again in a moment." : "You’re offline. Reconnect and try again."});
    } finally { clearTimeout(timeout); }
  }
  return { ...state, run, reset };
}

type Definition = { definition: string; example?: string };
function Dictionary() {
  const [word, set] = useState("");
  const lookup = useLookup<Definition>();
  return <form onSubmit={e => {
    e.preventDefault();
    void lookup.run("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(word.trim()), data => {
      const item = Array.isArray(data) && data[0]?.meanings?.[0]?.definitions?.[0];
      if (typeof item?.definition === "string") return {definition:item.definition, example: typeof item.example === "string" ? item.example : undefined};
    });
  }}>
    <label>English word<input className={control} maxLength={60} required pattern="[A-Za-z]+(?:(?:'|-)[A-Za-z]+)*"
      title="Enter a single English word" value={word} placeholder="accomplish" onChange={e => { set(e.target.value); lookup.reset(); }} /></label>
    <p className="my-3 text-xs text-secondary-ink">Sends the word to Free Dictionary API.</p>
    <Button variant="accent" type="submit" disabled={!word.trim() || lookup.pending}>Look up</Button>
    <div role="status" className={summary}>{lookup.message || lookup.result?.definition}
      {lookup.result?.example && <p className="mt-2 italic">{lookup.result.example}</p>}</div>
  </form>;
}

const currencies = ["PHP","USD","SGD","EUR","JPY","GBP","AUD","CAD","KRW","HKD","MYR","THB"];
function Currency() {
  const [base, from] = useState("USD");
  const [quote, to] = useState("PHP");
  const [amount, set] = useState("1");
  const lookup = useLookup<{rate: number; date: string}>();
  const options = currencies.map(c => <option key={c}>{c}</option>);
  return <form onSubmit={e => {
    e.preventDefault();
    void lookup.run(`https://api.frankfurter.dev/v2/rate/${base}/${quote}`, data => {
      const item = data as {rate?: unknown; date?: unknown};
      if (typeof item?.rate === "number" && typeof item.date === "string") return { rate:item.rate, date:item.date };
    });
  }}>
    <label>Amount<input type="number" min="0" max="1000000000000" step="any" required className={control} value={amount} onChange={e => set(e.target.value)} /></label>
    <div className={row + " mt-3"}>
      <label>From<select className={control} value={base} onChange={e => {from(e.target.value); lookup.reset();}}>{options}</select></label>
      <label>To<select className={control} value={quote} onChange={e => {to(e.target.value); lookup.reset();}}>{options}</select></label>
    </div>
    <p className="my-3 text-xs text-secondary-ink">Frankfurter receives the currency pair. Your amount stays here.</p>
    <div className="flex gap-2">
      <Button type="submit" variant="accent" disabled={base === quote || lookup.pending}>Get rate</Button>
      <Button type="button" variant="outline" onClick={() => { from(quote); to(base); lookup.reset(); }}>Swap</Button>
    </div>
    <p role="status" className={summary}>{base === quote ? "Choose two different currencies." : lookup.message ||
      (lookup.result && amount && Number(amount) >= 0 && Number(amount) <= 1e12 && <>
        <strong>{(lookup.result.rate * Number(amount)).toLocaleString("en-PH",{style:"currency", currency:quote})}</strong> · Reference rate on {lookup.result.date}
      </>)}</p>
  </form>;
}

export function WorkspaceTools() {
  const [active, select] = useState<typeof tabs[number]>("Text");
  return <div className="text-sm">
    <div className="mb-4 flex items-center gap-3"><Sticker design="plane" size={56} /><h2 className="text-xl font-semibold">Workspace tools</h2></div>
    <div className="flex flex-wrap gap-x-4 mb-5 border-b border-line">
      {tabs.map(name => <button key={name} type="button" aria-pressed={active === name} onClick={() => select(name)}
        className="min-h-11 border-b-2 border-transparent font-medium text-secondary-ink aria-pressed:border-brand aria-pressed:text-brand-strong">{name}</button>)}
    </div>
    {[TextTools, Shift, Weekdays, Dictionary, Currency].map((Tool,i) =>
      <div key={tabs[i]} hidden={active !== tabs[i]} className="interface-enter"><Tool /></div>)}
  </div>;
}
