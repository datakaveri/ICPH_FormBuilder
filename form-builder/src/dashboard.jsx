import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, CheckCircle2, CircleHelp, ClipboardList, Clock, FileText, Flag, FolderOpen, RefreshCw, Users, X
} from "lucide-react";
import { CountUp, EmptyArt } from "./motion.jsx";
import "./dashboard.css";

// Overview dashboard for admins (every project) and study leads (their own
// projects). Every chart is clickable: choosing a bar narrows the whole page to
// it, and the table at the bottom shows the next level of detail.
//
// Wording rule for this file: plain words a new person can follow. "Response"
// means one filled-in form. Technical words (entry, submission, workspace) are
// not shown to people.

const RANGES = [
  { id: "7", label: "Last 7 days", days: 7, phrase: "in the last 7 days" },
  { id: "30", label: "Last 30 days", days: 30, phrase: "in the last 30 days" },
  { id: "90", label: "Last 90 days", days: 90, phrase: "in the last 90 days" },
  { id: "all", label: "All time", days: 0, phrase: "so far" }
];

const STATUS_HELP = {
  "Not started": "No forms have been created yet.",
  "In progress": "Forms are being built. None are live yet.",
  "Partly published": "Some forms are live and some are still being built.",
  Published: "Every form is live. Field agents can fill them in."
};

const EMPTY_FILTERS = { lead: null, project: null, form: null, agent: null, bucket: null };
const TIMEZONE = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
})();

// ---- small helpers ---------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDay = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (date, n) => { const copy = new Date(date); copy.setDate(copy.getDate() + n); return copy; };
const shortDate = (date) => date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
const longDate = (date) => date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const number = (value) => Number(value || 0).toLocaleString();
const plural = (count, one, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;

function timeAgo(value) {
  if (!value) return "No responses yet";
  const then = new Date(value);
  const days = Math.floor((Date.now() - then.getTime()) / 86400000);
  if (days < 1) {
    const hours = Math.floor((Date.now() - then.getTime()) / 3600000);
    return hours < 1 ? "Less than an hour ago" : `${plural(hours, "hour")} ago`;
  }
  if (days === 1) return "Yesterday";
  if (days < 31) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function rangeDates(rangeId) {
  const range = RANGES.find((item) => item.id === rangeId) || RANGES[1];
  if (!range.days) return { rangeFrom: "", rangeTo: "" };
  const today = new Date();
  return { rangeFrom: dayKey(addDays(today, -(range.days - 1))), rangeTo: dayKey(today) };
}

// Round a chart maximum up to 1, 2, 5 or 10 times a power of ten.
function niceMax(value) {
  if (value <= 4) return Math.max(value, 4);
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) if (value <= step * power) return step * power;
  return value;
}

// Fills in days with no responses, and groups into weeks when there are many days.
function buildBuckets(rows, rangeFrom, rangeTo) {
  const counts = new Map(rows.map((row) => [row.day, row.responses]));
  const keys = [...counts.keys()].sort();
  const first = rangeFrom ? parseDay(rangeFrom) : keys.length ? parseDay(keys[0]) : null;
  const last = rangeTo ? parseDay(rangeTo) : keys.length ? parseDay(keys[keys.length - 1]) : null;
  if (!first || !last) return { buckets: [], unit: "day" };
  const days = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(dayKey(d));
  if (days.length <= 92) {
    return {
      unit: "day",
      buckets: days.map((key) => ({
        from: key, to: key, value: counts.get(key) || 0,
        label: longDate(parseDay(key)), phrase: `on ${longDate(parseDay(key))}`, short: shortDate(parseDay(key))
      }))
    };
  }
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) {
    const slice = days.slice(i, i + 7);
    weeks.push({
      from: slice[0], to: slice[slice.length - 1],
      value: slice.reduce((sum, key) => sum + (counts.get(key) || 0), 0),
      label: `Week of ${longDate(parseDay(slice[0]))}`, phrase: `in the week of ${longDate(parseDay(slice[0]))}`, short: shortDate(parseDay(slice[0]))
    });
  }
  return { unit: "week", buckets: weeks };
}

// ---- main component --------------------------------------------------------

