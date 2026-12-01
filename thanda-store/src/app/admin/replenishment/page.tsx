"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  FileUp,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdminMenu } from "@/components/admin/admin-menu";
import type { DataSourceStatus } from "@/lib/data-freshness";
import { planningHealthSignature } from "@/lib/planning-health-notice.mjs";

type ReportItem = {
  sku: string;
  name: string;
  sales30: number | null;
  sales90: number | null;
  dailyDemand: number | null;
  localStock: number | null;
  knownLocalStock: number | null;
  localStockObservedAt: string | null;
  inbound: number | null;
  backorder: number | null;
  provisional: number;
  cart120VSkus: string[];
  reserved: number | null;
  acceptedQuoteLines: Array<{
    quoteId: string;
    quoteNumber: string;
    contactName: string;
    reference: string;
    quantity: number;
  }>;
  supplierStock: number | null;
  unitPrice: number;
  priceBreakQty: number | null;
  priceBreakPrice: number | null;
  minimumStock: number;
  predecessorSkus: string[];
  note: string | null;
  daysCover: number | null;
  reorderPoint: number | null;
  targetStock: number | null;
  suggestedOrder: number | null;
  status: "order_now" | "top_up" | "covered" | "satisfied" | "in_cart" | "review";
  confidence: "current" | "provisional" | "unavailable";
  reviewReasons: string[];
  itemReviewReasons: string[];
  lastSoldAt: string | null;
};
type Report = {
  items: ReportItem[];
  dataHealth: {
    checkedAt: string;
    sources: DataSourceStatus[];
    sourceIssues: DataSourceStatus[];
    warnings: string[];
    provisionalCount: number;
    unavailableCount: number;
  };
  provisionalCart: {
    lineCount: number;
    uploadedAt: string | null;
    unmatchedLines: { sku: string; quantity: number; is120V?: boolean }[];
  };
  acceptedQuotes: {
    lastSuccessfulSyncAt: string | null;
    lastError: string | null;
    stats: {
      acceptedQuotes?: number;
      activeQuotes?: number;
      rmaExcluded?: number;
      staleExcluded?: number;
      reservableLines?: number;
      reservationDays?: number;
    };
    unmatchedLines: { quoteNumber: string; sku: string; quantity: number }[];
  };
  agedUnreceivedShipments: Array<{
    orderNumber: string;
    shipmentDate: string;
    ageDays: number;
    outstandingUnits: number;
  }>;
  policy: {
    leadTimeDays: number;
    safetyStockDays: number;
    targetCoverDays: number;
  };
};
type SortKey =
  | "item"
  | "sales30"
  | "sales90"
  | "minimumStock"
  | "localStock"
  | "reserved"
  | "inbound"
  | "backorder"
  | "provisional"
  | "daysCover"
  | "reorderPoint"
  | "suggestedOrder"
  | "status";
type SortDirection = "asc" | "desc";

function CartVoltageWarning({ skus }: { skus: string[] }) {
  return <div className="mt-1 flex items-start gap-2 text-xs text-pink-950">
    <svg role="img" aria-label="United States flag" viewBox="0 0 24 16" className="mt-0.5 h-4 w-6 shrink-0" fill="none" stroke="currentColor">
      <rect x="0.5" y="0.5" width="23" height="15" rx="0.5" />
      <path d="M10 0.5v7H0.5M10 2.5h13.5M10 4.5h13.5M10 6.5h13.5M0.5 8.5h23M0.5 10.5h23M0.5 12.5h23M0.5 14.5h23" />
      <path d="M2.5 2.5h1m2 0h1m-4 2h1m2 0h1" strokeWidth="1.5" />
    </svg>
    <p><b>120V AC in E-Order cart</b><br />{skus.join(", ")}</p>
  </div>;
}

