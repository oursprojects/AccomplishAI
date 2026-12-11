import "server-only";

import { z } from "zod";
import { getManilaTodayIso } from "@/lib/admin";
import { PH_INDICATORS, type ReportSourceReply, type ReportSourceRequest } from "@/lib/report-sources-shared";

const weatherAttribution = "Open-Meteo · GeoNames";
const weatherInfo = "https://open-meteo.com/en/docs/historical-weather-api";
const modelDateLimit = 14;
const dayMs = 86_400_000;
const manilaDateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const placesSchema = z.object({ results: z.array(z.object({
  name: z.string(), latitude: z.number(), longitude: z.number(), country_code: z.string(),
  admin1: z.string().optional(), admin2: z.string().optional(),
})).optional() });
const weatherSchema = z.object({ daily: z.object({
  time: z.array(z.iso.date()),
  precipitation_sum: z.array(z.number().nullable()),
  temperature_2m_max: z.array(z.number().nullable()),
}) });
const workSchema = z.object({
  DOI: z.string(), title: z.array(z.string()).optional(),
  author: z.array(z.object({ given: z.string().optional(), family: z.string().optional(), name: z.string().optional() })).optional(),
  published: z.object({ "date-parts": z.array(z.array(z.number().nullable())) }).optional(),
});
const indicatorSchema = z.tuple([z.unknown(), z.array(z.object({ date: z.string(), value: z.number().nullable() })).nullable()]);
const eventCatalogSchema = z.object({ features: z.array(z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/i),
  properties: z.object({ mag: z.number().nullable(), place: z.string().nullable(), time: z.number(), status: z.string() }),
})) });
const commitSchema = z.object({
  sha: z.string().regex(/^[a-f0-9]{40,64}$/i),
  commit: z.object({ message: z.string(), committer: z.object({ date: z.iso.datetime() }).nullable() }),
  author: z.object({ login: z.string() }).nullable(),
});
const issueSchema = z.object({
  title: z.string(), number: z.number().int(), state: z.enum(["open", "closed"]), updated_at: z.iso.datetime(),
  pull_request: z.object({ merged_at: z.iso.datetime().nullable().optional() }).optional(),
  merged_at: z.iso.datetime().nullable().optional(),
});
const doiPattern = /^10\.\d{4,9}\/[\S]+$/i;
const numberFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 1 });

export class ReportSourceError extends Error {
  constructor(message: string, readonly status = 503) { super(message); }
}

async function fetchSource<T>(url: URL, schema: z.ZodType<T>, signal: AbortSignal, revalidate: number): Promise<T | null> {
  const response = await fetch(url, {
    next: { revalidate }, signal, redirect: "error",
    headers: { Accept: "application/json", "User-Agent": "AccomplishAI/1.0 (https://accomplishai.vercel.app)" },
  });
  if (response.status === 404 || response.status === 204 || (url.host === "api.github.com" && response.status === 409)) return null;
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    throw new ReportSourceError("This source has reached its public request limit. Try again later.", 429);
  }
  if (!response.ok) throw new ReportSourceError("This source is unavailable right now. Try again in a moment.");
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new ReportSourceError("The source returned an unexpected response. Try again later.");
  return parsed.data;
}

async function lookupPhilippinePlace(city: string, signal: AbortSignal) {
  const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  geoUrl.search = new URLSearchParams({ name: city, countryCode: "PH", count: "8", language: "en" }).toString();
  const locations = await fetchSource(geoUrl, placesSchema, signal, 604_800);
  const matches = locations?.results?.filter(({ country_code }) => country_code === "PH") ?? [];
  const exact = matches.filter(({ name }) => name.localeCompare(city.split(",")[0].trim(), "en", { sensitivity: "base" }) === 0);
  const candidates = exact.length ? exact : matches;
  if (!candidates.length) return { notice: "No Philippine location matched. Try a nearby city or municipality." };
  if (candidates.length > 1) {
    const examples = [...new Set(candidates.flatMap(({ name, admin1 }) => admin1 ? [`${name}, ${admin1}`] : []))].slice(0, 3);
    if (new Set(candidates.map(({ name, admin1 }) => `${name},${admin1}`)).size > 1) {
      return { notice: examples.length ? `Several locations matched. Try a full city and region, such as ${examples.join(" or ")}.` : "Several locations matched. Try a more specific city or municipality." };
    }
  }
  const place = candidates[0];
  return { place, placeName: [place.name, place.admin2 || place.admin1].filter(Boolean).join(", ") };
}

