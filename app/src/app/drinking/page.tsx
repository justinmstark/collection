"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";

interface WineItem {
  id: string;
  customName: string | null;
  quantity: number;
  status: string;
  product: {
    name: string;
    category: string;
    subcategory: string | null;
    vintage: number | null;
    drinkFrom: number | null;
    drinkUntil: number | null;
    producer: { name: string } | null;
  } | null;
  valuations?: { value: number }[];
}

type Group = "past" | "soon" | "ready" | "future";

// Status colours (fixed status palette; always paired with an icon + label)
const GROUPS: Record<Group, { label: string; icon: string; color: string; blurb: string }> = {
  past:   { label: "Past its window", icon: "⚠", color: "#dc3c3d", blurb: "Should already have been drunk" },
  soon:   { label: "Drink soon",      icon: "⏳", color: "#fbb315", blurb: "Window closes this year or next" },
  ready:  { label: "Ready now",       icon: "✓", color: "#0aac23", blurb: "In its drinking window" },
  future: { label: "Not ready yet",   icon: "◷", color: "#7b93ad", blurb: "Best cellared a while longer" },
};
const ORDER: Group[] = ["past", "soon", "ready", "future"];

const aud = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });

function wineName(w: WineItem) {
  return w.product?.name ?? w.customName ?? "Unnamed wine";
}

function groupOf(from: number | null, until: number | null, year: number): Group {
  if (until != null && until < year) return "past";
  if (from != null && from > year) return "future";
  if (until != null && until <= year + 1) return "soon";
  return "ready";
}

