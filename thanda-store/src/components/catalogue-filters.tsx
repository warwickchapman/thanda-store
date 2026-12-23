'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react';

export type SelectedFilters = Record<string, string[]>;
type Props = {
  categories: Array<{ category: string; label: string; count: number }>;
  category: string;
  onCategory: (category: string) => void;
  facets: Array<{ key: string; label: string; options: Array<{ value: string; count: number }> }>;
  selected: SelectedFilters;
  onSelected: (filters: SelectedFilters) => void;
  availabilityOptions: Array<{ key: string; label: string; count: number }>;
  availability: string[];
  onAvailability: (values: string[]) => void;
  resultCount: number;
};

function toggle(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

// Keep the phone's native picker, but let its selected text wrap instead of
// cutting off long category names and counts in Safari's single-line control.
export function CatalogueSelect({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-700">
      <span aria-hidden="true">{options.find(option => option.value === value)?.label}</span>
      <ChevronDown size={18} aria-hidden="true" className="shrink-0" />
      <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function CatalogueFilters(props: Props) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const totalFilters = Object.values(props.selected).flat().length + props.availability.length;

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    const triggerElement = trigger.current;
    element?.showModal();
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      element?.close();
      desktop.removeEventListener('change', closeOnDesktop);
      triggerElement?.focus({ preventScroll: true });
    };
  }, [open]);

  const clearFilters = () => {
    props.onSelected({});
    props.onAvailability([]);
  };

  const panel = (mobile: boolean) => (
    <div className="space-y-4 lg:space-y-6">
      {mobile ? (
        <div>
          <p className="mb-2 text-sm font-semibold">Category</p>
          <CatalogueSelect label="Category" value={props.category} onChange={props.onCategory}
            options={props.categories.map(({ category, label, count }) => ({ value: category, label: `${label} (${count})` }))} />
        </div>
      ) : (
        <nav aria-label="Product categories" className="max-h-80 space-y-1 overflow-y-auto pr-1">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500">Categories</h3>
          {props.categories.map(({ category, label, count }) => (
            <button key={category} type="button" aria-pressed={props.category === category}
              onClick={() => props.onCategory(category)}
              className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm ${props.category === category ? 'bg-amber-50 font-semibold text-amber-800' : 'text-zinc-600 hover:bg-zinc-100'}`}>
              <span>{label}</span><span className="tabular-nums text-xs">{count}</span>
            </button>
          ))}
        </nav>
      )}
      <fieldset className="min-w-0 border-t border-zinc-200 pt-1 lg:space-y-2 lg:pt-4">
        <legend className="pt-4 text-sm font-semibold">Availability</legend>
        {props.availabilityOptions.map(({ key, label, count }) => (
          <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 py-1 pr-1 text-sm text-zinc-700 lg:min-h-0 lg:gap-2 lg:pr-3">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-amber-600 lg:h-4 lg:w-4" checked={props.availability.includes(key)}
              onChange={() => props.onAvailability(toggle(props.availability, key))} />
            <span className="flex-1">{label}</span><span className="min-w-[3ch] shrink-0 text-right text-xs tabular-nums text-zinc-500">{count}</span>
          </label>
        ))}
      </fieldset>
      {props.facets.map(({ key, label, options }) => (
        <fieldset key={key} className="min-w-0 border-t border-zinc-200 pt-1 lg:space-y-2 lg:pt-4">
          <legend className="pt-4 text-sm font-semibold">{label}</legend>
          {options.map(({ value, count }) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 py-1 pr-1 text-sm text-zinc-700 lg:min-h-0 lg:gap-2 lg:pr-3">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-amber-600 lg:h-4 lg:w-4" checked={(props.selected[key] || []).includes(value)}
                onChange={() => props.onSelected({ ...props.selected, [key]: toggle(props.selected[key] || [], value) })} />
              <span className="flex-1">{value}</span><span className="min-w-[3ch] shrink-0 text-right text-xs tabular-nums text-zinc-500">{count}</span>
            </label>
          ))}
        </fieldset>
      ))}
      {!mobile && totalFilters > 0 && <button type="button" onClick={clearFilters}
        className="text-sm font-semibold text-amber-800 underline underline-offset-4">Clear filters</button>}
    </div>
  );

  return (
    <>
      <button ref={trigger} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-semibold lg:hidden">
        <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span><span className="hidden sm:inline">Categories &amp; </span>Filters{totalFilters > 0 ? ` (${totalFilters})` : ''}</span>
      </button>
      <aside className="sticky top-[8.5rem] hidden max-h-[calc(100dvh-9.5rem)] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-4 lg:block">
        {panel(false)}
      </aside>
      <dialog ref={dialog} aria-labelledby="catalogue-filter-title" onCancel={() => setOpen(false)} onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
        className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-sm bg-white p-0 text-zinc-900 backdrop:bg-black/40">
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2">
            <h2 id="catalogue-filter-title" className="font-bold">Categories &amp; filters</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close categories and filters" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-zinc-100"><X aria-hidden="true" className="h-5 w-5" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{panel(true)}</div>
          <div className="flex items-center gap-3 border-t border-zinc-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {totalFilters > 0 && <button type="button" onClick={clearFilters} className="min-h-11 text-sm font-semibold underline">Clear filters</button>}
            <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-lg bg-zinc-900 p-3 text-sm font-semibold text-white">
              Show {props.resultCount} {props.resultCount === 1 ? 'product' : 'products'}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