function reportDateRange(from: string, to: string) {
  if (from > to || Date.parse(to) - Date.parse(from) >= modelDateLimit * dayMs) {
    throw new ReportSourceError("Choose a report period of up to 14 days with the start date first.", 400);
  }
  return { start: new Date(`${from}T00:00:00+08:00`).toISOString(), end: new Date(`${to}T23:59:59.999+08:00`).toISOString() };
}

async function lookupWeather({ city, from, to }: Extract<ReportSourceRequest, { kind: "weather" }>, signal: AbortSignal): Promise<ReportSourceReply> {
  reportDateRange(from, to);
  const today = getManilaTodayIso();
  const yesterday = new Date(Date.parse(today) - dayMs).toISOString().slice(0, 10);
  if (from < "2017-01-01") throw new ReportSourceError("Choose report dates from 2017 or later.", 400);
  if (from >= today) return { items: [], notice: "Weather history is available for completed days. Try this report after the first day ends." };
  const lastDay = to < today ? to : yesterday;
  const { place, placeName, notice } = await lookupPhilippinePlace(city, signal);
  if (!place) return { items: [], notice };
  // Recent model data is available on the forecast host before it reaches the long-term archive.
  const recent = Date.parse(today) - Date.parse(lastDay) <= 7 * dayMs;
  const weatherUrl = new URL(recent ? "https://api.open-meteo.com/v1/forecast" : "https://archive-api.open-meteo.com/v1/archive");
  weatherUrl.search = new URLSearchParams({
    latitude: String(Math.round(place.latitude * 100) / 100), longitude: String(Math.round(place.longitude * 100) / 100), start_date: from, end_date: lastDay,
    daily: "precipitation_sum,temperature_2m_max", timezone: "Asia/Manila",
  }).toString();
  const weather = (await fetchSource(weatherUrl, weatherSchema, signal, 21_600))?.daily;
  const items = weather?.time.flatMap((date, index) => {
    if (date < from || date > lastDay) return [];
    const rain = weather.precipitation_sum[index];
    const maxTemp = weather.temperature_2m_max[index];
    const measures = [rain != null ? `${numberFormat.format(rain)} mm precipitation` : "", maxTemp != null ? `${numberFormat.format(maxTemp)} °C high` : ""].filter(Boolean);
    if (!measures.length) return [];
    const details = measures.join(" · ");
    return [{ id: date, title: `${date} · ${placeName}`, details, source: weatherAttribution, href: recent ? "https://open-meteo.com/en/docs" : weatherInfo,
      note: `Modeled weather in ${placeName} on ${date}: ${measures.join(", ")} (Open-Meteo; location data by GeoNames).` }];
  }) ?? [];
  return { items, notice: items.length ? (to >= today ? "Showing completed days in the report period." : undefined) : "The source has no weather estimates for these dates. Try another report period." };
}

async function lookupResearch(query: string, signal: AbortSignal): Promise<ReportSourceReply> {
  const doi = query.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  const isDoi = doiPattern.test(doi);
  const url = new URL(isDoi ? `https://api.crossref.org/works/${encodeURIComponent(doi)}` : "https://api.crossref.org/works");
  const contact = process.env.CROSSREF_CONTACT_EMAIL?.trim();
  if (contact) url.searchParams.set("mailto", contact);
  if (!isDoi) {
    url.searchParams.set("query.bibliographic", query);
    url.searchParams.set("rows", "5");
    url.searchParams.set("select", "DOI,title,author,published");
  }
  const works = isDoi
    ? [(await fetchSource(url, z.object({ message: workSchema }), signal, 86_400))?.message]
    : (await fetchSource(url, z.object({ message: z.object({ items: z.array(workSchema) }) }), signal, 86_400))?.message.items ?? [];
  const items = works.flatMap((work) => {
    if (!work || !doiPattern.test(work.DOI)) return [];
    const title = work.title?.[0]?.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 240);
    if (!title) return [];
    const firstAuthor = work.author?.[0];
    const author = (firstAuthor?.family || firstAuthor?.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const year = work.published?.["date-parts"][0]?.[0];
    const details = [author && `${author}${(work.author?.length ?? 0) > 1 ? " et al." : ""}`, year, `DOI ${work.DOI}`].filter(Boolean).join(" · ");
    const href = `https://doi.org/${work.DOI.split("/").map(encodeURIComponent).join("/")}`;
    return [{ id: work.DOI, title, details, href, source: "Crossref", note: `Reference: ${title} (${details}). ${href}` }];
  });
  return { items, notice: items.length ? undefined : "No publication matched. Try the exact title, a shorter topic, or a DOI." };
}