export default function DrinkingWindowPage() {
  const { status } = useSession();
  const router = useRouter();
  const [items, setItems] = useState<WineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const year = new Date().getFullYear();
  const readOnly = status !== "authenticated";

  useEffect(() => {
    if (status === "loading") return;
    fetch("/api/collection?category=wine")
      .then(r => {
        if (r.status === 401) { router.push("/login"); return []; }
        return r.json();
      })
      .then(data => { setItems(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, [status, router]);

  const { rows, undated, minYear, maxYear } = useMemo(() => {
    const visible = items.filter(i => includeEmpty || i.status !== "empty");
    const dated = visible
      .filter(i => i.product && (i.product.drinkFrom != null || i.product.drinkUntil != null))
      .map(i => {
        const from = i.product!.drinkFrom;
        const until = i.product!.drinkUntil;
        return { item: i, from, until, group: groupOf(from, until, year) };
      });
    const years = dated.flatMap(r => [r.from, r.until]).filter((y): y is number => y != null);
    const lo = Math.min(year - 2, ...years);
    const hi = Math.max(year + 4, ...years);
    // Keep the axis readable: clamp extremes to 25 years either side
    return {
      rows: dated,
      undated: visible.filter(i => !dated.some(d => d.item.id === i.id)),
      minYear: Math.max(lo, year - 25),
      maxYear: Math.min(hi, year + 25) + 1,
    };
  }, [items, includeEmpty, year]);

  const span = maxYear - minYear;
  const pct = (y: number) => `${((Math.min(Math.max(y, minYear), maxYear) - minYear) / span) * 100}%`;
  const tickEvery = span > 24 ? 5 : span > 12 ? 2 : 1;
  const ticks = Array.from({ length: span + 1 }, (_, i) => minYear + i).filter(y => y % tickEvery === 0);

  const byGroup = (g: Group) =>
    rows.filter(r => r.group === g).sort((a, b) => (a.until ?? 9999) - (b.until ?? 9999) || (a.from ?? 0) - (b.from ?? 0));

  const hovered = hover ? rows.find(r => r.item.id === hover.id) : null;

  if (loading) {
    return <div className="max-w-6xl mx-auto animate-pulse space-y-3">{[...Array(8)].map((_, i) => <div key={i} className="h-6 bg-navy-light rounded" />)}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto min-w-0">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-serif text-gold">Drinking Windows</h1>
          <p className="text-gray-500 text-sm mt-1">When each wine in the collection is at its best, against today ({year}).</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer whitespace-nowrap">
          <input type="checkbox" checked={includeEmpty} onChange={e => setIncludeEmpty(e.target.checked)} className="accent-gold" />
          Include finished bottles
        </label>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
        {ORDER.map(g => {
          const list = byGroup(g);
          const bottles = list.reduce((n, r) => n + r.item.quantity, 0);
          return (
            <a key={g} href={`#${g}`} className="min-w-0 bg-navy-light border border-gold/15 hover:border-gold/40 rounded-lg p-3 sm:p-4 transition-colors">
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <span className="inline-flex w-5 h-5 items-center justify-center rounded-full text-[11px] text-navy font-bold" style={{ background: GROUPS[g].color }} aria-hidden>
                  {GROUPS[g].icon}
                </span>
                {GROUPS[g].label}
              </div>
              <p className="text-2xl text-gray-100 font-semibold mt-2">{list.length}</p>
              <p className="text-[11px] text-gray-500">{bottles} bottle{bottles !== 1 ? "s" : ""} · {GROUPS[g].blurb}</p>
            </a>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="text-gray-500 text-sm">No wines have a drinking window yet.</p>
      ) : (
        <div className="bg-navy-light border border-gold/15 rounded-lg p-4 sm:p-6 relative">
          {/* Year axis */}
          <div className="flex text-[10px] text-gray-500 mb-2">
            <div className="hidden sm:block w-64 shrink-0" />
            <div className="relative w-full sm:w-auto sm:flex-1 h-4">
              {ticks.map(y => (
                <span key={y} className="absolute -translate-x-1/2" style={{ left: pct(y) }}>{y}</span>
              ))}
            </div>
            <div className="hidden sm:block w-24 shrink-0" />
          </div>

          {ORDER.map(g => {
            const list = byGroup(g);
            if (list.length === 0) return null;
            return (
              <section key={g} id={g} className="mt-5 first-of-type:mt-0 scroll-mt-4">
                <h2 className="flex items-center gap-2 text-xs uppercase tracking-wider text-gray-300 mb-2">
                  <span className="inline-flex w-4 h-4 items-center justify-center rounded-full text-[9px] text-navy font-bold" style={{ background: GROUPS[g].color }} aria-hidden>
                    {GROUPS[g].icon}
                  </span>
                  {GROUPS[g].label} <span className="text-gray-600 normal-case tracking-normal">({list.length})</span>
                </h2>
                <ul>
                  {list.map(({ item, from, until }) => {
                    const start = from ?? minYear;
                    const end = (until ?? maxYear - 1) + 1; // a window "until 2027" runs to the end of 2027
                    return (
                      <li key={item.id} className="min-w-0 flex flex-col sm:flex-row sm:items-center py-1.5 border-t border-white/5 first:border-t-0">
                        <Link href={`/collection/${item.id}`} className="block min-w-0 sm:w-64 shrink-0 pr-3 text-xs text-gray-200 hover:text-gold-light truncate">
                          {wineName(item)}
                          {item.quantity > 1 && <span className="text-gray-500"> ×{item.quantity}</span>}
                        </Link>
                        <div
                          className="relative w-full sm:w-auto sm:flex-1 h-5 mt-1 sm:mt-0"
                          onMouseMove={e => setHover({ id: item.id, x: e.clientX, y: e.clientY })}
                          onMouseLeave={() => setHover(null)}
                        >
                          {/* year gridlines */}
                          {ticks.map(y => (
                            <span key={y} className="absolute top-0 bottom-0 w-px bg-white/5" style={{ left: pct(y) }} />
                          ))}
                          {/* today */}
                          <span className="absolute top-0 bottom-0 w-px bg-gold/70" style={{ left: pct(year + (new Date().getMonth() / 12)) }} />
                          {/* window bar */}
                          <span
                            className="absolute top-1/2 -translate-y-1/2 h-2.5 rounded"
                            style={{
                              left: pct(start),
                              width: `calc(${pct(end)} - ${pct(start)})`,
                              background: GROUPS[groupOf(from, until, year)].color,
                              opacity: hover && hover.id !== item.id ? 0.55 : 1,
                            }}
                          />
                        </div>
                        <span className="sm:w-24 shrink-0 sm:text-right text-[11px] text-gray-400 tabular-nums">
                          {from ?? "?"}–{until ?? "?"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          <p className="mt-4 flex items-center gap-2 text-[10px] text-gray-500">
            <span className="inline-block w-3 h-px bg-gold/70" /> Today
          </p>
        </div>
      )}

      {/* Tooltip */}
      {hovered && hover && (
        <div
          className="fixed z-50 pointer-events-none bg-navy-mid border border-gold/30 rounded-md px-3 py-2 text-xs shadow-lg max-w-xs"
          style={{ left: Math.min(hover.x + 14, (typeof window !== "undefined" ? window.innerWidth : 9999) - 260), top: hover.y + 14 }}
        >
          <p className="text-gray-100 font-medium">{wineName(hovered.item)}</p>
          {hovered.item.product?.producer?.name && <p className="text-gray-400">{hovered.item.product.producer.name}</p>}
          <p className="text-gray-300 mt-1">
            Drink {hovered.from ?? "?"}–{hovered.until ?? "?"} · {GROUPS[hovered.group].icon} {GROUPS[hovered.group].label}
          </p>
          <p className="text-gray-400">
            {hovered.item.quantity} bottle{hovered.item.quantity !== 1 ? "s" : ""}
            {!readOnly && hovered.item.valuations?.[0] && ` · ${aud.format(hovered.item.valuations[0].value)} each`}
          </p>
        </div>
      )}

      {undated.length > 0 && (
        <div className="mt-8">
          <h2 className="text-xs uppercase tracking-wider text-gray-400 mb-2">No drinking window ({undated.length})</h2>
          <p className="text-xs text-gray-600 mb-3">Fortified and non-vintage wines often don&apos;t have one. Add it from the bottle&apos;s page.</p>
          <div className="flex flex-wrap gap-2">
            {undated.map(i => (
              <Link key={i.id} href={`/collection/${i.id}`} className="text-xs px-2.5 py-1 rounded border border-gold/15 text-gray-300 hover:border-gold/40 hover:text-gold-light">
                {wineName(i)}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
