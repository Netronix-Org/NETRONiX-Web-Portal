"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import type { ExecutiveAmbassadorFilter, ExecutiveEvent, ExecutiveOverview, ExecutiveScope, ExecutiveStats, ExecutiveView } from "@/lib/admin-executive";
import styles from "./executive-overview.module.css";

const number = (value: number) => value.toLocaleString("en-US");
const percent = (value: number, total: number) => total ? `${Math.round(value / total * 100)}%` : "0%";
type CountItem = { label: string; count: number; tone?: string };

function Breakdown({ items, total }: { items: CountItem[]; total: number }) {
  return <dl className={styles.breakdown}>{items.map(({ label, count, tone = "blue" }) => (
    <div key={label} className={styles.breakdownRow}>
      <dt>{label}</dt><dd>{number(count)} <span>{percent(count, total)}</span></dd>
      <div aria-hidden="true" className={styles.track}><span data-tone={tone} style={{ width: percent(count, total) }} /></div>
    </div>
  ))}</dl>;
}

function ratio(a: number, b: number): string {
  if (!a && !b) return "—";
  const gcd = (x: number, y: number): number => y ? gcd(y, x % y) : x;
  const divisor = gcd(a, b);
  return `${a / divisor} : ${b / divisor}`;
}

function Rankings({ title, description, rows, total, empty }: {
  title: string; description: string; rows: { name: string; registrations: number; verified: number; code?: number; uniquePeople?: number }[];
  total: number; empty: string;
}) {
  return <section className={styles.section}>
    <header className={styles.sectionHeading}><h3>{title}</h3><span>Top 5</span></header>
    <p className={styles.note}>{description}</p>
    {rows.length ? <div className={styles.rankingTable}>
      <div className={styles.rankingHead}><span>Name</span><span>Registrations</span><span>Verified</span></div>
      <ol className={styles.rankings}>{rows.map((row, index) => <li key={row.code ?? row.name}>
        <span className={styles.rank}>{index + 1}</span>
        <div className={styles.rankedName}><strong>{row.name}</strong>
          <small>{row.code ? `Code ${row.code} · ${number(row.uniquePeople ?? 0)} unique people` : `${percent(row.registrations, total)} of selected registrations`}</small>
          <div className={styles.track} aria-hidden="true"><span data-tone="blue" style={{ width: percent(row.registrations, rows[0].registrations) }} /></div>
        </div>
        <span className={styles.rankedCount}>{number(row.registrations)}</span><span className={styles.verifiedCount}>{number(row.verified)}</span>
      </li>)}</ol>
    </div> : <p className={styles.empty}>{empty}</p>}
    <p className={styles.footnote}>Ranked by event registrations. Verified = verified by NETRONiX.</p>
  </section>;
}