export function OverviewDashboard({ role, requestJson }) {
  const isAdmin = role === "admin";
  const [range, setRange] = useState("30");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [data, setData] = useState(null);
  const [status, setStatus] = useState({ kind: "busy", message: "" });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [tab, setTab] = useState("projects");
  const [helpOpen, setHelpOpen] = useState(false);
  const [tip, setTip] = useState(null);
  const requestId = useRef(0);
  const detailsRef = useRef(null);
  const reviewRef = useRef(null);

  const { rangeFrom, rangeTo } = useMemo(() => rangeDates(range), [range]);
  const anyFilter = Boolean(filters.lead || filters.project || filters.form || filters.agent || filters.bucket);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setStatus((current) => ({ kind: "busy", message: current.message }));
    const params = new URLSearchParams({ tz: TIMEZONE });
    if (rangeFrom) { params.set("rangeFrom", rangeFrom); params.set("rangeTo", rangeTo); }
    const from = filters.bucket?.from || rangeFrom;
    const to = filters.bucket?.to || rangeTo;
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    for (const key of ["lead", "project", "form", "agent"]) if (filters[key]) params.set(key, filters[key].id);
    try {
      const next = await requestJson(`/api/dashboard?${params}`);
      if (id !== requestId.current) return;
      setData(next);
      setUpdatedAt(new Date());
      setStatus({ kind: "ok", message: "" });
    } catch (error) {
      if (id !== requestId.current) return;
      setStatus({ kind: "error", message: error.message || "The overview could not be loaded." });
    }
  }, [filters, rangeFrom, rangeTo, requestJson]);

  useEffect(() => { void load(); }, [load]);

  // ---- choosing things on charts -------------------------------------------
  const choose = useCallback((kind, item) => {
    setFilters((current) => {
      if (current[kind]?.id === item.id) {
        // Clicking the chosen item again clears it, and anything beneath it.
        const next = { ...current, [kind]: null };
        if (kind === "lead") { next.project = null; next.form = null; }
        if (kind === "project") next.form = null;
        return next;
      }
      const next = { ...current, [kind]: { id: item.id, name: item.name } };
      if (kind === "lead") { next.project = null; next.form = null; }
      if (kind === "project") {
        next.form = null;
        if (item.leadId) next.lead = { id: item.leadId, name: item.leadName || "Study lead" };
      }
      if (kind === "form" && item.projectId) next.project = { id: item.projectId, name: item.projectName };
      return next;
    });
  }, []);
  const clearFilter = (kind) => setFilters((current) => {
    const next = { ...current, [kind]: null };
    if (kind === "lead") { next.project = null; next.form = null; }
    if (kind === "project") next.form = null;
    return next;
  });
  const chooseBucket = useCallback((bucket) => {
    setFilters((current) => ({
      ...current,
      bucket: current.bucket?.from === bucket.from && current.bucket?.to === bucket.to ? null : { from: bucket.from, to: bucket.to, label: bucket.label, phrase: bucket.phrase }
    }));
  }, []);
  const changeRange = (id) => { setRange(id); setFilters((current) => ({ ...current, bucket: null })); };
  const scrollTo = (ref, nextTab) => {
    if (nextTab) setTab(nextTab);
    requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  // ---- derived -------------------------------------------------------------
  const totals = data?.totals;
  const buckets = useMemo(() => buildBuckets(data?.byDay || [], rangeFrom, rangeTo), [data?.byDay, rangeFrom, rangeTo]);
  const periodLabel = filters.bucket ? filters.bucket.phrase : (RANGES.find((item) => item.id === range)?.phrase || "");
  const sortByResponses = (rows) => [...(rows || [])].sort((a, b) => b.responses - a.responses || String(a.name).localeCompare(String(b.name)));
  const projects = useMemo(() => sortByResponses(data?.byProject), [data?.byProject]);
  const forms = useMemo(() => sortByResponses(data?.byForm), [data?.byForm]);
  const agents = useMemo(() => sortByResponses((data?.byAgent || []).map((row) => ({ ...row, name: row.name || "Unnamed account" }))), [data?.byAgent]);
  const leads = useMemo(() => sortByResponses((data?.byLead || []).map((row) => ({ ...row, name: row.name || "Not assigned" }))), [data?.byLead]);

  const attention = useMemo(() => {
    if (!data) return [];
    const items = [];
    if (totals.flagged > 0) {
      items.push({ key: "review", tone: "warn", text: `${plural(totals.flagged, "response")} marked for review by a field agent`, action: "See them", onClick: () => scrollTo(reviewRef) });
    }
    const quietForms = forms.filter((form) => form.published && form.responses === 0).length;
    if (quietForms) {
      items.push({ key: "quiet-forms", tone: "info", text: `${plural(quietForms, "live form")} with no responses ${periodLabel}`, action: "See forms", onClick: () => scrollTo(detailsRef, "forms") });
    }
    const quietAgents = agents.filter((agent) => agent.responses === 0).length;
    if (quietAgents) {
      items.push({ key: "quiet-agents", tone: "info", text: `${plural(quietAgents, "field agent")} with access but no responses ${periodLabel}`, action: "See field agents", onClick: () => scrollTo(detailsRef, "agents") });
    }
    const notStarted = projects.filter((project) => project.status === "Not started").length;
    if (notStarted) {
      items.push({ key: "not-started", tone: "info", text: `${plural(notStarted, "project")} with no forms yet`, action: "See projects", onClick: () => scrollTo(detailsRef, "projects") });
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, forms, agents, projects, periodLabel]);

  const busy = status.kind === "busy";
  const showLeads = isAdmin || leads.length > 1;

  return (
    <div className="ov" onPointerLeave={() => setTip(null)}>
      <div className="ov-heading">
        <div>
          <span className="eyebrow">{isAdmin ? "ICPH · ADMIN" : "ICPH · YOUR PROJECTS"}</span>
          <h1>{isAdmin ? "Overview of all projects" : "Overview of your projects"}</h1>
          <p>
            See how data collection is going. <strong>Click any bar, name or day</strong> to zoom in. Every number on the page then follows your choice.
          </p>
          <p className="ov-scope">
            {isAdmin
              ? "You are an admin, so this page shows every study lead’s projects. Use “Responses by study lead” to look at one lead at a time."
              : "This page only shows your own projects, and the projects you were given access to. Other study leads’ projects are never shown."}
          </p>
        </div>
        <div className="ov-heading-actions">
          <button type="button" className="secondary small" onClick={() => setHelpOpen(true)}><CircleHelp size={15} /> How to read this page</button>
          <button type="button" className="secondary small" onClick={() => void load()} disabled={busy}><RefreshCw size={15} className={busy ? "ov-spin" : ""} /> Refresh</button>
        </div>
      </div>

      {/* One row of controls above everything it changes. */}
      <div className="ov-filters" role="group" aria-label="Choose what to show">
        <div className="ov-range" role="group" aria-label="Time period">
          {RANGES.map((item) => (
            <button key={item.id} type="button" className={range === item.id ? "active" : ""} aria-pressed={range === item.id} onClick={() => changeRange(item.id)}>{item.label}</button>
          ))}
        </div>
        <div className="ov-chips" aria-live="polite">
          {anyFilter ? (
            <>
              <span className="ov-chips-label">Showing only:</span>
              {filters.lead ? <Chip label="Study lead" value={filters.lead.name} onClear={() => clearFilter("lead")} /> : null}
              {filters.project ? <Chip label="Project" value={filters.project.name} onClear={() => clearFilter("project")} /> : null}
              {filters.form ? <Chip label="Form" value={filters.form.name} onClear={() => clearFilter("form")} /> : null}
              {filters.agent ? <Chip label="Field agent" value={filters.agent.name} onClear={() => clearFilter("agent")} /> : null}
              {filters.bucket ? <Chip label="Date" value={filters.bucket.label} onClear={() => setFilters((current) => ({ ...current, bucket: null }))} /> : null}
              <button type="button" className="ov-clear" onClick={() => setFilters(EMPTY_FILTERS)}>Clear all</button>
            </>
          ) : <span className="ov-chips-hint">Showing everything. Click a bar below to focus on one project, form, field agent or day.</span>}
        </div>
      </div>

      {status.kind === "error" ? (
        <div className="status-line error ov-error"><AlertCircle size={16} /><span>{status.message}</span><button type="button" className="secondary small" onClick={() => void load()}>Try again</button></div>
      ) : null}

      {!data && status.kind !== "error" ? (
        <div className="ov-skeleton" role="status" aria-label="Loading the overview">
          <div className="ov-skel-row">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="ov-skel ov-skel-tile" />)}</div>
          <span className="ov-skel ov-skel-card" />
          <div className="ov-skel-row two"><span className="ov-skel ov-skel-card short" /><span className="ov-skel ov-skel-card short" /></div>
        </div>
      ) : null}

      {data ? (
        <div className={`ov-body ${busy ? "ov-stale" : ""}`} aria-busy={busy}>
          <section className="ov-kpis" aria-label={`Totals ${periodLabel}`}>
            <Kpi icon={<ClipboardList size={18} />} label="Responses collected" value={number(totals.responses)} help={`Forms filled in and sent, ${periodLabel}.`} />
            <Kpi icon={<Users size={18} />} label="Field agents who sent responses" value={number(totals.activeAgents)} help="Field agents are the people who collect the answers." />
            <Kpi icon={<FolderOpen size={18} />} label="Projects" value={number(totals.projects)} help={`${plural(totals.forms, "form")} in total, ${number(totals.publishedForms)} live.`} />
            <Kpi icon={<Flag size={18} />} label="Marked for review" value={number(totals.flagged)} tone={totals.flagged ? "warn" : ""} help="A field agent asked for a second look at these." />
            <Kpi icon={<Clock size={18} />} label="Saved to finish later" value={number(totals.unfinished)} help="Half-filled responses that have not been sent yet. Shows the situation right now." />
          </section>

          <section className="ov-card ov-attention" aria-labelledby="ov-attention-title">
            <h2 id="ov-attention-title">What needs your attention</h2>
            {attention.length ? (
              <ul>{attention.map((item) => (
                <li key={item.key} className={`ov-tone-${item.tone}`}>
                  {item.tone === "warn" ? <Flag size={16} /> : <AlertCircle size={16} />}
                  <span>{item.text}</span>
                  <button type="button" className="ov-link" onClick={item.onClick}>{item.action}</button>
                </li>
              ))}</ul>
            ) : <p className="ov-ok"><CheckCircle2 size={16} /> Nothing needs attention {periodLabel}.</p>}
          </section>

          <section className="ov-card" aria-labelledby="ov-trend-title">
            <div className="ov-card-head">
              <div>
                <h2 id="ov-trend-title">Responses over time</h2>
                <p>How many responses were collected each {buckets.unit}. Click a bar to see only that {buckets.unit}.</p>
              </div>
              <strong className="ov-card-total">{number(buckets.buckets.reduce((sum, b) => sum + b.value, 0))}<small> in this chart</small></strong>
            </div>
            <TrendChart buckets={buckets.buckets} unit={buckets.unit} selected={filters.bucket} onChoose={chooseBucket} setTip={setTip} />
          </section>

          <div className="ov-grid">
            <RankCard
              title="Responses by project" hint={isAdmin ? "How many responses each project has received, across all study leads. Click one to focus on it." : "How many responses each of your projects has received. Click one to focus on it."}
              rows={projects} selectedId={filters.project?.id} anyOtherFilter={anyFilter && !filters.project}
              onChoose={(row) => choose("project", row)}
              sub={(row) => `${plural(row.forms, "form")} · ${row.status}`}
            />
            <RankCard
              title="Responses by form" hint="A form is one set of questions that field agents fill in. This shows how many responses each form has received. Click one to focus on it."
              rows={forms} selectedId={filters.form?.id} anyOtherFilter={anyFilter && !filters.form}
              onChoose={(row) => choose("form", row)}
              sub={(row) => `${row.projectName}${row.published ? "" : " · Not live yet"}`}
            />
            <RankCard
              title="Responses by field agent" hint={isAdmin ? "Each field agent, and how many responses they sent. Click a person to see only their work." : "The field agents on your projects, and how many responses each one sent. Click a person to see only their work."}
              rows={agents} selectedId={filters.agent?.id} anyOtherFilter={anyFilter && !filters.agent}
              onChoose={(row) => choose("agent", row)}
              sub={(row) => `${plural(row.forms, "form")} · last response ${timeAgo(row.lastResponseAt).toLowerCase()}`}
            />
            {showLeads ? (
              <RankCard
                title="Responses by study lead" hint="A study lead builds the forms and runs a project. Click one to see their projects."
                rows={leads} selectedId={filters.lead?.id} anyOtherFilter={anyFilter && !filters.lead}
                onChoose={(row) => choose("lead", row)}
                sub={(row) => `${plural(row.projects, "project")} · ${plural(row.forms, "form")}`}
              />
            ) : null}
          </div>

          <section className="ov-card ov-details" ref={detailsRef} aria-labelledby="ov-details-title">
            <div className="ov-card-head">
              <div>
                <h2 id="ov-details-title">Full details</h2>
                <p>The same numbers as the charts, as a table. Click a row to focus on it.</p>
              </div>
            </div>
            <div className="ov-tabs" role="tablist" aria-label="Table to show">
              {[["projects", "Projects", projects.length], ["forms", "Forms", forms.length], ["agents", "Field agents", agents.length], ...(showLeads ? [["leads", "Study leads", leads.length]] : [])].map(([id, label, count]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label} <span>{count}</span></button>
              ))}
            </div>
            <DetailTable
              tab={tab} projects={projects} forms={forms} agents={agents} leads={leads}
              filters={filters} choose={choose} periodLabel={periodLabel}
            />
          </section>

          <div className="ov-grid" ref={reviewRef}>
            <section className="ov-card" aria-labelledby="ov-review-title">
              <div className="ov-card-head"><div><h2 id="ov-review-title">Marked for review</h2><p>Responses a field agent asked a study lead to look at again. Open the form to handle them.</p></div></div>
              {data.flagged.length ? (
                <ul className="ov-list">{data.flagged.map((row) => (
                  <li key={row.id}>
                    <Flag size={15} />
                    <div><strong>{row.formName}</strong><span>{row.projectName} · marked {timeAgo(row.flaggedAt).toLowerCase()}{row.flaggedBy ? ` by ${row.flaggedBy}` : ""}</span></div>
                  </li>
                ))}</ul>
              ) : <OvEmpty>No responses are marked for review{anyFilter ? " with this choice" : ""}.</OvEmpty>}
            </section>
            <section className="ov-card" aria-labelledby="ov-latest-title">
              <div className="ov-card-head"><div><h2 id="ov-latest-title">Latest responses</h2><p>The 12 most recent. Only who, where and when are shown. The answers stay private.</p></div></div>
              {data.latest.length ? (
                <ul className="ov-list">{data.latest.map((row) => (
                  <li key={row.id}>
                    <FileText size={15} />
                    <div><strong>{row.formName}</strong><span>{row.agentName || "Unknown field agent"} · {row.projectName} · {timeAgo(row.submittedAt).toLowerCase()}{row.flagged ? " · marked for review" : ""}</span></div>
                  </li>
                ))}</ul>
              ) : <OvEmpty>No responses {periodLabel}{anyFilter ? " with this choice" : ""}.</OvEmpty>}
            </section>
          </div>

          <p className="ov-footnote">
            {updatedAt ? `Updated ${updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. ` : ""}
            Dates use your own time zone ({TIMEZONE}). Forms that were made without a project are grouped under “General forms”. Deleted forms are not counted.
          </p>
        </div>
      ) : null}

      {tip ? <div className="ov-tip" style={{ left: tip.x, top: tip.y }} role="status"><strong>{tip.value}</strong><span>{tip.label}</span></div> : null}
      {helpOpen ? <HelpDialog onClose={() => setHelpOpen(false)} isAdmin={isAdmin} /> : null}
    </div>
  );
}