function PlanningStatus({ item }: { item: ReportItem }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const needsData = item.suggestedOrder === null;
  const label = needsData ? "Needs data" : item.status === "order_now" ? "Order"
    : item.status === "top_up" ? "Top up" : item.status === "in_cart" ? "Partial"
    : item.status === "satisfied" ? "Satisfied" : "Covered";
  const colour = needsData ? "border-amber-200 bg-amber-50 text-amber-900"
    : item.status === "order_now" ? "border-red-200 bg-red-50 text-red-800"
    : item.status === "top_up" || item.status === "in_cart" ? "border-amber-200 bg-amber-50 text-amber-900"
    : item.status === "satisfied" ? "border-sky-200 bg-sky-50 text-sky-800"
    : "border-green-200 bg-green-50 text-green-800";
  return <div className="flex items-center gap-1.5 whitespace-nowrap">
    <span className={`inline-flex border px-2 py-0.5 text-xs font-semibold ${colour}`}>{label}</span>
    {(needsData || item.itemReviewReasons.length > 0) && <>
      <button type="button" aria-label={`Review data for ${item.sku}`} title="Review data warnings" onClick={() => dialog.current?.showModal()} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-amber-800 hover:bg-amber-50">
        <AlertTriangle className="h-4 w-4" />
      </button>
      <dialog ref={dialog} aria-label={`Data checks for ${item.sku}`} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }} className="fixed inset-0 m-auto max-h-[80vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto whitespace-normal rounded-xl border border-zinc-300 bg-white p-5 text-sm text-zinc-900 shadow-xl backdrop:bg-black/30">
        <div className="flex items-start justify-between gap-4"><h3 className="font-bold">Data checks · {item.sku}</h3><button type="button" onClick={() => dialog.current?.close()} className="font-semibold text-sky-800">Close</button></div>
        <p className="mt-3">{needsData ? "Suggested is withheld because a required quantity is unknown. Review the affected items in Data health to resolve it." : `Ordering status: ${label}. The suggestion uses saved quantities; review these warnings before ordering.`}</p>
        <ul className="mt-3 list-disc space-y-2 pl-5">{item.itemReviewReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        <Link href="/admin/victron-inbound" className="mt-3 inline-block text-sky-800 underline">Review Inbound</Link>
        <Link href="/admin/data-health" className="mt-4 inline-block font-semibold text-sky-800 underline">Find affected SKUs and resolution steps</Link>
      </dialog>
    </>}
  </div>;
}
function HealthDetails({ report, children }: { report: Report; children: React.ReactNode }) {
  const signature = planningHealthSignature(report.dataHealth, report.items);
  const [seen, setSeen] = useState<string | null>(() => {
    try { return typeof window === "undefined" ? null : sessionStorage.getItem("planning-health-seen"); } catch { return null; }
  });
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const acknowledge = () => {
    setSeen(signature);
    try { sessionStorage.setItem("planning-health-seen", signature); } catch { /* Keep in-memory acknowledgement. */ }
  };
  useEffect(() => {
    if (details.current?.open) {
      try { sessionStorage.setItem("planning-health-seen", signature); } catch { /* Optional persistence. */ }
    }
  }, [signature]);
  const hasIssues = report.dataHealth.sourceIssues.length > 0 || report.dataHealth.warnings.length > 0 || report.items.some(item => item.suggestedOrder === null || item.itemReviewReasons.length > 0);
  return <details ref={details} onToggle={event => { setOpen(event.currentTarget.open); acknowledge(); }}>
    <summary className="flex cursor-pointer items-center justify-between gap-3 font-semibold">
      <span><span aria-hidden="true" className="mr-1">{open ? "▾" : "▸"}</span>Data health{report.dataHealth.unavailableCount > 0 && ` · ${report.dataHealth.unavailableCount} withheld`}
        {report.dataHealth.sourceIssues.length > 0 && ` · ${report.dataHealth.sourceIssues.length} source issues`}
        {!hasIssues && " · No current issues"}
        {hasIssues && !open && seen !== signature && <span className="ml-2 inline-block rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-950">New changes</span>}
      </span>
      <Link href="/admin/data-health" aria-label="Review data health" className="inline-flex shrink-0 items-center justify-center rounded-md border border-current/20 bg-white px-3 py-2 text-sm font-semibold">Review</Link>
    </summary>
    {children}
  </details>;
}
const number = (value: number | null, maximumFractionDigits = 0) =>
  value === null ? "Unknown" : new Intl.NumberFormat("en-ZA", { maximumFractionDigits }).format(value);
const money = (value: number | null) =>
  value === null
    ? "—"
    : new Intl.NumberFormat("en-ZA", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value);