function DashboardData({ stats, allStats, view, scope, onViewSubmissions }: {
  stats: ExecutiveStats; allStats: ExecutiveStats; view: ExecutiveView; scope: ExecutiveScope;
  onViewSubmissions: (event: ExecutiveEvent) => void;
}) {
  const hnc = stats.eventCounts["hack-n-connect"];
  const ugx = stats.eventCounts.ugx;
  const knownHncTypes = stats.hncTypes.Participant + stats.hncTypes.Observer;
  const tracking = stats.paymentTracking;
  const paymentItems = [
    { label: "Paid registrations", count: tracking.paid, tone: "green" },
    { label: "Payment pending", count: tracking.pending, tone: "amber" },
    ...(scope === "all" ? [
      { label: "Rejected", count: stats.payment.rejected, tone: "red" },
      { label: "Refunded", count: stats.payment.refunded, tone: "muted" },
    ] : []),
  ];
  return <>
    <dl className={styles.totals}>
      <div><dt>{scope === "active" ? "Active registrations" : "All registrations"}</dt><dd>{number(stats.total)}</dd></div>
      <div><dt>Unique people</dt><dd>{number(stats.uniquePeople)}</dd></div>
      <div data-event="hnc"><dt>HNC registrations</dt><dd>{number(hnc)}</dd></div>
      <div data-event="ugx"><dt>UGX registrations</dt><dd>{number(ugx)}</dd></div>
    </dl>
    <div className={styles.scopeNote}>
      <p>{scope === "active" ? "Active includes verified and payment-pending registrations." : "All includes active, rejected and refunded registrations."} <span>Each event entry counts once; unique people are deduplicated by CNIC, with email as a fallback.</span></p>
      <dl><div><dt>{scope === "active" ? "Excluded · rejected" : "Rejected"}</dt><dd>{number(allStats.payment.rejected)}</dd></div><div><dt>{scope === "active" ? "Excluded · refunded" : "Refunded"}</dt><dd>{number(allStats.payment.refunded)}</dd></div></dl>
    </div>
    {!stats.total && <p className={styles.empty} role="status">No {scope === "active" ? "active " : ""}registrations in this selection. Try another event or switch to all registrations.</p>}
    <div className={styles.paymentLayout}>
      <section className={styles.section}>
        <header className={styles.sectionHeading}><h3>Paid & pending</h3><span>{percent(tracking.paid, stats.total)} paid</span></header>
        <p className={styles.note}>Paid = screenshot + ambassador verification, or NETRONiX verification with or without a screenshot.</p>
        <div className={styles.statusBar} aria-hidden="true">{paymentItems.filter((item) => item.count).map((item) => <span key={item.label} data-tone={item.tone} style={{ width: percent(item.count, stats.total) }} />)}</div>
        <dl className={styles.paymentLegend}>{paymentItems.map((item) => <div key={item.label}><dt><i data-tone={item.tone} />{item.label}</dt><dd>{number(item.count)} <span>{percent(item.count, stats.total)}</span></dd></div>)}</dl>
        <dl className={styles.paidPeople}><div><dt>Unique people with a paid registration</dt><dd>{number(tracking.uniquePaidPeople)}</dd></div></dl>
        <p className={styles.footnote}>A registration is counted as paid once, even when both teams verified it. Unique people are counted once across the selected events. Rejected and refunded registrations are excluded from paid totals.</p>
      </section>
      <section className={`${styles.section} ${styles.stages}`}>
        <header className={styles.sectionHeading}><h3>Payment verification stages</h3></header>
        <p className={styles.note}>Each active registration appears in exactly one stage below.</p>
        <dl className={styles.evidence}>
          <div><dt>Screenshot only · pending</dt><dd>{number(tracking.stages.screenshotPending)}</dd><small>No ambassador or NETRONiX verification yet.</small></div>
          <div><dt>Screenshot + ambassador · paid</dt><dd>{number(tracking.stages.ambassadorPaid)}</dd><small>Ambassador verified; awaiting final NETRONiX verification.</small></div>
          <div><dt>Screenshot + ambassador + NETRONiX · paid</dt><dd>{number(tracking.stages.fullyVerified)}</dd><small>Screenshot uploaded and verified by both teams.</small></div>
          <div><dt>Screenshot + NETRONiX · paid</dt><dd>{number(tracking.stages.netronixScreenshot)}</dd><small>NETRONiX verified; no ambassador verification.</small></div>
          <div><dt>NETRONiX verified, no screenshot · paid</dt><dd>{number(tracking.stages.netronixNoScreenshot)}</dd><small>NETRONiX verification is sufficient to count as paid.</small></div>
          <div><dt>No screenshot · pending</dt><dd>{number(tracking.stages.noScreenshotPending)}</dd><small>No NETRONiX verification. Ambassador checks alone need a screenshot to count as paid.</small></div>
        </dl>
      </section>
      <section className={`${styles.section} ${styles.review}`}>
        <header className={styles.sectionHeading}><h3>Evidence & final review totals</h3></header>
        <p className={styles.note}>These totals overlap and should not be added together. “NETRONiX review pending” includes registrations already counted as paid through their ambassador.</p>
        <dl className={styles.reviewTotals}>
          <div><dt>Screenshots uploaded</dt><dd>{number(stats.proofs)}</dd></div>
          <div><dt>Verified by ambassador</dt><dd>{number(stats.ambassadorVerified)}</dd></div>
          <div><dt>Verified by NETRONiX</dt><dd>{number(stats.payment.paid)}</dd></div>
          <div><dt>NETRONiX review pending</dt><dd>{number(stats.payment.pending)}</dd></div>
          <div><dt>Paid in cash recorded</dt><dd>{number(stats.cash)}</dd></div>
        </dl>
        <p className={styles.footnote}>Cash is recorded separately; the same verification rules apply to the paid total.</p>
      </section>
    </div>
    <div className={styles.twoColumns}>
      <section className={styles.section}>
        <header className={styles.sectionHeading}><h3>Male / female breakdown</h3></header>
        <p className={styles.note}>From the CNIC’s last digit: odd = male, even = female. Counts are event registrations.</p>
        <Breakdown total={stats.total} items={[
          { label: "Male", count: stats.gender.Male }, { label: "Female", count: stats.gender.Female, tone: "red" },
          { label: "Unspecified", count: stats.gender.Unspecified, tone: "muted" },
        ]} />
      </section>
      {view !== "ugx" ? <section className={styles.section}>
        <header className={styles.sectionHeading}><h3>HNC observers & participants</h3><span>{number(hnc)} HNC entries</span></header>
        <p className={styles.note}>Observer : participant ratio <strong className={styles.ratio}>{ratio(stats.hncTypes.Observer, stats.hncTypes.Participant)}</strong></p>
        <Breakdown total={hnc} items={[
          { label: "Observers", count: stats.hncTypes.Observer, tone: "red" },
          { label: "Participants", count: stats.hncTypes.Participant },
          { label: "Unspecified", count: stats.hncTypes.Unspecified, tone: "muted" },
        ]} />
        <p className={styles.footnote}>{percent(stats.hncTypes.Observer, knownHncTypes)} observers among entries with a known registration type.</p>
      </section> : <section className={styles.section}>
        <header className={styles.sectionHeading}><h3>UGX game selection</h3></header>
        <p className={styles.note}>Game choices for the selected UGX registrations.</p>
        <Breakdown total={ugx} items={Object.entries(stats.ugxGames).map(([label, count]) => ({ label, count, tone: label === "Unspecified" ? "muted" : "red" }))} />
      </section>}
    </div>
    <section className={styles.section}>
      <header className={styles.sectionHeading}><h3>Preferences & referrals</h3><span>Selected registrations</span></header>
      <div className={styles.preferences}>
        <div><h4>Transport</h4><Breakdown total={stats.total} items={[
          { label: "Requested", count: stats.transport.Yes }, { label: "Declined", count: stats.transport.No, tone: "muted" }, { label: "Unspecified", count: stats.transport.Unspecified, tone: "muted" },
        ]} /></div>
        <div><h4>Ambassador assignment</h4><Breakdown total={stats.total} items={[
          { label: "With ambassador", count: stats.withAmbassador }, { label: "Without ambassador", count: stats.withoutAmbassador, tone: "muted" },
        ]} /><p className={styles.footnote}>{number(stats.unlinkedReferrals)} submitted referrals could not be matched to an ambassador account.</p></div>
        {view !== "ugx" && <div><h4>HNC socials</h4><Breakdown total={hnc} items={[
          { label: "Opted in", count: stats.socials.Yes, tone: "red" }, { label: "Declined", count: stats.socials.No, tone: "muted" }, { label: "Unspecified", count: stats.socials.Unspecified, tone: "muted" },
        ]} /></div>}
        {view === "all" && <div><h4>UGX game selection</h4><Breakdown total={ugx} items={Object.entries(stats.ugxGames).map(([label, count]) => ({ label, count, tone: label === "Unspecified" ? "muted" : "red" }))} /></div>}
      </div>
    </section>
    <div className={styles.twoColumns}>
      <Rankings title="Top ambassadors" description={`${number(stats.activeAmbassadors)} ambassadors have registrations in this selection. Zero-registration ambassadors are excluded.`} rows={stats.topAmbassadors} total={stats.total} empty="No matched ambassador referrals in this selection." />
      <Rankings title="Top universities" description={`${number(stats.universityCount)} universities represented. Based on registrants’ universities; case differences and known university aliases are grouped.`} rows={stats.topUniversities} total={stats.total} empty="No university information in this selection." />
    </div>
    <details className={styles.locations}>
      <summary>Transport pickup groups & cities <span>{number(stats.transport.Yes)} transport requests</span></summary>
      <div className={styles.twoColumns}>
        <section><h3>Top transport pickup groups</h3><p className={styles.note}>Grouped by university; city is used only when university is missing. Top 5 of {number(stats.transportGroupCount)} groups.</p>
          {stats.topTransport.length ? <dl className={styles.locationList}>{stats.topTransport.map((group) => <div key={`${group.source}:${group.name}`}><dt>{group.name}<small>{group.source === "university" ? "University" : group.source === "city" ? "City fallback" : "Missing location"} · HNC {number(group.hnc)} / UGX {number(group.ugx)}</small></dt><dd>{number(group.registrations)}</dd></div>)}</dl> : <p className={styles.empty}>No transport requests.</p>}
        </section>
        <section><h3>Top cities</h3><p className={styles.note}>All registrations in this selection; top 5 cities.</p><Breakdown total={stats.total} items={stats.topCities.map(({ name, registrations }) => ({ label: name, count: registrations }))} />
          <p className={styles.footnote}>{number(stats.missingCity)} missing a city · {number(stats.missingUniversity)} missing a university</p>
        </section>
      </div>
    </details>
    <footer className={styles.footer}><p>Need to inspect or update individual registrations?</p><div>
      {view !== "ugx" && <button type="button" onClick={() => onViewSubmissions("hack-n-connect")}>Open HNC submissions <ArrowUpRight size={16} aria-hidden="true" /></button>}
      {view !== "hack-n-connect" && <button type="button" onClick={() => onViewSubmissions("ugx")}>Open UGX submissions <ArrowUpRight size={16} aria-hidden="true" /></button>}
    </div></footer>
  </>;
}