async function lookupStatistics({ indicator, year }: Extract<ReportSourceRequest, { kind: "statistics" }>, signal: AbortSignal): Promise<ReportSourceReply> {
  const url = new URL(`https://api.worldbank.org/v2/country/PHL/indicator/${indicator}`);
  // The API's most-recent-nonempty option can ignore a date range. Fetch the bounded annual series for a report year.
  url.search = new URLSearchParams(year ? { format: "json", date: `1960:${year}`, per_page: "150" } : { format: "json", mrnev: "1" }).toString();
  const series = (await fetchSource(url, indicatorSchema, signal, 86_400))?.[1];
  const item = series?.filter(({ value, date }) => value !== null && /^\d{4}$/.test(date) && (!year || Number(date) <= year))
    .sort((left, right) => right.date.localeCompare(left.date))[0];
  if (item?.value == null) return { items: [], notice: "The World Bank has no published figure for this indicator by the selected year." };
  const title = PH_INDICATORS[indicator];
  const value = `${numberFormat.format(item.value)}%`;
  const href = `https://data.worldbank.org/indicator/${indicator}?locations=PH`;
  return { items: [{ id: `${indicator}:${item.date}`, title, details: `Philippines · ${item.date} · ${value}`,
    source: "World Bank Open Data", href, note: `${title} in the Philippines was ${value} in ${item.date} (World Bank Open Data). ${href}` }] };
}

async function lookupEarthquakes({ city, from, to }: Extract<ReportSourceRequest, { kind: "earthquakes" }>, signal: AbortSignal): Promise<ReportSourceReply> {
  const { start, end } = reportDateRange(from, to);
  const now = new Date().toISOString();
  if (start > now) return { items: [], notice: "No recorded events are available for future report dates." };
  const { place, placeName, notice } = await lookupPhilippinePlace(city, signal);
  if (!place) return { items: [], notice };
  const url = new URL("https://earthquake.usgs.gov/fdsnws/event/1/query");
  url.search = new URLSearchParams({
    format: "geojson", starttime: start, endtime: end < now ? end : now, latitude: place.latitude.toFixed(2), longitude: place.longitude.toFixed(2),
    maxradiuskm: "100", minmagnitude: "4.5", eventtype: "earthquake", orderby: "magnitude", limit: "8",
  }).toString();
  // Round an open-ended report to a 15-minute cache window for recent catalog queries.
  if (end > now) url.searchParams.set("endtime", new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString());
  const records = await fetchSource(url, eventCatalogSchema, signal, 900);
  const items = records?.features.flatMap(({ id, properties }) => {
    const { mag, place: eventPlace, time, status } = properties;
    const iso = new Date(time).toISOString();
    if (mag == null || mag < 4.5 || iso < start || iso > end || iso > now) return [];
    const date = manilaDateFormat.format(new Date(time));
    const title = `M${numberFormat.format(mag)} · ${eventPlace || placeName}`;
    const href = `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`;
    return [{ id, title, details: `${date} · Within 100 km of ${placeName}${status === "automatic" ? " · Preliminary" : ""}`,
      source: "U.S. Geological Survey", href, note: `USGS earthquake record on ${date}: ${title}${status === "automatic" ? " (preliminary)" : ""}. ${href}` }];
  }) ?? [];
  return { items, notice: items.length ? undefined : `No magnitude 4.5 or higher events matched within 100 km of ${placeName} for these dates.` };
}

function parseGitHubLink(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.host !== "github.com" || url.username || url.password) return null;
  const match = url.pathname.match(/^\/([a-z\d-]{1,39})\/([a-z\d_.-]{1,100})(?:\/(pull|issues|commit)\/([a-f\d]+))?\/?$/i);
  if (!match) return null;
  const [, owner, repo, type, ref] = match;
  if (type === "commit" ? !/^[a-f0-9]{7,64}$/i.test(ref) : type && !/^[1-9]\d{0,8}$/.test(ref)) return null;
  return { repo: `${owner}/${repo}`, type, ref };
}