// ---- pieces ----------------------------------------------------------------

function Chip({ label, value, onClear }) {
  return (
    <span className="ov-chip"><span>{label}:</span> <strong title={value}>{value}</strong>
      <button type="button" aria-label={`Stop filtering by ${label.toLowerCase()} ${value}`} onClick={onClear}><X size={13} /></button>
    </span>
  );
}

function OvEmpty({ children }) {
  return <div className="ov-empty"><EmptyArt kind="chart" small /><p>{children}</p></div>;
}

function Kpi({ icon, label, value, help, tone = "" }) {
  return (
    <article className={`ov-kpi ${tone ? `ov-kpi-${tone}` : ""}`}>
      <span className="ov-kpi-icon" aria-hidden="true">{icon}</span>
      <span className="ov-kpi-label">{label}</span>
      <strong><CountUp value={value} /></strong>
      <small>{help}</small>
    </article>
  );
}

function TrendChart({ buckets, unit, selected, onChoose, setTip }) {
  if (!buckets.length) return <OvEmpty>No responses to draw yet.</OvEmpty>;
  const max = niceMax(Math.max(...buckets.map((b) => b.value), 0));
  const ticks = [max, max / 2, 0];
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 8));
  const hasSelection = Boolean(selected);
  return (
    <div className="ov-trend" role="group" aria-label={`Responses for each ${unit}`}>
      <div className="ov-trend-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick}>{number(Math.round(tick))}</span>)}</div>
      <div className="ov-trend-plot">
        <div className="ov-trend-grid" aria-hidden="true"><i /><i /><i /></div>
        <div className="ov-trend-cols">
          {buckets.map((bucket, index) => {
            const isSelected = selected?.from === bucket.from && selected?.to === bucket.to;
            return (
              <button
                key={bucket.from} type="button"
                className={`ov-trend-col ${isSelected ? "selected" : hasSelection ? "dim" : ""}`}
                aria-pressed={isSelected}
                aria-label={`${bucket.label}: ${plural(bucket.value, "response")}`}
                onClick={() => onChoose(bucket)}
                onPointerMove={(event) => setTip({ x: event.clientX + 12, y: event.clientY - 52, value: plural(bucket.value, "response"), label: bucket.label })}
                onPointerLeave={() => setTip(null)}
                onFocus={(event) => { const box = event.currentTarget.getBoundingClientRect(); setTip({ x: box.left + 12, y: box.top - 8, value: plural(bucket.value, "response"), label: bucket.label }); }}
                onBlur={() => setTip(null)}
              >
                <span className="ov-trend-bar" style={{ height: `${(bucket.value / max) * 100}%` }} />
                {index % labelEvery === 0 ? <span className="ov-trend-label" aria-hidden="true">{bucket.short}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const RANK_LIMIT = 8;

function RankCard({ title, hint, rows, selectedId, anyOtherFilter, onChoose, sub }) {
  const [showAll, setShowAll] = useState(false);
  // While something else is chosen, hide rows with nothing to show so the
  // chart stays about what the reader asked for.
  const visible = rows.filter((row) => row.id === selectedId || row.responses > 0 || !anyOtherFilter);
  const shown = showAll ? visible : visible.slice(0, RANK_LIMIT);
  const max = Math.max(...visible.map((row) => row.responses), 1);
  return (
    <section className="ov-card ov-rank" aria-label={title}>
      <div className="ov-card-head"><div><h2>{title}</h2><p>{hint}</p></div></div>
      {visible.length ? (
        <>
          <ul>
            {shown.map((row) => {
              const isSelected = row.id === selectedId;
              return (
                <li key={row.id || "none"}>
                  <button type="button" className={`ov-rank-row ${isSelected ? "selected" : selectedId ? "dim" : ""}`} aria-pressed={isSelected} disabled={!row.id} onClick={() => onChoose(row)} title={`${row.name}: ${plural(row.responses, "response")}`}>
                    <span className="ov-rank-name">{row.name}</span>
                    <span className="ov-rank-value">{number(row.responses)}</span>
                    <span className="ov-rank-track" aria-hidden="true"><span style={{ width: `${(row.responses / max) * 100}%`, minWidth: row.responses > 0 ? 2 : 0 }} /></span>
                    <span className="ov-rank-sub">{sub(row)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {visible.length > RANK_LIMIT ? (
            <button type="button" className="ov-link ov-more" onClick={() => setShowAll((value) => !value)}>
              {showAll ? "Show fewer" : `Show all ${visible.length}`}
            </button>
          ) : null}
        </>
      ) : <OvEmpty>Nothing to show yet.</OvEmpty>}
    </section>
  );
}

function StatusPill({ status }) {
  const tone = status.toLowerCase().replaceAll(" ", "-");
  return <span className={`ov-status ov-status-${tone}`} title={STATUS_HELP[status]}>{status === "Published" ? <CheckCircle2 size={12} /> : null}{status}</span>;
}

function DetailTable({ tab, projects, forms, agents, leads, filters, choose, periodLabel }) {
  const responsesHead = <th className="num" title={`Responses collected ${periodLabel}`}>Responses</th>;
  const reviewHead = <th className="num" title="Responses a field agent marked for a second look">Marked for review</th>;
  const row = (kind, item, selected, cells) => (
    <tr key={item.id} className={selected ? "selected" : ""}>
      <td><button type="button" className="ov-row-button" aria-pressed={selected} onClick={() => choose(kind, item)}>{item.name}</button></td>
      {cells}
    </tr>
  );
  let head; let body;
  if (tab === "forms") {
    head = <><th>Form</th><th>Project</th><th>Live?</th><th className="num">Field agents</th>{responsesHead}{reviewHead}<th>Last response</th></>;
    body = forms.map((item) => row("form", item, filters.form?.id === item.id, <>
      <td>{item.projectName}</td>
      <td>{item.published ? <span className="ov-status ov-status-published"><CheckCircle2 size={12} />Live</span> : <span className="ov-status ov-status-in-progress">Not live yet</span>}</td>
      <td className="num">{number(item.agents)}</td><td className="num">{number(item.responses)}</td><td className="num">{number(item.flagged)}</td>
      <td title={item.lastResponseAt || ""}>{timeAgo(item.lastResponseAt)}</td></>));
  } else if (tab === "agents") {
    head = <><th>Field agent</th><th className="num">Projects</th><th className="num">Forms</th>{responsesHead}{reviewHead}<th>Last response (ever)</th></>;
    body = agents.map((item) => row("agent", item, filters.agent?.id === item.id, <>
      <td className="num">{number(item.projects)}</td><td className="num">{number(item.forms)}</td>
      <td className="num">{number(item.responses)}</td><td className="num">{number(item.flagged)}</td>
      <td title={item.lastResponseAt || ""}>{timeAgo(item.lastResponseAt)}</td></>));
  } else if (tab === "leads") {
    head = <><th>Study lead</th><th className="num">Projects</th><th className="num">Forms</th>{responsesHead}{reviewHead}</>;
    body = leads.map((item) => row("lead", item, filters.lead?.id === item.id, <>
      <td className="num">{number(item.projects)}</td><td className="num">{number(item.forms)}</td>
      <td className="num">{number(item.responses)}</td><td className="num">{number(item.flagged)}</td></>));
  } else {
    head = <><th>Project</th><th>Study lead</th><th>Status</th><th className="num">Forms (live / all)</th>{responsesHead}{reviewHead}<th>Last response</th></>;
    body = projects.map((item) => row("project", item, filters.project?.id === item.id, <>
      <td>{item.leadName || "—"}</td><td><StatusPill status={item.status} /></td>
      <td className="num">{number(item.publishedForms)} / {number(item.forms)}</td>
      <td className="num">{number(item.responses)}</td><td className="num">{number(item.flagged)}</td>
      <td title={item.lastResponseAt || ""}>{timeAgo(item.lastResponseAt)}</td></>));
  }
  return (
    <div className="ov-table-wrap" role="tabpanel">
      {body.length ? <table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table> : <OvEmpty>Nothing to show here yet.</OvEmpty>}
    </div>
  );
}

function HelpDialog({ onClose, isAdmin }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return (
    <dialog ref={ref} className="ov-help" onClose={onClose} onClick={(event) => { if (event.target === ref.current) onClose(); }}>
      <div className="ov-help-head"><h2>How to read this page</h2><button type="button" className="secondary small" onClick={onClose}><X size={15} /> Close</button></div>
      <h3>Using the page</h3>
      <ul>
        <li><strong>Click</strong> a bar, a name or a day. The whole page now shows only that choice.</li>
        <li>The <strong>“Showing only”</strong> labels at the top tell you what you have chosen. Click the <strong>×</strong> on a label, or <strong>Clear all</strong>, to go back.</li>
        <li><strong>Last 7 / 30 / 90 days</strong> decides which dates are counted.</li>
      </ul>
      <h3>Words used here</h3>
      <dl>
        <dt>Response</dt><dd>One form that a field agent filled in and sent. This is what is counted in most places.</dd>
        <dt>Form</dt><dd>A set of questions. Field agents open a form and fill it in.</dd>
        <dt>Project</dt><dd>A group of forms that belong to one study.</dd>
        <dt>General forms</dt><dd>Forms that were made without putting them in a project. They are grouped here so they are still counted.</dd>
        <dt>Field agent</dt><dd>A person who goes out and collects the answers.</dd>
        <dt>Study lead</dt><dd>A person who builds the forms and runs a project.</dd>
        {isAdmin ? <><dt>Admin</dt><dd>A person who can see every project on this page.</dd></> : null}
        <dt>Live (published)</dt><dd>The form is finished and field agents can fill it in.</dd>
        <dt>Marked for review</dt><dd>A field agent flagged a response and asked for a second look.</dd>
        <dt>Saved to finish later</dt><dd>A half-filled response that was saved but not sent yet.</dd>
      </dl>
      <h3>Project status</h3>
      <dl>{Object.entries(STATUS_HELP).map(([name, text]) => <React.Fragment key={name}><dt>{name}</dt><dd>{text}</dd></React.Fragment>)}</dl>
      <h3>Privacy</h3>
      <p>This page only shows counts, names and dates. It never shows what people answered.</p>
    </dialog>
  );
}