function SortHeader({
  column,
  label,
  selected,
  direction,
  onSelect,
  className = "",
  align = "right",
}: {
  column: SortKey;
  label: string;
  selected: boolean;
  direction: SortDirection;
  onSelect: (key: SortKey) => void;
  className?: string;
  align?: "left" | "right";
}) {
  const background = className.includes("bg-") ? "" : "bg-zinc-50";
  const [itemSearchOpen, setItemSearchOpen] = useState(false);
  const [itemSearch, setItemSearch] = useState("");
  useEffect(() => {
    if (column !== "item") return;
    const handleSearch = (event: Event) => {
      const detail = (event as CustomEvent<{ value?: string; open?: boolean }>)
        .detail;
      if (detail.open) setItemSearchOpen(true);
      if (typeof detail.value === "string") {
        setItemSearch(detail.value);
        setItemSearchOpen(true);
      }
    };
    window.addEventListener("replenishment-item-search", handleSearch);
    return () =>
      window.removeEventListener("replenishment-item-search", handleSearch);
  }, [column]);
  if (column === "item")
    return (
      <th
        aria-sort={
          selected ? (direction === "asc" ? "ascending" : "descending") : "none"
        }
        className={`sticky top-0 z-10 px-4 py-3 shadow-sm ${background} ${className}`}
      >
        <div className="flex min-w-[220px] items-center gap-1">
          {itemSearchOpen ? (
            <input
              autoFocus
              type="search"
              value={itemSearch}
              onChange={(event) => {
                setItemSearch(event.target.value);
                window.dispatchEvent(
                  new CustomEvent("replenishment-item-search", {
                    detail: { value: event.target.value },
                  }),
                );
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setItemSearch("");
                  setItemSearchOpen(false);
                  window.dispatchEvent(
                    new CustomEvent("replenishment-item-search", {
                      detail: { value: "" },
                    }),
                  );
                }
              }}
              placeholder="Find SKU or name"
              aria-label="Filter items to order"
              className="h-7 w-40 rounded border border-sky-400 bg-white px-2 normal-case tracking-normal text-zinc-950 outline-none ring-sky-200 focus:ring-2"
            />
          ) : (
            <button
              type="button"
              onClick={() => setItemSearchOpen(true)}
              className="shrink-0 whitespace-nowrap text-left hover:text-zinc-950"
            >
              {label}
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelect(column)}
            aria-label="Sort by item"
            title="Sort by item"
            className="flex min-w-8 flex-1 justify-end hover:text-zinc-950"
          >
            {selected ? (
              direction === "asc" ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )
            ) : (
              <span className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </th>
    );
  return (
    <th
      aria-sort={
        selected ? (direction === "asc" ? "ascending" : "descending") : "none"
      }
      className={`sticky top-0 z-10 px-3 py-3 shadow-sm ${background} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSelect(column)}
        className={`inline-flex w-full items-center gap-1 whitespace-nowrap hover:text-zinc-950 ${align === "right" ? "justify-end" : "justify-start"}`}
      >
        {label}
        {selected ? (
          direction === "asc" ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )
        ) : (
          <span className="w-3.5" aria-hidden="true" />
        )}
      </button>
    </th>
  );
}

function ItemNote({
  item,
  editing,
  value,
  saving,
  onStart,
  onChange,
  onSave,
  onCancel,
}: {
  item: ReportItem;
  editing: boolean;
  value: string;
  saving: boolean;
  onStart: () => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [addingDetails, setAddingDetails] = useState(false);
  const [predecessorSku, setPredecessorSku] = useState("");
  const [detailsError, setDetailsError] = useState("");
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!detailsOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target))
        setDetailsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [detailsOpen]);
  async function addDetails() {
    setSavingDetails(true);
    setDetailsError("");
    try {
      const response = await fetch("/api/admin/victron-sku-successions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ predecessorSku, successorSku: item.sku }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to save the predecessor SKU.");
      window.location.reload();
    } catch (cause) {
      setDetailsError(
        cause instanceof Error
          ? cause.message
          : "Unable to save the predecessor SKU.",
      );
    } finally {
      setSavingDetails(false);
    }
  }
  async function removeDetails(sku: string) {
    if (!window.confirm(`Remove ${sku} as a predecessor of ${item.sku}? This stops combining the two SKUs for replenishment.`)) return;
    setSavingDetails(true);
    setDetailsError("");
    try {
      const response = await fetch("/api/admin/victron-sku-successions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ predecessorSku: sku, successorSku: item.sku }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to remove the predecessor SKU.");
      window.location.reload();
    } catch (cause) {
      setDetailsError(
        cause instanceof Error
          ? cause.message
          : "Unable to remove the predecessor SKU.",
      );
    } finally {
      setSavingDetails(false);
    }
  }
  const details = item.predecessorSkus.length > 0 && (
    <details
      ref={detailsRef}
      open={detailsOpen}
      onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
      className="relative"
    >
      <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-violet-800">
        Details
      </summary>
      <div className="absolute right-0 top-5 z-20 w-64 rounded border border-violet-200 bg-white p-2 text-xs text-violet-950 shadow-lg">
        <p>Sales include predecessor{item.predecessorSkus.length === 1 ? "" : "s"}:</p>
        <ul className="mt-1 space-y-1">
          {item.predecessorSkus.map((sku) => (
            <li key={sku} className="flex items-center justify-between gap-3 font-mono text-sm">
              <span>{sku}</span>
              <button
                type="button"
                aria-label={`Remove ${sku} as a predecessor`}
                title={`Remove ${sku} as a predecessor`}
                onClick={() => void removeDetails(sku)}
                disabled={savingDetails}
                className="font-sans font-bold text-violet-800 hover:text-red-700 disabled:opacity-60"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {detailsError && <p className="mt-2 font-semibold text-red-800">{detailsError}</p>}
      </div>
    </details>
  );
  const addDetail = !item.predecessorSkus.length && (
    <button
      type="button"
      onClick={() => setAddingDetails(true)}
      className="whitespace-nowrap text-xs font-semibold text-violet-800 opacity-0 hover:text-violet-950 focus:opacity-100 group-hover:opacity-100"
    >
      + Details
    </button>
  );
  const savedNote = item.note && (
    <details className="relative">
      <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-sky-800">
        Note
      </summary>
      <div className="absolute right-0 top-5 z-20 w-64 rounded border border-sky-200 bg-white p-2 text-xs text-sky-950 shadow-lg">
        <p className="whitespace-pre-wrap">{item.note}</p>
        <button
          type="button"
          onClick={onStart}
          className="mt-1 text-xs font-semibold text-sky-800 underline"
        >
          Edit note
        </button>
      </div>
    </details>
  );
  const controls = (details || addDetail || savedNote) && (
    <div
      className={`absolute top-2 z-20 flex items-start gap-2 ${item.note ? "right-2" : "right-14"}`}
    >
      {details}
      {addDetail}
      {savedNote}
    </div>
  );
  if (addingDetails)
    return (
      <>
        {controls}
        <div className="mt-2 max-w-md rounded border border-violet-200 bg-violet-50 p-2">
          <label className="grid gap-1 text-xs font-semibold text-violet-950">
            Predecessor SKU for {item.sku}
            <input
              autoFocus
              value={predecessorSku}
              onChange={(event) =>
                setPredecessorSku(event.target.value.toUpperCase())
              }
              placeholder="e.g. SCC145110510"
              className="h-8 rounded border border-violet-300 bg-white px-2 font-mono text-sm"
            />
          </label>
          {detailsError && (
            <p className="mt-1 text-xs font-semibold text-red-800">
              {detailsError}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => void addDetails()}
              disabled={!predecessorSku || savingDetails}
              className="text-xs font-semibold text-violet-800 disabled:opacity-60"
            >
              {savingDetails ? "Saving" : "Save details"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAddingDetails(false);
                setDetailsError("");
              }}
              disabled={savingDetails}
              className="text-xs font-semibold text-zinc-600"
            >
              Cancel
            </button>
          </div>
        </div>
      </>
    );
  if (editing)
    return (
      <>
        {controls}
        <div className="mt-2 max-w-md">
          <textarea
            autoFocus
            value={value}
            onChange={(event) => onChange(event.target.value)}
            maxLength={2000}
            rows={2}
            aria-label={`Note for ${item.sku}`}
            className="w-full rounded border border-sky-400 bg-white p-2 text-xs text-zinc-800 outline-none focus:ring-2 focus:ring-sky-200"
          />
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="text-xs font-semibold text-sky-800 disabled:opacity-60"
            >
              {saving ? "Saving" : "Save note"}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="text-xs font-semibold text-zinc-600 disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </div>
      </>
    );
  return controls;
}

export default function ReplenishmentPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("suggestedOrder");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [itemSearch, setItemSearch] = useState("");
  const [editingMinimum, setEditingMinimum] = useState<string | null>(null);
  const [minimumValue, setMinimumValueState] = useState("");
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [noteValue, setNoteValue] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [cartFile, setCartFile] = useState<File | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const cancelMinimumEdit = useRef(false);
  const minimumValueRef = useRef("");
  const cartFileInput = useRef<HTMLInputElement>(null);
  const setMinimumValue = (value: string) => {
    minimumValueRef.current = value;
    setMinimumValueState(value);
  };
  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/replenishment", {
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error || "Unable to load the replenishment report.",
        );
      setReport(data);
      setLoadFailed(false);
    } catch (cause) {
      setLoadFailed(true);
      setError(
        cause instanceof Error ? cause.message : "Unable to load the report.",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const onItemSearch = (event: Event) => {
      const value = (event as CustomEvent<{ value?: string }>).detail.value;
      if (typeof value === "string") setItemSearch(value);
    };
    window.addEventListener("replenishment-item-search", onItemSearch);
    return () =>
      window.removeEventListener("replenishment-item-search", onItemSearch);
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return;
      event.preventDefault();
      window.dispatchEvent(
        new CustomEvent("replenishment-item-search", {
          detail: { open: true },
        }),
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const items = useMemo(() => {
    const query = itemSearch.trim().toLocaleLowerCase();
    return [...(report?.items || [])]
      .filter(
        (item) =>
          !query ||
          `${item.sku} ${item.name}`.toLocaleLowerCase().includes(query),
      )
      .sort((left, right) => {
        const ranks = {
          review: -1,
          order_now: 0,
          top_up: 1,
          in_cart: 2,
          satisfied: 3,
          covered: 4,
        } as const;
        const value = (item: ReportItem) =>
          sortKey === "item"
            ? `${item.sku} ${item.name}`
            : sortKey === "status"
              ? ranks[item.status]
              : item[sortKey];
        const leftValue = value(left);
        const rightValue = value(right);
        // Unknown quantities stay at the end in either direction; they are
        // never silently sorted as zero or as a very large stock quantity.
        if (leftValue === null || rightValue === null)
          return leftValue === rightValue ? left.sku.localeCompare(right.sku) : leftValue === null ? 1 : -1;
        const comparison =
          typeof leftValue === "string"
            ? leftValue.localeCompare(String(rightValue))
            : Number(leftValue) - Number(rightValue);
        return sortDirection === "asc" ? comparison : -comparison;
      });
  }, [itemSearch, report, sortDirection, sortKey]);
  function selectSort(key: SortKey) {
    if (key === sortKey)
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDirection(key === "item" || key === "status" ? "asc" : "desc");
    }
  }
  function beginMinimumEdit(item: ReportItem) {
    cancelMinimumEdit.current = false;
    setEditingMinimum(item.sku);
    setMinimumValue(String(item.minimumStock));
  }
  async function saveMinimum(item: ReportItem) {
    if (cancelMinimumEdit.current) {
      cancelMinimumEdit.current = false;
      return;
    }
    const minimumStock = Number(minimumValueRef.current);
    if (
      !Number.isInteger(minimumStock) ||
      minimumStock < 0 ||
      minimumStock > 10_000
    ) {
      setError("Minimum stock must be a whole number between 0 and 10,000.");
      return;
    }
    setError("");
    try {
      const response = await fetch("/api/admin/victron-stock-minima", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku: item.sku, minimumStock }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to save the minimum stock.");
      setEditingMinimum(null);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to save the minimum stock.",
      );
    }
  }
  function beginNoteEdit(item: ReportItem) {
    setEditingNote(item.sku);
    setNoteValue(item.note || "");
  }
  async function copySku(sku: string) {
    try {
      await navigator.clipboard.writeText(sku);
      setError("");
      setMessage(`${sku} copied to clipboard.`);
    } catch {
      setError("Unable to copy the SKU. Please select and copy it manually.");
    }
  }
  async function saveNote(item: ReportItem) {
    setSavingNote(true);
    setError("");
    try {
      const response = await fetch("/api/admin/replenishment", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku: item.sku, note: noteValue }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to save the note.");
      setEditingNote(null);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to save the note.",
      );
    } finally {
      setSavingNote(false);
    }
  }
  async function uploadCart() {
    if (!cartFile) {
      setError("Choose a saved Victron E-Order basket HTML file first.");
      return;
    }
    setCartBusy(true);
    setError("");
    setMessage("");
    try {
      const formData = new FormData();
      formData.set("cartHtml", cartFile);
      const response = await fetch("/api/admin/victron-provisional-cart", {
        method: "POST",
        body: formData,
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to read this provisional cart.");
      setCartFile(null);
      if (cartFileInput.current) cartFileInput.current.value = "";
      setMessage(`Loaded ${data.lineCount} cart lines. Any unmatched items are listed in the E-Order cart section.`);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to read this provisional cart.",
      );
    } finally {
      setCartBusy(false);
    }
  }
  async function clearCart() {
    setCartBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/victron-provisional-cart", {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to clear the provisional cart.");
      setMessage("Provisional cart cleared.");
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to clear the provisional cart.",
      );
    } finally {
      setCartBusy(false);
    }
  }
  async function checkAcceptedQuotes() {
    setQuoteBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        "/api/admin/replenishment/accepted-quotes",
        { method: "POST" },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Unable to check accepted Xero quotes.");
      setMessage(
        `Checked Xero: ${data.activeQuotes} current accepted quote${data.activeQuotes === 1 ? "" : "s"}; matched Victron lines now reserve stock.`,
      );
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to check accepted Xero quotes.",
      );
    } finally {
      setQuoteBusy(false);
    }
  }
  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-950">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-col justify-between gap-3 border-b border-zinc-200 pb-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-bold">Inventory planning</h1>
            <p className="text-sm text-zinc-500">
              Victron replenishment recommendations from sales, KZN stock, and
              open inbound deliveries.
            </p>
          </div>
          <AdminMenu />
        </div>
        <nav
          className="mb-6 flex gap-1 border-b border-zinc-200"
          aria-label="Inventory planning"
        >
          <span className="border-b-2 border-zinc-950 px-4 py-2 text-sm font-bold">
            Replenishment
          </span>
          <Link
            href="/admin/victron-inbound"
            className="px-4 py-2 text-sm font-semibold text-zinc-600 hover:text-zinc-950"
          >
            Inbound
          </Link>
          <Link
            href="/admin/victron-stock-minima"
            className="px-4 py-2 text-sm font-semibold text-zinc-600 hover:text-zinc-950"
          >
            Minimums
          </Link>
          <Link
            href="/admin/replenishment/how-it-works"
            className="px-4 py-2 text-sm font-semibold text-zinc-600 hover:text-zinc-950"
          >
            How recommendations work
          </Link>
        </nav>
        {error && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {error}
            {loadFailed && (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {report && <span>The report below is the last successfully loaded copy.</span>}
                <button type="button" onClick={() => void load()} disabled={loading} className="font-semibold underline disabled:opacity-60">
                  {loading ? "Loading…" : "Retry report"}
                </button>
              </div>
            )}
          </div>
        )}
        {message && (
          <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">
            {message}
          </div>
        )}
        {report && report.agedUnreceivedShipments.length > 0 && (
          <section className="mb-3 rounded-lg border border-pink-300 bg-pink-100 px-4 py-2 text-pink-950 shadow-sm">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="font-bold">
                  Confirm overdue Victron shipment{report.agedUnreceivedShipments.length === 1 ? "" : "s"} before ordering
                </h2>
                <p className="mt-1 text-sm">
                  {report.agedUnreceivedShipments.map((shipment) => (
                    <span key={shipment.orderNumber} className="mr-3 inline-block">
                      Order {shipment.orderNumber}: {shipment.outstandingUnits} stock unit{shipment.outstandingUnits === 1 ? "" : "s"} outstanding · shipped {new Date(shipment.shipmentDate).toLocaleDateString()} ({shipment.ageDays} working day{shipment.ageDays === 1 ? "" : "s"} ago)
                    </span>
                  ))}
                </p>
                <p className="text-sm font-medium">Check receipt before ordering: stock already in Xero may be counted twice.</p>
              </div>
              <Link
                href="/admin/victron-inbound"
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-md border border-pink-400 bg-white px-4 text-sm font-semibold text-pink-950 hover:bg-pink-50"
              >
                Review Inbound
              </Link>
            </div>
          </section>
        )}
        {report && (
          <>
            <section className={`mb-3 rounded-lg border px-4 py-2 text-sm ${report.dataHealth.unavailableCount || report.dataHealth.provisionalCount || report.dataHealth.sourceIssues.length || report.dataHealth.warnings.length ? "border-amber-300 bg-amber-50 text-amber-950" : "border-zinc-200 bg-white text-zinc-700"}`}>
              <HealthDetails report={report}>
                <div className="mt-2 border-t border-current/20 pt-2">
                  <p>Stock and demand use saved observations. Reloading this report does not refresh the source systems.</p>
                  {(report.dataHealth.sourceIssues.length > 0 || report.dataHealth.warnings.length > 0) && (
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {report.dataHealth.sourceIssues.map((source) => <li key={source.id}>{source.label}: {source.message} <Link href={`/admin/data-health#${source.id}`} className="font-semibold underline">View affected items and recovery steps</Link></li>)}
                      {report.dataHealth.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  )}
                  <h3 className="mt-3 font-semibold">Stock and demand update times</h3>
                  <dl className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {report.dataHealth.sources.map((source) => (
                      <div key={source.id} className="min-w-0">
                        <dt className="font-semibold">{source.label}</dt>
                        <dd>{source.observedAt ? new Date(source.observedAt).toLocaleString() : "No confirmed observation"}</dd>
                        <dd className="mt-0.5 text-xs">{source.message}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </HealthDetails>
            </section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-sm shadow-sm">
              <details className="min-w-0">
                <summary className="cursor-pointer font-semibold">Recommendation policy · {report.policy.targetCoverDays}-day cover</summary>
                <p className="mt-2 max-w-3xl">
                  Higher of 30- or 90-day sales rate, or the configured stock minimum;{" "}
                  {report.policy.leadTimeDays}-day lead time;{" "}
                  {report.policy.safetyStockDays}-day safety stock;{" "}
                  {report.policy.targetCoverDays}-day target cover.
                </p>
              </details>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold disabled:opacity-60"
              >
                <RefreshCw className="h-4 w-4" />
                Reload report
              </button>
            </div>
            <div className="mb-3 grid gap-3 lg:grid-cols-2">
            <section className="min-w-0 rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 shadow-sm">
              <details>
                <summary className="cursor-pointer font-bold text-violet-950">
                  Accepted quotes · {report.acceptedQuotes.stats.activeQuotes || 0} checked
                  {report.acceptedQuotes.lastError && <span className="ml-2 text-red-800">· check failed</span>}
                  {report.acceptedQuotes.unmatchedLines.length > 0 && <span className="ml-2">· {report.acceptedQuotes.unmatchedLines.length} unmatched</span>}
                </summary>
              <div className="mt-3 border-t border-violet-200 pt-3">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <h2 className="font-bold text-violet-950">
                    Accepted quote reservations
                  </h2>
                  <p className="mt-1 text-sm text-violet-900">
                    Current accepted Xero quotes reserve their Victron quantities
                    before Suggested is calculated. RMA and stale accepted quotes
                    are excluded.
                  </p>
                  <p className="mt-2 text-sm font-semibold text-violet-950">
                    {report.acceptedQuotes.stats.activeQuotes || 0} current accepted
                    quote{report.acceptedQuotes.stats.activeQuotes === 1 ? "" : "s"} checked
                    {report.acceptedQuotes.lastSuccessfulSyncAt
                      ? ` · checked ${new Date(report.acceptedQuotes.lastSuccessfulSyncAt).toLocaleString()}`
                      : " · not checked yet"}
                    .
                  </p>
                  {Boolean(
                    report.acceptedQuotes.stats.rmaExcluded ||
                      report.acceptedQuotes.stats.staleExcluded,
                  ) && (
                    <p className="mt-1 text-xs text-violet-800">
                      Excluded: {report.acceptedQuotes.stats.rmaExcluded || 0} RMA, {" "}
                      {report.acceptedQuotes.stats.staleExcluded || 0} older than {" "}
                      {report.acceptedQuotes.stats.reservationDays || 90} days.
                    </p>
                  )}
                  {report.acceptedQuotes.lastError && (
                    <p className="mt-1 text-xs font-semibold text-red-800">
                      Last check failed: {report.acceptedQuotes.lastError}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void checkAcceptedQuotes()}
                  disabled={quoteBusy}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-violet-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${quoteBusy ? "animate-spin" : ""}`} />
                  {quoteBusy ? "Checking" : "Check accepted quotes"}
                </button>
              </div>
              {report.acceptedQuotes.unmatchedLines.length > 0 && (
                <p className="mt-3 text-sm font-semibold text-violet-900">
                  Unmatched Victron quote lines: {" "}
                  {report.acceptedQuotes.unmatchedLines
                    .map((line) => `${line.quoteNumber}: ${line.sku} × ${line.quantity}`)
                    .join(", ")}
                  . They do not yet affect Suggested.
                </p>
              )}
              </div>
              </details>
            </section>
            <section className="min-w-0 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 shadow-sm">
              <details>
                <summary className="cursor-pointer font-bold text-amber-950">
                  E-Order cart · {report.provisionalCart.lineCount} line{report.provisionalCart.lineCount === 1 ? "" : "s"}
                  {report.provisionalCart.unmatchedLines.length > 0 && <span className="ml-2">· {report.provisionalCart.unmatchedLines.length} unmatched</span>}
                </summary>
              <div className="mt-3 border-t border-amber-200 pt-3">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                <div>
                  <h2 className="font-bold text-amber-950">
                    Provisional E-Order cart
                  </h2>
                  <p className="mt-1 text-sm text-amber-900">
                    Upload a saved E-Order basket overview HTML file. Its
                    quantities are temporary, are not retained as an order, and
                    reduce the remaining suggested quantity.
                  </p>
                  {report.provisionalCart.lineCount > 0 && (
                    <p className="mt-2 text-sm font-semibold text-amber-950">
                      {report.provisionalCart.lineCount} cart line
                      {report.provisionalCart.lineCount === 1 ? "" : "s"}{" "}
                      currently applied
                      {report.provisionalCart.uploadedAt
                        ? ` · uploaded ${new Date(report.provisionalCart.uploadedAt).toLocaleString()}`
                        : ""}
                      .
                    </p>
                  )}
                </div>
                {report.provisionalCart.lineCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void clearCart()}
                    disabled={cartBusy}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md border border-amber-300 bg-white px-3 text-sm font-semibold text-amber-950 disabled:opacity-60"
                  >
                    <Trash2 className="h-4 w-4" />
                    Clear cart
                  </button>
                )}
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input
                  ref={cartFileInput}
                  type="file"
                  accept=".html,text/html"
                  onChange={(event) =>
                    setCartFile(event.target.files?.[0] || null)
                  }
                  className="block h-10 flex-1 rounded-md border border-amber-300 bg-white p-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void uploadCart()}
                  disabled={!cartFile || cartBusy}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-amber-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
                >
                  <FileUp className="h-4 w-4" />
                  {cartBusy
                    ? "Checking"
                    : report.provisionalCart.lineCount
                      ? "Replace cart"
                      : "Check cart"}
                </button>
              </div>
              {report.provisionalCart.unmatchedLines.length > 0 && (
                <p className="mt-3 text-sm font-semibold text-amber-900">
                  Not matched to the current Victron catalogue:{" "}
                  {report.provisionalCart.unmatchedLines
                    .map((line) => `${line.sku} × ${line.quantity}`)
                    .join(", ")}
                  . These lines are saved but do not reduce Suggested until matched.
                  Check the article code in your saved basket and review the catalogue
                  or SKU succession in Details. A later catalogue update will match
                  saved lines automatically; no re-upload is needed.
                </p>
              )}
              </div>
              </details>
              {report.provisionalCart.unmatchedLines.some((line) => line.is120V) && <ul className="mt-2 space-y-2">
                {report.provisionalCart.unmatchedLines.filter((line) => line.is120V).map((line) => <li key={line.sku} className="rounded border border-pink-200 bg-pink-100 p-3">
                  <CartVoltageWarning skus={[`${line.sku} × ${number(line.quantity)}`]} />
                  <p className="mt-1 text-xs text-pink-950">Not matched to a current ordering item. Check this 120V model before ordering.</p>
                </li>)}
              </ul>}
            </section>
            </div>
          </>
        )}
        <section className="rounded-lg border border-zinc-200 bg-white shadow-sm">
          <div className="overflow-x-auto lg:overflow-visible">
            <table className="min-w-[1120px] w-full text-sm">
              <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <SortHeader
                    column="item"
                    label="Item to order"
                    selected={sortKey === "item"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="rounded-tl-lg border-r border-zinc-300 px-4"
                    align="left"
                  />
                  <SortHeader
                    column="sales90"
                    label="90d"
                    selected={sortKey === "sales90"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="text-right"
                  />
                  <SortHeader
                    column="sales30"
                    label="30d"
                    selected={sortKey === "sales30"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="text-right"
                  />
                  <SortHeader
                    column="minimumStock"
                    label="Min"
                    selected={sortKey === "minimumStock"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="border-l border-zinc-300 bg-red-50 text-right font-bold text-red-800"
                  />
                  <SortHeader
                    column="localStock"
                    label="Stock"
                    selected={sortKey === "localStock"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="bg-sky-100 text-right font-bold text-sky-950"
                  />
                  <SortHeader
                    column="reserved"
                    label="Quotes"
                    selected={sortKey === "reserved"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="bg-violet-50 text-right font-bold text-violet-900"
                  />
                  <SortHeader
                    column="inbound"
                    label="Inbound"
                    selected={sortKey === "inbound"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="bg-green-50 text-right font-bold text-green-800"
                  />
                  <SortHeader
                    column="backorder"
                    label="Backorder"
                    selected={sortKey === "backorder"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="bg-orange-50 text-right font-bold text-orange-800"
                  />
                  <SortHeader
                    column="provisional"
                    label="Cart"
                    selected={sortKey === "provisional"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="border-r border-zinc-300 bg-amber-50 text-right font-bold text-amber-900"
                  />
                  <SortHeader
                    column="daysCover"
                    label="Cover"
                    selected={sortKey === "daysCover"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="text-right"
                  />
                  <SortHeader
                    column="suggestedOrder"
                    label="Suggested"
                    selected={sortKey === "suggestedOrder"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="border-l border-zinc-300 text-right"
                  />
                  <SortHeader
                    column="status"
                    label="Status"
                    selected={sortKey === "status"}
                    direction={sortDirection}
                    onSelect={selectSort}
                    className="rounded-tr-lg border-l border-zinc-300 px-4 text-left"
                    align="left"
                  />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.sku} className={`border-t border-zinc-100 ${item.cart120VSkus?.length ? "[&>td]:bg-pink-100" : ""}`}>
                    <td className="group relative border-r border-zinc-300 px-4 py-3">
                      <div className="flex items-center gap-1">
                        <p className="font-bold">{item.sku}</p>
                        <button
                          type="button"
                          onClick={() => void copySku(item.sku)}
                          className="rounded p-1 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-100 hover:text-zinc-900 focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-sky-600 group-hover:opacity-100"
                          aria-label={`Copy ${item.sku}`}
                          title="Copy SKU"
                        >
                          <Copy className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="text-xs text-zinc-500">
                        {item.name}
                        {item.lastSoldAt
                          ? ` · last sold ${new Date(item.lastSoldAt).toLocaleDateString()}`
                          : ""}
                      </p>
                      {!!item.cart120VSkus?.length && <CartVoltageWarning skus={item.cart120VSkus} />}
                      {!item.note && editingNote !== item.sku && (
                        <button
                          type="button"
                          onClick={() => beginNoteEdit(item)}
                          className="absolute right-2 top-2 text-xs font-medium text-zinc-400 opacity-0 hover:text-sky-800 focus:opacity-100 group-hover:opacity-100"
                        >
                          + Note
                        </button>
                      )}
                      <ItemNote
                        item={item}
                        editing={editingNote === item.sku}
                        value={noteValue}
                        saving={savingNote}
                        onStart={() => beginNoteEdit(item)}
                        onChange={setNoteValue}
                        onSave={() => void saveNote(item)}
                        onCancel={() => setEditingNote(null)}
                      />
                    </td>
                    <td className="px-3 py-3 text-right">
                      {number(item.sales90)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {number(item.sales30)}
                    </td>
                    <td className="border-l border-zinc-300 bg-red-50 px-3 py-3 text-right text-red-800">
                      {editingMinimum === item.sku ? (
                        <input
                          autoFocus
                          type="number"
                          min="0"
                          max="10000"
                          step="1"
                          value={minimumValue}
                          onChange={(event) =>
                            setMinimumValue(event.target.value)
                          }
                          onBlur={() => void saveMinimum(item)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              event.currentTarget.blur();
                            if (event.key === "Escape") {
                              cancelMinimumEdit.current = true;
                              setEditingMinimum(null);
                            }
                          }}
                          aria-label={`Minimum stock for ${item.sku}`}
                          className="h-8 w-20 rounded border border-sky-400 bg-white px-2 text-right font-bold text-sky-950 outline-none ring-sky-200 focus:ring-2"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => beginMinimumEdit(item)}
                          title="Click to edit the minimum stock level"
                          className="rounded px-2 py-1 font-semibold hover:bg-sky-50 hover:text-sky-950"
                        >
                          {item.minimumStock ? number(item.minimumStock) : "—"}
                        </button>
                      )}
                    </td>
                    <td className="bg-sky-50 px-3 py-3 text-right text-base font-bold text-sky-950">
                      <span title={item.localStock === null && item.knownLocalStock !== null ? `${number(item.knownLocalStock)} units observed, but part of this SKU family is unknown. No total is assumed.` : item.localStockObservedAt ? `Oldest family stock observation: ${new Date(item.localStockObservedAt).toLocaleString()}` : undefined}>
                        {number(item.localStock)}
                      </span>
                    </td>
                    <td
                      className="bg-violet-50 px-3 py-3 text-right font-bold text-violet-900"
                      title={
                        item.acceptedQuoteLines.length
                          ? item.acceptedQuoteLines
                              .map(
                                (line) =>
                                  `${line.quoteNumber} · ${line.contactName} · ${line.quantity}${line.reference ? ` · ${line.reference}` : ""}`,
                              )
                              .join("\n")
                          : item.reserved === null ? "Accepted quote reservations are unknown" : "No current accepted Xero quote reservation"
                      }
                    >
                      {item.reserved === null ? "Unknown" : item.reserved ? number(item.reserved) : "—"}
                    </td>
                    <td className="bg-green-50 px-3 py-3 text-right font-bold text-green-800">
                      {number(item.inbound)}
                    </td>
                    <td className="bg-orange-50 px-3 py-3 text-right font-bold text-orange-800">
                      {item.backorder === null ? "Unknown" : item.backorder ? number(item.backorder) : "—"}
                    </td>
                    <td className="border-r border-zinc-300 bg-amber-50 px-3 py-3 text-right font-bold text-amber-900">
                      {item.provisional ? number(item.provisional) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {item.daysCover === null
                        ? "—"
                        : number(item.daysCover, 1)}
                    </td>
                    <td
                      className="border-l border-zinc-300 px-3 py-3 text-right font-bold"
                      title={item.suggestedOrder === null ? "No suggestion: required stock or demand inputs are unknown. See the data checks above and this row's explanation." : `Configured Min: ${item.minimumStock}; 7-day Target: ${item.reorderPoint}; 14-day Target: ${item.targetStock}; Reserved on accepted quotes: ${item.reserved}${item.confidence === "provisional" ? ". Provisional: review the data checks before ordering." : ""}`}
                    >
                      {item.suggestedOrder === null ? <span className="font-medium text-amber-900">Withheld</span> : item.suggestedOrder ? (
                        <span className="flex w-full items-baseline justify-between gap-2">
                          {item.priceBreakQty && (
                            <span
                              className="font-medium text-zinc-400"
                              title={`Price break ${number(item.priceBreakQty)} units at R${money(item.priceBreakPrice)}`}
                            >
                              {number(item.priceBreakQty)}
                            </span>
                          )}
                          <span
                            className="ml-auto"
                            title={`Unit price R${money(item.unitPrice)}`}
                          >
                            {number(item.suggestedOrder)}
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="border-l border-zinc-300 px-4 py-3">
                      {report && <PlanningStatus item={item} />}
                    </td>
                  </tr>
                ))}
                {!loading && !loadFailed && !items.length && (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-12 text-center text-sm text-zinc-500"
                    >
                      No Victron sales, provisional cart quantities, or
                      configured stock minimums are available yet.
                    </td>
                  </tr>
                )}
                {loading && (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-12 text-center text-sm text-zinc-500"
                    >
                      Loading replenishment report…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
