"use client";

import { useEffect, useMemo, useState } from "react";
import HoldToConfirmButton from "../components/HoldToConfirmButton";
import ProgressSubmitButton from "../components/ProgressSubmitButton";
import SkeletonHandoff, { CardListSkeleton, TableSkeleton } from "../components/SkeletonHandoff";
import ExpandableSearch from "../components/ExpandableSearch";
import NextVisitCard from "../components/NextVisitCard";
import VisitSnapshotCard from "../components/VisitSnapshotCard";
import NearestCustomerSuggestions from "../components/NearestCustomerSuggestions";
import { PALETTE_OPTIONS, THEME_PALETTES, resolvePaletteId } from "../lib/themePalettes";

export default function UiPreviewClient({ palette: paletteParam, screen = "home" }) {
  const palette = resolvePaletteId(paletteParam);
  const [search, setSearch] = useState("");
  const [submitState, setSubmitState] = useState("idle");
  const [held, setHeld] = useState("");
  const [loading, setLoading] = useState(screen === "report");
  const meta = THEME_PALETTES[palette];

  useEffect(() => {
    document.documentElement.setAttribute("data-palette", palette);
    document.documentElement.setAttribute("data-theme", "light");
  }, [palette]);

  useEffect(() => {
    if (screen !== "report") return undefined;
    const timer = window.setTimeout(() => setLoading(false), 900);
    return () => window.clearTimeout(timer);
  }, [screen]);

  const title = useMemo(() => {
    if (screen === "order") return "New Order";
    if (screen === "report") return "Ledger Invoices";
    if (screen === "motion") return "Motion preview";
    return "My Day / Home";
  }, [screen]);

  return (
    <main className={screen === "home" ? "dashboardPage" : "modulePage"} data-preview-palette={palette}>
      <div className={screen === "home" ? "dashboardContent" : "moduleShell"}>
        <div className="moduleSectionHeader">
          <h1>{title}</h1>
          <span>
            {meta.option ? `Option ${meta.option}: ${meta.name}` : meta.name}
            {" · "}
            {meta.colors.tableHeader} / {meta.colors.brand} / {meta.colors.bg}
          </span>
        </div>

        {screen === "home" ? (
          <>
            <section className="dashboardWelcome">
              <p className="smallText">Welcome</p>
              <h2>Field Salesman</h2>
              <div className="roleBadge">SALESMAN</div>
            </section>
            <div className="dashboardNearestCustomers">
              <NextVisitCard
                customer={{ customer_name: "Al Noor Stationery", customer_code: "3001", distanceKm: 0 }}
                language="en"
                actions={[
                  { key: "visit", label: "Check in" },
                  { key: "order", label: "New order" },
                  { key: "collection", label: "Collect" },
                ]}
              />
              <NearestCustomerSuggestions
                suggestions={[{ customer_name: "Jeddah Mart", customer_code: "1690", distanceKm: 0.8 }]}
                actions={() => ([
                  { key: "visit", label: "Check in", href: "#visit" },
                  { key: "order", label: "New order", href: "#order" },
                  { key: "collection", label: "Collect", href: "#collect" },
                ])}
              />
            </div>
            <div className="menuGrid">
              <button type="button" className="menuCard"><strong>My Day</strong><span>Attendance and visits</span></button>
              <button type="button" className="menuCard"><strong>New Order</strong><span>Create a customer order</span></button>
              <button type="button" className="menuCard"><strong>Collections</strong><span>Save a collection visit</span></button>
            </div>
            <div className="moduleFilterRow" style={{ marginTop: 16 }}>
              <HoldToConfirmButton className="modulePrimaryButton" onConfirm={() => setHeld("Day ended")}>
                End of Day
              </HoldToConfirmButton>
              {held ? <span className="moduleSuccess">{held}</span> : null}
            </div>
          </>
        ) : null}

        {screen === "order" ? (
          <>
            <VisitSnapshotCard
              customerName="Prompt Payer Trading"
              customerCode="2003"
              outstandingLabel="12,450"
              overdueLabel="47 days"
              lastOrderLabel="3,180 · 2026-12-14"
              schemeLabel="A005425 + mix 40 CTN"
              language="en"
            />
            <section className="moduleSection">
              <div className="moduleSectionHeader"><h2>Customer Search</h2></div>
              <ExpandableSearch value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, code, phone, or area" />
            </section>
            <section className="moduleSection">
              <div className="moduleSectionHeader"><h2>Full Item List</h2></div>
              <ExpandableSearch value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search item code, name, or category" />
              <table className="moduleTable" style={{ marginTop: 12 }}>
                <thead><tr><th>Code</th><th>Item</th><th>Qty</th><th>Amount</th></tr></thead>
                <tbody>
                  <tr><td>A001</td><td>Sample item</td><td>2</td><td>120.00</td></tr>
                  <tr><td>A002</td><td>Second item</td><td>1</td><td>45.00</td></tr>
                </tbody>
              </table>
            </section>
            <div className="moduleOrderActions">
              <HoldToConfirmButton className="moduleDangerButton" onConfirm={() => setHeld("Draft deleted")}>Delete Draft</HoldToConfirmButton>
              <ProgressSubmitButton
                className="modulePrimaryButton"
                pending={submitState === "pending"}
                success={submitState === "success"}
                queued={submitState === "queued"}
                idleLabel="Submit Order"
                onClick={() => {
                  setSubmitState("pending");
                  window.setTimeout(() => setSubmitState("success"), 700);
                }}
              />
              <button type="button" className="moduleInlineButton" onClick={() => setSubmitState("queued")}>Show queued</button>
            </div>
          </>
        ) : null}

        {screen === "report" ? (
          <section className="moduleSection">
            <SkeletonHandoff loading={loading} skeleton={<TableSkeleton rows={7} columns={5} />} label="Loading report">
              <table className="moduleTable moduleBiTable">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Invoice</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th className="moduleBiTotalCol">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td>Al Noor</td><td>RNFR/001</td><td>1,200</td><td>Open</td><td className="moduleBiTotalCol">1,200</td></tr>
                  <tr><td>Jeddah Mart</td><td>JNFR/014</td><td>860</td><td>Paid</td><td className="moduleBiTotalCol">860</td></tr>
                  <tr><td>Dammam Co</td><td>DNFR/008</td><td>430</td><td>Open</td><td className="moduleBiTotalCol">430</td></tr>
                </tbody>
                <tfoot>
                  <tr><td colSpan={4}>Total</td><td className="moduleBiTotalCol">2,490</td></tr>
                </tfoot>
              </table>
            </SkeletonHandoff>
          </section>
        ) : null}

        {screen === "motion" ? (
          <section className="moduleSection">
            <div className="moduleFilterRow">
              <HoldToConfirmButton className="moduleDangerButton" onConfirm={() => setHeld("Confirmed")}>Delete Draft</HoldToConfirmButton>
              <ProgressSubmitButton
                className="modulePrimaryButton"
                pending={submitState === "pending"}
                success={submitState === "success"}
                queued={submitState === "queued"}
                idleLabel="Submit Order"
                onClick={() => {
                  setSubmitState("pending");
                  window.setTimeout(() => setSubmitState("success"), 700);
                }}
              />
              <ExpandableSearch value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customer" />
            </div>
            <SkeletonHandoff loading={loading} skeleton={<CardListSkeleton cards={3} />} label="Loading">
              <div className="moduleSuccess">Content ready</div>
            </SkeletonHandoff>
            <button type="button" className="moduleInlineButton" onClick={() => setLoading((value) => !value)}>Toggle skeleton</button>
            {held ? <p>{held}</p> : null}
          </section>
        ) : null}

        <p className="moduleHint">
          Live palette: Palm Gold. Other named palettes: current, {PALETTE_OPTIONS.filter((id) => id !== "palm-gold").join(", ")}.
        </p>
      </div>
    </main>
  );
}