async function lookupGitHub({ githubUrl, from, to }: Extract<ReportSourceRequest, { kind: "github" }>, signal: AbortSignal): Promise<ReportSourceReply> {
  const target = parseGitHubLink(githubUrl);
  if (!target) throw new ReportSourceError("Paste a public github.com repository, commit, pull request, or issue link.", 400);
  const { repo, type, ref } = target;
  const base = `https://api.github.com/repos/${repo}`;
  const unavailable = "GitHub could not find a public record for this link. Check the link and repository visibility.";

  if (type === "issues" || type === "pull") {
    const issue = await fetchSource(new URL(`${base}/${type === "pull" ? "pulls" : "issues"}/${ref}`), issueSchema, signal, 1800);
    if (!issue) return { items: [], notice: unavailable };
    const isPull = type === "pull" || Boolean(issue.pull_request);
    const merged = issue.merged_at ?? issue.pull_request?.merged_at;
    const label = isPull ? "pull request" : "issue";
    const status = merged ? "Merged" : issue.state === "open" ? "Open" : "Closed";
    const date = manilaDateFormat.format(new Date(merged || issue.updated_at));
    const title = issue.title.replace(/\s+/g, " ").trim().slice(0, 174);
    const href = `https://github.com/${repo}/${isPull ? "pull" : "issues"}/${issue.number}`;
    const datedStatus = merged ? `merged ${date}` : `${status.toLowerCase()}, updated ${date}`;
    const details = merged ? `${repo} · Merged ${date}` : `${repo} · ${status} · Updated ${date}`;
    return { items: [{ id: href, title, details,
      source: "GitHub", href, note: `Project evidence: GitHub ${label} #${issue.number}, ${title} (${datedStatus}). ${href}` }] };
  }

  const url = new URL(`${base}/commits${ref ? `/${ref}` : ""}`);
  if (!ref) {
    if (!from || !to) throw new ReportSourceError("Set both report dates to find repository activity, or paste a specific GitHub record.", 400);
    const { start, end } = reportDateRange(from, to);
    url.search = new URLSearchParams({ since: start, until: end, per_page: "15" }).toString();
  }
  const response = ref ? await fetchSource(url, commitSchema, signal, 86_400) : await fetchSource(url, z.array(commitSchema), signal, 1800);
  if (!response) return { items: [], notice: unavailable };
  const commits = Array.isArray(response) ? response : [response];
  const items = commits.flatMap(({ sha, commit, author }) => {
    const date = commit.committer && manilaDateFormat.format(new Date(commit.committer.date));
    if (!ref && (!date || (from && date < from) || (to && date > to))) return [];
    const title = commit.message.split(/\r?\n/, 1)[0].trim().slice(0, 174) || `Commit ${sha.slice(0, 7)}`;
    const href = `https://github.com/${repo}/commit/${sha}`;
    const details = [repo, sha.slice(0, 7), author?.login, date].filter(Boolean).join(" · ");
    return [{ id: sha, title, details, source: "GitHub", href, note: `Project evidence: ${title} (GitHub commit ${sha.slice(0, 7)}${date ? `, ${date}` : ""}). ${href}` }];
  });
  return { items, notice: ref ? undefined : items.length ? "Showing up to 15 commits from the default branch during this report period." : "No default-branch commits matched this report period. You can also paste a specific commit or pull request link." };
}

export async function lookupReportSource(request: ReportSourceRequest): Promise<ReportSourceReply> {
  const signal = AbortSignal.timeout(12_000);
  try {
    switch (request.kind) {
      case "weather": return await lookupWeather(request, signal);
      case "research": return await lookupResearch(request.query, signal);
      case "statistics": return await lookupStatistics(request, signal);
      case "earthquakes": return await lookupEarthquakes(request, signal);
      case "github": return await lookupGitHub(request, signal);
    }
  } catch (error) {
    if (error instanceof ReportSourceError) throw error;
    throw new ReportSourceError(signal.aborted ? "This source is taking too long. Try again in a moment." : "Could not reach this source. Check your connection and try again.");
  }
}