export function ExecutiveOverviewPanel({ onViewSubmissions }: { onViewSubmissions: (event: ExecutiveEvent) => void }) {
  const [data, setData] = useState<ExecutiveOverview>();
  const [view, setView] = useState<ExecutiveView>("all");
  const [scope, setScope] = useState<ExecutiveScope>("active");
  const [ambassadorStatus, setAmbassadorStatus] = useState<ExecutiveAmbassadorFilter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/executive", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Couldn’t load the executive dashboard. Please try refreshing.");
        const overview = await response.json() as ExecutiveOverview;
        if (!controller.signal.aborted) { setData(overview); setError(""); }
      })
      .catch((error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Couldn’t load the executive dashboard."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request]);
  const summaries = data && (ambassadorStatus === "all" ? data.scopes : data.ambassadorGroups[ambassadorStatus]);
  return <div className={styles.dashboard} aria-busy={loading}>
    <header className={styles.header}>
      <div><h2>Executive dashboard</h2><p>HNC & UGX registrations, payments and outreach at a glance.</p></div>
      <button type="button" disabled={loading} className={styles.refresh} onClick={() => { setLoading(true); setRequest((value) => value + 1); }}><RefreshCw size={15} aria-hidden="true" className={loading ? styles.spinning : undefined} />{loading ? "Refreshing…" : "Refresh"}</button>
    </header>
    <div className={styles.toolbar}>
      <div className={styles.eventSwitch} role="group" aria-label="Event selection">
        {([ ["all", "Both events"], ["hack-n-connect", "HNC"], ["ugx", "UGX"] ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={view === value} data-event={value} onClick={() => setView(value)}>{label}</button>)}
      </div>
      <div className={styles.filterControls}>
        <label className={styles.scopeSelect}>Ambassador<select value={ambassadorStatus} onChange={(event) => setAmbassadorStatus(event.target.value as ExecutiveAmbassadorFilter)}><option value="all">All participants</option><option value="with">With ambassador</option><option value="without">Without ambassador</option></select></label>
        <label className={styles.scopeSelect}>Registration scope<select value={scope} onChange={(event) => setScope(event.target.value as ExecutiveScope)}><option value="active">Active registrations</option><option value="all">All registrations</option></select></label>
      </div>
    </div>
    {error && <div role="alert" className={styles.error}>{error}{data && " Showing the last successful snapshot."}</div>}
    {loading && !data && <div className={styles.loading} role="status">Loading registration statistics…</div>}
    {data && summaries && <>
      <p className={styles.updated}>Updated {new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Karachi" }).format(new Date(data.generatedAt))} PKT <span>· {ambassadorStatus === "with" ? "With ambassador only. " : ambassadorStatus === "without" ? "Without ambassador only. " : ""}Percentages use the selected registrations, except HNC/UGX-only breakdowns.</span></p>
      <DashboardData stats={summaries[scope][view]} allStats={summaries.all[view]} view={view} scope={scope} onViewSubmissions={onViewSubmissions} />
    </>}
  </div>;
}
