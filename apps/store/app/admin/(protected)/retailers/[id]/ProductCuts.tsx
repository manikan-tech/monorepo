"use client";

import { useState } from "react";

type Product = { id: string; name: string; productCode: string; garmentCut: string | null; category: string | null };

/** Choose the 3D cut each of a retailer's t-shirts and trousers is shown with. */
export default function ProductCuts({
  products,
  cuts,
}: {
  products: Product[];
  /** Installed cut ids per category, or null when the body service is down. */
  cuts: { tshirt: string[]; pants: string[] } | null;
}) {
  const [chosen, setChosen] = useState<Record<string, string | null>>(
    Object.fromEntries(products.map((p) => [p.id, p.garmentCut]))
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, { text: string; bad: boolean }>>({});

  async function save(id: string, garmentCut: string | null) {
    setSaving(id);
    const note = (text: string, bad: boolean) => setNotes((n) => ({ ...n, [id]: { text, bad } }));
    try {
      const res = await fetch(`/api/admin/products/${id}/garment-cut`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ garmentCut }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save the cut");
      setChosen((c) => ({ ...c, [id]: garmentCut }));
      const outside: string[] = data.sizesOutsideCut;
      if (outside.length) {
        note(`Saved. This cut has no size with the flat width of: ${outside.join(", ")}. The nearest size is shown.`, true);
      } else {
        note("Saved", false);
      }
    } catch (err) {
      note(err instanceof Error ? err.message : "Could not save the cut", true);
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="bg-white rounded-2xl shadow-card border border-manikan-border p-8 animate-fade-up">
      <h2 className="text-lg font-display font-semibold text-forest-900">3D cuts</h2>
      <p className="text-sm text-forest-700/60 mt-1 mb-6">
        The baked garment each product is shown with in the 3D try-on. A cut only shows on the bodies it was baked on.
      </p>
      {cuts === null && (
        <p className="text-sm text-red-600 mb-4">
          The body service did not answer, so cuts cannot be changed right now.
        </p>
      )}
      {products.length === 0 ? (
        <p className="text-sm text-forest-700/60">This retailer has no t-shirts or trousers.</p>
      ) : (
        <ul className="divide-y divide-forest-100">
          {products.map((p) => {
            const cut = chosen[p.id] ?? null;
            const installed = cuts?.[p.category === "pants" ? "pants" : "tshirt"];
            const missing = cut !== null && installed !== undefined && !installed.includes(cut);
            const note = notes[p.id];
            return (
              <li key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-forest-900">{p.name}</p>
                  <p className="text-xs font-mono text-forest-700/60">{p.productCode}</p>
                </div>
                <select
                  aria-label={`3D cut for ${p.name}`}
                  value={cut ?? ""}
                  disabled={cuts === null || saving !== null}
                  onChange={(e) => save(p.id, e.target.value || null)}
                  className="text-sm rounded-lg border border-manikan-border bg-white px-3 py-2 text-forest-900 disabled:opacity-50"
                >
                  <option value="">{p.category === "pants" ? "Default trousers" : "Default shirt"}</option>
                  {cut !== null && !installed?.includes(cut) && (
                    <option value={cut}>{missing ? `${cut} (not installed)` : cut}</option>
                  )}
                  {installed?.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {note && (
                  <p role="status" className={`w-full text-xs ${note.bad ? "text-red-600" : "text-green-700"}`}>
                    {note.text}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
